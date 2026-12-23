import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import TopBar from '@/components/TopBar';
import { ensureBodyShop } from '@/lib/bodyshop';
import { shortName } from '@/lib/bs-names';
import ReportFilters from './ReportFilters';
import AutoRefresh from './AutoRefresh';

export const dynamic = 'force-dynamic';

// Lead trends across every body shop site: WordPress leads brought over from the old sites plus
// every lead the new sites take, in one history. Test sends and spam are left out.

const TZ = 'America/Detroit';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ym = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;
const addM = (k: string, n: number) => { const [y, m] = k.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return ym(d.getUTCFullYear(), d.getUTCMonth()); };
const label = (k: string, long = false) => { const [y, m] = k.split('-').map(Number); return long ? `${MON[m - 1]} ${y}` : `${MON[m - 1]} '${String(y).slice(2)}`; };
const monthsBetween = (a: string, b: string) => { const out: string[] = []; for (let k = a; k <= b; k = addM(k, 1)) out.push(k); return out; };
const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

type Row = { id: number; slug: string; site: string; kind: string; wp: boolean; status: string; mk: string; day: string; dow: number; hour: number;
  phone: string | null; email: string | null; carrier: string | null; make: string | null; payer: string | null; photos: number; src: string | null; med: string | null; gclid: boolean; fbclid: boolean; ref: string | null };

/** Where a new-site lead came from, from the UTM tags and click IDs the site saved. */
function channel(r: Row) {
  if (r.wp) return 'WordPress (not tracked)';
  const s = (r.src ?? '').toLowerCase(), m = (r.med ?? '').toLowerCase();
  if (r.gclid || (s.includes('google') && /cpc|paid|ppc/.test(m))) return 'Google Ads';
  if (r.fbclid || /facebook|instagram|meta|fb/.test(s)) return 'Facebook / Instagram';
  if (s.includes('bing') || s.includes('microsoft')) return 'Microsoft Ads';
  if (/gbp|gmb|google.?business|maps/.test(s + ' ' + m)) return 'Google Business Profile';
  if (s) return `${r.src}${r.med ? ` / ${r.med}` : ''}`;
  if (r.ref && !/garber|collision|bodyshop/i.test(r.ref)) { try { return `Referral: ${new URL(r.ref).hostname.replace(/^www\./, '')}`; } catch {} }
  return 'Direct / organic search';
}

