// SPDX-License-Identifier: AGPL-3.0-or-later
// JSON Web Tokens (RFC 7519) signed with JWS (RFC 7515), verified with node:crypto against a JSON Web Key Set
// (RFC 7517). Only asymmetric algorithms are accepted: RS256/384/512, PS256/384/512 and ES256/384/512. 'none' and the
// HMAC algorithms are always refused, so a public key can never be misused as a shared secret.

import { createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto';

export interface Jwk {
  kty: string;
  kid?: string;
  use?: string;
  alg?: string;
  [key: string]: unknown;
}

export interface JwtClaims {
  iss?: string;
  sub?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
  nonce?: string;
  azp?: string;
  [key: string]: unknown;
}

export interface DecodedJwt {
  header: { alg: string; kid?: string; typ?: string; [key: string]: unknown };
  claims: JwtClaims;
  signingInput: string;
  signature: Buffer;
}

/** Why a token was refused. The reason goes to the debug log only, never to the client. */
export class JwtError extends Error {}

const ALGS: Record<string, { hash: string; kty: string; pss?: boolean; ec?: boolean }> = {
  RS256: { hash: 'sha256', kty: 'RSA' },
  RS384: { hash: 'sha384', kty: 'RSA' },
  RS512: { hash: 'sha512', kty: 'RSA' },
  PS256: { hash: 'sha256', kty: 'RSA', pss: true },
  PS384: { hash: 'sha384', kty: 'RSA', pss: true },
  PS512: { hash: 'sha512', kty: 'RSA', pss: true },
  ES256: { hash: 'sha256', kty: 'EC', ec: true },
  ES384: { hash: 'sha384', kty: 'EC', ec: true },
  ES512: { hash: 'sha512', kty: 'EC', ec: true },
};

export const SUPPORTED_ALGS = Object.keys(ALGS);

/** Looks like a compact JWS (three base64url parts), as opposed to an opaque Servry API token. */
export function looksLikeJwt(token: string): boolean {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

function json(part: string): Record<string, unknown> {
  try {
    const v = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new JwtError('malformed token');
  }
}

export function decodeJwt(token: string): DecodedJwt {
  if (token.length > 16_384 || !looksLikeJwt(token)) throw new JwtError('malformed token');
  const [h, p, s] = token.split('.') as [string, string, string];
  const header = json(h) as DecodedJwt['header'];
  if (typeof header.alg !== 'string') throw new JwtError('malformed token');
  return { header, claims: json(p) as JwtClaims, signingInput: `${h}.${p}`, signature: Buffer.from(s, 'base64url') };
}

/** Verifies the signature against the key set. Returns false when no key with a matching kid/kty is present. */
export function verifySignature(jwt: DecodedJwt, keys: Jwk[], allowed: string[] = SUPPORTED_ALGS): boolean {
  const alg = jwt.header.alg;
  const spec = ALGS[alg];
  if (!spec || !allowed.includes(alg)) throw new JwtError(`algorithm ${alg} is not accepted`);
  const candidates = keys.filter(
    (k) => k.kty === spec.kty && (k.use === undefined || k.use === 'sig') && (k.alg === undefined || k.alg === alg) && (!jwt.header.kid || k.kid === jwt.header.kid),
  );
  if (!candidates.length) return false;
  for (const jwk of candidates) {
    let key: KeyObject;
    try {
      key = createPublicKey({ key: jwk as never, format: 'jwk' });
    } catch {
      continue;
    }
    const opts = spec.ec
      ? { key, dsaEncoding: 'ieee-p1363' as const }
      : spec.pss
        ? { key, padding: 6 /* RSA_PKCS1_PSS_PADDING */, saltLength: -1 /* RSA_PSS_SALTLEN_DIGEST */ }
        : key;
    if (cryptoVerify(spec.hash, Buffer.from(jwt.signingInput), opts, jwt.signature)) return true;
  }
  throw new JwtError('invalid signature');
}

export interface ClaimChecks {
  issuer: string;
  /** At least one of these must be in 'aud'. */
  audience: string[];
  /** Seconds of clock skew to allow (default 60). */
  leeway?: number;
  now?: number;
  nonce?: string;
}

export function checkClaims(claims: JwtClaims, checks: ClaimChecks): void {
  const now = checks.now ?? Math.floor(Date.now() / 1000);
  const leeway = checks.leeway ?? 60;
  if (claims.iss !== checks.issuer) throw new JwtError('wrong issuer');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new JwtError('no subject');
  const aud = Array.isArray(claims.aud) ? claims.aud : typeof claims.aud === 'string' ? [claims.aud] : [];
  if (!aud.some((a) => checks.audience.includes(a))) throw new JwtError('wrong audience');
  if (typeof claims.exp !== 'number' || claims.exp + leeway < now) throw new JwtError('expired');
  if (typeof claims.nbf === 'number' && claims.nbf - leeway > now) throw new JwtError('not yet valid');
  if (checks.nonce !== undefined && claims.nonce !== checks.nonce) throw new JwtError('wrong nonce');
}
