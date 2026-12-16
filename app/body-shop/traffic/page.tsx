import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import TopBar from '@/components/TopBar';
import { ensureBodyShop } from '@/lib/bodyshop';
import { shortName } from '@/lib/bs-names';
import { ensureTraffic, googleReady } from '@/lib/google';
import { buildReport, periodFor, todayET, type Shop } from '@/lib/traffic';
import TrafficFilters from './TrafficFilters';
import RefreshButton from './RefreshButton';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ml = (k: string, long = false) => { const [y, m] = k.split('-').map(Number); return long ? `${MON[m - 1]} ${y}` : `${MON[m - 1]} '${String(y).slice(2)}`; };
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const short = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}K` : fmt(n));
const change = (a: number, b: number) => (b ? (a - b) / b : a ? 1 : 0);
const pctTxt = (x: number) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`;

type Q = { period?: string; compare?: string; site?: string };

export default async function Traffic({ searchParams }: { searchParams: Promise<Q> }) {
  const user = await requireUser();
  await ensureBodyShop();
  await ensureTraffic();
  const q = await searchParams;
  const compare = q.compare === 'prev' ? 'prev' : 'yoy';
  const all = await sql<Shop[]>`select id, slug, name, ga4_property, gsc_site from bs_sites`;
  all.sort((a, b) => shortName(a).localeCompare(shortName(b)));
  const site = all.some((s) => s.slug === q.site) ? q.site! : '';
  const shops = site ? all.filter((s) => s.slug === site) : all;
  const p = periodFor(q.period ?? '28d', compare);
  const connected = all.filter((s) => s.ga4_property || s.gsc_site).length;
  const ready = googleReady();

  // Period picker: ranges, then each of the last 16 months.
  const [ty, tm] = todayET().split('-').map(Number);
  const monthOpts = Array.from({ length: 16 }, (_, i) => { const d = new Date(Date.UTC(ty, tm - 1 - i, 1)); const k = d.toISOString().slice(0, 7); return { value: k, label: ml(k, true) }; });
  const filters = <TrafficFilters period={p.key} compare={compare} site={site} months={monthOpts} sites={all.map((s) => ({ value: s.slug, label: shortName(s) }))} />;

  const head = (
    <div className="head">
      <div>
        <div className="eyebrow">Body Shop Websites</div>
        <h1 className="title">Traffic</h1>
      </div>
      <div className="row">
        {user.role === 'admin' && <Link className="btn" href="/body-shop/traffic/setup">Connections</Link>}
        {ready && connected > 0 && <RefreshButton />}
      </div>
    </div>
  );

  if (!ready || !connected) {
    return (
      <>
        <TopBar user={user} on="bs-traffic" />
        <main className="wrap">
          {head}
          <div className="card card-pad stack" style={{ maxWidth: 720 }}>
            <div className="bs-card-title" style={{ marginTop: 0 }}>{ready ? 'Pick each shop’s Analytics and Search Console' : 'Connect Google Analytics and Search Console'}</div>
            <p className="sub">
              This page reads each shop’s GA4 and Search Console data and puts it next to the studio’s leads, so you can see whether traffic,
              search visibility and leads are growing. {ready ? 'The Google login is set up; now choose which property belongs to each shop.' : 'It needs a one-time Google login first.'}
            </p>
            {user.role === 'admin'
              ? <div><Link className="btn primary" href="/body-shop/traffic/setup">{ready ? 'Choose properties' : 'Set it up'}</Link></div>
              : <p className="sub" style={{ fontSize: 13 }}>Ask an admin to connect it.</p>}
          </div>
        </main>
      </>
    );
  }

  const R = await buildReport(shops, p);
  const ga = R.ga, sc = R.sc;
  const ctr = (s: typeof sc.cur) => (s.impressions ? s.clicks / s.impressions : 0);
  const pos = (s: typeof sc.cur) => (s.impressions ? s.posWeighted / s.impressions : 0);
  const engage = (t: typeof ga.cur) => (t.sessions ? t.engaged / t.sessions : 0);
  const lpv = (l: number, s: number) => (s ? (l / s) * 100 : 0);
  const nbCur = sc.cur.clicks - sc.brandCur, nbCmp = sc.cmp.clicks - sc.brandCmp;

  // ---- Are we growing? --------------------------------------------------------------------
  const sig: { label: string; v: number }[] = [];
  if (R.anyGa && ga.cmp.sessions) sig.push({ label: 'visits', v: change(ga.cur.sessions, ga.cmp.sessions) });
  if (R.anyGa && R.organic.cmp) sig.push({ label: 'organic search visits', v: change(R.organic.cur, R.organic.cmp) });
  if (R.anySc && nbCmp) sig.push({ label: 'non-brand search clicks', v: change(nbCur, nbCmp) });
  if (R.leads.cmp) sig.push({ label: 'leads', v: change(R.leads.cur, R.leads.cmp) });
  const up = sig.filter((s) => s.v > 0.05).length, down = sig.filter((s) => s.v < -0.05).length;
  const verdict = !sig.length ? null : up && !down ? 'Growing' : down && !up ? 'Declining' : up > down ? 'Mostly growing' : down > up ? 'Mostly declining' : 'Holding steady';
  const tone = !verdict ? '' : verdict.includes('Growing') || verdict === 'Mostly growing' ? 'up' : verdict.includes('eclining') ? 'down' : 'flat';

  // ---- Highlights -------------------------------------------------------------------------
  const hl: { t: string; tone: 'up' | 'down' | 'flat' }[] = [];
  const say = (v: number, good: string) => ({ tone: (v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat') as 'up' | 'down' | 'flat', t: good });
  for (const s of sig) hl.push(say(s.v, `${s.label[0].toUpperCase()}${s.label.slice(1)} ${s.v >= 0 ? 'up' : 'down'} ${pctTxt(s.v).replace(/^[+-]/, '')} ${p.cmpLabel} (${fmt(s.label === 'visits' ? ga.cur.sessions : s.label === 'leads' ? R.leads.cur : s.label === 'organic search visits' ? R.organic.cur : nbCur)}).`));
  if (R.anySc && pos(sc.cmp)) {
    const d = pos(sc.cmp) - pos(sc.cur);
    if (Math.abs(d) >= 0.3) hl.push({ tone: d > 0 ? 'up' : 'down', t: `Average Google position ${d > 0 ? 'improved' : 'slipped'} from ${pos(sc.cmp).toFixed(1)} to ${pos(sc.cur).toFixed(1)}.` });
  }
  const riser = R.queries.rising[0], faller = R.queries.falling[0];
  if (riser) hl.push({ tone: 'up', t: `Biggest gain in search: “${riser.key}” (+${fmt(riser.cur - riser.cmp)} clicks).` });
  if (faller) hl.push({ tone: 'down', t: `Biggest drop in search: “${faller.key}” (−${fmt(faller.cmp - faller.cur)} clicks).` });
  if (R.anyGa && ga.cur.sessions && ga.cmp.sessions) {
    const a = lpv(R.leads.cur, ga.cur.sessions), b = lpv(R.leads.cmp, ga.cmp.sessions);
    if (b && Math.abs(a - b) >= 0.1) hl.push({ tone: a > b ? 'up' : 'down', t: `Leads per 100 visits ${a > b ? 'rose' : 'fell'} from ${b.toFixed(1)} to ${a.toFixed(1)}.` });
  }
  const missing = all.filter((s) => !s.ga4_property || !s.gsc_site);

  // ---- Monthly series ---------------------------------------------------------------------
  const last13 = R.monthly.slice(-13);
  const yoy = last13.map((m, i) => ({ m: m.m, cur: m.sessions, prev: R.monthly[R.monthly.length - 13 + i - 12]?.sessions ?? 0, organic: m.organic }));
  const clicks16 = R.monthly.slice(-16).map((m) => ({ m: m.m, v: m.clicks, i: m.impressions }));
  const conv = last13.map((m) => ({ m: m.m, v: m.sessions ? (m.leads / m.sessions) * 100 : 0 }));
  const partial = p.cur.end.slice(0, 7) === todayET().slice(0, 7);
  const range = (r: { start: string; end: string }) => `${new Date(r.start + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} – ${new Date(r.end + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`;

  return (
    <>
      <TopBar user={user} on="bs-traffic" />
      <main className="wrap">
        {head}
        {filters}
        <p className="sub" style={{ fontSize: 12.5, margin: '-8px 0 16px' }}>
          {range(p.cur)} {p.cmpLabel} ({range(p.cmp)}). Search Console runs ~3 days behind, so its numbers end {new Date(p.gscCur.end + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}.
        </p>

        {R.errors.length > 0 && (
          <div className="notice" style={{ marginBottom: 14 }}>
            <strong>Some data couldn’t be read.</strong> {R.errors.join(' · ')}
          </div>
        )}

        {verdict && (
          <div className={`card tr-verdict ${tone}`}>
            <div>
              <div className="rp-kpi-label">Are we growing? · {p.label} {p.cmpLabel}</div>
              <div className="tr-verdict-word">{verdict}</div>
            </div>
            <ul className="tr-hl">
              {hl.slice(0, 7).map((h) => <li key={h.t} className={h.tone}><span>{h.tone === 'up' ? '▲' : h.tone === 'down' ? '▼' : '●'}</span>{h.t}</li>)}
            </ul>
          </div>
        )}

        {R.anyGa && (
          <>
            <div className="tr-section">Website visits <span>Google Analytics</span></div>
            <div className="rp-kpis tr-kpis">
              <Kpi label="Sessions" v={ga.cur.sessions} was={ga.cmp.sessions} vs={p.cmpLabel} tone="ink" />
              <Kpi label="Users" v={ga.cur.users} was={ga.cmp.users} vs={p.cmpLabel} tone="blue" />
              <Kpi label="New users" v={ga.cur.newUsers} was={ga.cmp.newUsers} vs={p.cmpLabel} tone="purple" />
              <Kpi label="Engagement rate" v={engage(ga.cur)} was={engage(ga.cmp)} vs={p.cmpLabel} tone="ok" pct />
              <Kpi label="Organic search visits" v={R.organic.cur} was={R.organic.cmp} vs={p.cmpLabel} tone="ok" />
            </div>
          </>
        )}
        {R.anySc && (
          <>
            <div className="tr-section">Google search <span>Search Console</span></div>
            <div className="rp-kpis tr-kpis">
              <Kpi label="Clicks from Google" v={sc.cur.clicks} was={sc.cmp.clicks} vs={p.cmpLabel} tone="blue" />
              <Kpi label="Non-brand clicks" v={nbCur} was={nbCmp} vs={p.cmpLabel} tone="ok" note="searches not naming Garber or the shop" />
              <Kpi label="Impressions" v={sc.cur.impressions} was={sc.cmp.impressions} vs={p.cmpLabel} tone="purple" />
              <Kpi label="Click-through rate" v={ctr(sc.cur)} was={ctr(sc.cmp)} vs={p.cmpLabel} tone="warn" pct />
              <Kpi label="Average position" v={pos(sc.cur)} was={pos(sc.cmp)} vs={p.cmpLabel} tone="ink" dec lowerIsBetter />
            </div>
          </>
        )}
        <div className="tr-section">Turning visits into leads <span>Studio leads</span></div>
        <div className="rp-kpis tr-kpis">
          <Kpi label="Leads" v={R.leads.cur} was={R.leads.cmp} vs={p.cmpLabel} tone="blue" note={<Link href="/body-shop/leads/reports">Lead reports →</Link>} />
          {R.anyGa && <Kpi label="Leads per 100 visits" v={lpv(R.leads.cur, ga.cur.sessions)} was={lpv(R.leads.cmp, ga.cmp.sessions)} vs={p.cmpLabel} tone="ok" dec />}
          {R.anyGa && <Kpi label="GA4 key events" v={ga.cur.keyEvents} was={ga.cmp.keyEvents} vs={p.cmpLabel} tone="purple" note="calls, form sends and other conversions set in GA4" />}
        </div>

        {R.anyGa && (
          <div className="card card-pad rp-card">
            <div className="rp-card-head">
              <h3>Sessions by month, this year vs last</h3>
              <div className="rp-legend"><span><i style={{ background: 'var(--blue)' }} />Sessions</span><span><i style={{ background: '#a9b2f0' }} />Same month last year</span><span><i style={{ background: 'var(--ok)' }} />Organic search</span></div>
            </div>
            <YoyChart data={yoy} partial={partial} />
          </div>
        )}
        <div className="tr-two">
          {R.anySc && (
            <div className="card card-pad rp-card">
              <div className="rp-card-head"><h3>Google search clicks by month</h3><span className="rp-note">last 16 months</span></div>
              <BarChart data={clicks16.map((c) => ({ label: ml(c.m), v: c.v, tip: `${ml(c.m, true)}: ${fmt(c.v)} clicks, ${fmt(c.i)} impressions` }))} color="var(--blue)" />
            </div>
          )}
          {R.anyGa && (
            <div className="card card-pad rp-card">
              <div className="rp-card-head"><h3>Leads per 100 visits by month</h3></div>
              <BarChart data={conv.map((c) => ({ label: ml(c.m), v: c.v, tip: `${ml(c.m, true)}: ${c.v.toFixed(2)}` }))} color="var(--ok)" decimals />
            </div>
          )}
        </div>

        {!site && R.perShop.length > 1 && (
          <div className="card rp-card" style={{ padding: 0 }}>
            <div className="rp-card-head" style={{ padding: '18px 20px 6px' }}><h3>By shop · {p.label}</h3></div>
            <table className="rp-table">
              <thead><tr><th>Shop</th><th>Sessions</th><th>{p.cmpLabel}</th><th>Google clicks</th><th>{p.cmpLabel}</th><th>Avg position</th><th>Leads</th><th>Per 100 visits</th></tr></thead>
              <tbody>
                {R.perShop.map((s) => (
                  <tr key={s.slug}>
                    <td><Link href={`/body-shop/traffic?period=${p.key}&compare=${compare}&site=${s.slug}`}>{shortName(s)}</Link></td>
                    <td className="num strong">{s.ga ? fmt(s.cur.sessions) : <span className="muted">—</span>}</td>
                    <td className="num">{s.ga ? <Pct a={s.cur.sessions} b={s.cmp.sessions} /> : ''}</td>
                    <td className="num strong">{s.sc ? fmt(s.scCur.clicks) : <span className="muted">—</span>}</td>
                    <td className="num">{s.sc ? <Pct a={s.scCur.clicks} b={s.scCmp.clicks} /> : ''}</td>
                    <td className="num">{s.sc && s.scCur.impressions ? (s.scCur.posWeighted / s.scCur.impressions).toFixed(1) : ''}</td>
                    <td className="num">{fmt(s.leadsCur)}</td>
                    <td className="num">{s.ga && s.cur.sessions ? lpv(s.leadsCur, s.cur.sessions).toFixed(1) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="tr-two">
          {R.anyGa && (
            <div className="card rp-card" style={{ padding: 0 }}>
              <div className="rp-card-head" style={{ padding: '18px 20px 6px' }}><h3>Where visits come from</h3></div>
              <table className="rp-table">
                <thead><tr><th>Channel</th><th>Sessions</th><th>{p.cmpLabel}</th><th>Share</th></tr></thead>
                <tbody>
                  {R.channels.slice(0, 9).map((c) => (
                    <tr key={c.key}><td>{c.key}</td><td className="num strong">{fmt(c.cur)}</td><td className="num"><Pct a={c.cur} b={c.cmp} /></td><td className="num muted">{ga.cur.sessions ? Math.round((c.cur / ga.cur.sessions) * 100) : 0}%</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {R.anySc && (
            <div className="card card-pad rp-card">
              <div className="rp-card-head"><h3>Brand vs non-brand search</h3></div>
              <Split items={[{ label: 'Searching for Garber or the shop by name', cur: sc.brandCur, cmp: sc.brandCmp }, { label: 'Finding you through other searches', cur: nbCur, cmp: nbCmp }]} vs={p.cmpLabel} />
              <p className="sub" style={{ fontSize: 12.5, marginTop: 10 }}>Non-brand growth is the clearest sign SEO is working: these are people who didn’t already know the shop.</p>
              {R.devices.length > 0 && (
                <>
                  <div className="rp-card-head" style={{ marginTop: 18 }}><h3>Devices</h3><span className="rp-note">sessions</span></div>
                  <Split items={R.devices.slice(0, 3).map((d) => ({ label: d.key[0].toUpperCase() + d.key.slice(1), cur: d.cur, cmp: -1 }))} vs="" />
                </>
              )}
            </div>
          )}
        </div>

        {R.anySc && (
          <>
            <div className="card rp-card" style={{ padding: 0 }}>
              <div className="rp-card-head" style={{ padding: '18px 20px 6px' }}><h3>Top Google searches</h3><span className="rp-note">{fmt(R.queries.count)} searches brought clicks</span></div>
              <table className="rp-table">
                <thead><tr><th>Search</th><th>Clicks</th><th>{p.cmpLabel}</th><th>Impressions</th><th>Position</th><th>Was</th></tr></thead>
                <tbody>
                  {R.queries.top.map((qq) => (
                    <tr key={qq.key}>
                      <td>{qq.key}{qq.brand && <span className="chip" style={{ marginLeft: 8 }}>brand</span>}</td>
                      <td className="num strong">{fmt(qq.cur)}</td>
                      <td className="num"><Pct a={qq.cur} b={qq.cmp} /></td>
                      <td className="num">{short(qq.cur2)}</td>
                      <td className="num">{qq.posCur ? qq.posCur.toFixed(1) : '—'}</td>
                      <td className="num muted">{qq.posCmp ? qq.posCmp.toFixed(1) : 'new'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="tr-two">
              <Movers title="Gaining the most clicks" rows={R.queries.rising.map((x) => ({ k: x.key, d: x.cur - x.cmp, cur: x.cur }))} up />
              <Movers title="Losing the most clicks" rows={R.queries.falling.map((x) => ({ k: x.key, d: x.cur - x.cmp, cur: x.cur }))} />
            </div>
          </>
        )}

        {R.anyGa && R.pages.length > 0 && (
          <div className="card rp-card" style={{ padding: 0 }}>
            <div className="rp-card-head" style={{ padding: '18px 20px 6px' }}><h3>Top landing pages</h3><span className="rp-note">where visits start</span></div>
            <table className="rp-table">
              <thead><tr><th>Page</th><th>Sessions</th><th>{p.cmpLabel}</th><th>Key events</th><th>Rate</th></tr></thead>
              <tbody>
                {R.pages.slice(0, 12).map((pg) => {
                  const [shop, path] = pg.key.includes('|') ? pg.key.split('|') : ['', pg.key];
                  const s = all.find((x) => x.slug === shop);
                  return (
                    <tr key={pg.key}>
                      <td>{s && <span className="chip" style={{ marginRight: 8 }}>{shortName(s)}</span>}<span className="tr-path">{path}</span></td>
                      <td className="num strong">{fmt(pg.cur)}</td>
                      <td className="num">{pg.cmp ? <Pct a={pg.cur} b={pg.cmp} /> : <span className="muted">new</span>}</td>
                      <td className="num">{fmt(pg.cur2)}</td>
                      <td className="num muted">{pg.cur ? ((pg.cur2 / pg.cur) * 100).toFixed(1) : '0'}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <p className="sub" style={{ fontSize: 12.5, marginTop: 14 }}>
          From each shop’s GA4 property and Search Console, refreshed from Google at most once an hour; use Refresh for the latest.
          Leads are the studio’s own (WordPress imports included; tests and spam left out).
          {missing.length > 0 && <> Not fully connected: {missing.map((s) => shortName(s)).join(', ')}{user.role === 'admin' && <> · <Link href="/body-shop/traffic/setup">connect</Link></>}.</>}
        </p>
      </main>
    </>
  );
}

// ---------------------------------------------------------------------------------- pieces

function Pct({ a, b, invert }: { a: number; b: number; invert?: boolean }) {
  if (!b) return <span className="rp-delta">{a ? 'new' : '—'}</span>;
  const c = change(a, b);
  if (Math.abs(c) < 0.005) return <span className="rp-delta">0%</span>;
  const good = invert ? c < 0 : c > 0;
  return <span className={'rp-delta ' + (good ? 'up' : 'down')}>{c > 0 ? '▲' : '▼'} {pctTxt(c)}</span>;
}

function Kpi({ label, v, was, vs, tone, note, pct, dec, lowerIsBetter }: { label: string; v: number; was: number; vs: string; tone: string; note?: React.ReactNode; pct?: boolean; dec?: boolean; lowerIsBetter?: boolean }) {
  const show = (x: number) => (pct ? `${(x * 100).toFixed(1)}%` : dec ? x.toFixed(x < 10 ? 2 : 1) : short(x));
  let delta: React.ReactNode = null;
  if (was) {
    if (pct || dec) {
      const d = v - was, good = lowerIsBetter ? d < 0 : d > 0;
      const txt = pct ? `${d > 0 ? '+' : ''}${(d * 100).toFixed(1)} pts` : `${d > 0 ? '+' : ''}${d.toFixed(dec && Math.abs(d) < 10 ? 2 : 1)}`;
      delta = Math.abs(d) < 0.0005 ? <span className="rp-delta">no change</span> : <span className={'rp-delta ' + (good ? 'up' : 'down')}>{d > 0 ? '▲' : '▼'} {txt}</span>;
    } else delta = <Pct a={v} b={was} invert={lowerIsBetter} />;
  }
  return (
    <div className="card rp-kpi">
      <div className="rp-kpi-label">{label}</div>
      <div className={`rp-kpi-num t-${tone}`}>{show(v)}</div>
      <div className="rp-kpi-foot">{delta}{was ? <span>{vs} ({show(was)})</span> : <span className="muted">no comparison data</span>}</div>
      {note && <div className="rp-kpi-foot" style={{ marginTop: 2 }}><span>{note}</span></div>}
    </div>
  );
}

function nice(max: number) {
  if (max <= 5) return Math.max(1, Math.ceil(max));
  const p = Math.pow(10, Math.floor(Math.log10(max))), f = max / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function YoyChart({ data, partial }: { data: { m: string; cur: number; prev: number; organic: number }[]; partial: boolean }) {
  const W = 1000, H = 260, L = 50, R = 10, T = 14, B = 34;
  const max = nice(Math.max(1, ...data.flatMap((d) => [d.cur, d.prev])));
  const bw = (W - L - R) / data.length, y = (v: number) => T + (H - T - B) * (1 - v / max);
  const cx = (i: number) => L + i * bw + bw / 2;
  const line = (k: 'prev' | 'organic') => data.map((d, i) => `${i ? 'L' : 'M'}${cx(i)},${y(d[k])}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="rp-svg" role="img" aria-label="Sessions by month compared with last year">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(max * t)} y2={y(max * t)} className="rp-grid-line" /><text x={L - 8} y={y(max * t) + 4} className="rp-axis" textAnchor="end">{short(max * t)}</text></g>)}
      {data.map((d, i) => {
        const last = i === data.length - 1 && partial;
        return (
          <g key={d.m}>
            <title>{`${ml(d.m, true)}: ${fmt(d.cur)} sessions (${fmt(d.prev)} a year earlier, ${fmt(d.organic)} organic)${last ? ' · month in progress' : ''}`}</title>
            <rect x={L + i * bw + bw * 0.2} y={y(d.cur)} width={bw * 0.6} height={Math.max(0, y(0) - y(d.cur))} rx={3} fill="var(--blue)" opacity={last ? 0.45 : 1} />
            <text x={cx(i)} y={H - 12} textAnchor="middle" className="rp-axis">{ml(d.m)}</text>
          </g>
        );
      })}
      <path d={line('prev')} fill="none" stroke="#a9b2f0" strokeWidth="3" strokeLinejoin="round" />
      {data.map((d, i) => <circle key={i} cx={cx(i)} cy={y(d.prev)} r="3.5" fill="#a9b2f0" />)}
      <path d={line('organic')} fill="none" stroke="var(--ok)" strokeWidth="2.5" strokeDasharray="5 4" strokeLinejoin="round" />
    </svg>
  );
}

function BarChart({ data, color, decimals }: { data: { label: string; v: number; tip: string }[]; color: string; decimals?: boolean }) {
  const W = 600, H = 220, L = 40, R = 6, T = 12, B = 30;
  const max = decimals ? Math.max(0.5, Math.ceil(Math.max(...data.map((d) => d.v)) * 2) / 2) : nice(Math.max(1, ...data.map((d) => d.v)));
  const bw = (W - L - R) / data.length, y = (v: number) => T + (H - T - B) * (1 - v / max);
  const every = Math.ceil(data.length / 8);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="rp-svg" role="img">
      {[0, 0.5, 1].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(max * t)} y2={y(max * t)} className="rp-grid-line" /><text x={L - 6} y={y(max * t) + 4} className="rp-axis" textAnchor="end">{decimals ? (max * t).toFixed(1) : short(max * t)}</text></g>)}
      {data.map((d, i) => (
        <g key={i}>
          <title>{d.tip}</title>
          <rect x={L + i * bw + bw * 0.18} y={y(d.v)} width={bw * 0.64} height={Math.max(0, y(0) - y(d.v))} rx={2.5} fill={color} />
          {i % every === 0 && <text x={L + i * bw + bw / 2} y={H - 10} textAnchor="middle" className="rp-axis">{d.label}</text>}
        </g>
      ))}
    </svg>
  );
}

function Split({ items, vs }: { items: { label: string; cur: number; cmp: number }[]; vs: string }) {
  const total = Math.max(1, items.reduce((n, x) => n + x.cur, 0));
  return (
    <div className="rp-list">
      {items.map((x) => (
        <div key={x.label} className="rp-li">
          <div className="rp-li-top"><span>{x.label}</span><span className="num">{fmt(x.cur)}<em> · {Math.round((x.cur / total) * 100)}%</em>{x.cmp >= 0 && <> <Pct a={x.cur} b={x.cmp} /></>}</span></div>
          <div className="rp-li-track"><span style={{ width: `${(x.cur / total) * 100}%` }} /></div>
        </div>
      ))}
      {vs && <span className="sub" style={{ fontSize: 12 }}>Change {vs}.</span>}
    </div>
  );
}

function Movers({ title, rows, up }: { title: string; rows: { k: string; d: number; cur: number }[]; up?: boolean }) {
  return (
    <div className="card card-pad rp-card">
      <div className="rp-card-head"><h3>{title}</h3><span className="rp-note">searches</span></div>
      {!rows.length ? <p className="sub" style={{ fontSize: 13 }}>None in this period.</p> : (
        <div className="tr-movers">
          {rows.map((r) => (
            <div key={r.k}><span>{r.k}</span><span className={'rp-delta ' + (up ? 'up' : 'down')}>{up ? '+' : '−'}{fmt(Math.abs(r.d))}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}
