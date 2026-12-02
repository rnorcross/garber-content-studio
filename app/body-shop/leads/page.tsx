import { requireUser } from '@/lib/auth';
import TopBar from '@/components/TopBar';
import { sql } from '@/lib/db';
import { ensureBodyShop } from '@/lib/bodyshop';
import { LEADS_URL, type Lead } from '@/lib/bodyshop-leads';
import LeadList from './LeadList';

export const dynamic = 'force-dynamic';

export default async function Leads({ searchParams }: { searchParams: Promise<{ tests?: string }> }) {
  const user = await requireUser();
  await ensureBodyShop();
  const showTests = (await searchParams).tests === '1';
  const rows = await sql<{ id: number; kind: string; test: boolean; status: string; response: string | null; attempts: number; created_at: string; payload: Lead; site: string }[]>`
    select l.id, l.kind, l.test, l.status, l.response, l.attempts, l.created_at, l.payload, s.name as site
    from bs_leads l join bs_sites s on s.id = l.site_id
    where (${showTests} or not l.test) and l.status <> 'spam'
    order by l.created_at desc limit 200`;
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
          <a className={'btn sm' + (showTests ? '' : ' dark')} href="/body-shop/leads">Real leads</a>
          <a className={'btn sm' + (showTests ? ' dark' : '')} href="/body-shop/leads?tests=1">Include tests</a>
          {failed > 0 && <span className="chip bad">{failed} failed to forward</span>}
        </div>
        <LeadList rows={JSON.parse(JSON.stringify(rows))} />
      </main>
    </>
  );
}
