// SPDX-License-Identifier: AGPL-3.0-or-later
// Sign-in through OpenID Connect against a fake provider with its own keys and discovery document.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OidcConfigError, OidcProvider, SYSTEM_SUBJECT, createServer, log, oidcConfigFromEnv, subjectRef, type OidcConfig } from '@servry/core';
import { createPlatform } from '../src/app.ts';
import { testDb } from '../../../packages/core/test/helpers/db.ts';

const SECRET = 'a-session-secret-of-at-least-32-bytes!';

interface Key {
  kid: string;
  alg: 'RS256' | 'ES256';
  priv: KeyObject;
  jwk: Record<string, unknown>;
}

function makeKey(kid: string, alg: 'RS256' | 'ES256' = 'RS256'): Key {
  const { privateKey, publicKey } =
    alg === 'RS256' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { kid, alg, priv: privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg } };
}

function jwt(key: Key, claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const input = `${b64({ alg: key.alg, kid: key.kid, typ: 'JWT', ...header })}.${b64(claims)}`;
  const sig = sign('sha256', Buffer.from(input), key.alg === 'ES256' ? { key: key.priv, dsaEncoding: 'ieee-p1363' } : key.priv);
  return `${input}.${sig.toString('base64url')}`;
}

interface FakeProvider {
  issuer: string;
  keys: Key[];
  jwksFetches: number;
  idToken: (nonce: string) => string;
  pending: Map<string, { nonce: string; challenge: string }>;
  tokenRequests: URLSearchParams[];
  token(extra?: Record<string, unknown>, key?: Key): string;
  approve(authorizeUrl: string): { code: string; state: string };
}

