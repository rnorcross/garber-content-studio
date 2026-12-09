'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** "contact-us-2026-12-09_1.csv" → "Contact Us": the form's name, from a Gravity Forms export file name. */
export function formTitle(file: string) {
  const base = file.replace(/\.csv$/i, '').replace(/^[0-9a-f]{8}-(?=[a-z])/i, '').replace(/-\d{4}-\d{2}-\d{2}.*$/, '');
  return base.split(/[-_ ]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'WordPress form';
}

/** Admins: bring in Gravity Forms "Export Entries" CSV files for a shop. Running the same file twice adds nothing. */
export default function LeadImport({ sites, site }: { sites: { slug: string; name: string }[]; site: string }) {
  const router = useRouter();
  const [slug, setSlug] = useState(site || '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  async function send(list: FileList | null) {
    if (!list?.length || !slug) return;
    setBusy(true); setNote('');
    try {
      const forms = await Promise.all([...list].map(async (f) => ({ title: formTitle(f.name), csv: await f.text() })));
      const r = await fetch('/api/body-shop/leads/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'upload', site: slug, forms }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setNote(j.error || 'The import did not go through.'); return; }
      setNote((j.result as { form: string; imported: number; skipped: number }[]).map((x) => `${x.form}: ${x.imported} added${x.skipped ? `, ${x.skipped} already here or empty` : ''}`).join(' · '));
      router.refresh();
    } catch { setNote('The import did not go through.'); } finally { setBusy(false); }
  }

  return (
    <div className="lead-files" style={{ marginTop: 10 }}>
      <div className="bs-change-by">Add a WordPress export (Gravity Forms CSV)</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
        <select value={slug} onChange={(e) => setSlug(e.target.value)} aria-label="Shop these leads belong to">
          <option value="">Choose the shop…</option>
          {sites.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
        </select>
        <input type="file" accept=".csv,text/csv" multiple disabled={!slug || busy} onChange={(e) => { send(e.target.files); e.target.value = ''; }} aria-label="CSV files to import" />
      </div>
      {busy && <div className="bs-change-by">Importing…</div>}
      {note && <div className="bs-change-by" role="status">{note}</div>}
    </div>
  );
}
