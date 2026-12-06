// SPDX-License-Identifier: AGPL-3.0-or-later
// Signed cookies for the web session and the short-lived sign-in state. The value is base64url JSON plus an
// HMAC-SHA256 over it; the key comes from a secret (SERVRY_SESSION_SECRET or SERVRY_SESSION_SECRET_FILE). The cookie
// only says which user signed in and until when; every request still loads that user, so a user who is deactivated
// in Servry loses access at once.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export class CookieSigner {
  #key: Buffer;

  constructor(secret: string) {
    if (Buffer.byteLength(secret) < 32) throw new Error('The session secret must be at least 32 bytes');
    this.#key = Buffer.from(secret);
  }

  #mac(purpose: string, body: string): Buffer {
    return createHmac('sha256', this.#key).update(`${purpose}.${body}`).digest();
  }

  /** A signed value for one purpose ('session', 'login'), with an expiry in seconds since the epoch. */
  sign(purpose: string, data: Record<string, unknown>, exp: number): string {
    const body = Buffer.from(JSON.stringify({ ...data, exp })).toString('base64url');
    return `${body}.${this.#mac(purpose, body).toString('base64url')}`;
  }

  /** The data, or null when the value is missing, tampered with, for another purpose or expired. */
  verify(purpose: string, value: string | undefined, now = Math.floor(Date.now() / 1000)): Record<string, unknown> | null {
    if (!value || value.length > 4096) return null;
    const [body, mac, extra] = value.split('.');
    if (!body || !mac || extra !== undefined) return null;
    const given = Buffer.from(mac, 'base64url');
    const expected = this.#mac(purpose, body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (typeof data.exp !== 'number' || data.exp < now) return null;
      return data;
    } catch {
      return null;
    }
  }
}

export function readCookie(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export interface CookieOptions {
  path?: string;
  maxAge?: number;
  secure: boolean;
}

/** A Set-Cookie value: always HttpOnly and SameSite=Lax; Secure unless Servry runs on plain http (local only). */
export function cookie(name: string, value: string, opts: CookieOptions): string {
  const parts = [`${name}=${value}`, `Path=${opts.path ?? '/'}`, 'HttpOnly', 'SameSite=Lax'];
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`);
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}