function top(rows: Row[], f: (r: Row) => string | null | undefined, n = 6) {
  const m = new Map<string, number>();
  for (const r of rows) { const k = (f(r) ?? '').trim(); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

export default async function LeadReports({ searchParams }: { searchParams: Promise<{ period?: string; site?: string }> }) {
  const user = await requireUser();
  await ensureBodyShop();
  const q = await searchParams;
  const sites = await sql<{ slug: string; name: string }[]>`select slug, name from bs_sites`;
  sites.sort((a, b) => shortName(a).localeCompare(shortName(b)));
  const site = sites.some((s) => s.slug === q.site) ? q.site! : '';

  // Every lead, light fields only (a few thousand rows at most).
  const all = await sql<Row[]>`
    select l.id, s.slug, s.name as site, l.kind, (l.status = 'imported') as wp, l.status,
      to_char(l.created_at at time zone ${TZ}, 'YYYY-MM') as mk, to_char(l.created_at at time zone ${TZ}, 'YYYY-MM-DD') as day,
      extract(dow from l.created_at at time zone ${TZ})::int as dow, extract(hour from l.created_at at time zone ${TZ})::int as hour,
      nullif(l.payload->'customer'->>'phoneDigits', '') as phone, nullif(lower(l.payload->'customer'->>'email'), '') as email,
      nullif(l.payload->'insurance'->>'carrier', '') as carrier, nullif(l.payload->'vehicle'->>'make', '') as make,
      nullif(l.payload->'insurance'->>'payer', '') as payer,
      coalesce(jsonb_array_length(case when jsonb_typeof(l.payload->'damage'->'photos') = 'array' then l.payload->'damage'->'photos' end), 0)::int as photos,
      nullif(l.payload->'tracking'->>'utm_source', '') as src, nullif(l.payload->'tracking'->>'utm_medium', '') as med,
      (l.payload->'tracking' ? 'gclid') as gclid, (l.payload->'tracking' ? 'fbclid') as fbclid, nullif(l.payload->'tracking'->>'referrer', '') as ref
    from bs_leads l join bs_sites s on s.id = l.site_id
    where not l.test and l.status <> 'spam' and l.spam_reason is null ${site ? sql`and s.slug = ${site}` : sql``}
    order by l.created_at`;

  // ---- the period and the one it's compared with ------------------------------------------
  const now = new Date();
  const nowParts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(now).split('-');
  const thisM = `${nowParts[0]}-${nowParts[1]}`;
  const firstM = all[0]?.mk ?? thisM;
  const period = q.period ?? '12m';
  let from: string, to: string, prevFrom: string, prevTo: string, title: string, vs: string;
  if (/^\d{4}-\d{2}$/.test(period)) {
    from = to = period; prevFrom = prevTo = addM(period, -1); title = label(period, true); vs = 'vs prior month';
  } else if (period === 'ytd') {
    from = `${nowParts[0]}-01`; to = thisM; prevFrom = addM(from, -12); prevTo = addM(to, -12); title = `${nowParts[0]} so far`; vs = 'vs same time last year';
  } else if (period === 'ly') {
    const y = Number(nowParts[0]) - 1; from = `${y}-01`; to = `${y}-12`; prevFrom = `${y - 1}-01`; prevTo = `${y - 1}-12`; title = String(y); vs = `vs ${y - 1}`;
  } else if (period === 'all') {
    from = firstM; to = thisM; prevFrom = prevTo = ''; title = 'All time'; vs = '';
  } else {
    to = thisM; from = addM(thisM, -11); prevTo = addM(from, -1); prevFrom = addM(from, -12); title = 'Last 12 months'; vs = 'vs prior 12 months';
  }
  const inP = (r: Row) => r.mk >= from && r.mk <= to;
  const inPrev = (r: Row) => !!prevFrom && r.mk >= prevFrom && r.mk <= prevTo;
  const cur = all.filter(inP), prev = all.filter(inPrev);
  const single = from === to;

  // ---- KPIs --------------------------------------------------------------------------------
  const uniq = (rows: Row[]) => new Set(rows.map((r) => r.phone || r.email || `#${r.id}`)).size;
  const k = (rows: Row[]) => ({
    total: rows.length, est: rows.filter((r) => r.kind === 'estimate').length, con: rows.filter((r) => r.kind === 'contact').length,
    people: uniq(rows), newSite: rows.filter((r) => !r.wp).length, wp: rows.filter((r) => r.wp).length,
  });
  const K = k(cur), P = k(prev);
  const months = monthsBetween(from, to).length;
  const newRows = cur.filter((r) => !r.wp);
  const failed = newRows.filter((r) => r.status === 'failed').length;
  const withPhotos = newRows.filter((r) => r.kind === 'estimate' && r.photos > 0).length;
  const newEst = newRows.filter((r) => r.kind === 'estimate').length;

  // ---- monthly trend -----------------------------------------------------------------------
  const trendTo = to, trendFrom = single ? addM(to, -11) : period === 'all' ? firstM : from;
  const trendMonths = monthsBetween(trendFrom < firstM && period !== 'all' ? trendFrom : trendFrom, trendTo);
  const byMonth = trendMonths.map((m) => {
    const rows = all.filter((r) => r.mk === m);
    return { m, wp: rows.filter((r) => r.wp).length, ns: rows.filter((r) => !r.wp).length, est: rows.filter((r) => r.kind === 'estimate').length };
  });
  // When each shop's new site took its first lead.
  const launches = new Map<string, string>();
  for (const r of all) if (!r.wp && !launches.has(r.slug)) launches.set(r.slug, r.day);

  // ---- daily (one month) -------------------------------------------------------------------
  let daily: { d: number; n: number }[] = [];
  if (single) {
    const [y, m] = from.split('-').map(Number);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    daily = Array.from({ length: days }, (_, i) => ({ d: i + 1, n: cur.filter((r) => Number(r.day.slice(8)) === i + 1).length }));
  }

  // ---- by shop -----------------------------------------------------------------------------
  const shopRows = sites.map((s) => {
    const c = cur.filter((r) => r.slug === s.slug), p = prev.filter((r) => r.slug === s.slug);
    const spark = trendMonths.slice(-12).map((m) => all.filter((r) => r.slug === s.slug && r.mk === m).length);
    return { ...s, total: c.length, est: c.filter((r) => r.kind === 'estimate').length, con: c.filter((r) => r.kind === 'contact').length,
      prev: p.length, wp: c.filter((r) => r.wp).length, spark, launch: launches.get(s.slug) };
  }).filter((s) => !site || s.slug === site).sort((a, b) => b.total - a.total);

  // ---- when and where ----------------------------------------------------------------------
  const dow = DOW.map((d, i) => ({ d, n: cur.filter((r) => r.dow === i).length }));
  const afterHours = cur.filter((r) => r.hour < 8 || r.hour >= 18 || r.dow === 0 || r.dow === 6).length;
  const channels = top(cur, channel, 7);
  const carriers = top(newRows.filter((r) => r.payer !== 'Paying myself'), (r) => r.carrier, 6);
  const makes = top(newRows, (r) => r.make, 6);
  const selfPay = newRows.filter((r) => r.payer === 'Paying myself').length;

  // Period picker: ranges, then every month with leads (newest first).
  const monthOpts = monthsBetween(firstM, thisM).reverse().map((m) => ({ value: m, label: label(m, true) }));
  const updated = now.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', second: '2-digit' });

  return (
    <>
      <TopBar user={user} on="bs-reports" />
      <main className="wrap">
        <div className="head">
          <div>
            <div className="eyebrow"><Link href="/body-shop/leads">Leads</Link></div>
            <h1 className="title">Lead Reports</h1>
          </div>
          <AutoRefresh updated={updated} />
        </div>

        <ReportFilters period={period} site={site} months={monthOpts} sites={sites.map((s) => ({ value: s.slug, label: shortName(s) }))} />

        {!all.length ? (
          <div className="card card-pad"><p className="sub">No leads yet{site ? ' for this shop' : ''}. Import the old WordPress leads from the Leads page to see history.</p></div>
        ) : (
          <>
            <div className="rp-kpis">
              <Kpi label="Total leads" value={K.total} prev={vs ? P.total : null} vs={vs} tone="ink" note={months > 1 ? `${fmt(Math.round(K.total / months))} a month on average` : undefined} />
              <Kpi label="Estimate requests" value={K.est} prev={vs ? P.est : null} vs={vs} tone="blue" note={`${pct(K.est, K.total)}% of leads`} />
              <Kpi label="Contact messages" value={K.con} prev={vs ? P.con : null} vs={vs} tone="purple" note={`${pct(K.con, K.total)}% of leads`} />
              <Kpi label="Unique customers" value={K.people} prev={vs ? P.people : null} vs={vs} tone="ok" note="by phone or email" />
            </div>
            <div className="rp-kpis">
              <Kpi label="From the new sites" value={K.newSite} tone="blue" note={K.wp ? `${fmt(K.wp)} from WordPress` : 'all from the new sites'} />
              <Kpi label="Estimates with photos" value={newEst ? `${pct(withPhotos, newEst)}%` : '—'} tone="ok" note={newEst ? `${fmt(withPhotos)} of ${fmt(newEst)} on the new sites` : 'new sites only'} />
              <Kpi label="After hours or weekend" value={K.total ? `${pct(afterHours, K.total)}%` : '—'} tone="warn" note="before 8am, after 6pm, Sat–Sun" />
              <Kpi label="Failed to forward" value={failed} tone={failed ? 'bad' : 'ink'} note={failed ? <Link href="/body-shop/leads">Resend from Leads →</Link> : 'every new-site lead reached the functions app'} />
            </div>

            <div className="card card-pad rp-card">
              <div className="rp-card-head">
                <h3>Leads by month</h3>
                <div className="rp-legend"><span><i style={{ background: 'var(--blue)' }} />New site</span><span><i style={{ background: '#a9b2f0' }} />WordPress</span></div>
              </div>
              <MonthChart data={byMonth} highlight={single ? from : ''} />
            </div>

            {single && (
              <div className="card card-pad rp-card">
                <div className="rp-card-head"><h3>Leads by day · {title}</h3></div>
                <DayChart data={daily} />
              </div>
            )}

            <div className="card rp-card" style={{ padding: 0 }}>
              <div className="rp-card-head" style={{ padding: '18px 20px 6px' }}><h3>By shop · {title}</h3></div>
              <table className="rp-table">
                <thead><tr><th>Shop</th><th>Leads</th><th>{vs ? vs.replace(/^vs /, 'Vs ') : ''}</th><th>Estimates</th><th>Contact</th><th>Last 12 months</th><th>New site since</th></tr></thead>
                <tbody>
                  {shopRows.map((s) => (
                    <tr key={s.slug}>
                      <td><Link href={`/body-shop/leads/reports?period=${period}&site=${s.slug}`}>{shortName(s)}</Link></td>
                      <td className="num strong">{fmt(s.total)}</td>
                      <td className="num">{vs ? <Delta now={s.total} was={s.prev} /> : ''}</td>
                      <td className="num">{fmt(s.est)}</td>
                      <td className="num">{fmt(s.con)}</td>
                      <td><Spark data={s.spark} /></td>
                      <td className="muted">{s.launch ? new Date(s.launch + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not yet'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rp-grid">
              <div className="card card-pad rp-card">
                <div className="rp-card-head"><h3>Day of week</h3></div>
                <Bars data={dow.map((d) => ({ label: d.d, n: d.n }))} />
              </div>
              <div className="card card-pad rp-card">
                <div className="rp-card-head"><h3>Where leads came from</h3></div>
                <List rows={channels} total={K.total} />
              </div>
              <div className="card card-pad rp-card">
                <div className="rp-card-head"><h3>Insurance carriers</h3><span className="rp-note">new sites</span></div>
                {carriers.length ? <List rows={carriers} total={newEst} /> : <p className="sub" style={{ fontSize: 13 }}>No insurance answers yet in this period.</p>}
                {selfPay > 0 && <p className="sub" style={{ fontSize: 12.5, marginTop: 8 }}>{fmt(selfPay)} paying themselves.</p>}
              </div>
              <div className="card card-pad rp-card">
                <div className="rp-card-head"><h3>Vehicle makes</h3><span className="rp-note">new sites</span></div>
                {makes.length ? <List rows={makes} total={newEst} /> : <p className="sub" style={{ fontSize: 13 }}>No vehicle answers yet in this period.</p>}
              </div>
            </div>
            <p className="sub" style={{ fontSize: 12.5, marginTop: 14 }}>
              Counts every estimate and contact lead from the body shop sites, including WordPress leads imported from the old sites. Test sends and spam are left out. Times are Eastern.
            </p>
          </>
        )}
      </main>
    </>
  );
}

// ---------------------------------------------------------------------------------- pieces

function Delta({ now, was }: { now: number; was: number }) {
  const d = now - was;
  if (!d) return <span className="rp-delta">—</span>;
  return <span className={'rp-delta ' + (d > 0 ? 'up' : 'down')}>{d > 0 ? '▲' : '▼'} {d > 0 ? '+' : ''}{fmt(d)}</span>;
}

function Kpi({ label, value, prev, vs, tone, note }: { label: string; value: number | string; prev?: number | null; vs?: string; tone: string; note?: React.ReactNode }) {
  return (
    <div className="card rp-kpi">
      <div className="rp-kpi-label">{label}</div>
      <div className={`rp-kpi-num t-${tone}`}>{typeof value === 'number' ? fmt(value) : value}</div>
      <div className="rp-kpi-foot">
        {prev != null && typeof value === 'number' && <><Delta now={value} was={prev} /> <span>{vs}</span></>}
        {prev == null && note && <span>{note}</span>}
      </div>
      {prev != null && note && <div className="rp-kpi-foot" style={{ marginTop: 2 }}><span>{note}</span></div>}
    </div>
  );
}

function nice(max: number) {
  if (max <= 5) return 5;
  const p = Math.pow(10, Math.floor(Math.log10(max))), f = max / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function MonthChart({ data, highlight }: { data: { m: string; wp: number; ns: number }[]; highlight: string }) {
  const W = 1000, H = 260, L = 44, R = 10, T = 12, B = 34;
  const max = nice(Math.max(1, ...data.map((d) => d.wp + d.ns)));
  const bw = (W - L - R) / data.length, y = (v: number) => T + (H - T - B) * (1 - v / max);
  const every = Math.ceil(data.length / 14);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="rp-svg" role="img" aria-label="Leads by month">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}><line x1={L} x2={W - R} y1={y(max * t)} y2={y(max * t)} className="rp-grid-line" /><text x={L - 8} y={y(max * t) + 4} className="rp-axis" textAnchor="end">{fmt(Math.round(max * t))}</text></g>
      ))}
      {data.map((d, i) => {
        const x = L + i * bw + bw * 0.18, w = bw * 0.64, tot = d.wp + d.ns;
        return (
          <g key={d.m} opacity={highlight && d.m !== highlight ? 0.45 : 1}>
            <title>{`${label(d.m, true)}: ${tot} leads (${d.ns} new site, ${d.wp} WordPress)`}</title>
            {d.wp > 0 && <rect x={x} y={y(d.wp)} width={w} height={y(0) - y(d.wp)} rx={3} fill="#a9b2f0" />}
            {d.ns > 0 && <rect x={x} y={y(tot)} width={w} height={y(d.wp) - y(tot)} rx={3} fill="var(--blue)" />}
            {tot > 0 && bw > 26 && <text x={x + w / 2} y={y(tot) - 5} textAnchor="middle" className="rp-val">{tot}</text>}
            {i % every === 0 && <text x={x + w / 2} y={H - 12} textAnchor="middle" className="rp-axis">{label(d.m)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function DayChart({ data }: { data: { d: number; n: number }[] }) {
  const W = 1000, H = 180, L = 34, R = 6, T = 10, B = 26;
  const max = nice(Math.max(1, ...data.map((d) => d.n)));
  const bw = (W - L - R) / data.length, y = (v: number) => T + (H - T - B) * (1 - v / max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="rp-svg" role="img" aria-label="Leads by day">
      {[0, 0.5, 1].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(max * t)} y2={y(max * t)} className="rp-grid-line" /><text x={L - 6} y={y(max * t) + 4} className="rp-axis" textAnchor="end">{Math.round(max * t)}</text></g>)}
      {data.map((d, i) => (
        <g key={d.d}>
          <title>{`Day ${d.d}: ${d.n}`}</title>
          {d.n > 0 && <rect x={L + i * bw + bw * 0.15} y={y(d.n)} width={bw * 0.7} height={y(0) - y(d.n)} rx={2} fill="var(--blue)" />}
          {(d.d === 1 || d.d % 5 === 0) && <text x={L + i * bw + bw / 2} y={H - 8} textAnchor="middle" className="rp-axis">{d.d}</text>}
        </g>
      ))}
    </svg>
  );
}

function Bars({ data }: { data: { label: string; n: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.n));
  return (
    <div className="rp-bars">
      {data.map((d) => (
        <div key={d.label} className="rp-bar">
          <span className="rp-bar-n">{fmt(d.n)}</span>
          <span className="rp-bar-fill" style={{ height: `${Math.max(2, (d.n / max) * 100)}%` }} />
          <span className="rp-bar-l">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

function List({ rows, total }: { rows: [string, number][]; total: number }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="rp-list">
      {rows.map(([k, n]) => (
        <div key={k} className="rp-li">
          <div className="rp-li-top"><span>{k}</span><span className="num">{fmt(n)}{total ? <em> · {pct(n, total)}%</em> : null}</span></div>
          <div className="rp-li-track"><span style={{ width: `${(n / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

function Spark({ data }: { data: number[] }) {
  const W = 120, H = 28, max = Math.max(1, ...data);
  const pts = data.map((v, i) => `${(i / Math.max(1, data.length - 1)) * W},${H - 2 - (v / max) * (H - 4)}`).join(' ');
  return <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true"><polyline points={pts} fill="none" stroke="var(--blue)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}
