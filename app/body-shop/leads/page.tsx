import { requireUser } from '@/lib/auth';
import TopBar from '@/components/TopBar';
import { sql } from '@/lib/db';
import { ensureBodyShop } from '@/lib/bodyshop';
import { LEADS_URL, type Lead } from '@/lib/bodyshop-leads';
import LeadList from './LeadList';

export const dynamic = 'force-dynamic';

export default async function Leads({ searchParams }: { searchParams: Promise<{ tests?: string; view?: string; type?: string; sort?: string; q?: string }> }) {
  const user = await requireUser();
  await ensureBodyShop();
  const q = await searchParams;
  const showTests = q.tests === '1';
  const wp = q.view === 'wordpress';
  const type = q.type === 'estimate' || q.type === 'contact' ? q.type : 'all';
  const oldest = q.sort === 'oldest';
  const find = (q.q ?? '').trim().slice(0, 80);
  // Links keep the other choices: switching type keeps the sort, search and source, and so on.
  const href = (ch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const all = { tests: showTests ? '1' : undefined, view: wp ? 'wordpress' : undefined, type: type === 'all' ? undefined : type, sort: oldest ? 'oldest' : undefined, q: find || undefined, ...ch };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, v);
    const s = p.toString();
    return '/body-shop/leads' + (s ? '?' + s : '');
  };
  const rows = await sql<{ id: number; kind: string; test: boolean; status: string; response: string | null; attempts: number; created_at: string; payload: Lead; site: string }[]>`
    select l.id, l.kind, l.test, l.status, l.response, l.attempts, l.created_at, l.payload, s.name as site
    from bs_leads l join bs_sites s on s.id = l.site_id
    where (${showTests} or not l.test) and l.status <> 'spam' and (l.status = 'imported') = ${wp}
      and (${find} = '' or l.payload::text ilike ${'%' + find.replace(/[%_\\]/g, '') + '%'}
           or regexp_replace(l.payload->'customer'->>'phone', '[^0-9]', '', 'g') like ${'%' + (find.replace(/\D/g, '') || '~') + '%'})
    order by l.created_at desc limit ${wp ? 2000 : 500}`;
  const counts = { all: rows.length, estimate: rows.filter((r) => r.kind === 'estimate').length, contact: rows.filter((r) => r.kind === 'contact').length };
  const shown = rows.filter((r) => type === 'all' || r.kind === type);
  if (oldest) shown.reverse();
  const files = wp ? await sql<{ id: number; filename: string; form_title: string | null; rows: number; created_at: string; site: string }[]>`
    select e.id, e.filename, e.form_title, e.rows, e.created_at, s.name as site from bs_lead_exports e join bs_sites s on s.id = e.site_id order by e.created_at desc` : [];
  const failed = rows.filter((r) => r.status === 'failed').length;
  return (
    <>
      <TopBar user={user} on="bs-leads" />
      <main className="wrap">
        <div className="eyebrow">Body Shop Websites</div>
        <h1 className="title">Leads</h1>
        <p className="sub" style={{ maxWidth: 720 }}>
          Estimate requests and contact messages from the body shop sites. Each one is saved here and forwarded to{' '}
          <code>{LEADS_URL()}</code>. If forwarding fails it shows as failed; nothing is lost, and you can resend it.
        </p>
        <div className="row" style={{ margin: '14px 0' }}>
          <span className="bs-change-by">Source</span>
          <a className={'btn sm' + (!showTests && !wp ? ' dark' : '')} href={href({ tests: undefined, view: undefined })}>Real leads</a>
          <a className={'btn sm' + (showTests ? ' dark' : '')} href={href({ tests: '1', view: undefined })}>Include tests</a>
          <a className={'btn sm' + (wp ? ' dark' : '')} href={href({ tests: undefined, view: 'wordpress' })}>From WordPress</a>
          {failed > 0 && <span className="chip bad">{failed} failed to forward</span>}
        </div>
        <div className="row" style={{ margin: '0 0 14px', justifyContent: 'space-between' }}>
          <div className="row">
            <span className="bs-change-by">Type</span>
            {([['all', 'All'], ['estimate', 'Estimates'], ['contact', 'Contact']] as const).map(([k, label]) => (
              <a key={k} className={'btn sm' + (type === k ? ' dark' : '')} href={href({ type: k === 'all' ? undefined : k })}>{label} <span style={{ opacity: 0.65 }}>{counts[k]}</span></a>
            ))}
            <span className="bs-change-by" style={{ marginLeft: 8 }}>Sort</span>
            <a className={'btn sm' + (!oldest ? ' dark' : '')} href={href({ sort: undefined })}>Newest first</a>
            <a className={'btn sm' + (oldest ? ' dark' : '')} href={href({ sort: 'oldest' })}>Oldest first</a>
          </div>
          <form method="get" action="/body-shop/leads" className="row" style={{ gap: 6 }}>
            {showTests && <input type="hidden" name="tests" value="1" />}
            {wp && <input type="hidden" name="view" value="wordpress" />}
            {type !== 'all' && <input type="hidden" name="type" value={type} />}
            {oldest && <input type="hidden" name="sort" value="oldest" />}
            <input className="input" name="q" defaultValue={find} placeholder="Search name, phone, email, vehicle…" style={{ width: 260, height: 32 }} />
            {find && <a className="btn sm" href={href({ q: undefined })}>Clear</a>}
          </form>
        </div>
        {wp && (
          <div className="card card-pad" style={{ marginBottom: 14 }}>
            <p className="sub" style={{ margin: '0 0 8px' }}>
              Entries brought over from the old WordPress sites (Gravity Forms), with their original dates. They were never forwarded and won’t be.
              {' '}{counts.all} {counts.all === 1 ? 'entry' : 'entries'}{find ? ' match your search' : ''}.
            </p>
            {files.length > 0 && <div className="bs-change-by" style={{ marginBottom: 4 }}>Original export files:</div>}
            {files.map((f) => (
              <div key={f.id}><a href={`/api/body-shop/leads/export/${f.id}`}>{f.filename}</a> <span className="bs-change-by">· {f.site} · {f.form_title} · {f.rows} rows</span></div>
            ))}
          </div>
        )}
        <LeadList rows={JSON.parse(JSON.stringify(shown))} />
      </main>
    </>
  );
}
