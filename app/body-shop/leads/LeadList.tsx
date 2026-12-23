'use client';
import { Fragment, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';
import type { Lead } from '@/lib/bodyshop-leads';
import { leadHref, type LeadParams } from './LeadFilters';

type Row = { id: number; kind: string; test: boolean; status: string; response: string | null; attempts: number; created_at: string; payload: Lead; site: string; slug: string; spam_reason?: string | null; spam_by?: string | null };
const fmt = (d: string) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Detroit' });

/** What the person asked for, in a few words. */
function request(r: Row) {
  const p = r.payload;
  if (r.kind === 'estimate') {
    const v = p.vehicle ? [p.vehicle.year, p.vehicle.make, p.vehicle.model].filter(Boolean).join(' ') : '';
    return { label: 'Estimate', detail: v || p.damage?.areas?.join(', ') || '' };
  }
  return { label: 'Contact', detail: (p.message ?? '').replace(/\s+/g, ' ').slice(0, 70) + ((p.message ?? '').length > 70 ? '…' : '') };
}

/** Where the lead came from: the campaign tags it arrived with, or the ad click it came from. */
function campaign(t: Record<string, string> = {}) {
  if (t.utm_source || t.utm_medium) return [t.utm_source, t.utm_medium].filter(Boolean).join(' / ') + (t.utm_campaign ? ` · ${t.utm_campaign}` : '');
  if (t.gclid) return 'Google Ads';
  if (t.fbclid) return 'Facebook';
  if (t.msclkid) return 'Microsoft Ads';
  return '';
}

function sourceChip(r: Row) {
  if (r.spam_reason || r.status === 'spam') return <span className="chip bad">Spam</span>;
  if (r.status === 'imported') return <span className="chip">WordPress</span>;
  if (r.test) return <span className="chip warn">Test</span>;
  return <span className="chip">Website</span>;
}

function statusLine(r: Row) {
  if (r.status === 'imported' || r.status === 'spam' || r.spam_reason) return null;
  const [cls, label] = r.status === 'sent' ? ['ok', 'Forwarded'] : r.status === 'failed' ? ['bad', 'Not forwarded'] : ['warn', 'Sending'];
  return <span className={'lead-status ' + cls}>{label}</span>;
}

export default function LeadList({ rows, params, admin = false }: { rows: Row[]; params: LeadParams; admin?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const oldest = params.sort === 'oldest';
  if (!rows.length) return <p className="sub" style={{ padding: '8px 24px 28px' }}>No leads match. Try another shop, type or date, or clear the search.</p>;
  return (
    <div className="lead-scroll">
      <table className="lead-table">
        <thead>
          <tr>
            <th>Name</th><th>Contact</th><th>Request</th><th>Shop</th><th>Source</th><th>Campaign</th>
            <th><a href={leadHref(params, { sort: oldest ? '' : 'oldest' })} title="Change order">Submitted {oldest ? '↑' : '↓'}</a></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const p = r.payload, req = request(r), c = campaign(p.tracking);
            const isOpen = open === r.id;
            return (
              <Fragment key={r.id}>
                <tr className={isOpen ? 'open' : ''} onClick={() => setOpen(isOpen ? null : r.id)}>
                  <td><button className="lead-name" onClick={(e) => { e.stopPropagation(); setOpen(isOpen ? null : r.id); }}>{p.customer.fullName || '(no name)'}</button></td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {p.customer.email && <a href={`mailto:${p.customer.email}`}>{p.customer.email}</a>}
                    {p.customer.phone && <div><a className="lead-phone" href={`tel:${p.customer.phoneDigits || p.customer.phone}`}>{p.customer.phone}</a></div>}
                  </td>
                  <td>
                    <a href={leadHref(params, { type: r.kind })} onClick={(e) => e.stopPropagation()}>{req.label}</a>
                    {req.detail && <div className="lead-sub">{req.detail}</div>}
                  </td>
                  <td><a href={leadHref(params, { site: r.slug })} onClick={(e) => e.stopPropagation()}>{r.site.replace(/^Garber Collision Center of /, '')}</a></td>
                  <td>{sourceChip(r)}</td>
                  <td className={c ? '' : 'lead-none'}>{c || '—'}</td>
                  <td className="lead-when">{fmt(r.created_at)}{statusLine(r) && <div>{statusLine(r)}</div>}</td>
                </tr>
                {isOpen && (
                  <tr className="lead-detail">
                    <td colSpan={7}>
                      <div className="stack" style={{ gap: 10 }}>
                        <pre className="lead-summary">{p.summary}</pre>
                        {!!p.damage?.photos.length && (
                          <div className="row" style={{ gap: 6 }}>
                            {p.damage.photos.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="" style={{ width: 110, height: 82, objectFit: 'cover', borderRadius: 8 }} /></a>)}
                          </div>
                        )}
                        {(r.spam_reason || r.status === 'spam') ? (
                          <div className="row">
                            <span className="bs-change-by">Spam{r.spam_reason ? `: ${r.spam_reason}` : ' (caught by the form’s bot trap)'}{r.spam_by ? ` · marked by ${r.spam_by}` : ''}</span>
                            {admin && r.spam_reason && <button className="btn sm" disabled={busy === r.id} onClick={async () => {
                              setBusy(r.id);
                              try { await api('/api/body-shop/leads', { action: 'unspam', ids: [r.id] }); router.refresh(); } finally { setBusy(null); }
                            }}>{busy === r.id ? 'Restoring…' : 'Not spam'}</button>}
                          </div>
                        ) : admin && (
                          <div className="row">
                            <button className="btn sm ghost" disabled={busy === r.id} onClick={async () => {
                              setBusy(r.id);
                              try { await api('/api/body-shop/leads', { action: 'spam', ids: [r.id], reason: 'Marked by hand' }); setOpen(null); router.refresh(); } finally { setBusy(null); }
                            }}>{busy === r.id ? 'Marking…' : 'Mark as spam'}</button>
                            <span className="bs-change-by">Leaves it out of the inbox, Reports and Traffic. It stays under Source → Spam.</span>
                          </div>
                        )}
                        {r.status !== 'imported' && r.status !== 'spam' && !r.spam_reason && (
                          <div className="row">
                            <span className="bs-change-by">Forwarding: {r.response ?? 'not tried yet'} · {r.attempts} {r.attempts === 1 ? 'try' : 'tries'}</span>
                            <button className="btn sm" disabled={busy === r.id} onClick={async () => {
                              setBusy(r.id);
                              try { await api('/api/body-shop/leads', { action: 'resend', id: r.id }); router.refresh(); } finally { setBusy(null); }
                            }}>{busy === r.id ? 'Sending…' : r.status === 'failed' ? 'Resend' : 'Send again'}</button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
