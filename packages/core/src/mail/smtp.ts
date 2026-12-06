// SPDX-License-Identifier: AGPL-3.0-or-later
// An SMTP client (RFC 5321) for sending mail through a relay: implicit TLS (port 465) or STARTTLS (RFC 3207),
// AUTH PLAIN and LOGIN (RFC 4954), and dot-stuffing. One connection per message keeps it simple and robust;
// the outbox sends at a modest pace.

import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import net from 'node:net';
import tls from 'node:tls';

export type SmtpSecurity = 'tls' | 'starttls' | 'none';

export interface SmtpConfig {
  host: string;
  port: number;
  /** tls: TLS from the start (465); starttls: upgrade on 587/25 and refuse to continue without it; none: plain. */
  security: SmtpSecurity;
  user?: string;
  password?: string;
  /** Name in EHLO; default the host name of this machine. */
  heloName?: string;
  timeoutMs?: number;
  /** Extra CA certificates (PEM), for example for a relay with an internal CA. */
  ca?: string;
  /** For tests only: accept any certificate. */
  rejectUnauthorized?: boolean;
}

export interface Envelope {
  from: string;
  to: string[];
}

/** A failed send. `permanent` is true for a 5xx reply: trying again will not help. */
export class SmtpError extends Error {
  readonly code: number | null;
  readonly permanent: boolean;
  constructor(message: string, code: number | null = null) {
    super(message);
    this.name = 'SmtpError';
    this.code = code;
    this.permanent = code !== null && code >= 500;
  }
}

interface Reply {
  code: number;
  lines: string[];
}

/** Reads SMTP replies from a socket that may be replaced by a TLS socket on the way. */
class Conversation {
  private socket: net.Socket;
  private buffer = '';
  private waiting: { resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
  private pending: Reply[] = [];
  private lines: string[] = [];
  private failure: Error | null = null;
  private timeoutMs: number;

  constructor(socket: net.Socket, timeoutMs: number) {
    this.timeoutMs = timeoutMs;
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: net.Socket): void {
    socket.setEncoding('utf8');
    socket.setTimeout(this.timeoutMs, () => this.fail(new SmtpError('The SMTP server did not answer in time')));
    socket.on('data', (chunk: string) => this.onData(chunk));
    socket.on('error', (err) => this.fail(new SmtpError(`SMTP connection failed: ${(err as NodeJS.ErrnoException).code ?? err.message}`)));
    socket.on('close', () => this.fail(new SmtpError('The SMTP server closed the connection')));
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > 1_000_000) return this.fail(new SmtpError('The SMTP reply is too long'));
    let i: number;
    while ((i = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, i).replace(/\r$/, '');
      this.buffer = this.buffer.slice(i + 1);
      const m = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!m) return this.fail(new SmtpError('The SMTP server sent an invalid reply'));
      this.lines.push(m[3]);
      if (m[2] === ' ') {
        const reply = { code: Number(m[1]), lines: this.lines };
        this.lines = [];
        if (this.waiting) {
          const w = this.waiting;
          this.waiting = null;
          w.resolve(reply);
        } else this.pending.push(reply);
      }
    }
  }

  private fail(err: Error): void {
    if (this.failure) return;
    this.failure = err;
    if (this.waiting) {
      const w = this.waiting;
      this.waiting = null;
      w.reject(err);
    }
    this.socket.destroy();
  }

  read(): Promise<Reply> {
    const next = this.pending.shift();
    if (next) return Promise.resolve(next);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => (this.waiting = { resolve, reject }));
  }

  write(data: string): void {
    this.socket.write(data);
  }

  /** Sends a command and expects one of the given reply codes. The command itself is never put in errors. */
  async command(line: string, expect: number[], what: string): Promise<Reply> {
    this.write(`${line}\r\n`);
    return this.expect(expect, what);
  }

  async expect(codes: number[], what: string): Promise<Reply> {
    const reply = await this.read();
    if (!codes.includes(reply.code)) {
      const text = reply.lines.join(' ').replace(/[^\x20-\x7e]/g, '').slice(0, 200);
      throw new SmtpError(`SMTP ${what} refused: ${reply.code} ${text}`, reply.code);
    }
    return reply;
  }

  /** Switches to TLS on the same connection (STARTTLS). */
  async upgrade(options: tls.ConnectionOptions): Promise<void> {
    if (this.buffer || this.pending.length) throw new SmtpError('The SMTP server sent data before the TLS handshake');
    this.socket.removeAllListeners('data');
    this.socket.removeAllListeners('close');
    this.socket.removeAllListeners('error');
    this.socket.setTimeout(0);
    const secure = tls.connect({ ...options, socket: this.socket });
    await new Promise<void>((resolve, reject) => {
      secure.once('secureConnect', resolve);
      secure.once('error', (err) => reject(new SmtpError(`TLS with the SMTP server failed: ${(err as NodeJS.ErrnoException).code ?? err.message}`)));
    });
    this.socket = secure;
    this.attach(secure);
  }

  get secure(): boolean {
    return this.socket instanceof tls.TLSSocket;
  }

  close(): void {
    this.socket.end();
  }
}

/** Dot-stuffing (RFC 5321 4.5.2) and CRLF line ends, then the end-of-data line. */
export function dotStuff(raw: string): string {
  const body = raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
  return `${body.endsWith('\r\n') ? body : `${body}\r\n`}.\r\n`;
}

const SAFE_PATH = /^[^\s<>\r\n]{3,254}$/;

