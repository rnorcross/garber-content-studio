import { sql } from '@/lib/db';
import { getSite } from '@/lib/bodyshop';
import { siteForHost } from '@/lib/site-hosts';
import { buildLead, savePhoto, forwardLead } from '@/lib/bodyshop-leads';

export const maxDuration = 60;

const MAX_PHOTOS = 8;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

// Form submissions from a body shop site: garbercollisionsaginaw.com/ws-lead (middleware rewrites
// it here), or /s/<slug>/ws-lead on the studio's address, where leads are marked as tests.
// multipart/form-data: `lead` (JSON from LEAD_JS) and up to 8 `photo` files (already shrunk in the browser).
export async function POST(req: Request, { params }: { params: Promise<{ site: string }> }) {
  const { site: slug } = await params;
  const site = await getSite(slug);
  if (!site) return Response.json({ ok: false, error: 'Unknown site' }, { status: 404 });

  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ ok: false, error: 'Bad request' }, { status: 400 }); }
  let raw: any;
  try { raw = JSON.parse(String(form.get('lead') || '{}')); } catch { return Response.json({ ok: false, error: 'Bad request' }, { status: 400 }); }

  const test = siteForHost(req.headers.get('host')) !== slug;
  // Bots fill the hidden "company" field people never see: accept quietly, don't forward.
  const spam = !!String(raw?.hp ?? '').trim();

  const photos: string[] = [];
  if (!spam) {
    for (const f of form.getAll('photo').slice(0, MAX_PHOTOS)) {
      if (!(f instanceof File) || !/^image\/(jpeg|png|webp)$/.test(f.type) || f.size > MAX_PHOTO_BYTES) continue;
      try { photos.push(await savePhoto(slug, f)); } catch (e) { console.error('lead photo', e); }
    }
  }

  const lead = buildLead(site, raw, photos, test);
  if (!lead.customer.phoneDigits && !lead.customer.email) return Response.json({ ok: false, error: 'Missing contact details' }, { status: 400 });

  const [row] = await sql<{ id: number }[]>`
    insert into bs_leads (site_id, kind, test, payload, status) values (${site.id}, ${lead.type}, ${test}, ${sql.json(lead as any)}, ${spam ? 'spam' : 'pending'})
    returning id`;
  // The customer's request is saved either way; if forwarding fails it shows as failed in the studio.
  if (!spam) await forwardLead(row.id);
  return Response.json({ ok: true, id: row.id });
}