/** A small OIDC provider: discovery, JWKS and a token endpoint that checks PKCE and returns a prepared ID token. */
async function fakeProvider(t: { after: (fn: () => void) => void }): Promise<FakeProvider> {
  const fp: FakeProvider = {
    issuer: '',
    keys: [makeKey('k1')],
    jwksFetches: 0,
    /** Builds the ID token for a code; gets the nonce from the authorization request. */
    idToken: (nonce: string): string => fp.token({ nonce }),
    pending: new Map(),
    tokenRequests: [],
    token(extra: Record<string, unknown> = {}, key = fp.keys[0]!): string {
      const now = Math.floor(Date.now() / 1000);
      return jwt(key, { iss: fp.issuer, sub: 'sub-fatima', aud: 'servry', iat: now, exp: now + 300, name: 'Fatima El Amrani', ...extra });
    },
    /** Plays the user at the provider: approves an authorization request and returns the code. */
    approve(authorizeUrl: string): { code: string; state: string } {
      const u = new URL(authorizeUrl);
      const code = `code-${fp.pending.size + 1}-${Math.random().toString(36).slice(2)}`;
      fp.pending.set(code, { nonce: u.searchParams.get('nonce')!, challenge: u.searchParams.get('code_challenge')! });
      return { code, state: u.searchParams.get('state')! };
    },
  };
  const server: Server = createHttpServer(async (req, res) => {
    const url = new URL(req.url!, fp.issuer);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/realms/test/.well-known/openid-configuration') {
      return json(200, {
        issuer: fp.issuer,
        authorization_endpoint: `${fp.issuer}/auth`,
        token_endpoint: `${fp.issuer}/token`,
        jwks_uri: `${fp.issuer}/jwks`,
        end_session_endpoint: `${fp.issuer}/logout`,
      });
    }
    if (url.pathname === '/realms/test/jwks') {
      fp.jwksFetches++;
      return json(200, { keys: fp.keys.map((k) => k.jwk) });
    }
    if (url.pathname === '/realms/test/token' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      const form = new URLSearchParams(body);
      fp.tokenRequests.push(form);
      const p = fp.pending.get(form.get('code') ?? '');
      fp.pending.delete(form.get('code') ?? '');
      if (req.headers.authorization !== `Basic ${Buffer.from('servry:client-secret').toString('base64')}`) return json(401, { error: 'invalid_client' });
      if (!p || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== p.challenge) {
        return json(400, { error: 'invalid_grant' });
      }
      return json(200, { access_token: 'opaque', token_type: 'Bearer', id_token: fp.idToken(p.nonce) });
    }
    json(404, { error: 'not found' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  fp.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/realms/test`;
  return fp;
}

async function start(t: { after: (fn: () => void) => void }, cfg: Partial<OidcConfig> = {}) {
  const fp = await fakeProvider(t);
  const p = await createPlatform(await testDb());
  await p.seed();
  await p.records.update(SYSTEM_SUBJECT, 'user', 'u-fatima', { oidc_subject: 'sub-fatima' });
  const config: OidcConfig = {
    issuer: fp.issuer,
    clientId: 'servry',
    clientSecret: 'client-secret',
    redirectUri: 'http://servry.test/api/auth/oidc/callback',
    scopes: ['openid', 'profile', 'email'],
    audience: [],
    autoCreate: null,
    defaultRoles: [],
    claim: 'groups',
    subjectClaim: 'sub',
    roleMap: null,
    groupMap: null,
    displayName: 'Test SSO',
    sessionSeconds: 3600,
    sessionSecret: SECRET,
    ...cfg,
  };
  const oidc = new OidcProvider(config);
  const server = createServer(p, { oidc });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, init: RequestInit = {}) => fetch(base + path, { redirect: 'manual', ...init });
  /** The whole browser flow; returns the session cookie (or null) and where Servry sent the browser. */
  const signIn = async (approve: (url: string) => { code: string; state: string } = fp.approve) => {
    const login = await call('/api/auth/oidc/login?return=/%23/cases');
    assert.equal(login.status, 302);
    const loginCookie = login.headers.getSetCookie()[0]!.split(';')[0]!;
    const { code, state } = approve(login.headers.get('location')!);
    const cb = await call(`/api/auth/oidc/callback?code=${code}&state=${state}`, { headers: { cookie: loginCookie } });
    const session = cb.headers.getSetCookie().find((c) => c.startsWith('servry_session=') && !c.startsWith('servry_session=;'));
    return { status: cb.status, location: cb.headers.get('location'), session: session ? session.split(';')[0]! : null, loginCookie, code, state, cookies: cb.headers.getSetCookie() };
  };
  return { p, fp, base, call, signIn, oidc };
}

test('OIDC: the sign-in page learns whether single sign-on is on', async (t) => {
  const { call } = await start(t);
  assert.deepEqual(await (await call('/api/auth/config')).json(), { oidc: { name: 'Test SSO', login: '/api/auth/oidc/login' } });
});

test('OIDC: a valid sign-in with PKCE, state and nonce gives a session cookie', async (t) => {
  const { call, signIn, fp } = await start(t);
  const login = await call('/api/auth/oidc/login');
  const auth = new URL(login.headers.get('location')!);
  assert.equal(auth.origin + auth.pathname, `${fp.issuer}/auth`);
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('scope'), 'openid profile email');
  assert.ok(auth.searchParams.get('state') && auth.searchParams.get('nonce'));
  assert.match(login.headers.getSetCookie()[0]!, /^servry_oidc=.+; Path=\/api\/auth\/oidc; HttpOnly; SameSite=Lax; Max-Age=600$/);

  const r = await signIn();
  assert.equal(r.status, 302);
  assert.equal(r.location, '/#/cases');
  assert.ok(r.session, 'session cookie set');
  assert.ok(r.cookies.some((c) => c.startsWith('servry_session=') && c.includes('HttpOnly') && c.includes('SameSite=Lax')));
  assert.equal(fp.tokenRequests[0]!.get('redirect_uri'), 'http://servry.test/api/auth/oidc/callback');

  const me = await call('/api/me', { headers: { cookie: r.session! } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).subject.id, 'u-fatima');

  // Changes with only a cookie must come from Servry's own pages.
  const body = JSON.stringify({ subject: 'From a cookie', account: (await (await call('/api/t/account?limit=1', { headers: { cookie: r.session! } })).json()).rows[0].id });
  const headers = { cookie: r.session!, 'content-type': 'application/json' };
  assert.equal((await call('/api/t/case', { method: 'POST', headers, body })).status, 403);
  assert.equal((await call('/api/t/case', { method: 'POST', headers: { ...headers, 'sec-fetch-site': 'cross-site' }, body })).status, 403);
  assert.equal((await call('/api/t/case', { method: 'POST', headers: { ...headers, 'sec-fetch-site': 'same-origin' }, body })).status, 201);

  // Sign out clears the cookie and points to the provider's end-session endpoint.
  const out = await call('/api/auth/logout', { method: 'POST', headers: { cookie: r.session! } });
  assert.match(out.headers.getSetCookie()[0]!, /^servry_session=; .*Max-Age=0/);
  assert.match((await out.json()).endSession, /\/logout\?client_id=servry&post_logout_redirect_uri=http%3A%2F%2Fservry.test%2F$/);
});

test('OIDC: a tampered or foreign session cookie is not a sign-in', async (t) => {
  const { p, call, signIn } = await start(t);
  const { session } = await signIn();
  const [name, value] = session!.split('=') as [string, string];
  const [body, mac] = value.split('.') as [string, string];
  const forged = Buffer.from(JSON.stringify({ uid: 'u-anne', exp: 9_999_999_999 })).toString('base64url');
  assert.equal((await call('/api/me', { headers: { cookie: `${name}=${forged}.${mac}` } })).status, 401);
  assert.equal((await call('/api/me', { headers: { cookie: `${name}=${body}.${mac}x` } })).status, 401);
  assert.equal((await call('/api/me', { headers: { cookie: session! } })).status, 200);
  // A deactivated user loses access at once, even with a valid cookie.
  await p.records.update(SYSTEM_SUBJECT, 'user', 'u-fatima', { active: false });
  assert.equal((await call('/api/me', { headers: { cookie: session! } })).status, 401);
});

test('OIDC: a state can be used only once, and must match the login cookie', async (t) => {
  const { call, signIn, fp } = await start(t);
  const first = await signIn();
  assert.ok(first.session);
  // Replaying the same callback (same cookie, same state, a fresh code) fails.
  const again = fp.approve(`${fp.issuer}/auth?state=${first.state}&nonce=x&code_challenge=y`);
  const replay = await call(`/api/auth/oidc/callback?code=${again.code}&state=${first.state}`, { headers: { cookie: first.loginCookie } });
  assert.equal(replay.status, 302);
  assert.equal(replay.headers.get('location'), '/?signin=failed');
  assert.ok(!replay.headers.getSetCookie().some((c) => c.startsWith('servry_session=') && !c.startsWith('servry_session=;')));
  // A state without its login cookie fails as well.
  const r = await signIn((url) => ({ ...fp.approve(url), state: 'not-the-state' }));
  assert.equal(r.location, '/?signin=failed');
  assert.equal(r.session, null);
});

test('OIDC: expired ID token, wrong audience, wrong nonce and wrong signature are refused', async (t) => {
  const { signIn, fp } = await start(t);
  const now = Math.floor(Date.now() / 1000);
  const cases: Record<string, (nonce: string) => string> = {
    expired: (nonce) => fp.token({ nonce, exp: now - 600 }),
    audience: (nonce) => fp.token({ nonce, aud: 'another-app' }),
    nonce: () => fp.token({ nonce: 'wrong' }),
    issuer: (nonce) => fp.token({ nonce, iss: 'https://evil.example' }),
    // Same kid, other private key.
    signature: (nonce) => fp.token({ nonce }, { ...makeKey('k1'), kid: 'k1' }),
    none: (nonce) => {
      const t = fp.token({ nonce }).split('.');
      return `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url')}.${t[1]}.`;
    },
    hmac: (nonce) => {
      const t = fp.token({ nonce }).split('.');
      return `${Buffer.from(JSON.stringify({ alg: 'HS256', kid: 'k1' })).toString('base64url')}.${t[1]}.${t[2]}`;
    },
  };
  for (const [name, make] of Object.entries(cases)) {
    fp.idToken = make;
    const r = await signIn();
    assert.equal(r.location, '/?signin=failed', name);
    assert.equal(r.session, null, name);
  }
});

