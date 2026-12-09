import { randomBytes } from 'node:crypto';
import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';
import { ensureBodyShop, getSite } from '@/lib/bodyshop';
import { importWordPress, type ImportForm } from '@/lib/bodyshop-import';

export const maxDuration = 120;

// Old WordPress leads into the studio. Two steps, because the export runs on the WordPress admin
// page (another site) where the studio's sign-in cookie isn't sent:
//   1. A signed-in admin asks for a token here (POST {action:'token', site}), valid 1 hour.
//   2. The WordPress admin page POSTs {token, forms:[{id,title,csv}]} here, cross-origin.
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

  // Export files a signed-in admin uploads on the Leads page (same origin, no token needed).
  if (b.action === 'upload') {
    const user = await getUser();
    if (!user || user.role !== 'admin') return Response.json({ error: 'Admins only' }, { status: 403 });
    const site = await getSite(String(b.site || ''));
    if (!site) return Response.json({ error: 'Choose a shop' }, { status: 404 });
    const csv = String(b.csv || ''), title = String(b.title || '').trim().slice(0, 120);
    if (!csv || csv.length > 20_000_000) return Response.json({ error: 'That file is empty or too large' }, { status: 400 });
    if (!title) return Response.json({ error: 'Name the form, like Contact Us' }, { status: 400 });
    if (!/(^|,)"?Entry Id"?(,|\r?\n)/.test(csv.slice(0, 20_000))) return Response.json({ error: 'That doesn’t look like a Gravity Forms export (no Entry Id column)' }, { status: 400 });
    // Entry ids are unique across a WordPress site's forms, so uploads share form id 0.
    const result = await importWordPress(site, [{ id: 0, title, csv }], user.name);
    return Response.json({ ok: true, result });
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
