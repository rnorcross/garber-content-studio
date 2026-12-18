// Google Analytics 4 and Search Console, read with a Google Cloud service account.
//
// Setup (once): in Google Cloud, create a service account, enable the "Google Analytics Data API",
// "Google Analytics Admin API" and "Google Search Console API", make a JSON key, and put the whole
// JSON in the GOOGLE_SERVICE_ACCOUNT environment variable on Vercel. Then add the service account's
// email as a Viewer on each GA4 property and as a (restricted) user on each Search Console property.
//
// Every answer is cached in Postgres (bs_traffic_cache) so the report is fast and stays well under
// Google's quotas; a cached answer is reused for an hour.
import { SignJWT, importPKCS8 } from 'jose';
import { sql } from './db';
import { gscUserToken } from './google-user';

type Key = { client_email: string; private_key: string };

function key(): Key | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const k = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    return k.client_email && k.private_key ? { client_email: k.client_email, private_key: k.private_key } : null;
  } catch { return null; }
}

export const googleReady = () => !!key() || demo();
export const serviceEmail = () => key()?.client_email ?? null;
/** Local testing only: made-up numbers so the report can be checked without Google access. */
export const demo = () => process.env.TRAFFIC_DEMO === '1' && process.env.VERCEL_ENV !== 'production';

const SCOPES = 'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly';
let token: { value: string; exp: number } | null = null;

async function accessToken() {
  if (token && token.exp > Date.now() + 60_000) return token.value;
  const k = key();
  if (!k) throw new Error('Google is not connected (GOOGLE_SERVICE_ACCOUNT is not set).');
  const pk = await importPKCS8(k.private_key.replace(/\\n/g, '\n'), 'RS256');
  const assertion = await new SignJWT({ scope: SCOPES })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(k.client_email).setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt().setExpirationTime('1h').sign(pk);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google sign-in failed: ${j.error_description || j.error || r.status}`);
  token = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return token.value;
}

/** Search Console reads use the connected person's sign-in when there is one, else the service account. */
async function call(url: string, body?: unknown, as: 'sa' | 'gsc' = 'sa') {
  const bearer = (as === 'gsc' ? await gscUserToken() : null) ?? (await accessToken());
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${bearer}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j?.error?.message || `HTTP ${r.status}`;
    throw new Error(r.status === 403 ? `No access: ${msg}` : msg);
  }
  return j;
}

// ------------------------------------------------------------------------------------- cache

let ready: Promise<void> | null = null;
function ensureCache() {
  return (ready ??= sql.unsafe(`
    create table if not exists bs_traffic_cache (key text primary key, data jsonb not null, fetched_at timestamptz not null default now());
    alter table bs_sites add column if not exists ga4_property text;
    alter table bs_sites add column if not exists gsc_site text;
  `).then(() => undefined).catch((e) => { ready = null; throw e; }));
}
export const ensureTraffic = ensureCache;

async function cached<T>(k: string, maxAgeMin: number, fn: () => Promise<T>): Promise<T> {
  await ensureCache();
  const [hit] = await sql<{ data: T; fresh: boolean }[]>`
    select data, fetched_at > now() - make_interval(mins => ${maxAgeMin}) as fresh from bs_traffic_cache where key = ${k}`;
  if (hit?.fresh) return hit.data;
  try {
    const data = await fn();
    await sql`insert into bs_traffic_cache (key, data) values (${k}, ${sql.json(data as any)})
      on conflict (key) do update set data = excluded.data, fetched_at = now()`;
    return data;
  } catch (e) {
    if (hit) return hit.data; // Google hiccup: show the last good answer rather than nothing.
    throw e;
  }
}

/** Clears cached answers so the next view asks Google again. */
export async function clearTrafficCache() {
  await ensureCache();
  await sql`delete from bs_traffic_cache`;
}

// ---------------------------------------------------------------------------------- GA4 + GSC

export type GaRow = { dims: string[]; mets: number[] };

/** GA4 Data API runReport → plain rows. */
export async function ga4(property: string, body: { dateRanges: { startDate: string; endDate: string }[]; dimensions?: string[]; metrics: string[]; limit?: number; orderBy?: string; filter?: unknown }): Promise<GaRow[]> {
  if (demo()) return demoGa4(property, body);
  const id = property.replace(/^properties\//, '');
  return cached(`ga4:${id}:${JSON.stringify(body)}`, 60, async () => {
    const j = await call(`https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, {
      dateRanges: body.dateRanges,
      dimensions: (body.dimensions ?? []).map((name) => ({ name })),
      metrics: body.metrics.map((name) => ({ name })),
      limit: body.limit ?? 10000,
      ...(body.orderBy ? { orderBys: [{ metric: { metricName: body.orderBy }, desc: true }] } : {}),
      ...(body.filter ? { dimensionFilter: body.filter } : {}),
      keepEmptyRows: false,
    });
    return (j.rows ?? []).map((r: any) => ({
      dims: (r.dimensionValues ?? []).map((d: any) => d.value),
      mets: (r.metricValues ?? []).map((m: any) => Number(m.value) || 0),
    }));
  });
}

