import { revalidatePath } from 'next/cache';
import { sql } from '@/lib/db';
import { route, json, fail } from '@/lib/api';
import { ensureTraffic, clearTrafficCache } from '@/lib/google';
import { removeGscConnection } from '@/lib/google-user';

// Traffic setup: which GA4 property and Search Console site each shop reads from; and "refresh now".
export const POST = route(async (req, user) => {
  await ensureTraffic();
  const b = await req.json();
  if (b.action === 'refresh') {
    await clearTrafficCache();
    revalidatePath('/body-shop/traffic');
    return json({ ok: true });
  }
  if (b.action === 'disconnect-gsc') {
    if (user.role !== 'admin') return fail('Admins only', 403);
    await removeGscConnection();
    await clearTrafficCache();
    return json({ ok: true });
  }
  if (b.action === 'save') {
    if (user.role !== 'admin') return fail('Admins only', 403);
    const rows: { slug: string; ga4?: string; gsc?: string }[] = Array.isArray(b.sites) ? b.sites : [];
    for (const r of rows) {
      const ga = String(r.ga4 ?? '').replace(/^properties\//, '').trim();
      if (ga && !/^\d{5,15}$/.test(ga)) return fail(`"${ga}" isn't a GA4 property ID (a number like 312345678).`);
      const sc = String(r.gsc ?? '').trim();
      if (sc && !/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+\/)$/i.test(sc)) return fail(`"${sc}" isn't a Search Console property (sc-domain:example.com or https://www.example.com/).`);
      await sql`update bs_sites set ga4_property = ${ga || null}, gsc_site = ${sc || null} where slug = ${String(r.slug)}`;
    }
    await clearTrafficCache();
    return json({ ok: true });
  }
  return fail('Unknown action');
});
