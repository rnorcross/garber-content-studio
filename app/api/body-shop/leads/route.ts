import { route, json, fail } from '@/lib/api';
import { forwardLead } from '@/lib/bodyshop-leads';

// Resend a lead to the functions app (after a failure, or to re-test).
export const POST = route(async (req) => {
  const b = await req.json();
  if (b.action !== 'resend' || !Number(b.id)) return fail('Unknown action');
  const ok = await forwardLead(Number(b.id));
  return json({ ok });
});