export type GscRow = { keys: string[]; clicks: number; impressions: number; ctr: number; position: number };

/** Search Console searchAnalytics.query → rows. */
export async function gsc(site: string, body: { startDate: string; endDate: string; dimensions?: string[]; rowLimit?: number }): Promise<GscRow[]> {
  if (demo()) return demoGsc(site, body);
  return cached(`gsc:${site}:${JSON.stringify(body)}`, 60, async () => {
    const j = await call(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      startDate: body.startDate, endDate: body.endDate, dimensions: body.dimensions ?? [], rowLimit: body.rowLimit ?? 25000, dataState: 'final',
    }, 'gsc');
    return (j.rows ?? []).map((r: any) => ({ keys: r.keys ?? [], clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, ctr: r.ctr ?? 0, position: r.position ?? 0 }));
  });
}

/** GA4 properties and Search Console sites the service account can read, for the setup screen. */
export async function accessible() {
  if (demo()) {
    return {
      properties: [{ id: '100000001', name: 'Garber Collision Saginaw - GA4', account: 'Garber Collision' }, { id: '100000002', name: 'Garber Midland Body Shop - GA4', account: 'Garber Collision' }],
      sites: [{ url: 'sc-domain:garbercollisionsaginaw.com', permission: 'siteFullUser' }, { url: 'sc-domain:garbermidlandbodyshop.com', permission: 'siteFullUser' }],
      errors: [] as string[],
    };
  }
  const errors: string[] = [];
  let properties: { id: string; name: string; account: string }[] = [];
  let sites: { url: string; permission: string }[] = [];
  try {
    let pageToken = '';
    do {
      const j = await call(`https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200${pageToken ? `&pageToken=${pageToken}` : ''}`);
      for (const a of j.accountSummaries ?? []) for (const p of a.propertySummaries ?? []) {
        properties.push({ id: String(p.property).replace('properties/', ''), name: p.displayName, account: a.displayName });
      }
      pageToken = j.nextPageToken ?? '';
    } while (pageToken);
  } catch (e: any) { errors.push(`Google Analytics: ${e.message}`); }
  try {
    const j = await call('https://www.googleapis.com/webmasters/v3/sites', undefined, 'gsc');
    sites = (j.siteEntry ?? []).filter((s: any) => s.permissionLevel !== 'siteUnverifiedUser').map((s: any) => ({ url: s.siteUrl, permission: s.permissionLevel }));
  } catch (e: any) { errors.push(`Search Console: ${e.message}`); }
  properties = properties.sort((a, b) => a.name.localeCompare(b.name));
  sites = sites.sort((a, b) => a.url.localeCompare(b.url));
  return { properties, sites, errors };
}

// -------------------------------------------------------------------------- demo (local only)

