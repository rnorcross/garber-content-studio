import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import TopBar from '@/components/TopBar';
import { ensureBodyShop, ROSTER } from '@/lib/bodyshop';

export const dynamic = 'force-dynamic';

// Shops that don't carry the Garber name get their initials instead of the Garber logo.
const OWN_BRAND: Record<string, string> = { 'rf-collision': 'RF', delray: 'CCD' };

export default async function Sites({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  await ensureBodyShop();
  const { q = '' } = await searchParams;
  const rows = await sql<{ slug: string; pages: number; changed: number; site_changed: boolean }[]>`
    select s.slug, count(p.id)::int as pages,
      count(p.id) filter (where p.edits <> p.live_edits or p.meta <> p.live_meta)::int as changed,
      (s.edits <> s.live_edits) as site_changed
    from bs_sites s left join bs_pages p on p.site_id = s.id group by s.id`;
  const have = new Map(rows.map((r) => [r.slug, r]));
  const needle = q.trim().toLowerCase();
  const list = ROSTER.filter((r) => !needle || [r.name, r.city, r.domain].some((v) => v.toLowerCase().includes(needle)));
  const inStudio = ROSTER.filter((r) => have.has(r.slug)).length;

  return (
    <>
      <TopBar user={user} on="bs-sites" />
      <main className="wrap">
        <div className="head">
          <div>
            <div className="eyebrow">Body Shop Websites</div>
            <h1 className="title">Every Garber collision center</h1>
            <p className="sub">{ROSTER.length} sites · {inStudio} in the studio. Shops join the studio one at a time; open one to edit its pages.</p>
          </div>
        </div>
        <form className="row" style={{ marginBottom: 16 }}>
          <input className="input" name="q" defaultValue={q} placeholder="Search shops, cities or domains" style={{ maxWidth: 320 }} aria-label="Search body shop sites" />
          <button className="btn" type="submit">Search</button>
          {q && <Link className="btn" href="/body-shop/sites">Clear</Link>}
        </form>
        <div className="grid g-3">
          {list.map((r) => {
            const s = have.get(r.slug);
            const waiting = s ? s.changed + (s.site_changed ? 1 : 0) : 0;
            const body = (
              <>
                <span className="dlogo">
                  {OWN_BRAND[r.slug]
                    ? <span className="bs-initials">{OWN_BRAND[r.slug]}</span>
                    : <img src="/garber-logo-dark.png" alt="" />}
                </span>
                <span style={{ minWidth: 0 }}>
                  <span className="dname" style={{ display: 'block' }}>{r.name}</span>
                  <span className="dmeta" style={{ display: 'block' }}>
                    {s ? `${s.pages} page${s.pages === 1 ? '' : 's'}` : 'No pages yet'} · {r.city}
                  </span>
                  <span className="dmeta" style={{ display: 'block' }}>{r.domain}</span>
                  <span className="row" style={{ gap: 6, marginTop: 6 }}>
                    {s ? <span className="chip ok">In the studio</span> : <span className="chip">Not added yet</span>}
                    {waiting > 0 && <span className="chip warn">{waiting} to publish</span>}
                  </span>
                </span>
              </>
            );
            return s
              ? <Link key={r.slug} href={`/body-shop/sites/${r.slug}`} className="card dtile">{body}</Link>
              : <div key={r.slug} className="card dtile bs-off">{body}</div>;
          })}
          {!list.length && <p className="muted">No sites match “{q}”.</p>}
        </div>
      </main>
    </>
  );
}
