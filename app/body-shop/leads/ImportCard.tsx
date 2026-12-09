'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';

/** "schedule-appointment-2026-12-09.csv" -> "Schedule Appointment" */
const titleFrom = (name: string) => name.replace(/\.csv$/i, '').replace(/[-_]?\d{4}-\d{2}-\d{2}.*$/, '').replace(/^[0-9a-f]{8}-/, '')
  .split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Admins: bring a Gravity Forms "Export Entries" CSV from a shop's old WordPress site into this list. */
export default function ImportCard({ sites, site }: { sites: { slug: string; name: string }[]; site: string }) {
  const router = useRouter();
  const [slug, setSlug] = useState(site);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState<string[]>([]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setErr(''); setDone([]);
    if (!slug) { setErr('Choose the shop these leads belong to first.'); return; }
    const out: string[] = [];
    try {
      for (const f of Array.from(files)) {
        setBusy(`Adding ${f.name}…`);
        const title = titleFrom(f.name) || 'WordPress form';
        const r = await api<{ result: { rows: number; imported: number; skipped: number }[] }>('/api/body-shop/leads/import', { action: 'upload', site: slug, title, csv: await f.text() });
        const x = r.result[0];
        out.push(`${title}: ${x.imported} added${x.skipped ? `, ${x.skipped} already here or blank` : ''} (${x.rows} in the file)`);
        setDone([...out]);
      }
      router.refresh();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(''); }
  }

  return (
    <div className="card card-pad stack" style={{ marginBottom: 16 }}>
      <div>
        <div className="bs-card-title" style={{ marginTop: 0 }}>Add leads from an old WordPress site</div>
        <p className="sub" style={{ fontSize: 13.5 }}>
          Choose the shop, then the CSV files from Gravity Forms’ Export Entries (one per form). A file named
          contact… is added as contact messages; anything else as estimate requests. Adding the same file again doesn’t duplicate anything.
        </p>
      </div>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="input" style={{ maxWidth: 280 }} value={slug} onChange={(e) => setSlug(e.target.value)} aria-label="Shop">
          <option value="">Choose a shop…</option>
          {sites.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
        </select>
        <input type="file" accept=".csv,text/csv" multiple disabled={!!busy} aria-label="Gravity Forms CSV files"
          onChange={(e) => { const fl = e.target.files; add(fl).finally(() => { e.target.value = ''; }); }} />
      </div>
      {busy && <p className="sub" style={{ fontSize: 13 }}>{busy}</p>}
      {done.map((d) => <p key={d} className="sub" style={{ fontSize: 13 }}>{d}</p>)}
      {err && <p className="bs-err">{err}</p>}
    </div>
  );
}