test('OIDC: ES256 keys and key rotation at the provider', async (t) => {
  const { signIn, fp } = await start(t);
  assert.ok((await signIn()).session);
  const fetches = fp.jwksFetches;
  // The provider rotates to a new EC key; Servry fetches the key set again for the unknown kid.
  fp.keys = [makeKey('k2', 'ES256')];
  fp.idToken = (nonce) => fp.token({ nonce }, fp.keys[0]);
  assert.ok((await signIn()).session);
  assert.equal(fp.jwksFetches, fetches + 1);
});

test('OIDC: a user without a link cannot sign in unless automatic creation is on', async (t) => {
  const { signIn, fp } = await start(t);
  fp.idToken = (nonce) => fp.token({ nonce, sub: 'sub-unknown' });
  assert.equal((await signIn()).session, null);
});

test('OIDC: a refused sign-in logs the reason and a subject reference, never the subject', async (t) => {
  const { p, signIn, fp } = await start(t);
  const lines: string[] = [];
  log.configure({ format: 'json', write: (line) => lines.push(line) });
  t.after(() => log.reset());

  fp.idToken = (nonce) => fp.token({ nonce, sub: 'noor@example.test' });
  assert.equal((await signIn()).session, null);
  const unlinked = lines.map((l) => JSON.parse(l)).find((r) => String(r.msg).includes('no Servry user is linked'));
  assert.ok(unlinked, 'refusal logged');
  assert.match(unlinked.msg, /automatic creation is off/);
  assert.equal(subjectRef('noor@example.test'), createHash('sha256').update('noor@example.test').digest('hex').slice(0, 12));
  assert.ok(JSON.stringify(unlinked).includes(subjectRef('noor@example.test')));
  assert.ok(!lines.some((l) => l.includes('noor@example.test')), 'the subject itself is not logged');

  lines.length = 0;
  await p.records.update(SYSTEM_SUBJECT, 'user', 'u-fatima', { active: false });
  fp.idToken = (nonce) => fp.token({ nonce });
  assert.equal((await signIn()).session, null);
  const inactive = lines.map((l) => JSON.parse(l)).find((r) => String(r.msg).includes('deactivated'));
  assert.ok(inactive, 'deactivated user logged');
  assert.ok(JSON.stringify(inactive).includes('u-fatima'));
  assert.ok(!lines.some((l) => l.includes('sub-fatima')));
});

