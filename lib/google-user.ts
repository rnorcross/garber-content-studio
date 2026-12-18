// Search Console, read as a person instead of the service account.
//
// Google's Search Console won't accept new service accounts as users, so the studio can instead
// read Search Console with one person's Google sign-in (read-only scope). An admin clicks
// "Connect Search Console" once; the refresh token Google returns is stored encrypted with
// AUTH_SECRET. Needs an OAuth client (Web application) in Google Cloud:
//   GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET
// with the redirect URI  https://<studio>/api/body-shop/traffic/google/callback
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { sql } from './db';

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
export const oauthReady = () => !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
export const redirectUri = (origin: string) => `${origin}/api/body-shop/traffic/google/callback`;

const keyBytes = () => createHash('sha256').update(`gsc-token:${process.env.AUTH_SECRET ?? ''}`).digest();
function seal(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyBytes(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function open(b64: string) {
  const b = Buffer.from(b64, 'base64');
  const d = createDecipheriv('aes-256-gcm', keyBytes(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

let ready: Promise<void> | null = null;
const ensure = () => (ready ??= sql.unsafe(`
  create table if not exists bs_google_auth (
    id text primary key, email text, token text not null,
    connected_by text, connected_at timestamptz not null default now()
  );`).then(() => undefined).catch((e) => { ready = null; throw e; }));

export type GscConnection = { email: string | null; connected_by: string | null; connected_at: string };

export async function gscConnection(): Promise<GscConnection | null> {
  await ensure();
  const [r] = await sql<GscConnection[]>`select email, connected_by, connected_at from bs_google_auth where id = 'gsc'`;
  return r ?? null;
}

export async function saveGscConnection(refreshToken: string, email: string | null, by: string) {
  await ensure();
  await sql`insert into bs_google_auth (id, email, token, connected_by) values ('gsc', ${email}, ${seal(refreshToken)}, ${by})
    on conflict (id) do update set email = excluded.email, token = excluded.token, connected_by = excluded.connected_by, connected_at = now()`;
  cachedToken = null;
}

export async function removeGscConnection() {
  await ensure();
  const [r] = await sql<{ token: string }[]>`delete from bs_google_auth where id = 'gsc' returning token`;
  cachedToken = null;
  if (r) {
    try { await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(open(r.token))}`, { method: 'POST' }); } catch {}
  }
}

let cachedToken: { value: string; exp: number } | null = null;

/** An access token for Search Console from the stored sign-in, or null when none is connected. */
export async function gscUserToken(): Promise<string | null> {
  if (!oauthReady()) return null;
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.value;
  await ensure();
  const [r] = await sql<{ token: string }[]>`select token from bs_google_auth where id = 'gsc'`;
  if (!r) return null;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token', refresh_token: open(r.token),
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
    }),
  });
  const j = await res.json();
  if (!res.ok) {
    throw new Error(j.error === 'invalid_grant'
      ? 'The Search Console sign-in has expired or was revoked. Reconnect it under Traffic → Connections.'
      : `Search Console sign-in failed: ${j.error_description || j.error || res.status}`);
  }
  cachedToken = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return cachedToken.value;
}

/** Trades the code Google sends back for tokens; returns the refresh token and the account email. */
export async function exchangeCode(code: string, origin: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri(origin),
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description || j.error || `HTTP ${res.status}`);
  if (!j.refresh_token) throw new Error('Google did not return a lasting sign-in. Remove the studio under your Google Account → Security → Third-party access, then connect again.');
  if (!String(j.scope ?? '').includes(GSC_SCOPE)) throw new Error('Search Console access was not granted. Tick the Search Console box on Google’s screen.');
  let email: string | null = null;
  try { email = JSON.parse(Buffer.from(String(j.id_token).split('.')[1], 'base64url').toString('utf8')).email ?? null; } catch {}
  return { refreshToken: j.refresh_token as string, email };
}
