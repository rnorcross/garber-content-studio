import { randomBytes } from 'node:crypto';
import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';
import { ensureBodyShop, getSite } from '@/lib/bodyshop';
import { importWordPress, type ImportForm } from '@/lib/bodyshop-import';

// Old WordPress leads into the studio. Two steps, because the export runs on the WordPress admin
// page (another site) where the studio's sign-in cookie isn't sent:
//   1. A signed-in admin asks for a token here (POST {action:'token', site}), valid 1 hour.
//   2. The WordPress admin page POSTs {token, forms:[{id,title,csv}]} here, cross-origin.
// Or, with export files already in hand, a signed-in admin uploads them on the Leads page
// (POST {action:'upload', site, forms:[{title,csv}]}).
// An admin can also remove imported WordPress leads from a shop (POST {action:'remove', …}, below).
// Only the site's own domains may send step 2 (CORS), and only with a live token.

const cors = (origin: string | null, allowed: string[]): Record<string, string> =>
  origin && allowed.some((d) => origin === `https://${d}`)
    ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', vary: 'origin' }
    : {};

async function siteForToken(token: string) {
  await ensureBodyShop();
  const [t] = await sql<{ slug: string; created_by: string | null }[]>`
    select s.slug, t.created_by from bs_import_tokens t join bs_sites s on s.id = t.site_id where t.token = ${token} and t.expires_at > now()`;
  return t ?? null;
}

export async function OPTIONS(req: Request) {
  const origin = req.headers.get('origin');
  const domains = (await sql<{ domains: string[] }[]>`select domains from bs_sites`).flatMap((r) => r.domains);
  return new Response(null, { status: 204, headers: cors(origin, domains) });
}

export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  const b = await req.json().catch(() => ({}));

  if (b.action === 'token') {
    const user = await getUser();
    if (!user || user.role !== 'admin') return Response.json({ error: 'Admins only' }, { status: 403 });
    const site = await getSite(String(b.site || ''));
    if (!site) return Response.json({ error: 'Unknown site' }, { status: 404 });
    const token = randomBytes(18).toString('base64url');
    await sql`insert into bs_import_tokens (token, site_id, created_by, expires_at) values (${token}, ${site.id}, ${user.name}, now() + interval '1 hour')`;
    return Response.json({ ok: true, token });
  }

  // A signed-in admin uploading export files on the Leads page (same site, so the sign-in cookie is sent).
  if (b.action === 'upload') {
    const user = await getUser();
    if (!user || user.role !== 'admin') return Response.json({ error: 'Admins only' }, { status: 403 });
    await ensureBodyShop();
    const site = await getSite(String(b.site || ''));
    if (!site) return Response.json({ error: 'Choose the shop first' }, { status: 404 });
    // The file doesn't say which Gravity Forms form it came from, so these share form id 0. Entry
    // ids are unique across a WordPress site, so the same entry is still only ever stored once.
    const forms: ImportForm[] = (Array.isArray(b.forms) ? b.forms : []).slice(0, 20).map((f: any) => ({ id: 0, title: String(f.title || 'WordPress form').slice(0, 120), csv: String(f.csv || '') }));
    if (!forms.length || forms.some((f) => !f.csv || f.csv.length > 20_000_000)) return Response.json({ error: 'No CSV' }, { status: 400 });
    if (forms.some((f) => !/"?Entry Id"?/.test(f.csv.slice(0, 20000)))) return Response.json({ error: 'That file is not a Gravity Forms entries export (no "Entry Id" column).' }, { status: 400 });
    const result = await importWordPress(site, forms, user.name);
    return Response.json({ ok: true, result });
  }

  // A signed-in admin removing WordPress leads that were imported into the wrong shop (for example
  // a WordPress site copied from another shop's, whose exports carry the other shop's old entries).
  // POST {action:'remove', site, entryIds:['12', …], exportIds?:[3]}. Only imported WordPress leads
  // are touched, never leads sent from the new site. Entry ids are unique across a WordPress site,
  // so an entry is matched whatever form it came from.
  if (b.action === 'remove') {
    const user = await getUser();
    if (!user || user.role !== 'admin') return Response.json({ error: 'Admins only' }, { status: 403 });
    await ensureBodyShop();
    const site = await getSite(String(b.site || ''));
    if (!site) return Response.json({ error: 'Unknown site' }, { status: 404 });
    const ids: string[] = (Array.isArray(b.entryIds) ? b.entryIds : []).map((x: unknown) => String(x).trim()).filter((x: string) => /^\d+$/.test(x));
    const exportIds: number[] = (Array.isArray(b.exportIds) ? b.exportIds : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0);
    if (!ids.length && !exportIds.length) return Response.json({ error: 'Nothing to remove' }, { status: 400 });
    if (ids.length > 5000) return Response.json({ error: 'Too many at once' }, { status: 400 });
    const leads = ids.length
      ? await sql`delete from bs_leads where site_id = ${site.id} and status = 'imported'
          and source_ref like 'gf:%' and split_part(source_ref, ':', 3) = any(${ids}::text[])`
      : { count: 0 };
    const files = exportIds.length
      ? await sql`delete from bs_lead_exports where site_id = ${site.id} and id = any(${exportIds}::int[])`
      : { count: 0 };
    return Response.json({ ok: true, leadsRemoved: leads.count, exportsRemoved: files.count, by: user.name });
  }

  const t = await siteForToken(String(b.token || ''));
  const site = t ? await getSite(t.slug) : null;
  const headers = cors(origin, site?.domains ?? []);
  if (!t || !site) return Response.json({ error: 'Token missing or expired' }, { status: 403, headers });
  if (!origin || !('access-control-allow-origin' in headers)) return Response.json({ error: 'Not allowed from here' }, { status: 403, headers });
  const forms: ImportForm[] = (Array.isArray(b.forms) ? b.forms : []).slice(0, 20).map((f: any) => ({ id: Number(f.id), title: String(f.title || `Form ${f.id}`).slice(0, 120), csv: String(f.csv || '') }));
  if (!forms.length || forms.some((f) => !f.csv || f.csv.length > 20_000_000)) return Response.json({ error: 'No CSV' }, { status: 400, headers });
  const result = await importWordPress(site, forms, t.created_by ?? 'WordPress import');
  return Response.json({ ok: true, result }, { headers });
}
