// SPDX-License-Identifier: AGPL-3.0-or-later
// Sign-in through OpenID Connect (OIDC Core 1.0 and Discovery 1.0), for any standard provider such as Keycloak, Dex,
// Authentik or Microsoft Entra ID. Without npm packages: discovery and the JSON Web Key Set over fetch, the tokens
// verified with node:crypto (see jwt.ts).
//
// - Web interface: Authorization Code flow with PKCE (S256), state and nonce. After a valid ID token Servry sets its
//   own signed session cookie (see session.ts); the provider's tokens are not kept.
// - API: 'Authorization: Bearer <JWT>' from the same provider, next to the Servry API tokens. Only when an audience
//   is configured (SERVRY_OIDC_AUDIENCE), so a token meant for another application is never accepted.
// - Users are linked on the 'sub' claim (user.oidc_subject). Optionally a user is created at the first sign-in, and
//   roles and group memberships follow a claim through an explicit mapping.

import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Platform, Route } from '../platform.ts';
import type { Subject } from '../access/compile.ts';
import { SYSTEM_SUBJECT } from '../access/engine.ts';
import { ServryError, UnauthorizedError } from '../errors.ts';
import { log } from '../otel/log.ts';
import { CookieSigner, cookie, readCookie } from './session.ts';
import { JwtError, checkClaims, decodeJwt, verifySignature, type Jwk, type JwtClaims } from './jwt.ts';

export interface OidcConfig {
  /** The issuer exactly as the provider names itself ('iss'), for example https://keycloak.example/realms/servry. */
  issuer: string;
  clientId: string;
  /** Absent for a public client (PKCE only). */
  clientSecret?: string;
  /** The callback URL registered at the provider: <public URL>/api/auth/oidc/callback. */
  redirectUri: string;
  scopes: string[];
  /** Accept access tokens (JWT) with one of these audiences on the API. Empty: no bearer JWTs. */
  audience: string[];
  /** Create an unknown user at the first sign-in, as 'staff' or 'customer'; null: only linked users may sign in. */
  autoCreate: 'staff' | 'customer' | null;
  /** Roles for a user created at sign-in. */
  defaultRoles: string[];
  /** The claim with group or role names from the provider (default 'groups'). */
  claim: string;
  /** Claim value -> Servry roles. When set, Servry sets the roles of the user at every sign-in. */
  roleMap: Record<string, string[]> | null;
  /** Claim value -> Servry group ids. When set, memberships of the mapped groups follow the claim at every sign-in. */
  groupMap: Record<string, string[]> | null;
  /** The claim that identifies the user (default 'sub'; 'oid' for Entra ID together with SCIM). */
  subjectClaim: string;
  /** Name on the sign-in button. */
  displayName: string;
  /** Lifetime of the web session in seconds (default 8 hours). */
  sessionSeconds: number;
  /** Key for the session cookie, at least 32 bytes. */
  sessionSecret: string;
}

/** A misconfiguration found at start-up. The message names the variable, never its value. */
export class OidcConfigError extends Error {}

function secretFrom(env: Record<string, string | undefined>, name: string): string | undefined {
  const file = env[`${name}_FILE`];
  if (file) return readFileSync(file, 'utf8').trim();
  return env[name] || undefined;
}

function jsonMap(env: Record<string, string | undefined>, name: string): Record<string, string[]> | null {
  const raw = env[name];
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new OidcConfigError(`${name} is not valid JSON`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new OidcConfigError(`${name} must be a JSON object`);
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const list = Array.isArray(v) ? v : [v];
    if (!list.every((x) => typeof x === 'string' && x)) throw new OidcConfigError(`${name}: every value must be a name or a list of names`);
    out[k] = list as string[];
  }
  return out;
}

const list = (v: string | undefined, fallback: string[] = []) => (v ? v.split(/[\s,]+/).filter(Boolean) : fallback);

/**
 * Reads the OIDC configuration from SERVRY_OIDC_* variables; null when SERVRY_OIDC_ISSUER is not set. Secrets can come
 * from a file (SERVRY_OIDC_CLIENT_SECRET_FILE, SERVRY_SESSION_SECRET_FILE).
 */
