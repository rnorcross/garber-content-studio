'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';

type Shop = { slug: string; label: string; domain: string; ga4: string; gsc: string };
type Prop = { id: string; name: string; account: string };
type Site = { url: string; permission: string };

const bare = (d: string) => d.replace(/^www\./, '').toLowerCase();

/** Pick each shop's GA4 property and Search Console site. Suggests matches by domain/name. */
export default function TrafficSetup({ shops, properties, sites }: { shops: Shop[]; properties: Prop[]; sites: Site[] }) {
  const router = useRouter();
  const guessSc = (s: Shop) => s.gsc || sites.find((x) => bare(x.url.replace(/^sc-domain:|^https?:\/\/|\/$/g, '')) === bare(s.domain))?.url || '';
  const guessGa = (s: Shop) => {
    if (s.ga4) return s.ga4;
    const root = bare(s.domain).split('.')[0];
    return properties.find((p) => p.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(root))?.id || '';
  };
  const [rows, setRows] = useState(shops.map((s) => ({ ...s, ga4: guessGa(s), gsc: guessSc(s) })));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const set = (i: number, k: 'ga4' | 'gsc', v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const guessed = rows.some((r, i) => (r.ga4 && !shops[i].ga4) || (r.gsc && !shops[i].gsc));

  async function save() {
    setBusy(true); setMsg('');
    try {
      await api('/api/body-shop/traffic', { action: 'save', sites: rows.map((r) => ({ slug: r.slug, ga4: r.ga4, gsc: r.gsc })) });
      setMsg('Saved.'); router.push('/body-shop/traffic');
    } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ padding: 0 }}>
      <table className="rp-table">
        <thead><tr><th>Shop</th><th>GA4 property</th><th>Search Console property</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.slug}>
              <td><strong>{r.label}</strong><div className="bs-row-sub">{r.domain}</div></td>
              <td>
                <select className="input" value={properties.some((p) => p.id === r.ga4) || !r.ga4 ? r.ga4 : '__custom'} onChange={(e) => set(i, 'ga4', e.target.value === '__custom' ? r.ga4 : e.target.value)}>
                  <option value="">Not connected</option>
                  {properties.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}
                  {r.ga4 && !properties.some((p) => p.id === r.ga4) && <option value="__custom">{r.ga4} (no access yet)</option>}
                </select>
              </td>
              <td>
                <select className="input" value={sites.some((x) => x.url === r.gsc) || !r.gsc ? r.gsc : '__custom'} onChange={(e) => set(i, 'gsc', e.target.value === '__custom' ? r.gsc : e.target.value)}>
                  <option value="">Not connected</option>
                  {sites.map((x) => <option key={x.url} value={x.url}>{x.url}</option>)}
                  {r.gsc && !sites.some((x) => x.url === r.gsc) && <option value="__custom">{r.gsc} (no access yet)</option>}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ padding: 16, borderTop: '1px solid var(--line)', justifyContent: 'space-between' }}>
        <span className="sub" style={{ fontSize: 13 }}>{guessed ? 'Some matches were filled in from the shop’s domain. Check them before saving.' : 'Shops left “Not connected” are skipped in the report.'}</span>
        <div className="row">
          {msg && <span className="sub" style={{ fontSize: 13 }}>{msg}</span>}
          <button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save connections'}</button>
        </div>
      </div>
    </div>
  );
}
