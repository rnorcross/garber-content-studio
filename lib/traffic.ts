// Builds the Traffic report from GA4 + Search Console (lib/google.ts) and the studio's own leads.
import { sql } from './db';
import { ga4, gsc, ensureTraffic, type GaRow, type GscRow } from './google';

const TZ = 'America/Detroit';
const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const add = (d: string, n: number) => iso(Date.parse(d + 'T00:00:00Z') + n * DAY);
const span = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1;
const minus1y = (d: string) => { const [y, m, dd] = d.split('-').map(Number); const t = new Date(Date.UTC(y - 1, m - 1, dd)); if (t.getUTCMonth() !== m - 1) t.setUTCDate(0); return iso(+t); };
export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export type Shop = { id: number; slug: string; name: string; ga4_property: string | null; gsc_site: string | null };
export type Range = { start: string; end: string };
export type Period = { key: string; label: string; cur: Range; cmp: Range; cmpLabel: string; gscCur: Range; gscCmp: Range };

/** Turns the picker values into date ranges. GA4 ends yesterday; Search Console lags ~3 days. */
export function periodFor(key: string, compare: 'yoy' | 'prev'): Period {
  const end = add(todayET(), -1);
  let start: string, label: string, stop = end;
  if (/^\d{4}-\d{2}$/.test(key)) {
    start = `${key}-01`;
    const [y, m] = key.split('-').map(Number);
    const last = iso(Date.UTC(y, m, 0));
    stop = last < end ? last : end;
    label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  } else if (key === '90d') { start = add(end, -89); label = 'Last 90 days'; }
  else if (key === '12m') { start = add(end, -364); label = 'Last 12 months'; }
  else if (key === 'ytd') { start = `${end.slice(0, 4)}-01-01`; label = `${end.slice(0, 4)} so far`; }
  else { key = '28d'; start = add(end, -27); label = 'Last 28 days'; }
  const n = span(start, stop);
  const cmp = compare === 'yoy' ? { start: minus1y(start), end: minus1y(stop) } : { start: add(start, -n), end: add(start, -1) };
  // Search Console: same window, but stop where its data stops; the comparison shifts the same way.
  const gEnd = add(todayET(), -3);
  const gStop = stop < gEnd ? stop : gEnd;
  const cut = span(gStop, stop) - 1;
  const gscCur = { start, end: gStop };
  const gscCmp = { start: cmp.start, end: add(cmp.end, -cut) };
  return { key, label, cur: { start, end: stop }, cmp, cmpLabel: compare === 'yoy' ? 'vs last year' : 'vs previous period', gscCur, gscCmp };
}

const BRAND = /garber|\br\s?&?\s?f\b|rf collision/i;

type Totals = { sessions: number; users: number; newUsers: number; engaged: number; keyEvents: number };
type SearchTotals = { clicks: number; impressions: number; posWeighted: number };
const zeroT = (): Totals => ({ sessions: 0, users: 0, newUsers: 0, engaged: 0, keyEvents: 0 });
const zeroS = (): SearchTotals => ({ clicks: 0, impressions: 0, posWeighted: 0 });
const T_METRICS = ['sessions', 'totalUsers', 'newUsers', 'engagedSessions', 'keyEvents'];
const toT = (rows: GaRow[]): Totals => { const m = rows[0]?.mets ?? [0, 0, 0, 0, 0]; return { sessions: m[0], users: m[1], newUsers: m[2], engaged: m[3], keyEvents: m[4] }; };
const addT = (a: Totals, b: Totals) => { for (const k of Object.keys(a) as (keyof Totals)[]) a[k] += b[k]; };
const toS = (rows: GscRow[]): SearchTotals => rows.reduce((s, r) => ({ clicks: s.clicks + r.clicks, impressions: s.impressions + r.impressions, posWeighted: s.posWeighted + r.position * r.impressions }), zeroS());
const addS = (a: SearchTotals, b: SearchTotals) => { a.clicks += b.clicks; a.impressions += b.impressions; a.posWeighted += b.posWeighted; };

type Keyed = Map<string, { cur: number; cmp: number; cur2: number; cmp2: number; extra?: number }>;
function bump(m: Keyed, k: string, f: 'cur' | 'cmp' | 'cur2' | 'cmp2', v: number) {
  const e = m.get(k) ?? { cur: 0, cmp: 0, cur2: 0, cmp2: 0 };
  e[f] += v; m.set(k, e);
}

export type TrafficReport = Awaited<ReturnType<typeof buildReport>>;