test('OIDC: automatic creation with roles and groups from the groups claim', async (t) => {
  const { p, call, signIn, fp } = await start(t, {
    autoCreate: 'staff',
    roleMap: { 'servry-agents': ['agent'], 'servry-admins': ['admin'] },
    groupMap: { 'support-nl': ['g-support'], enterprise: ['g-enterprise'] },
  });
  fp.idToken = (nonce) => fp.token({ nonce, sub: 'sub-new', name: 'Noor Hendriks', email: 'noor@example.test', groups: ['servry-agents', 'support-nl', 'other'] });
  const r = await signIn();
  const me = await (await call('/api/me', { headers: { cookie: r.session! } })).json();
  assert.equal(me.subject.name, 'Noor Hendriks');
  assert.deepEqual(me.subject.roles.sort(), ['agent', 'staff']);
  assert.deepEqual(me.subject.groups, ['g-support']);
  // At the next sign-in the claim changed: roles and memberships of mapped groups follow it.
  fp.idToken = (nonce) => fp.token({ nonce, sub: 'sub-new', groups: ['servry-admins', 'enterprise'] });
  const r2 = await signIn();
  const me2 = await (await call('/api/me', { headers: { cookie: r2.session! } })).json();
  assert.deepEqual(me2.subject.roles.sort(), ['admin', 'staff']);
  assert.deepEqual(me2.subject.groups, ['g-enterprise']);
  const users = await p.records.find('user', { oidc_subject: 'sub-new' });
  assert.equal(users.length, 1);
});

