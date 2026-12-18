import { SignJWT } from 'jose';
import { randomBytes } from 'node:crypto';
import { getUser } from '@/lib/auth';
import { GSC_SCOPE, oauthReady, redirectUri } from '@/lib/google-user';

// Sends an admin to Google to let the studio read Search Console (read-only) with their sign-in.
export async function GET(req: Request) {
  const user = await getUser();
  const origin = new URL(req.url).origin;
  if (!user || user.role !== 'admin') return Response.redirect(`${origin}/login`, 302);
  if (!oauthReady()) return Response.redirect(`${origin}/body-shop/traffic/setup?gsc=not-configured`, 302);
  const nonce = randomBytes(16).toString('hex');
  const state = await new SignJWT({ uid: user.id, nonce })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('15m')
    .sign(new TextEncoder().encode(process.env.AUTH_SECRET!));
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!, redirect_uri: redirectUri(origin), response_type: 'code',
    scope: `openid email ${GSC_SCOPE}`, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state,
  }).toString();
  const res = Response.redirect(u.toString(), 302);
  const out = new Response(null, { status: 302, headers: res.headers });
  out.headers.append('set-cookie', `gsc_nonce=${nonce}; Path=/api/body-shop/traffic/google; HttpOnly; Secure; SameSite=Lax; Max-Age=900`);
  return out;
}
