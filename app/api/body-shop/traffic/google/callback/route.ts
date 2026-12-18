import { jwtVerify } from 'jose';
import { getUser } from '@/lib/auth';
import { exchangeCode, saveGscConnection } from '@/lib/google-user';
import { clearTrafficCache } from '@/lib/google';

// Google sends the admin back here after they approve read-only Search Console access.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const back = (q: string) => Response.redirect(`${origin}/body-shop/traffic/setup?${q}`, 302);
  const user = await getUser();
  if (!user || user.role !== 'admin') return Response.redirect(`${origin}/login`, 302);
  if (url.searchParams.get('error')) return back(`gsc=error&msg=${encodeURIComponent('Google sign-in was cancelled.')}`);
  try {
    const { payload } = await jwtVerify(url.searchParams.get('state') ?? '', new TextEncoder().encode(process.env.AUTH_SECRET!));
    const cookieNonce = (req.headers.get('cookie') ?? '').match(/(?:^|;\s*)gsc_nonce=([a-f0-9]+)/)?.[1];
    if (payload.uid !== user.id || !cookieNonce || payload.nonce !== cookieNonce) throw new Error('This sign-in link expired. Start again from Connections.');
    const { refreshToken, email } = await exchangeCode(url.searchParams.get('code') ?? '', origin);
    await saveGscConnection(refreshToken, email, user.name);
    await clearTrafficCache();
    return back('gsc=connected');
  } catch (e: any) {
    return back(`gsc=error&msg=${encodeURIComponent(e.message ?? 'Could not connect Search Console.')}`);
  }
}
