'use client';
import { useRouter } from 'next/navigation';

type Opt = { value: string; label: string };

/** Period, comparison and shop pickers for the Traffic report. */
export default function TrafficFilters({ period, compare, site, months, sites }: { period: string; compare: string; site: string; months: Opt[]; sites: Opt[] }) {
  const router = useRouter();
  const go = (p: string, c: string, s: string) => router.push(`/body-shop/traffic?period=${encodeURIComponent(p)}&compare=${c}${s ? `&site=${encodeURIComponent(s)}` : ''}`);
  return (
    <div className="rp-filters">
      <label>
        <span>Period</span>
        <select className="input" value={period} onChange={(e) => go(e.target.value, compare, site)}>
          <optgroup label="Ranges">
            <option value="28d">Last 28 days</option>
            <option value="90d">Last 90 days</option>
            <option value="12m">Last 12 months</option>
            <option value="ytd">This year so far</option>
          </optgroup>
          <optgroup label="Month">{months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</optgroup>
        </select>
      </label>
      <label>
        <span>Compare</span>
        <select className="input" value={compare} onChange={(e) => go(period, e.target.value, site)}>
          <option value="yoy">Same time last year</option>
          <option value="prev">Previous period</option>
        </select>
      </label>
      <label>
        <span>Shop</span>
        <select className="input" value={site} onChange={(e) => go(period, compare, e.target.value)}>
          <option value="">All shops</option>
          {sites.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </label>
    </div>
  );
}