export function oidcConfigFromEnv(env: Record<string, string | undefined> = process.env): OidcConfig | null {
  const issuer = env.SERVRY_OIDC_ISSUER;
  if (!issuer) return null;
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new OidcConfigError(`${name} is required when SERVRY_OIDC_ISSUER is set`);
    return v;
  };
  const clientId = need('SERVRY_OIDC_CLIENT_ID');
  const redirectUri = need('SERVRY_OIDC_REDIRECT_URI');
  let redirect: URL;
  try {
    redirect = new URL(redirectUri);
    new URL(issuer);
  } catch {
    throw new OidcConfigError('SERVRY_OIDC_ISSUER and SERVRY_OIDC_REDIRECT_URI must be absolute URLs');
  }
  if (redirect.pathname !== '/api/auth/oidc/callback') throw new OidcConfigError('SERVRY_OIDC_REDIRECT_URI must end in /api/auth/oidc/callback');
  const sessionSecret = secretFrom(env, 'SERVRY_SESSION_SECRET');
  if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
    throw new OidcConfigError('SERVRY_SESSION_SECRET (or SERVRY_SESSION_SECRET_FILE) of at least 32 bytes is required for OIDC sign-in');
  }
  const autoCreate = env.SERVRY_OIDC_AUTO_CREATE || 'off';
  if (!['off', 'staff', 'customer'].includes(autoCreate)) throw new OidcConfigError('SERVRY_OIDC_AUTO_CREATE must be off, staff or customer');
  const hours = Number(env.SERVRY_SESSION_HOURS ?? 8);
  if (!(hours > 0 && hours <= 24 * 30)) throw new OidcConfigError('SERVRY_SESSION_HOURS must be between 0 and 720');
  const scopes = list(env.SERVRY_OIDC_SCOPES, ['openid', 'profile', 'email']);
  if (!scopes.includes('openid')) scopes.unshift('openid');
  return {
    issuer,
    clientId,
    clientSecret: secretFrom(env, 'SERVRY_OIDC_CLIENT_SECRET'),
    redirectUri,
    scopes,
    audience: list(env.SERVRY_OIDC_AUDIENCE),
    autoCreate: autoCreate === 'off' ? null : (autoCreate as 'staff' | 'customer'),
    defaultRoles: list(env.SERVRY_OIDC_DEFAULT_ROLES),
    claim: env.SERVRY_OIDC_GROUPS_CLAIM || 'groups',
    subjectClaim: env.SERVRY_OIDC_SUBJECT_CLAIM || 'sub',
    roleMap: jsonMap(env, 'SERVRY_OIDC_ROLE_MAP'),
    groupMap: jsonMap(env, 'SERVRY_OIDC_GROUP_MAP'),
    displayName: env.SERVRY_OIDC_NAME || 'single sign-on',
    sessionSeconds: Math.round(hours * 3600),
    sessionSecret,
  };
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
  id_token_signing_alg_values_supported?: string[];
}

const SESSION_COOKIE = 'servry_session';
const LOGIN_COOKIE = 'servry_oidc';
const LOGIN_SECONDS = 600;

/** The provider: discovery, keys (cached, refreshed on an unknown key id), token checks and the routes. */
export class OidcProvider {
  readonly config: OidcConfig;
  readonly signer: CookieSigner;
  readonly secureCookies: boolean;
  #fetch: typeof fetch;
  #discovery: { value: Discovery; at: number } | null = null;
  #keys: { value: Jwk[]; at: number } | null = null;
  #keysRefreshed = 0;
  /** States that were already used, until they expire: a callback can be completed only once. */
  #usedStates = new Map<string, number>();
  #now: () => number;

