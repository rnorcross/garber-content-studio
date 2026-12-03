import { requireUser } from '@/lib/auth';
import TopBar from '@/components/TopBar';
import { sql } from '@/lib/db';
import { ensureBodyShop } from '@/lib/bodyshop';
import { LEADS_URL, type Lead } from '@/lib/bodyshop-leads';
import LeadList from './LeadList';

export const dynamic = 'force-dynamic';

export default async function Leads({ searchParams }: { searchParams: Promise<{ tests?: string; view?: string }> }) {
  const user = await requireUser();
  await ensureBodyShop();
  const q = await searchParams;
  const showTests = q.tests === '1';
  const wp = q.view === 'wordpress';
  const rows = await sql<{ id: number; kind: string; test: boolean; status: string; response: string | null; attempts: number; created_at: string; payload: Lead; site: string }[]>`
    select l.id, l.kind, l.test, l.status, l.response, l.attempts, l.created_at, l.payload, s.name as site
    from bs_leads l join bs_sites s on s.id = l.site_id
    where (${showTests} or not l.test) and l.status <> 'spam' and (l.status = 'imported') = ${wp}
    order by l.created_at desc limit ${wp ? 1000 : 200}`;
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
          <a className={'btn sm' + (!showTests && !wp ? ' dark' : '')} href="/body-shop/leads">Real leads</a>
          <a className={'btn sm' + (showTests ? ' dark' : '')} href="/body-shop/leads?tests=1">Include tests</a>
          <a className={'btn sm' + (wp ? ' dark' : '')} href="/body-shop/leads?view=wordpress">From WordPress</a>
          {failed > 0 && <span className="chip bad">{failed} failed to forward</span>}
        </div>
        {wp && (
          <div className="card card-pad" style={{ marginBottom: 14 }}>
            <p className="sub" style={{ margin: '0 0 8px' }}>
              Entries brought over from the old WordPress sites (Gravity Forms), with their original dates. They were never forwarded and won’t be.
              {' '}{rows.length} {rows.length === 1 ? 'entry' : 'entries'}.
            </p>
            {files.length > 0 && <div className="bs-change-by" style={{ marginBottom: 4 }}>Original export files:</div>}
            {files.map((f) => (
              <div key={f.id}><a href={`/api/body-shop/leads/export/${f.id}`}>{f.filename}</a> <span className="bs-change-by">· {f.site} · {f.form_title} · {f.rows} rows</span></div>
            ))}
          </div>
        )}
        <LeadList rows={JSON.parse(JSON.stringify(rows))} />
      </main>
    </>
  );
}
