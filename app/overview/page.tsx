import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import TopBar from '@/components/TopBar';
import { ensureBodyShop, siteChanged, ROSTER, type BsSite } from '@/lib/bodyshop';

export const dynamic = 'force-dynamic';

// The studio's home: is everything live, what needs attention, what changed, and what's missing,
// across the dealership library and the body shop sites.

const TZ = 'America/Detroit';
const when = (d: string) => {
  const t = new Date(d), mins = Math.round((Date.now() - t.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)}h ago`;
  if (mins < 60 * 24 * 7) return `${Math.round(mins / 1440)}d ago`;
  return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ });
};
const SOURCE: Record<string, string> = {
  generated: 'generated', imported: 'imported', edited: 'edited', 'ai-edit': 'edited with Claude', restored: 'restored a version of',
};

type Todo = { key: string; href: string; title: string; sub: string; chip: string; tone: 'warn' | 'bad' | '' ; at: string };
type Act = { key: string; href: string; who: string; what: string; where: string; at: string; tag: string };

export default async function Overview() {
  const user = await requireUser();
  await ensureBodyShop();

  // --- dealership library -------------------------------------------------------------------
  const [lib] = await sql<{ total: number; live: number; stale: number; drafts: number; dealers: number }[]>`
    select count(*) filter (where status <> 'archived')::int as total,
      count(*) filter (where status <> 'archived' and live_version is not null and current_version = live_version)::int as live,
      count(*) filter (where status <> 'archived' and live_version is not null and current_version <> live_version)::int as stale,
      count(*) filter (where status <> 'archived' and live_version is null)::int as drafts,
      count(distinct dealership_id) filter (where status <> 'archived')::int as dealers
    from pages`;
  const libTodo = await sql<{ id: number; title: string; dealer: string | null; updated_at: string; stale: boolean }[]>`
    select p.id, p.title, d.name as dealer, p.updated_at, (p.live_version is not null) as stale
    from pages p left join dealerships d on d.id = p.dealership_id
    where p.status <> 'archived' and (p.live_version is null or p.current_version <> p.live_version)
    order by (p.live_version is not null) desc, p.updated_at desc limit 40`;

  // --- body shop sites -----------------------------------------------------------------------
  const sites = await sql<(BsSite & { pages: number; changed: number })[]>`
    select s.*, count(p.id)::int as pages,
      count(p.id) filter (where p.edits <> p.live_edits or p.meta <> p.live_meta or p.status = 'draft')::int as changed
    from bs_sites s left join bs_pages p on p.site_id = s.id group by s.id order by s.name`;
  const bsWaiting = sites.reduce((n, s) => n + s.changed + (siteChanged(s) ? 1 : 0), 0);
  const bsTodo = await sql<{ id: number; title: string; slug: string; site: string; updated_at: string; draft: boolean }[]>`
    select p.id, p.title, s.slug, s.name as site, p.updated_at, (p.status = 'draft') as draft
    from bs_pages p join bs_sites s on s.id = p.site_id
    where p.edits <> p.live_edits or p.meta <> p.live_meta or p.status = 'draft'
    order by p.updated_at desc limit 40`;
  const requests = await sql<{ id: number; user_name: string; note: string | null; created_at: string; title: string | null; slug: string; page_id: number | null; site: string }[]>`
    select r.id, r.user_name, r.note, r.created_at, p.title, s.slug, r.page_id, s.name as site from bs_requests r
    join bs_sites s on s.id = r.site_id left join bs_pages p on p.id = r.page_id where r.resolved_at is null order by r.created_at`;
  const [leads] = await sql<{ month: number; failed: number }[]>`
    select count(*) filter (where created_at >= date_trunc('month', now() at time zone ${TZ}) at time zone ${TZ})::int as month,
      count(*) filter (where status = 'failed')::int as failed
    from bs_leads where not test and status not in ('spam', 'imported')`;

  // --- needs attention -----------------------------------------------------------------------
  const todos: Todo[] = [
    ...requests.map((r): Todo => ({
      key: `rq${r.id}`, href: r.page_id ? `/body-shop/sites/${r.slug}/p/${r.page_id}` : `/body-shop/sites/${r.slug}/settings`,
      title: `${r.user_name} asked to publish ${r.title ? `“${r.title}”` : 'the whole site'}`,
      sub: `${r.site}${r.note ? ` · “${r.note}”` : ''}`, chip: 'Review', tone: 'warn', at: r.created_at,
    })),
    ...(leads.failed ? [{ key: 'leads', href: '/body-shop/leads', title: `${leads.failed} lead${leads.failed === 1 ? '' : 's'} failed to forward`, sub: 'Body shop leads · check routing', chip: 'Leads', tone: 'bad' as const, at: new Date().toISOString() }] : []),
    ...sites.filter((s) => s.publish_at).map((s): Todo => ({
      key: `sc${s.id}`, href: `/body-shop/sites/${s.slug}/settings`,
      title: `${s.name} is scheduled to publish ${new Date(s.publish_at!).toLocaleString('en-US', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' })}`,
      sub: `Body shop${s.publish_by ? ` · scheduled by ${s.publish_by}` : ''}`, chip: 'Scheduled', tone: '', at: s.publish_at!,
    })),
    ...libTodo.filter((p) => p.stale).map((p): Todo => ({
      key: `ls${p.id}`, href: `/p/${p.id}`, title: p.title, sub: `${p.dealer ?? 'No dealership'} · edited ${when(p.updated_at)}`,
      chip: 'Re-paste', tone: 'warn', at: p.updated_at,
    })),
    ...sites.filter((s) => siteChanged(s)).map((s): Todo => ({
      key: `ss${s.id}`, href: `/body-shop/sites/${s.slug}/settings`, title: `Site-wide changes on ${s.name}`,
      sub: 'Body shop · header, footer, shop info or announcement', chip: 'Publish', tone: 'warn', at: s.created_at,
    })),
    ...bsTodo.map((p): Todo => ({
      key: `bp${p.id}`, href: `/body-shop/sites/${p.slug}/p/${p.id}`, title: p.title, sub: `${p.site} · edited ${when(p.updated_at)}`,
      chip: p.draft ? 'New page' : 'Publish', tone: 'warn', at: p.updated_at,
    })),
    ...libTodo.filter((p) => !p.stale).map((p): Todo => ({
      key: `ld${p.id}`, href: `/p/${p.id}`, title: p.title, sub: `${p.dealer ?? 'No dealership'} · draft since ${when(p.updated_at)}`,
      chip: 'Draft', tone: '', at: p.updated_at,
    })),
  ];

  // --- recent activity -----------------------------------------------------------------------
  const [versions, liveMarks, publishes, uploads] = await Promise.all([
    sql<{ id: number; page_id: number; source: string; who: string | null; title: string; dealer: string | null; created_at: string }[]>`
      select v.id, v.page_id, v.source, u.name as who, p.title, d.name as dealer, v.created_at
      from page_versions v join pages p on p.id = v.page_id left join dealerships d on d.id = p.dealership_id
      left join users u on u.id = v.created_by order by v.created_at desc limit 15`,
    sql<{ id: number; page_id: number; version: number; user_name: string | null; title: string; dealer: string | null; created_at: string }[]>`
      select e.id, e.page_id, e.version, e.user_name, p.title, d.name as dealer, e.created_at
      from live_events e join pages p on p.id = e.page_id left join dealerships d on d.id = p.dealership_id
      order by e.created_at desc limit 15`,
    sql<{ id: number; user_name: string | null; title: string | null; page_id: number | null; slug: string; site: string; created_at: string }[]>`
      select b.id, b.user_name, p.title, b.page_id, s.slug, s.name as site, b.created_at
      from bs_publishes b join bs_sites s on s.id = b.site_id left join bs_pages p on p.id = b.page_id
      order by b.created_at desc limit 15`,
    sql<{ n: number; who: string | null; at: string; day: string }[]>`
      select count(*)::int as n, u.name as who, max(m.created_at) as at, date_trunc('day', m.created_at)::text as day
      from media m left join users u on u.id = m.uploaded_by
      where m.created_at > now() - interval '30 days' group by u.name, day order by at desc limit 10`,
  ]);
  const activity: Act[] = [
    ...versions.map((v): Act => ({ key: `v${v.id}`, href: `/p/${v.page_id}`, who: v.who ?? 'Someone', what: `${SOURCE[v.source] ?? 'edited'} “${v.title}”`, where: v.dealer ?? 'Dealership page', at: v.created_at, tag: 'Dealership' })),
    ...liveMarks.map((e): Act => ({ key: `e${e.id}`, href: `/p/${e.page_id}`, who: e.user_name ?? 'Someone', what: `marked “${e.title}” live (v${e.version})`, where: e.dealer ?? 'Dealership page', at: e.created_at, tag: 'Dealership' })),
    ...publishes.map((b): Act => ({ key: `b${b.id}`, href: b.page_id ? `/body-shop/sites/${b.slug}/p/${b.page_id}` : `/body-shop/sites/${b.slug}`, who: b.user_name ?? 'Someone', what: b.title ? `published “${b.title}”` : 'published the whole site', where: b.site, at: b.created_at, tag: 'Body shop' })),
    ...uploads.map((m, i): Act => ({ key: `m${i}`, href: '/media', who: m.who ?? 'Someone', what: `uploaded ${m.n} file${m.n === 1 ? '' : 's'}`, where: 'Media library', at: m.at, tag: 'Media' })),
  ].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 15);

  // --- coverage ------------------------------------------------------------------------------
  const templates = await sql<{ slug: string; name: string }[]>`
    select slug, name from templates where active and not is_custom order by sort, name`;
  const dealers = await sql<{ id: number; slug: string; name: string }[]>`select id, slug, name from dealerships order by lower(name)`;
  const cells = await sql<{ dealership_id: number; page_type: string; state: string }[]>`
    select dealership_id, page_type,
      case when bool_or(live_version is not null and current_version = live_version) then 'live'
           when bool_or(live_version is not null) then 'stale' else 'draft' end as state
    from pages where status <> 'archived' and dealership_id is not null group by dealership_id, page_type`;
  const cell = new Map(cells.map((c) => [`${c.dealership_id}:${c.page_type}`, c.state]));
  const inStudio = new Set(sites.map((s) => s.slug));

  const day = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: TZ });
  const shown = todos.slice(0, 12);
  // Real total (the lists above are capped for speed).
  const todoTotal = requests.length + (leads.failed ? 1 : 0) + sites.filter((s) => s.publish_at).length + lib.stale + lib.drafts + bsWaiting;

  return (
    <>
      <TopBar user={user} on="overview" />
      <main className="wrap">
        <div className="head">
          <div>
            <div className="eyebrow">{day}</div>
            <h1 className="bs-hero">Overview</h1>
            <p className="sub">Everything in Website Studio: what’s live, what needs attention and what changed, across dealership pages and body shop sites.</p>
          </div>
          <div className="row">
            <Link className="btn primary" href="/new">New dealership page</Link>
            <Link className="btn" href="/media">Upload media</Link>
            <Link className="btn" href="/body-shop/sites">Open a body shop site</Link>
          </div>
        </div>

        {/* 1. Health */}
        <div className="bs-stats">
          <div className={'bs-stat' + (lib.stale ? ' accent' : '')}>
            <div className="bs-stat-label">Re-paste needed</div>
            <div className="bs-stat-num">{lib.stale}</div>
            <Link href="/?status=stale" className="bs-stat-link">{lib.stale ? 'Show them →' : 'All dealer pages match →'}</Link>
          </div>
          <div className="bs-stat">
            <div className="bs-stat-label">Dealership pages live</div>
            <div className="bs-stat-num">{lib.live}<span> / {lib.total}</span></div>
            <Link href="/" className="bs-stat-link">{lib.drafts} draft{lib.drafts === 1 ? '' : 's'} · {lib.dealers} stores →</Link>
          </div>
          <div className="bs-stat">
            <div className="bs-stat-label">Body shop sites</div>
            <div className="bs-stat-num">{sites.length}<span> / {ROSTER.length}</span></div>
            <Link href="/body-shop/sites" className="bs-stat-link">{bsWaiting ? `${bsWaiting} waiting to publish →` : 'All published →'}</Link>
          </div>
          <div className="bs-stat">
            <div className="bs-stat-label">Body shop leads this month</div>
            <div className="bs-stat-num">{leads.month}</div>
            <Link href="/body-shop/leads" className="bs-stat-link">{leads.failed ? `${leads.failed} failed to forward →` : 'View leads →'}</Link>
          </div>
        </div>

        <div className="ov-cols">
          {/* 2. Needs attention */}
          <section>
            <div className="section-title">Needs attention {todoTotal > 0 && <span style={{ opacity: 0.6 }}>· {todoTotal}</span>}</div>
            <div className="card">
              {shown.map((t) => (
                <Link key={t.key} href={t.href} className="bs-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="bs-row-title ov-clip">{t.title}</div>
                    <div className="bs-row-sub">{t.sub}</div>
                  </div>
                  <span className={'chip' + (t.tone ? ` ${t.tone}` : '')}>{t.chip}</span>
                </Link>
              ))}
              {!todos.length && <div className="bs-row"><div className="bs-row-sub">Nothing waiting. Every dealer page matches its live site and every body shop change is published.</div></div>}
            </div>
            {todoTotal > shown.length && (
              <p className="sub" style={{ fontSize: 13, marginTop: 10 }}>
                {todoTotal - shown.length} more ·{' '}
                {lib.stale > 0 && <><Link href="/?status=stale">re-pastes</Link> · </>}
                {lib.drafts > 0 && <><Link href="/?status=draft">dealer drafts</Link> · </>}
                <Link href="/body-shop/sites">body shop sites</Link>
              </p>
            )}
          </section>

          {/* 3. Recent activity */}
          <section>
            <div className="section-title">Recent activity</div>
            <div className="card">
              {activity.map((a) => (
                <Link key={a.key} href={a.href} className="ov-act">
                  <span className="ov-act-who">{a.who.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span className="ov-act-line"><strong>{a.who}</strong> {a.what}</span>
                    <span className="bs-row-sub" style={{ display: 'block' }}>{a.where} · {when(a.at)}</span>
                  </span>
                  <span className="chip">{a.tag}</span>
                </Link>
              ))}
              {!activity.length && <div className="bs-row"><div className="bs-row-sub">No activity yet.</div></div>}
            </div>
          </section>
        </div>

        {/* 4. Coverage */}
        <div className="section-title" style={{ marginTop: 28 }}>Coverage</div>
        <p className="sub" style={{ fontSize: 13.5, margin: '-4px 0 12px' }}>
          Which standard pages each store has. <span className="ov-dot live" /> live <span className="ov-dot stale" /> needs re-paste <span className="ov-dot draft" /> draft <span className="ov-dot" /> none
        </p>
        <div className="card ov-cov-wrap">
          <table className="ov-cov">
            <thead>
              <tr>
                <th>Dealership</th>
                {templates.map((t) => <th key={t.slug}><span>{t.name}</span></th>)}
                <th>Live</th>
              </tr>
            </thead>
            <tbody>
              {dealers.map((d) => {
                const live = templates.filter((t) => cell.get(`${d.id}:${t.slug}`) === 'live').length;
                return (
                  <tr key={d.id}>
                    <td><Link href={`/d/${d.slug}`}>{d.name}</Link></td>
                    {templates.map((t) => {
                      const st = cell.get(`${d.id}:${t.slug}`);
                      return <td key={t.slug} title={`${t.name}: ${st ?? 'none'}`}><span className={'ov-dot' + (st ? ` ${st}` : '')} /></td>;
                    })}
                    <td className="ov-cov-n">{live}/{templates.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="section-title" style={{ marginTop: 22 }}>Body shop sites</div>
        <div className="ov-shops">
          {ROSTER.map((r) => (
            inStudio.has(r.slug)
              ? <Link key={r.slug} href={`/body-shop/sites/${r.slug}`} className="ov-shop on"><span className="ov-dot live" />{r.name}<span className="bs-row-sub">{r.city}</span></Link>
              : <div key={r.slug} className="ov-shop"><span className="ov-dot" />{r.name}<span className="bs-row-sub">{r.city} · not added yet</span></div>
          ))}
        </div>
      </main>
    </>
  );
}