  constructor(config: OidcConfig, opts: { fetch?: typeof fetch; now?: () => number } = {}) {
    this.config = config;
    this.signer = new CookieSigner(config.sessionSecret);
    this.secureCookies = new URL(config.redirectUri).protocol === 'https:';
    this.#fetch = opts.fetch ?? fetch;
    this.#now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  }

  async #getJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
    const res = await this.#fetch(url, { ...init, signal: AbortSignal.timeout(10_000), redirect: 'error' });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || typeof body !== 'object') {
      throw new Error(`The OIDC provider answered ${res.status} at ${new URL(url).origin}${new URL(url).pathname}`);
    }
    return body as Record<string, unknown>;
  }

  /** The discovery document, cached for an hour. Its issuer must be the configured issuer exactly. */
  async discovery(): Promise<Discovery> {
    if (this.#discovery && this.#now() - this.#discovery.at < 3600) return this.#discovery.value;
    const url = `${this.config.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
    const doc = (await this.#getJson(url)) as unknown as Discovery;
    if (doc.issuer !== this.config.issuer) throw new Error('The issuer in the OIDC discovery document does not match SERVRY_OIDC_ISSUER');
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
      if (typeof doc[k] !== 'string') throw new Error(`The OIDC discovery document has no ${k}`);
    }
    this.#discovery = { value: doc, at: this.#now() };
    return doc;
  }

  async #jwks(force: boolean): Promise<Jwk[]> {
    const now = this.#now();
    if (!force && this.#keys && now - this.#keys.at < 3600) return this.#keys.value;
    const body = await this.#getJson((await this.discovery()).jwks_uri);
    const keys = Array.isArray(body.keys) ? (body.keys as Jwk[]).filter((k) => k && typeof k.kty === 'string') : [];
    this.#keys = { value: keys, at: now };
    return keys;
  }

  /** Verifies a token's signature; on an unknown key it fetches the key set again (key rotation), at most every 30 s. */
  async #verifySigned(token: string): Promise<JwtClaims> {
    const jwt = decodeJwt(token);
    if (verifySignature(jwt, await this.#jwks(false))) return jwt.claims;
    const now = this.#now();
    if (now - this.#keysRefreshed >= 30) {
      this.#keysRefreshed = now;
      if (verifySignature(jwt, await this.#jwks(true))) return jwt.claims;
    }
    throw new JwtError('no matching key');
  }

  /** Checks an ID token from the token endpoint (OIDC Core 3.1.3.7). */
  async verifyIdToken(token: string, nonce: string): Promise<JwtClaims> {
    const claims = await this.#verifySigned(token);
    checkClaims(claims, { issuer: this.config.issuer, audience: [this.config.clientId], nonce, now: this.#now() });
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (aud.length > 1 && claims.azp !== undefined && claims.azp !== this.config.clientId) throw new JwtError('wrong authorized party');
    return claims;
  }

  /** Checks an access token on the API; null when this installation accepts no bearer JWTs. */
  async verifyAccessToken(token: string): Promise<JwtClaims | null> {
    if (!this.config.audience.length) return null;
    const claims = await this.#verifySigned(token);
    checkClaims(claims, { issuer: this.config.issuer, audience: this.config.audience, now: this.#now() });
    return claims;
  }

  #markUsed(state: string, exp: number): boolean {
    const now = this.#now();
    for (const [s, e] of this.#usedStates) if (e < now) this.#usedStates.delete(s);
    if (this.#usedStates.has(state)) return false;
    this.#usedStates.set(state, exp);
    return true;
  }

  /** The user of a session cookie, or null. */
  sessionUser(req: IncomingMessage): string | null {
    const data = this.signer.verify('session', readCookie(req, SESSION_COOKIE), this.#now());
    return data && typeof data.uid === 'string' ? data.uid : null;
  }

  routes(): Route[] {
    const cfg = this.config;
    const redirect = (res: ServerResponse, location: string, cookies: string[]) => {
      res.writeHead(302, { location, 'set-cookie': cookies, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
      res.end();
    };
    const fail = (res: ServerResponse, cookies: string[]) => redirect(res, '/?signin=failed', cookies);
    const clearLogin = cookie(LOGIN_COOKIE, '', { path: '/api/auth/oidc', maxAge: 0, secure: this.secureCookies });
    return [
      {
        method: 'GET',
        path: '/api/auth/oidc/login',
        auth: 'none',
        handler: async ({ res, query }) => {
          const doc = await this.discovery();
          const state = randomBytes(24).toString('base64url');
          const nonce = randomBytes(24).toString('base64url');
          const verifier = randomBytes(48).toString('base64url');
          // Only a same-site path, so the sign-in cannot be used to send people to another site.
          const back = query.get('return') ?? '/';
          const ret = /^\/(?![/\\])[^\s]*$/.test(back) ? back : '/';
          const exp = this.#now() + LOGIN_SECONDS;
          const login = this.signer.sign('login', { state, nonce, verifier, ret }, exp);
          const url = new URL(doc.authorization_endpoint);
          url.searchParams.set('response_type', 'code');
          url.searchParams.set('client_id', cfg.clientId);
          url.searchParams.set('redirect_uri', cfg.redirectUri);
          url.searchParams.set('scope', cfg.scopes.join(' '));
          url.searchParams.set('state', state);
          url.searchParams.set('nonce', nonce);
          url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
          url.searchParams.set('code_challenge_method', 'S256');
          redirect(res, url.toString(), [cookie(LOGIN_COOKIE, login, { path: '/api/auth/oidc', maxAge: LOGIN_SECONDS, secure: this.secureCookies })]);
        },
      },
      {
        method: 'GET',
        path: '/api/auth/oidc/callback',
        auth: 'none',
        handler: async ({ req, res, query, platform }) => {
          const login = this.signer.verify('login', readCookie(req, LOGIN_COOKIE), this.#now());
          const state = query.get('state');
          if (!login || !state || state !== login.state || !this.#markUsed(state, Number(login.exp))) {
            log.warn('OIDC sign-in refused: missing, expired, reused or mismatched state');
            return fail(res, [clearLogin]);
          }
          if (query.get('error') || !query.get('code')) {
            log.info(`OIDC sign-in cancelled by the provider (${String(query.get('error') ?? 'no code').slice(0, 64)})`);
            return fail(res, [clearLogin]);
          }
          let claims: JwtClaims;
          try {
            const doc = await this.discovery();
            const form = new URLSearchParams({
              grant_type: 'authorization_code',
              code: query.get('code')!,
              redirect_uri: cfg.redirectUri,
              code_verifier: String(login.verifier),
            });
            const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
            if (cfg.clientSecret) {
              // client_secret_basic (RFC 6749 2.3.1): both parts form-encoded before base64.
              const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, '+');
              headers.authorization = `Basic ${Buffer.from(`${enc(cfg.clientId)}:${enc(cfg.clientSecret)}`).toString('base64')}`;
            } else {
              form.set('client_id', cfg.clientId);
            }
            const tokens = await this.#getJson(doc.token_endpoint, { method: 'POST', headers, body: form.toString() });
            if (typeof tokens.id_token !== 'string') throw new JwtError('no ID token');
            claims = await this.verifyIdToken(tokens.id_token, String(login.nonce));
          } catch (err) {
            log.warn(`OIDC sign-in refused: ${err instanceof JwtError ? err.message : 'token exchange failed'}`, err instanceof JwtError ? {} : { error: err });
            return fail(res, [clearLogin]);
          }
          const userId = await linkUser(platform, cfg, claims, true);
          if (!userId) return fail(res, [clearLogin]);
          const session = this.signer.sign('session', { uid: userId }, this.#now() + cfg.sessionSeconds);
          redirect(res, String(login.ret || '/'), [clearLogin, cookie(SESSION_COOKIE, session, { maxAge: cfg.sessionSeconds, secure: this.secureCookies })]);
        },
      },
      {
        method: 'POST',
        path: '/api/auth/logout',
        auth: 'none',
        handler: async ({ res }) => {
          let endSession: string | null = null;
          try {
            const doc = await this.discovery();
            if (doc.end_session_endpoint) {
              const url = new URL(doc.end_session_endpoint);
              url.searchParams.set('client_id', cfg.clientId);
              url.searchParams.set('post_logout_redirect_uri', new URL('/', cfg.redirectUri).toString());
              endSession = url.toString();
            }
          } catch {
            // Signing out of Servry works without the provider.
          }
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            'set-cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, secure: this.secureCookies }),
          });
          res.end(JSON.stringify({ signedOut: true, endSession }));
        },
      },
    ];
  }
}

function claimValues(claims: JwtClaims, name: string): string[] {
  // A dotted name reaches into nested claims, for example realm_access.roles in Keycloak.
  let v: unknown = claims;
  for (const part of name.split('.')) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[part] : undefined;
  if (typeof v === 'string') return [v];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * Finds the Servry user for the 'sub' of a verified token; at an interactive sign-in it may also create the user and
 * bring roles and groups in line with the mapping. Returns null when nobody may sign in with this token. These are
 * system actions (like the create-admin command), so they go through RecordService with SYSTEM_SUBJECT and appear
 * on the timeline and as events like every other change.
 */
/**
 * A short, stable reference to a subject for logs: the first 12 hex characters of its SHA-256. It lets an operator
 * match a refused sign-in to a user (`printf %s '<sub>' | sha256sum | cut -c1-12`) without writing the subject,
 * which may be personal data such as an e-mail address, to the log.
 */
export function subjectRef(sub: string): string {
  return createHash('sha256').update(sub).digest('hex').slice(0, 12);
}

export async function linkUser(platform: Platform, cfg: OidcConfig, claims: JwtClaims, interactive: boolean): Promise<string | null> {
  const sub = cfg.subjectClaim === 'sub' ? claims.sub : claims[cfg.subjectClaim];
  if (typeof sub !== 'string' || !sub) {
    log.warn(`OIDC sign-in refused: the token has no '${cfg.subjectClaim}' claim`);
    return null;
  }
  let found = await platform.records.find('user', { oidc_subject: sub });
  if (!found.length) {
    // A user provisioned through SCIM carries the provider's id as externalId: link it at the first sign-in.
    const provisioned = await platform.records.find('user', { external_id: sub });
    if (provisioned.length === 1 && !provisioned[0]!.oidc_subject && ['staff', 'customer'].includes(String(provisioned[0]!.kind))) {
      await platform.records.update(SYSTEM_SUBJECT, 'user', String(provisioned[0]!.id), { oidc_subject: sub });
      found = await platform.records.find('user', { oidc_subject: sub });
    }
  }
  if (found.length > 1) {
    log.warn('OIDC sign-in refused: more than one Servry user is linked to the same subject', {
      'servry.oidc.subject_ref': subjectRef(sub),
    });
    return null;
  }
  let user = found[0];
  if (!user) {
    if (!interactive || !cfg.autoCreate) {
      log.info(`OIDC sign-in refused: no Servry user is linked to this subject${interactive ? ' and automatic creation is off' : ''}`, {
        'servry.oidc.subject_ref': subjectRef(sub),
      });
      return null;
    }
    const name = [claims.name, claims.preferred_username, claims.email].find((v) => typeof v === 'string' && v.trim());
    user = await platform.records.create(SYSTEM_SUBJECT, 'user', {
      name: String(name ?? 'New user').slice(0, 200),
      email: typeof claims.email === 'string' && claims.email_verified !== false ? claims.email.slice(0, 320) : null,
      kind: cfg.autoCreate,
      roles: cfg.roleMap ? mappedRoles(cfg, claims) : cfg.defaultRoles,
      oidc_subject: sub,
    });
  } else if (!user.active) {
    log.info('OIDC sign-in refused: the linked Servry user is deactivated', { 'servry.user': String(user.id) });
    return null;
  } else if (interactive && cfg.roleMap) {
    const roles = mappedRoles(cfg, claims);
    const current = Array.isArray(user.roles) ? user.roles.map(String) : [];
    if (roles.join('\n') !== [...current].sort().join('\n')) await platform.records.update(SYSTEM_SUBJECT, 'user', String(user.id), { roles });
  }
  if (interactive && cfg.groupMap) await syncGroups(platform, cfg, claims, String(user.id));
  return String(user.id);
}

function mappedRoles(cfg: OidcConfig, claims: JwtClaims): string[] {
  const roles = new Set(cfg.defaultRoles);
  for (const v of claimValues(claims, cfg.claim)) for (const r of cfg.roleMap?.[v] ?? []) roles.add(r);
  return [...roles].sort();
}

async function syncGroups(platform: Platform, cfg: OidcConfig, claims: JwtClaims, userId: string): Promise<void> {
  const managed = new Set(Object.values(cfg.groupMap!).flat());
  const wanted = new Set<string>();
  for (const v of claimValues(claims, cfg.claim)) for (const g of cfg.groupMap![v] ?? []) wanted.add(g);
  const current = await platform.records.find('group_member', { user: userId });
  for (const m of current) {
    const g = String(m.group);
    if (managed.has(g) && !wanted.has(g)) await platform.records.delete(SYSTEM_SUBJECT, 'group_member', String(m.id));
    wanted.delete(g);
  }
  for (const g of wanted) {
    if (!(await platform.records.load('group', g))) {
      log.warn(`SERVRY_OIDC_GROUP_MAP names group ${g}, which does not exist`);
      continue;
    }
    await platform.records.create(SYSTEM_SUBJECT, 'group_member', { group: g, user: userId });
  }
}

/** The Servry user for a bearer JWT on the API, or null when the token is not one this installation accepts. */
export async function subjectForJwt(platform: Platform, provider: OidcProvider, token: string): Promise<Subject | null> {
  let claims: JwtClaims | null;
  try {
    claims = await provider.verifyAccessToken(token);
  } catch (err) {
    if (err instanceof JwtError) {
      log.debug(`Bearer token refused: ${err.message}`);
      throw new UnauthorizedError('Invalid or expired token');
    }
    throw new ServryError(503, 'The sign-in provider is not reachable');
  }
  if (!claims) return null;
  const id = await linkUser(platform, provider.config, claims, false);
  return id ? platform.subjectFor(id) : null;
}

