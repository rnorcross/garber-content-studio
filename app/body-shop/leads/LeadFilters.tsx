'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export type LeadParams = { q: string; site: string; type: string; source: string; from: string; to: string; sort: string };

export function leadHref(p: LeadParams, change: Partial<LeadParams> = {}) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...p, ...change })) if (v) u.set(k, v);
  const s = u.toString();
  return '/body-shop/leads' + (s ? '?' + s : '');
}

const Search = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
const Shop = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 9l1.5-5h15L21 9M3 9h18M3 9v11h18V9M9 20v-6h6v6" /></svg>;
const Cal = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
const Tag = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h7l9 9-7 7-9-9z" /><circle cx="8.5" cy="8.5" r="1.5" /></svg>;
const Src = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h10M4 18h6" /></svg>;

/** The filter bar above the leads table. Every change updates the address, so a filtered view can be bookmarked or shared. */
export default function LeadFilters({ params, sites }: { params: LeadParams; sites: { slug: string; name: string }[] }) {
  const router = useRouter();
  const [q, setQ] = useState(params.q);
  const first = useRef(true);
  const go = (c: Partial<LeadParams>) => router.push(leadHref(params, c));
  // Search as you type, after a short pause.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => { if (q.trim() !== params.q) go({ q: q.trim() }); }, 400);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const any = params.q || params.site || params.type || params.from || params.to;
  return (
    <div className="lead-filters">
      <label className="lf-pill lf-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, phone, vehicle…" /></label>
      <label className="lf-pill"><Shop />
        <select value={params.site} onChange={(e) => go({ site: e.target.value })}>
          <option value="">All shops</option>
          {sites.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
        </select>
      </label>
      <label className="lf-pill"><Tag />
        <select value={params.type} onChange={(e) => go({ type: e.target.value })}>
          <option value="">All types</option>
          <option value="estimate">Estimates</option>
          <option value="contact">Contact</option>
        </select>
      </label>
      <label className="lf-pill"><Src />
        <select value={params.source} onChange={(e) => go({ source: e.target.value })}>
          <option value="">Website leads</option>
          <option value="tests">Website + tests</option>
          <option value="wordpress">From WordPress</option>
          <option value="spam">Spam</option>
        </select>
      </label>
      <div className="lf-pill"><Cal />
        <input type="date" value={params.from} max={params.to || undefined} onChange={(e) => go({ from: e.target.value })} aria-label="From" />
        <span className="lf-dash">–</span>
        <input type="date" value={params.to} min={params.from || undefined} onChange={(e) => go({ to: e.target.value })} aria-label="To" />
      </div>
      {any && <a className="lf-clear" href={leadHref({ ...params, q: '', site: '', type: '', from: '', to: '' })}>Clear filters</a>}
    </div>
  );
}
