'use client';
import { useRouter } from 'next/navigation';

type Opt = { value: string; label: string };

/** Period and shop pickers; changing either reloads the report. */
export default function ReportFilters({ period, site, months, sites }: { period: string; site: string; months: Opt[]; sites: Opt[] }) {
  const router = useRouter();
  const go = (p: string, s: string) => router.push(`/body-shop/leads/reports?period=${encodeURIComponent(p)}${s ? `&site=${encodeURIComponent(s)}` : ''}`);
  return (
    <div className="rp-filters">
      <label>
        <span>Period</span>
        <select className="input" value={period} onChange={(e) => go(e.target.value, site)}>
          <optgroup label="Ranges">
            <option value="12m">Last 12 months</option>
            <option value="ytd">This year so far</option>
            <option value="ly">Last year</option>
            <option value="all">All time</option>
          </optgroup>
          <optgroup label="Month">
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </optgroup>
        </select>
      </label>
      <label>
        <span>Shop</span>
        <select className="input" value={site} onChange={(e) => go(period, e.target.value)}>
          <option value="">All shops</option>
          {sites.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </label>
    </div>
  );
}
