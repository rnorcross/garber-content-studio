import { requireAdmin } from '@/lib/auth';
import TopBar from '@/components/TopBar';
import { sql } from '@/lib/db';
import { ensureBodyShop } from '@/lib/bodyshop';
import type { Lead } from '@/lib/bodyshop-leads';
import { spamScore, leadText, SPAM_AT, MAYBE_AT } from '@/lib/lead-spam';
import SpamReview, { type Candidate } from './SpamReview';

export const dynamic = 'force-dynamic';

// Reads every lead that still counts (WordPress imports and new-site leads, not tests or spam) and
// suggests the ones that look like sales pitches. Nothing changes until an admin confirms.
export default async function SpamCheck() {
  const user = await requireAdmin();
  await ensureBodyShop();
  const rows = await sql<{ id: number; kind: string; status: string; created_at: string; payload: Lead; site: string; slug: string }[]>`
    select l.id, l.kind, l.status, l.created_at, l.payload, s.name as site, s.slug
    from bs_leads l join bs_sites s on s.id = l.site_id
    where not l.test and l.status <> 'spam' and l.spam_reason is null`;
  const cands: Candidate[] = [];
  for (const r of rows) {
    const v = spamScore(leadText(r.payload));
    if (v.score < MAYBE_AT) continue;
    const p = r.payload;
    cands.push({
      id: r.id, kind: r.kind, wp: r.status === 'imported', at: r.created_at, site: r.site.replace(/^Garber Collision Center of /, ''), slug: r.slug,
      name: p.customer?.fullName || '', email: p.customer?.email || '', phone: p.customer?.phone || '',
      text: (leadText({ ...p, customer: undefined }) || '').replace(/\s+/g, ' ').trim().slice(0, 600),
      score: v.score, reasons: v.reasons.filter((x) => !/^(Talks|Describes|Insurance|Gives|Customer)/.test(x)), likely: v.score >= SPAM_AT,
    });
  }
  cands.sort((a, b) => b.score - a.score || +new Date(b.at) - +new Date(a.at));
  const [spam] = await sql<{ n: number }[]>`select count(*)::int as n from bs_leads where spam_reason is not null`;

  return (
    <>
      <TopBar user={user} on="bs-leads" />
      <main className="wrap">
        <div className="eyebrow">Body Shop Websites · Leads</div>
        <h1 className="title">Spam check</h1>
        <p className="sub" style={{ maxWidth: 780 }}>
          Sales pitches that came through the contact forms (SEO, web design, advertising, business loans) inflate the lead counts.
          These {rows.length.toLocaleString()} leads were read for pitch wording; the likely ones are ticked. Untick anything that’s a real customer, then mark the rest as spam.
          Spam is left out of the inbox, Reports and Traffic, and can be put back from <a href="/body-shop/leads?source=spam">Leads → Spam</a>{spam.n ? ` (${spam.n.toLocaleString()} there now)` : ''}.
        </p>
        <SpamReview cands={JSON.parse(JSON.stringify(cands))} />
      </main>
    </>
  );
}