/** Sends one message. Resolves with the server's reply to the end of data (often a queue id). */
export async function sendMail(config: SmtpConfig, envelope: Envelope, raw: string): Promise<string> {
  if (!SAFE_PATH.test(envelope.from) || !envelope.to.length || envelope.to.some((t) => !SAFE_PATH.test(t))) {
    throw new SmtpError('Invalid envelope address');
  }
  const timeoutMs = config.timeoutMs ?? 30_000;
  const tlsOptions: tls.ConnectionOptions = {
    host: config.host,
    servername: net.isIP(config.host) ? undefined : config.host,
    ca: config.ca ? [...tls.rootCertificates, config.ca] : undefined,
    rejectUnauthorized: config.rejectUnauthorized ?? true,
    minVersion: 'TLSv1.2',
  };
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const s =
      config.security === 'tls'
        ? tls.connect({ ...tlsOptions, port: config.port }, () => resolve(s))
        : net.connect({ host: config.host, port: config.port }, () => resolve(s));
    s.once('error', (err) => reject(new SmtpError(`Could not connect to the SMTP server: ${(err as NodeJS.ErrnoException).code ?? err.message}`)));
    s.setTimeout(timeoutMs, () => s.destroy(new Error('ETIMEDOUT')));
  });
  socket.removeAllListeners('error');
  const c = new Conversation(socket, timeoutMs);
  try {
    await c.expect([220], 'greeting');
    const helo = (config.heloName ?? hostname()).replace(/[^A-Za-z0-9.-]/g, '') || 'localhost';
    let ehlo = await c.command(`EHLO ${helo}`, [250], 'EHLO');
    if (config.security === 'starttls') {
      if (!ehlo.lines.some((l) => /^STARTTLS\b/i.test(l))) throw new SmtpError('The SMTP server does not offer STARTTLS');
      await c.command('STARTTLS', [220], 'STARTTLS');
      await c.upgrade(tlsOptions);
      ehlo = await c.command(`EHLO ${helo}`, [250], 'EHLO');
    }
    if (config.user) {
      if (!c.secure) throw new SmtpError('Refusing to send the SMTP password over a connection without TLS');
      const auth = ehlo.lines.find((l) => /^AUTH[ =]/i.test(l))?.toUpperCase().split(/[ =]/) ?? [];
      const password = config.password ?? '';
      if (auth.includes('PLAIN')) {
        const token = Buffer.from(`\0${config.user}\0${password}`, 'utf8').toString('base64');
        await c.command(`AUTH PLAIN ${token}`, [235], 'authentication');
      } else if (auth.includes('LOGIN')) {
        await c.command('AUTH LOGIN', [334], 'authentication');
        await c.command(Buffer.from(config.user, 'utf8').toString('base64'), [334], 'authentication');
        await c.command(Buffer.from(password, 'utf8').toString('base64'), [235], 'authentication');
      } else throw new SmtpError('The SMTP server offers neither AUTH PLAIN nor AUTH LOGIN');
    }
    const smtputf8 = ehlo.lines.some((l) => /^SMTPUTF8\b/i.test(l));
    await c.command(`MAIL FROM:<${envelope.from}>${smtputf8 && /[^\x00-\x7f]/.test(envelope.from) ? ' SMTPUTF8' : ''}`, [250], 'MAIL FROM');
    for (const to of envelope.to) await c.command(`RCPT TO:<${to}>`, [250, 251], 'RCPT TO');
    await c.command('DATA', [354], 'DATA');
    c.write(dotStuff(raw));
    const done = await c.expect([250], 'message');
    c.write('QUIT\r\n');
    return done.lines.join(' ').slice(0, 200);
  } finally {
    c.close();
  }
}

/** Thrown for an incomplete or contradictory SMTP configuration. */
export class SmtpConfigError extends Error {}

/**
 * Reads SERVRY_SMTP_HOST, _PORT, _SECURITY (tls|starttls|none), _USER, _PASSWORD or _PASSWORD_FILE, _HELO and
 * _CA_FILE. Returns null when SERVRY_SMTP_HOST is not set: sending mail is then turned off.
 */
export function smtpFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = env.SERVRY_SMTP_HOST?.trim();
  if (!host) return null;
  const security = (env.SERVRY_SMTP_SECURITY?.trim() || 'starttls') as SmtpSecurity;
  if (!['tls', 'starttls', 'none'].includes(security)) throw new SmtpConfigError('SERVRY_SMTP_SECURITY must be tls, starttls or none');
  const port = Number(env.SERVRY_SMTP_PORT || (security === 'tls' ? 465 : 587));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SmtpConfigError('SERVRY_SMTP_PORT is not a valid port');
  let password = env.SERVRY_SMTP_PASSWORD;
  if (env.SERVRY_SMTP_PASSWORD_FILE) password = readFileSync(env.SERVRY_SMTP_PASSWORD_FILE, 'utf8').trim();
  const user = env.SERVRY_SMTP_USER?.trim() || undefined;
  if (user && security === 'none') throw new SmtpConfigError('SMTP authentication needs TLS: set SERVRY_SMTP_SECURITY to tls or starttls');
  return {
    host,
    port,
    security,
    user,
    password,
    heloName: env.SERVRY_SMTP_HELO?.trim() || undefined,
    ca: env.SERVRY_SMTP_CA_FILE ? readFileSync(env.SERVRY_SMTP_CA_FILE, 'utf8') : undefined,
  };
}
