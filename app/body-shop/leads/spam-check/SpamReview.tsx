'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';

export type Candidate = {
  id: number; kind: string; wp: boolean; at: string; site: string; slug: string;
  name: string; email: string; phone: string; text: string; score: number; reasons: string[]; likely: boolean;
};

const fmt = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Detroit' });

export default function SpamReview({ cands }: { cands: Candidate[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<number>>(() => new Set(cands.filter((c) => c.likely).map((c) => c.id)));
  const [shop, setShop] = useState('');
  const [show, setShow] = useState<'all' | 'likely' | 'maybe'>('all');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const shops = useMemo(() => [...new Map(cands.map((c) => [c.slug, c.site])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [cands]);
  const list = cands.filter((c) => (!shop || c.slug === shop) && (show === 'all' || (show === 'likely') === c.likely));
  const likely = cands.filter((c) => c.likely).length;
  const toggle = (id: number) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const setAll = (on: boolean) => setPicked((s) => { const n = new Set(s); list.forEach((c) => (on ? n.add(c.id) : n.delete(c.id))); return n; });
  const perShop = useMemo(() => {
    const m = new Map<string, number>();
    cands.forEach((c) => picked.has(c.id) && m.set(c.site, (m.get(c.site) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [cands, picked]);

  if (!cands.length) return <div className="card" style={{ padding: 24 }}><p className="sub">Nothing looks like a sales pitch. {note}</p></div>;

  return (
    <div className="card lead-card">
      <div className="lead-head" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="lead-h">{likely} likely spam · {cands.length - likely} maybe</h2>
          <div className="sub">
            {picked.size.toLocaleString()} ticked{perShop.length ? ': ' + perShop.map(([s, n]) => `${s} ${n}`).join(' · ') : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <select value={shop} onChange={(e) => setShop(e.target.value)}>
            <option value="">All shops</option>
            {shops.map(([s, n]) => <option key={s} value={s}>{n}</option>)}
          </select>
          <select value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="all">Likely + maybe</option>
            <option value="likely">Likely spam</option>
            <option value="maybe">Maybe</option>
          </select>
          <button className="btn sm ghost" onClick={() => setAll(true)}>Tick shown</button>
          <button className="btn sm ghost" onClick={() => setAll(false)}>Untick shown</button>
          <button className="btn sm primary" disabled={busy || !picked.size} onClick={async () => {
            setBusy(true); setNote('');
            try {
              const j = await api<{ changed: number }>('/api/body-shop/leads', { action: 'spam', ids: [...picked], reason: 'Sales pitch (spam check)' });
              setNote(`${j.changed.toLocaleString()} marked as spam.`);
              setPicked(new Set());
              router.refresh();
            } catch (e) { setNote((e as Error).message); } finally { setBusy(false); }
          }}>{busy ? 'Marking…' : `Mark ${picked.size.toLocaleString()} as spam`}</button>
        </div>
      </div>
      {note && <p className="ok-note" style={{ margin: '0 24px 10px' }}>{note}</p>}
      <div className="lead-scroll">
        <table className="lead-table sc-table">
          <thead><tr><th></th><th>From</th><th>What they wrote</th><th>Shop</th><th>Why</th><th>Date</th></tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} onClick={() => toggle(c.id)} className={picked.has(c.id) ? 'sc-on' : ''}>
                <td><input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} onClick={(e) => e.stopPropagation()} aria-label="Spam" /></td>
                <td><strong>{c.name || '(no name)'}</strong><div className="lead-sub">{c.email}</div>{c.phone && <div className="lead-sub">{c.phone}</div>}</td>
                <td className="sc-text">{c.text || <span className="lead-none">(no message)</span>}</td>
                <td>{c.site}<div className="lead-sub">{c.wp ? 'WordPress' : 'New site'} · {c.kind === 'estimate' ? 'Estimate' : 'Contact'}</div></td>
                <td><span className={'chip ' + (c.likely ? 'bad' : 'warn')}>{c.likely ? 'Likely' : 'Maybe'}</span><div className="lead-sub">{c.reasons.join(', ')}</div></td>
                <td className="lead-when">{fmt(c.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