function seed(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) % 10000) / 10000; }
const DAY = 86400000;
function days(a: string, b: string) { const out: string[] = []; for (let t = Date.parse(a); t <= Date.parse(b); t += DAY) out.push(new Date(t).toISOString().slice(0, 10)); return out; }
function base(prop: string, d: string) {
  const r = seed(prop + d)(), t = (Date.parse(d) - Date.parse('2024-01-01')) / DAY;
  const dow = new Date(d).getUTCDay();
  return Math.max(0, (40 + t * 0.03 + (prop.length % 5) * 8) * (dow === 0 || dow === 6 ? 0.6 : 1) * (0.8 + r * 0.4));
}
function demoGa4(prop: string, body: any): GaRow[] {
  const [{ startDate, endDate }] = body.dateRanges;
  const dims: string[] = body.dimensions ?? [];
  const groups = new Map<string, number[]>();
  const CH = ['Organic Search', 'Direct', 'Paid Search', 'Organic Social', 'Referral', 'Organic Maps'];
  const PG = ['/', '/request-estimate/', '/collision-repair-services/', '/about-us/', '/contact-us/', '/insurance/', '/frequently-asked-questions/'];
  const DV = ['mobile', 'desktop', 'tablet'];
  for (const d of days(startDate, endDate)) {
    const s = base(prop, d), rnd = seed(prop + d + 'x');
    const keyFor = (name: string, i: number) => name === 'date' ? d.replace(/-/g, '') : name === 'yearMonth' ? d.slice(0, 7).replace('-', '')
      : name === 'sessionDefaultChannelGroup' ? CH[Math.min(CH.length - 1, Math.floor(rnd() ** 1.6 * CH.length))]
      : name === 'landingPagePlusQueryString' ? PG[Math.min(PG.length - 1, Math.floor(rnd() ** 1.8 * PG.length))]
      : name === 'deviceCategory' ? DV[Math.min(2, Math.floor(rnd() ** 0.7 * 2.2))] : String(i);
    const k = dims.map(keyFor).join('|');
    const f = body.filter ? 0.34 : 1;
    const m = body.metrics.map((name: string) => name === 'sessions' ? s * f : name === 'totalUsers' ? s * 0.82 : name === 'newUsers' ? s * 0.66
      : name === 'engagedSessions' ? s * 0.58 : name === 'keyEvents' ? s * 0.035 : name === 'screenPageViews' ? s * 2.1 : 0);
    const g = groups.get(k) ?? body.metrics.map(() => 0);
    m.forEach((v: number, i: number) => (g[i] += v));
    groups.set(k, g);
  }
  return [...groups.entries()].map(([k, m]) => ({ dims: dims.length ? k.split('|') : [], mets: m.map((v) => Math.round(v)) }));
}
function demoGsc(site: string, body: any): GscRow[] {
  const dims: string[] = body.dimensions ?? [];
  const Q = ['garber collision', 'collision repair saginaw', 'body shop near me', 'auto body repair', 'garber body shop', 'dent repair', 'bumper repair cost', 'collision center near me', 'paintless dent repair', 'frame straightening'];
  const groups = new Map<string, { c: number; i: number; p: number }>();
  for (const d of days(body.startDate, body.endDate)) {
    const s = base(site, d), rnd = seed(site + d + 'q');
    const k = dims.map((n) => n === 'date' ? d : n === 'query' ? Q[Math.floor(rnd() ** 1.4 * Q.length)] : n === 'page' ? `https://${site.replace('sc-domain:', '')}/` : n === 'device' ? 'MOBILE' : '').join('|');
    const g = groups.get(k) ?? { c: 0, i: 0, p: 0 };
    g.c += s * 0.45; g.i += s * 9; g.p += (8 + rnd() * 6) * s * 9;
    groups.set(k, g);
  }
  return [...groups.entries()].map(([k, g]) => ({ keys: dims.length ? k.split('|') : [], clicks: Math.round(g.c), impressions: Math.round(g.i), ctr: g.c / g.i, position: g.p / g.i }));
}
