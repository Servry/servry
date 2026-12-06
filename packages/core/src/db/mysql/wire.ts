// SPDX-License-Identifier: AGPL-3.0-or-later
import { connect, isIP } from 'node:net';
import type { Socket } from 'node:net';
import { connect as secure, checkServerIdentity } from 'node:tls';

export function invalid(): never { throw new Error('Invalid database protocol'); }

export class Wire {
  socket: Socket;
  private failed = false;
  /** The socket error that ended the connection, kept as the cause of the error the caller sees (for its code). */
  private error?: Error;
  private wake?: () => void;
  private signal = () => this.wake?.();
  private fail = (error?: unknown) => {
    if (error instanceof Error) this.error ??= error;
    this.failed = true; this.signal();
  };

  constructor(host: string, port: number) {
    this.socket = connect({ host, port, noDelay: true });
    this.listen();
  }

  private listen() {
    this.socket.on('error', this.fail).on('close', this.fail).on('end', this.fail).on('readable', this.signal);
  }

  alive() { return !this.failed && !this.socket.destroyed && !this.socket.readableEnded; }

  async read(size: number): Promise<Buffer> {
    if (size === 0) return Buffer.alloc(0);
    for (;;) {
      if (!this.alive()) throw new Error('Database connection lost', { cause: this.error });
      const data = this.socket.read(size);
      if (data !== null) return data;
      await new Promise<void>(resolve => { this.wake = resolve; });
      this.wake = undefined;
    }
  }

  async write(data: Buffer) {
    if (!this.alive()) throw new Error('Database connection lost', { cause: this.error });
    await new Promise<void>((resolve, reject) => this.socket.write(data, error =>
      error ? reject(new Error('Sending to the database failed', { cause: this.error ?? error })) : resolve()));
  }

  async tls(host: string, verify: boolean, ca?: string | Buffer) {
    const raw = this.socket;
    if (raw.readableLength) invalid();
    raw.removeListener('readable', this.signal);
    this.socket = secure({ socket: raw, servername: isIP(host) ? undefined : host,
      minVersion: 'TLSv1.2', rejectUnauthorized: verify, ca,
      checkServerIdentity: (_, cert) => checkServerIdentity(host, cert) });
    this.listen();
    const socket = this.socket;
    await new Promise<void>((resolve, reject) => {
      const fail = (error?: unknown) => {
        cleanup(); reject(new Error('TLS connection refused', { cause: error instanceof Error ? error : undefined }));
      };
      const ok = () => { cleanup(); resolve(); };
      const cleanup = () => { socket.off('secureConnect', ok).off('error', fail).off('close', fail); };
      socket.once('secureConnect', ok).once('error', fail).once('close', fail);
    });
  }

  async timed<T>(ms: number, work: () => Promise<T>): Promise<T> {
    const timer = setTimeout(() => this.socket.destroy(), ms);
    try { return await work(); } finally { clearTimeout(timer); }
  }
}

export function target(input: string, schemes: string[], defaultPort: number) {
  try {
    const url = new URL(input);
    if (!schemes.includes(url.protocol) || !url.hostname || !url.username || url.password || url.hash) invalid();
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const user = decodeURIComponent(url.username);
    const database = decodeURIComponent(url.pathname.slice(1)) || user;
    if ((user + database).includes('\0')) invalid();
    const port = url.port === '' ? defaultPort : Number(url.port);
    if (port < 1) invalid();
    return { host, port, user, database, options: url.searchParams };
  } catch { throw new Error('Invalid database URL; supply the password separately'); }
}