export async function buildReport(shops: Shop[], p: Period) {
  await ensureTraffic();
  const errors: string[] = [];
  const ga = { cur: zeroT(), cmp: zeroT() };
  const sc = { cur: zeroS(), cmp: zeroS(), brandCur: 0, brandCmp: 0 };
  const channels: Keyed = new Map(), pages: Keyed = new Map(), queries: Keyed = new Map(), devices: Keyed = new Map();
  const queryPos = new Map<string, { cur: number; cmp: number; impCur: number; impCmp: number }>();
  // Monthly series: the last 25 months of sessions (GA4) and 16 of clicks (Search Console).
  const endMonth = p.cur.end.slice(0, 7);
  const monthsBack = (n: number) => { const [y, m] = endMonth.split('-').map(Number); return Array.from({ length: n }, (_, i) => { const t = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)); return iso(+t).slice(0, 7); }); };
  const months = monthsBack(25);
  const monthly = new Map(months.map((m) => [m, { sessions: 0, keyEvents: 0, organic: 0, clicks: 0, impressions: 0, leads: 0 }]));
  const perShop: { slug: string; name: string; ga: boolean; sc: boolean; cur: Totals; cmp: Totals; scCur: SearchTotals; scCmp: SearchTotals; leadsCur: number; leadsCmp: number }[] = [];

  await Promise.all(shops.map(async (s) => {
    const row = { slug: s.slug, name: s.name, ga: !!s.ga4_property, sc: !!s.gsc_site, cur: zeroT(), cmp: zeroT(), scCur: zeroS(), scCmp: zeroS(), leadsCur: 0, leadsCmp: 0 };
    perShop.push(row);
    if (s.ga4_property) {
      const P = s.ga4_property;
      try {
        const R = (r: Range) => ({ startDate: r.start, endDate: r.end });
        const hist = { startDate: `${months[0]}-01`, endDate: p.cur.end };
        const [c, k, mon, chC, chK, lpC, lpK, dv, orgMon] = await Promise.all([
          ga4(P, { dateRanges: [R(p.cur)], metrics: T_METRICS }),
          ga4(P, { dateRanges: [R(p.cmp)], metrics: T_METRICS }),
          ga4(P, { dateRanges: [hist], dimensions: ['yearMonth'], metrics: ['sessions', 'keyEvents'] }),
          ga4(P, { dateRanges: [R(p.cur)], dimensions: ['sessionDefaultChannelGroup'], metrics: ['sessions', 'keyEvents'] }),
          ga4(P, { dateRanges: [R(p.cmp)], dimensions: ['sessionDefaultChannelGroup'], metrics: ['sessions', 'keyEvents'] }),
          ga4(P, { dateRanges: [R(p.cur)], dimensions: ['landingPagePlusQueryString'], metrics: ['sessions', 'keyEvents'], limit: 100, orderBy: 'sessions' }),
          ga4(P, { dateRanges: [R(p.cmp)], dimensions: ['landingPagePlusQueryString'], metrics: ['sessions', 'keyEvents'], limit: 300, orderBy: 'sessions' }),
          ga4(P, { dateRanges: [R(p.cur)], dimensions: ['deviceCategory'], metrics: ['sessions'] }),
          ga4(P, { dateRanges: [hist], dimensions: ['yearMonth'], metrics: ['sessions'],
            filter: { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Organic Search' } } } }),
        ]);
        row.cur = toT(c); row.cmp = toT(k);
        addT(ga.cur, row.cur); addT(ga.cmp, row.cmp);
        for (const r of mon as GaRow[]) { const m = monthly.get(`${r.dims[0].slice(0, 4)}-${r.dims[0].slice(4)}`); if (m) { m.sessions += r.mets[0]; m.keyEvents += r.mets[1]; } }
        for (const r of orgMon as GaRow[]) { const m = monthly.get(`${r.dims[0].slice(0, 4)}-${r.dims[0].slice(4)}`); if (m) m.organic += r.mets[0]; }
        for (const r of chC as GaRow[]) { bump(channels, r.dims[0], 'cur', r.mets[0]); bump(channels, r.dims[0], 'cur2', r.mets[1]); }
        for (const r of chK as GaRow[]) { bump(channels, r.dims[0], 'cmp', r.mets[0]); bump(channels, r.dims[0], 'cmp2', r.mets[1]); }
        const pageKey = (u: string) => `${shops.length > 1 ? `${s.slug}|` : ''}${(u || '/').split('?')[0]}`;
        for (const r of lpC as GaRow[]) { bump(pages, pageKey(r.dims[0]), 'cur', r.mets[0]); bump(pages, pageKey(r.dims[0]), 'cur2', r.mets[1]); }
        for (const r of lpK as GaRow[]) { bump(pages, pageKey(r.dims[0]), 'cmp', r.mets[0]); bump(pages, pageKey(r.dims[0]), 'cmp2', r.mets[1]); }
        for (const r of dv as GaRow[]) bump(devices, r.dims[0], 'cur', r.mets[0]);
      } catch (e: any) { errors.push(`${s.name} (Analytics): ${e.message}`); row.ga = false; }
    }
    if (s.gsc_site) {
      const G = s.gsc_site;
      try {
        const [c, k, daily, qC, qK] = await Promise.all([
          gsc(G, { startDate: p.gscCur.start, endDate: p.gscCur.end }),
          gsc(G, { startDate: p.gscCmp.start, endDate: p.gscCmp.end }),
          gsc(G, { startDate: `${monthsBack(16)[0]}-01`, endDate: p.gscCur.end, dimensions: ['date'] }),
          gsc(G, { startDate: p.gscCur.start, endDate: p.gscCur.end, dimensions: ['query'], rowLimit: 2000 }),
          gsc(G, { startDate: p.gscCmp.start, endDate: p.gscCmp.end, dimensions: ['query'], rowLimit: 2000 }),
        ]);
        row.scCur = toS(c); row.scCmp = toS(k);
        addS(sc.cur, row.scCur); addS(sc.cmp, row.scCmp);
        for (const r of daily) { const m = monthly.get(r.keys[0].slice(0, 7)); if (m) { m.clicks += r.clicks; m.impressions += r.impressions; } }
        for (const r of qC) {
          const q = r.keys[0]; bump(queries, q, 'cur', r.clicks); bump(queries, q, 'cur2', r.impressions);
          const e = queryPos.get(q) ?? { cur: 0, cmp: 0, impCur: 0, impCmp: 0 }; e.cur += r.position * r.impressions; e.impCur += r.impressions; queryPos.set(q, e);
          if (BRAND.test(q)) sc.brandCur += r.clicks;
        }
        for (const r of qK) {
          const q = r.keys[0]; bump(queries, q, 'cmp', r.clicks); bump(queries, q, 'cmp2', r.impressions);
          const e = queryPos.get(q) ?? { cur: 0, cmp: 0, impCur: 0, impCmp: 0 }; e.cmp += r.position * r.impressions; e.impCmp += r.impressions; queryPos.set(q, e);
          if (BRAND.test(q)) sc.brandCmp += r.clicks;
        }
      } catch (e: any) { errors.push(`${s.name} (Search Console): ${e.message}`); row.sc = false; }
    }
  }));

  // Leads from the studio, same windows and months (test sends and spam left out).
  const ids = shops.map((s) => s.id);
  if (ids.length) {
    const lr = await sql<{ slug: string; mk: string; day: string }[]>`
      select s.slug, to_char(l.created_at at time zone ${TZ}, 'YYYY-MM') as mk, to_char(l.created_at at time zone ${TZ}, 'YYYY-MM-DD') as day
      from bs_leads l join bs_sites s on s.id = l.site_id
      where not l.test and l.status <> 'spam' and l.spam_reason is null and l.site_id in ${sql(ids)} and l.created_at >= ${`${months[0]}-01`}::date - interval '1 year'`;
    for (const l of lr) {
      const m = monthly.get(l.mk); if (m) m.leads++;
      const row = perShop.find((r) => r.slug === l.slug);
      if (!row) continue;
      if (l.day >= p.cur.start && l.day <= p.cur.end) row.leadsCur++;
      if (l.day >= p.cmp.start && l.day <= p.cmp.end) row.leadsCmp++;
    }
  }
  const leads = { cur: perShop.reduce((n, r) => n + r.leadsCur, 0), cmp: perShop.reduce((n, r) => n + r.leadsCmp, 0) };

  const list = (m: Keyed) => [...m.entries()].map(([k, v]) => ({ key: k, ...v }));
  const channelList = list(channels).sort((a, b) => b.cur - a.cur);
  const pageList = list(pages).sort((a, b) => b.cur - a.cur);
  const queryList = list(queries).map((q) => {
    const pp = queryPos.get(q.key);
    return { ...q, posCur: pp?.impCur ? pp.cur / pp.impCur : null, posCmp: pp?.impCmp ? pp.cmp / pp.impCmp : null, brand: BRAND.test(q.key) };
  });
  const deviceList = list(devices).sort((a, b) => b.cur - a.cur);
  const organic = { cur: channels.get('Organic Search')?.cur ?? 0, cmp: channels.get('Organic Search')?.cmp ?? 0 };

  perShop.sort((a, b) => b.cur.sessions - a.cur.sessions);
  return {
    errors, ga, sc, leads, organic, perShop,
    monthly: months.map((m) => ({ m, ...monthly.get(m)! })),
    channels: channelList, pages: pageList, devices: deviceList,
    queries: {
      top: [...queryList].sort((a, b) => b.cur - a.cur).slice(0, 15),
      rising: [...queryList].filter((q) => q.cur - q.cmp > 0).sort((a, b) => (b.cur - b.cmp) - (a.cur - a.cmp)).slice(0, 8),
      falling: [...queryList].filter((q) => q.cmp - q.cur > 0).sort((a, b) => (b.cmp - b.cur) - (a.cmp - a.cur)).slice(0, 8),
      count: queryList.filter((q) => q.cur > 0).length,
    },
    anyGa: shops.some((s) => s.ga4_property), anySc: shops.some((s) => s.gsc_site),
  };
}
