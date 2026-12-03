import { sql } from '@/lib/db';
import { getUser } from '@/lib/auth';

// The original WordPress export files, for signed-in staff only.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser();
  if (!user) return new Response('Not signed in', { status: 401 });
  const [f] = await sql<{ filename: string; csv: string }[]>`select filename, csv from bs_lead_exports where id = ${Number((await params).id)}`;
  if (!f) return new Response('Not found', { status: 404 });
  return new Response(f.csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${f.filename}"` } });
}
