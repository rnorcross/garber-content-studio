'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';

type Conn = { email: string | null; connected_by: string | null; connected_at: string } | null;

/** Lets an admin connect Search Console with their own Google sign-in (read-only). */
export default function GscConnect({ configured, conn, status, message, sites }: { configured: boolean; conn: Conn; status: string | null; message: string | null; sites: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <div className="card card-pad stack" style={{ marginBottom: 16 }}>
      <div className="bs-card-title" style={{ marginTop: 0 }}>Search Console sign-in</div>
      <p className="sub" style={{ fontSize: 13.5 }}>
        Google won’t let new service accounts into Search Console, so the studio reads it with one person’s Google sign-in instead.
        It only asks to <strong>view</strong> Search Console data; it can’t change anything.
      </p>
      {status === 'connected' && <p className="ok-note">Connected. Pick each shop’s Search Console property below and save.</p>}
      {status === 'error' && message && <p className="bs-err">{message}</p>}
      {!configured ? (
        <p className="sub" style={{ fontSize: 13 }}>
          Not set up yet: add <code>GOOGLE_OAUTH_CLIENT_ID</code> and <code>GOOGLE_OAUTH_CLIENT_SECRET</code> in Vercel, then redeploy.
        </p>
      ) : conn ? (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="sub" style={{ fontSize: 13.5 }}>
            Reading Search Console as <strong>{conn.email ?? 'a connected Google account'}</strong>
            {conn.connected_by ? ` · connected by ${conn.connected_by}` : ''} · {new Date(conn.connected_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
            {' · '}{sites} propert{sites === 1 ? 'y' : 'ies'} visible
          </span>
          <span className="row">
            <a className="btn sm" href="/api/body-shop/traffic/google/connect">Reconnect</a>
            <button className="btn sm ghost danger" disabled={busy} onClick={async () => {
              if (!confirm('Disconnect Search Console? The report will stop showing Google search data until someone connects again.')) return;
              setBusy(true);
              try { await api('/api/body-shop/traffic', { action: 'disconnect-gsc' }); router.refresh(); } finally { setBusy(false); }
            }}>Disconnect</button>
          </span>
        </div>
      ) : (
        <div><a className="btn primary" href="/api/body-shop/traffic/google/connect">Connect Search Console with Google</a></div>
      )}
    </div>
  );
}
