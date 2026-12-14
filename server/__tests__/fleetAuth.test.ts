import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// Test signing key: the fleet-auth client reads FLEET_AUTH_PUBKEY when it loads, so set it before importing the app.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
process.env.FLEET_AUTH_PUBKEY = publicKey.export({ format: 'jwk' }).x;
const { extractSessionCookie, makeTestApp, registerUser } = await import('./helpers.js');
type TestApp = ReturnType<typeof makeTestApp>;

const TICKET_HOST = '2048.zyroi.com';
const COOKIE_HOST = '2084.4mn.org';
function mint(extra: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({ v: 1, sub: 'ben', iat: now, exp: now + 60, jti: randomBytes(9).toString('base64url'), aud: TICKET_HOST, ...extra })
  ).toString('base64url');
  return `fa1.${body}.${sign(null, Buffer.from(`fa1.${body}`), privateKey).toString('base64url')}`;
}
const cbPath = (ticket: string, ret = '/') =>
  `/__fleet-auth/callback?ticket=${encodeURIComponent(ticket)}&return=${encodeURIComponent(ret)}`;

describe('fleet-auth', () => {
  let t: TestApp;
  const callback = (ticket: string, ret = '/', host = TICKET_HOST) => request(t.app).get(cbPath(ticket, ret)).set('Host', host);

  beforeEach(() => {
    t = makeTestApp({
      overrides: { adminUsername: 'boss', adminPassword: 'boss-password-123', fleetAuthHosts: [TICKET_HOST, COOKIE_HOST] },
    });
  });
  afterEach(() => t.cleanup());

  it('a valid ticket signs in as the ADMIN_USERNAME admin and redirects to the return path', async () => {
    const res = await callback(mint(), '/sim?x=1');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/sim?x=1');
    const me = await request(t.app).get('/api/auth/me').set('Cookie', extractSessionCookie(res.headers['set-cookie']));
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ username: 'boss', isAdmin: true });
  });

  it('works on the second hostname with a ticket for that host', async () => {
    expect((await callback(mint({ aud: COOKIE_HOST }), '/', COOKIE_HOST)).status).toBe(302);
  });

  it('refuses replayed, expired, wrong-audience, wrong-host and junk tickets', async () => {
    const ticket = mint();
    expect((await callback(ticket)).status).toBe(302);
    expect((await callback(ticket)).status).toBe(401);
    expect((await callback(mint({ exp: Math.floor(Date.now() / 1000) - 1 }))).status).toBe(401);
    expect((await callback(mint({ aud: COOKIE_HOST }))).status).toBe(401);
    expect((await callback(mint({ aud: '*.4mn.org' }), '/', COOKIE_HOST)).status).toBe(401);
    expect((await callback(mint({ sub: 'eve' }))).status).toBe(401);
    expect((await callback(mint({ aud: 'evil.example' }), '/', 'evil.example')).status).toBe(401);
    expect((await callback('junk')).status).toBe(401);
  });

  it('blocks open redirects', async () => {
    for (const ret of ['//evil.com', 'https://evil.com', '/\\evil.com', 'evil']) {
      expect((await callback(mint(), ret)).headers.location).toBe('/');
    }
  });

  it('a valid fa cookie on the 4mn.org host signs in as the admin; not on zyroi.com', async () => {
    const fa = `fa=${mint({ aud: '*.4mn.org' })}`;
    const ok = await request(t.app).get('/api/auth/me').set('Host', COOKIE_HOST).set('Cookie', fa);
    expect(ok.status).toBe(200);
    expect(ok.body.user.username).toBe('boss');
    expect(String(ok.headers['set-cookie'])).toMatch(/^session=/);
    expect((await request(t.app).get('/api/auth/me').set('Host', TICKET_HOST).set('Cookie', fa)).status).toBe(401);
  });

  it('no cookie, a bad cookie, a normal user session, and no admin configured all behave as before', async () => {
    expect((await request(t.app).get('/api/auth/me').set('Host', COOKIE_HOST)).status).toBe(401);
    const bad = `fa=${mint({ aud: '*.example.com' })}`;
    expect((await request(t.app).get('/api/auth/me').set('Host', COOKIE_HOST).set('Cookie', bad)).status).toBe(401);
    const alice = await registerUser(t.app, 'alice');
    const me = await request(t.app).get('/api/auth/me').set('Host', COOKIE_HOST).set('Cookie', `${alice}; fa=${mint({ aud: '*.4mn.org' })}`);
    expect(me.body.user.username).toBe('alice');
    const none = makeTestApp({ overrides: { fleetAuthHosts: [TICKET_HOST] } });
    try {
      expect((await request(none.app).get(cbPath(mint())).set('Host', TICKET_HOST)).status).toBe(401);
    } finally {
      none.cleanup();
    }
  });
});
