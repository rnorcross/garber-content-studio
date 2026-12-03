'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';
import type { Lead } from '@/lib/bodyshop-leads';

type Row = { id: number; kind: string; test: boolean; status: string; response: string | null; attempts: number; created_at: string; payload: Lead; site: string };
const fmt = (d: string) => new Date(d).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

export default function LeadList({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  if (!rows.length) return <div className="card card-pad"><p className="sub">No leads yet. Submit the estimate or contact form on a site to test it.</p></div>;
  return (
    <div className="card">
      {rows.map((r) => {
        const p = r.payload;
        return (
          <div key={r.id} className="bs-row" style={{ display: 'block', cursor: 'default' }}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap', cursor: 'pointer' }} onClick={() => setOpen(open === r.id ? null : r.id)}>
              <div style={{ minWidth: 0 }}>
                <div className="bs-row-title">
                  {p.customer.fullName || '(no name)'} · {r.kind === 'estimate' ? 'Estimate' : 'Contact'}
                  {r.kind === 'estimate' && p.vehicle ? ` · ${[p.vehicle.year, p.vehicle.make, p.vehicle.model].filter(Boolean).join(' ')}` : ''}
                </div>
                <div className="bs-row-sub">{r.site} · {fmt(r.created_at)} · {p.customer.phone || p.customer.email}</div>
              </div>
              <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                {r.test && <span className="chip">Test</span>}
                {r.status === 'imported' ? <span className="chip">From WordPress</span> : (
                <span className={'chip ' + (r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn')}>
                  {r.status === 'sent' ? 'Forwarded' : r.status === 'failed' ? 'Not forwarded' : 'Sending'}
                </span>)}
              </span>
            </div>
            {open === r.id && (
              <div className="stack" style={{ marginTop: 10, gap: 8 }}>
                <pre style={{ whiteSpace: 'pre-wrap', font: '13.5px/1.5 var(--font, inherit)', background: 'var(--soft)', padding: 12, borderRadius: 10, margin: 0 }}>{p.summary}</pre>
                {!!p.damage?.photos.length && (
                  <div className="row" style={{ gap: 6 }}>
                    {p.damage.photos.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="" style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 8 }} /></a>)}
                  </div>
                )}
                {r.status !== 'imported' && <>
                <div className="bs-change-by">Forwarding: {r.response ?? 'not tried yet'} · {r.attempts} {r.attempts === 1 ? 'try' : 'tries'}</div>
                <div className="row">
                  <button className="btn sm" disabled={busy === r.id} onClick={async () => {
                    setBusy(r.id);
                    try { await api('/api/body-shop/leads', { action: 'resend', id: r.id }); router.refresh(); } finally { setBusy(null); }
                  }}>{busy === r.id ? 'Sending…' : r.status === 'failed' ? 'Resend' : 'Send again'}</button>
                </div>
                </>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
