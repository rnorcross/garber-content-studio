'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';

/** Asks Google again instead of using the hour-old cached answers. */
export default function RefreshButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button className="btn" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await api('/api/body-shop/traffic', { action: 'refresh' }); router.refresh(); } finally { setBusy(false); }
    }}>{busy ? 'Refreshing…' : 'Refresh from Google'}</button>
  );
}
