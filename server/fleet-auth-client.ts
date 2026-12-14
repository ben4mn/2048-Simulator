// fleet-auth client, v1 (TypeScript twin of fleet-auth-client.mjs, for Next.js / TS apps).
// Copied from github.com/ben4mn/fleet-auth (client/fleet-auth-client.ts); keep every copy in step
// with that file rather than editing it in place. Zero dependencies, node:crypto only (server-side
// only: route handlers, middleware on the Node runtime, not the Edge runtime). Contract: SPEC.md.
//
// Never log tokens or tickets.
import { createPublicKey, verify, type KeyObject } from 'node:crypto';

export interface FleetTokenPayload {
  v: 1;
  sub: 'ben';
  iat: number;
  exp: number;
  jti: string;
  aud: string;
}

const BAKED_PUBKEY = 'S8Y1lhqa1LoN8ifC-DxaI15m9IAU7z2vdgglwsjbR5w';
export const FLEET_AUTH_PUBKEY: string = (typeof process !== 'undefined' && process.env && process.env.FLEET_AUTH_PUBKEY) || BAKED_PUBKEY;
export const FLEET_AUTH_URL = 'https://auth.4mn.org';
const COOKIE_AUD = '*.4mn.org';

let keyCache: { raw: string; key: KeyObject } | null = null;
function publicKey(): KeyObject {
  if (!keyCache || keyCache.raw !== FLEET_AUTH_PUBKEY) {
    keyCache = { raw: FLEET_AUTH_PUBKEY, key: createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: FLEET_AUTH_PUBKEY }, format: 'jwk' }) };
  }
  return keyCache.key;
}

function normHost(host: unknown): string {
  return String(host || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}

/** Verify a fleet-auth token for this app's host. Returns the payload, or null if anything is off. */
export function verifyFleetToken(token: unknown, { aud }: { aud?: string } = {}): FleetTokenPayload | null {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'fa1') return null;
  const [, body, sig] = parts as [string, string, string];
  let payload: any;
  try {
    if (!verify(null, Buffer.from(`fa1.${body}`), publicKey(), Buffer.from(sig, 'base64url'))) return null;
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (!payload || payload.v !== 1 || payload.sub !== 'ben') return null;
  if (!Number.isInteger(payload.exp) || payload.exp <= now) return null;
  if (Number.isInteger(payload.iat) && payload.iat > now + 60) return null;
  const host = normHost(aud);
  if (!host || typeof payload.aud !== 'string') return null;
  if (payload.aud !== host && !(payload.aud === COOKIE_AUD && host.endsWith('.4mn.org'))) return null;
  return payload as FleetTokenPayload;
}

/** The token from the `fa` cookie in a Cookie header, or null. */
export function readFleetCookie(cookieHeader: string | null | undefined): string | null {
  if (typeof cookieHeader !== 'string') return null;
  for (const part of cookieHeader.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === 'fa') {
      const v = part.slice(i + 1).trim();
      return v.startsWith('fa1.') ? v : null;
    }
  }
  return null;
}

/** Where to send the browser to sign in. returnUrl: absolute https URL on this app. */
export function ssoUrl(returnUrl: string): string {
  return `${FLEET_AUTH_URL}/sso?return=${encodeURIComponent(String(returnUrl))}`;
}

const seen = new Map<string, number>(); // jti -> exp (unix s)

/** Verify a /__fleet-auth/callback ticket for this host and use it up. Payload or null. */
export function consumeTicket(ticket: unknown, host: string): FleetTokenPayload | null {
  const payload = verifyFleetToken(ticket, { aud: host });
  if (!payload || payload.aud !== normHost(host) || typeof payload.jti !== 'string') return null;
  const now = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of seen) if (exp <= now) seen.delete(jti);
  if (seen.has(payload.jti)) return null;
  seen.set(payload.jti, payload.exp);
  return payload;
}
