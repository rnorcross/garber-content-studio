import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { sql } from '@/lib/db';
import TopBar from '@/components/TopBar';
import { ensureBodyShop } from '@/lib/bodyshop';
import { shortName } from '@/lib/bs-names';
import { ensureTraffic, googleReady, serviceEmail, accessible } from '@/lib/google';
import TrafficSetup from './TrafficSetup';
import GscConnect from './GscConnect';
import { gscConnection, oauthReady } from '@/lib/google-user';

export const dynamic = 'force-dynamic';

export default async function Setup({ searchParams }: { searchParams: Promise<{ gsc?: string; msg?: string }> }) {
  const user = await requireAdmin();
  await ensureBodyShop();
  await ensureTraffic();
  const shops = await sql<{ slug: string; name: string; domains: string[]; ga4_property: string | null; gsc_site: string | null }[]>`
    select slug, name, domains, ga4_property, gsc_site from bs_sites`;
  shops.sort((a, b) => shortName(a).localeCompare(shortName(b)));
  const ready = googleReady();
  const found = ready ? await accessible() : { properties: [], sites: [], errors: [] as string[] };
  const email = serviceEmail();
  const q = await searchParams;
  const gscConn = await gscConnection();

  return (
    <>
      <TopBar user={user} on="bs-traffic" />
      <main className="wrap" style={{ maxWidth: 1100 }}>
        <div className="head">
          <div>
            <div className="eyebrow"><Link href="/body-shop/traffic">Traffic</Link></div>
            <h1 className="title">Connect Google Analytics &amp; Search Console</h1>
          </div>
        </div>

        {!ready ? (
          <div className="card card-pad stack" style={{ maxWidth: 760 }}>
            <div className="bs-card-title" style={{ marginTop: 0 }}>Step 1 · Give the studio a Google login</div>
            <ol className="tr-steps">
              <li>In <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud Console</a>, pick or create a project.</li>
              <li>Under <strong>APIs &amp; Services → Library</strong>, enable <strong>Google Analytics Data API</strong>, <strong>Google Analytics Admin API</strong> and <strong>Google Search Console API</strong>.</li>
              <li>Under <strong>IAM &amp; Admin → Service Accounts</strong>, create a service account (no roles needed), open it, go to <strong>Keys → Add key → JSON</strong>. A .json file downloads.</li>
              <li>In Vercel, open <strong>garber-content-studio → Settings → Environment Variables</strong>, add <code>GOOGLE_SERVICE_ACCOUNT</code> and paste the whole contents of that file. Tick Production and Preview, save, and redeploy.</li>
            </ol>
            <p className="sub" style={{ fontSize: 13 }}>Come back here after the redeploy for step 2.</p>
          </div>
        ) : (
          <>
            <div className="card card-pad stack" style={{ marginBottom: 16 }}>
              <div className="bs-card-title" style={{ marginTop: 0 }}>Step 2 · Let it read each shop’s data</div>
              <p className="sub" style={{ fontSize: 13.5 }}>
                Add this address as a user on each shop’s GA4 property (<strong>Admin → Property access management → Viewer</strong>):
              </p>
              <code className="tr-email">{email ?? 'demo@example.test'}</code>
              <p className="sub" style={{ fontSize: 13 }}>
                Can see <strong>{found.properties.length}</strong> GA4 propert{found.properties.length === 1 ? 'y' : 'ies'} and <strong>{found.sites.length}</strong> Search Console propert{found.sites.length === 1 ? 'y' : 'ies'} right now. Reload this page after adding access.
              </p>
              {found.errors.map((e) => <p key={e} className="bs-err">{e}</p>)}
            </div>
            <GscConnect configured={oauthReady()} conn={gscConn} status={q.gsc ?? null} message={q.msg ?? null} sites={found.sites.length} />
            <TrafficSetup
              shops={shops.map((s) => ({ slug: s.slug, label: shortName(s), domain: s.domains.find((d) => !d.startsWith('www.')) ?? s.domains[0] ?? '', ga4: s.ga4_property ?? '', gsc: s.gsc_site ?? '' }))}
              properties={found.properties} sites={found.sites}
            />
          </>
        )}
      </main>
    </>
  );
}
