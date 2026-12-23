import { requireUser } from '@/lib/auth';
import TopBar from '@/components/TopBar';
import { sql } from '@/lib/db';
import { ensureBodyShop } from '@/lib/bodyshop';
import { LEADS_URL, type Lead } from '@/lib/bodyshop-leads';
import LeadFilters from './LeadFilters';
import LeadList from './LeadList';
import LeadImport from './LeadImport';

export const dynamic = 'force-dynamic';

type Q = { q?: string; site?: string; type?: string; source?: string; from?: string; to?: string; sort?: string; view?: string; tests?: string };
const LIMIT = 500;
const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

export default async function Leads({ searchParams }: { searchParams: Promise<Q> }) {
  const user = await requireUser();
  await ensureBodyShop();
  const q = await searchParams;
  // Older links used ?view=wordpress / ?tests=1; they still work.
  const source = q.source === 'wordpress' || q.view === 'wordpress' ? 'wordpress' : q.source === 'tests' || q.tests === '1' ? 'tests' : q.source === 'spam' ? 'spam' : 'live';
  const type = q.type === 'estimate' || q.type === 'contact' ? q.type : '';
  const site = (q.site ?? '').slice(0, 60);
  const from = day(q.from), to = day(q.to);
  const oldest = q.sort === 'oldest';
  const find = (q.q ?? '').trim().slice(0, 80);
  const wp = source === 'wordpress';
  const spamView = source === 'spam';

  const sites = await sql<{ slug: string; name: string }[]>`select slug, name from bs_sites order by name`;
  const rows = await sql<{ id: number; kind: string; test: boolean; status: string; response: string | null; attempts: number; created_at: string; payload: Lead; site: string; slug: string; spam_reason: string | null; spam_by: string | null }[]>`
    select l.id, l.kind, l.test, l.status, l.response, l.attempts, l.created_at, l.payload, s.name as site, s.slug, l.spam_reason, l.spam_by
    from bs_leads l join bs_sites s on s.id = l.site_id
    where ${spamView ? sql`(l.status = 'spam' or l.spam_reason is not null)` : sql`l.status <> 'spam' and l.spam_reason is null and (l.status = 'imported') = ${wp} and (${source === 'tests'} or not l.test)`}
      and (${type} = '' or l.kind = ${type})
      and (${site} = '' or s.slug = ${site})
      and (${from} = '' or l.created_at >= (${from || '2000-01-01'}::date)::timestamp at time zone 'America/Detroit')
      and (${to} = '' or l.created_at < ((${to || '2000-01-01'}::date) + 1)::timestamp at time zone 'America/Detroit')
      and (${find} = '' or l.payload::text ilike ${'%' + find.replace(/[%_\\]/g, '') + '%'}
           or regexp_replace(l.payload->'customer'->>'phone', '[^0-9]', '', 'g') like ${'%' + (find.replace(/\D/g, '') || '~') + '%'})
    order by l.created_at ${oldest ? sql`asc` : sql`desc`} limit ${LIMIT + 1}`;
  const more = rows.length > LIMIT;
  const shown = rows.slice(0, LIMIT);
  const shops = new Set(shown.map((r) => r.slug)).size;
  const failed = shown.filter((r) => r.status === 'failed').length;
  const files = wp ? await sql<{ id: number; filename: string; form_title: string | null; rows: number; site: string }[]>`
    select e.id, e.filename, e.form_title, e.rows, s.name as site from bs_lead_exports e join bs_sites s on s.id = e.site_id order by e.created_at desc` : [];

  const params = { q: find, site, type, source: source === 'live' ? '' : source, from, to, sort: oldest ? 'oldest' : '' };

  return (
    <>
      <TopBar user={user} on="bs-leads" />
      <main className="wrap">
        <div className="eyebrow">Body Shop Websites</div>
        <h1 className="title">Leads</h1>
        <p className="sub" style={{ maxWidth: 760 }}>
          Leads forwarded to {LEADS_URL()}.
        </p>

        <LeadFilters params={params} sites={sites} />

        <div className="card lead-card">
          <div className="lead-head">
            <div>
              <h2 className="lead-h">{wp ? 'From WordPress' : spamView ? 'Spam' : source === 'tests' ? 'Submissions (including tests)' : 'Submissions'}</h2>
              <div className="sub">
                {more ? `Newest ${LIMIT.toLocaleString()} shown` : shown.length.toLocaleString()} across {shops} {shops === 1 ? 'shop' : 'shops'}
                {failed > 0 && <> · <span className="chip bad">{failed} failed to forward</span></>}
              </div>
            </div>
            {wp && (files.length > 0 || user.role === 'admin') && (
              <div>
                {files.length > 0 && (
                  <div className="lead-files">
                    <div className="bs-change-by">Original WordPress exports</div>
                    {files.map((f) => <div key={f.id}><a href={`/api/body-shop/leads/export/${f.id}`}>{f.form_title ?? f.filename}</a> <span className="bs-change-by">· {f.site} · {f.rows} rows</span></div>)}
                  </div>
                )}
                {user.role === 'admin' && <LeadImport sites={sites} site={site} />}
              </div>
            )}
          </div>
          {wp && <p className="bs-change-by" style={{ padding: '0 24px 10px' }}>Brought over from the old WordPress sites (Gravity Forms) with their original dates. Never forwarded.{user.role === 'admin' && <> <a href="/body-shop/leads/spam-check">Find sales pitches and spam →</a></>}</p>}
          {spamView && <p className="bs-change-by" style={{ padding: '0 24px 10px' }}>Sales pitches and junk. Left out of the inbox, Reports and Traffic. Open one and choose Not spam to put it back.{user.role === 'admin' && <> <a href="/body-shop/leads/spam-check">Check WordPress leads for spam →</a></>}</p>}
          <LeadList rows={JSON.parse(JSON.stringify(shown))} params={params} admin={user.role === 'admin'} />
        </div>
      </main>
    </>
  );
}
