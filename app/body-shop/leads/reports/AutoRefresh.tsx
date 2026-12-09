'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Keeps the report current: re-reads the data every minute and whenever the tab comes back into view. */
export default function AutoRefresh({ updated }: { updated: string }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') router.refresh(); };
    const id = setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [router]);
  return (
    <div className="rp-live">
      <span className="rp-live-dot" />
      <span>Live · updated {updated}</span>
      <button className="btn sm" onClick={() => router.refresh()}>Refresh</button>
    </div>
  );
}
