import { route, json, fail } from '@/lib/api';
import { sql } from '@/lib/db';
import { ensureBodyShop } from '@/lib/bodyshop';
import { forwardLead } from '@/lib/bodyshop-leads';

// Resend a lead to the functions app (after a failure, or to re-test).
// Admins can also mark leads as spam ({action:'spam', ids, reason}) or put them back ({action:'unspam', ids}).
export const POST = route(async (req, user) => {
  const b = await req.json();
  if (b.action === 'spam' || b.action === 'unspam') {
    if (user.role !== 'admin') return fail('Admins only', 403);
    await ensureBodyShop();
    const ids: number[] = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 10000);
    if (!ids.length) return fail('Nothing selected');
    const r = b.action === 'spam'
      ? await sql`update bs_leads set spam_reason = ${String(b.reason || 'Marked as spam').slice(0, 200)}, spam_by = ${user.name}, spam_at = now()
          where id = any(${ids}::int[]) and spam_reason is null`
      : await sql`update bs_leads set spam_reason = null, spam_by = null, spam_at = null where id = any(${ids}::int[])`;
    return json({ ok: true, changed: r.count });
  }
  if (b.action !== 'resend' || !Number(b.id)) return fail('Unknown action');
  const ok = await forwardLead(Number(b.id));
  return json({ ok });
});