test('OIDC: bearer JWTs on the API only with a configured audience', async (t) => {
  const off = await start(t);
  const token = off.fp.token({ aud: 'servry-api' });
  assert.equal((await off.call('/api/me', { headers: { authorization: `Bearer ${token}` } })).status, 401);

  const { p, call, fp } = await start(t, { audience: ['servry-api'] });
  const ok = await call('/api/me', { headers: { authorization: `Bearer ${fp.token({ aud: 'servry-api' })}` } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).subject.id, 'u-fatima');
  const bearer = (claims: Record<string, unknown>) => call('/api/me', { headers: { authorization: `Bearer ${fp.token({ aud: 'servry-api', ...claims })}` } });
  assert.equal((await bearer({ aud: 'servry' })).status, 401, 'ID token audience is not an API audience');
  assert.equal((await bearer({ exp: Math.floor(Date.now() / 1000) - 600 })).status, 401);
  assert.equal((await bearer({ sub: 'sub-unknown' })).status, 401, 'never created through the API');
  // Servry API tokens keep working next to JWTs.
  const apiToken = await p.issueToken('u-joris');
  const viaToken = await call('/api/me', { headers: { authorization: `Bearer ${apiToken}` } });
  assert.equal((await viaToken.json()).subject.id, 'u-joris');
});

test('OIDC: configuration from environment variables', () => {
  assert.equal(oidcConfigFromEnv({}), null);
  const env = {
    SERVRY_OIDC_ISSUER: 'https://sso.example/realms/servry',
    SERVRY_OIDC_CLIENT_ID: 'servry',
    SERVRY_OIDC_REDIRECT_URI: 'https://servry.example/api/auth/oidc/callback',
    SERVRY_SESSION_SECRET: SECRET,
    SERVRY_OIDC_ROLE_MAP: '{"helpdesk":"agent","admins":["admin"]}',
    SERVRY_OIDC_SCOPES: 'profile email groups',
  };
  const cfg = oidcConfigFromEnv(env)!;
  assert.deepEqual(cfg.roleMap, { helpdesk: ['agent'], admins: ['admin'] });
  assert.deepEqual(cfg.scopes, ['openid', 'profile', 'email', 'groups']);
  assert.equal(cfg.autoCreate, null);
  assert.equal(cfg.sessionSeconds, 8 * 3600);
  assert.throws(() => oidcConfigFromEnv({ ...env, SERVRY_SESSION_SECRET: 'short' }), OidcConfigError);
  assert.throws(() => oidcConfigFromEnv({ ...env, SERVRY_OIDC_REDIRECT_URI: 'https://servry.example/callback' }), OidcConfigError);
  assert.throws(() => oidcConfigFromEnv({ ...env, SERVRY_OIDC_ROLE_MAP: '[1]' }), OidcConfigError);
  assert.throws(() => oidcConfigFromEnv({ ...env, SERVRY_OIDC_AUTO_CREATE: 'yes' }), OidcConfigError);
  assert.throws(() => oidcConfigFromEnv({ SERVRY_OIDC_ISSUER: env.SERVRY_OIDC_ISSUER }), /SERVRY_OIDC_CLIENT_ID/);
});

test('OIDC: a user provisioned through SCIM is linked at the first sign-in by externalId, also on another claim', async (t) => {
  const { p, call, signIn, fp } = await start(t, { subjectClaim: 'oid' });
  const user = await p.records.create(SYSTEM_SUBJECT, 'user', { name: 'Provisioned', kind: 'staff', external_id: 'oid-123', user_name: 'prov@example.test' });
  fp.idToken = (nonce) => fp.token({ nonce, sub: 'pairwise-sub', oid: 'oid-123' });
  const r = await signIn();
  const me = await (await call('/api/me', { headers: { cookie: r.session! } })).json();
  assert.equal(me.subject.id, user.id);
  assert.equal((await p.records.load('user', String(user.id)))!.oidc_subject, 'oid-123');
  // Without the claim, nobody signs in.
  fp.idToken = (nonce) => fp.token({ nonce });
  assert.equal((await signIn()).session, null);
});
