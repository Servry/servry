// SPDX-License-Identifier: AGPL-3.0-or-later
import { isIP } from 'node:net';
import { Pool, positive } from './pool.ts';
import type { QueryResult, SqlValue } from './pool.ts';
import { columns, extended, frame, int32, PgError, Reader, row, string } from './messages.ts';
import { Scram } from './scram.ts';
import { invalid, target, Wire } from './wire.ts';

export interface PostgresOptions {
  password?: string;
  ca?: string | Buffer;
  max?: number;
  acquireTimeout?: number;
  operationTimeout?: number;
}

class Connection {
  wire: Wire;
  private timeout: number;
  private state = '';
  constructor(wire: Wire, timeout: number) { this.wire = wire; this.timeout = timeout; }
  reusable() { return this.state === 'I' && this.wire.alive(); }
  ref() { this.wire.socket.ref(); }
  unref() { this.wire.socket.unref(); }
  destroy() { this.wire.socket.destroy(); }

  private async message() {
    const header = await this.wire.read(5);
    const length = header.readUInt32BE(1);
    if (length < 4 || length > 64 * 1024 * 1024) invalid();
    const data = await this.wire.read(length - 4);
    return { tag: String.fromCharCode(header[0]), data, reader: new Reader(data) };
  }

  private ready(data: Buffer) {
    this.state = data.toString('latin1');
    if (!['I', 'T', 'E'].includes(this.state)) invalid();
  }

  async login(user: string, database: string, password: string | undefined, secure: boolean) {
    await this.wire.write(frame('', int32(196608), string('user'), string(user), string('database'),
      string(database), string('application_name'), string('servry'), string('client_encoding'),
      string('UTF8'), Buffer.alloc(1)));
    let stage: 'start' | 'password' | 'challenge' | 'proof' | 'verified' | 'ok' = 'start';
    let scram: Scram | undefined;
    for (;;) {
      const { tag, data, reader } = await this.message();
      if (tag === 'E') throw new PgError(reader);
      if (tag === 'N') continue;
      if (tag === 'Z' && stage === 'ok') { this.ready(data); return; }
      if (stage === 'ok' && (tag === 'S' || tag === 'K')) continue;
      if (tag !== 'R') invalid();
      const type = reader.bytes(4).readInt32BE();
      if (type === 0 && ['start', 'verified', 'password'].includes(stage)) {
        reader.end(); stage = 'ok';
      } else if (type === 5) throw new Error('MD5 authentication is not supported; use SCRAM-SHA-256');
      else if (type === 3 && stage === 'start') {
        reader.end();
        if (!secure) throw new Error('Password authentication requires TLS');
        if (password === undefined) throw new Error('The password is missing');
        await this.wire.write(frame('p', string(password)));
        stage = 'password';
      } else if (type === 10 && stage === 'start') {
        const mechanisms = [];
        for (let method = reader.text(); method; method = reader.text()) mechanisms.push(method);
        reader.end();
        if (!mechanisms.includes('SCRAM-SHA-256') || password === undefined) throw new Error('SCRAM authentication is not possible');
        scram = new Scram(user);
        const first = Buffer.from(scram.start());
        await this.wire.write(frame('p', string('SCRAM-SHA-256'), int32(first.length), first));
        stage = 'challenge';
      } else if (type === 11 && stage === 'challenge') {
        if (data.length > 8192) invalid();
        const response = await scram!.respond(data.toString('utf8', 4), password!);
        await this.wire.write(frame('p', Buffer.from(response)));
        stage = 'proof';
      } else if (type === 12 && stage === 'proof') {
        scram!.verify(data.toString('utf8', 4));
        stage = 'verified';
      } else throw new Error('Unexpected PostgreSQL authentication method');
    }
  }

  async query(sql: string, params: SqlValue[] = []): Promise<QueryResult> {
    const request = extended(sql, params);
    try {
      return await this.wire.timed(this.timeout, async () => {
        await this.wire.write(request);
        const result: QueryResult = { rows: [], affected: 0 };
        let fields: ReturnType<typeof columns> = [];
        let phase = 'parse';
        let error: PgError | undefined;
        for (;;) {
          const { tag, reader, data } = await this.message();
          if (tag === 'N' || tag === 'S') continue;
          if (tag === 'E') { error = new PgError(reader); phase = 'ready'; continue; }
          if (tag === 'Z' && phase === 'ready') {
            this.ready(data);
            if (error) throw error;
            return result;
          }
          if (tag === '1' && phase === 'parse') phase = 'bind';
          else if (tag === '2' && phase === 'bind') phase = 'describe';
          else if (tag === 'T' && phase === 'describe') { fields = columns(reader); phase = 'rows'; }
          else if (tag === 'n' && phase === 'describe') phase = 'command';
          else if (tag === 'D' && phase === 'rows') result.rows.push(row(reader, fields));
          else if (['command', 'rows'].includes(phase) && (tag === 'C' || tag === 'I')) {
            if (tag === 'C') {
              const count = / (\d+)$/.exec(reader.text());
              result.affected = count ? Number(count[1]) : 0;
              if (!Number.isSafeInteger(result.affected)) invalid();
            }
            phase = 'ready';
          } else invalid();
          reader.end();
        }
      });
    } catch (error) {
      if (!(error instanceof PgError)) this.destroy();
      throw error;
    }
  }
}

export function createPostgresDriver<Dialect>(url: string, dialect: Dialect, options: PostgresOptions = {}) {
  const { host, port, user, database, options: settings } = target(url, ['postgres:', 'postgresql:'], 5432);
  const mode = settings.get('sslmode') ?? 'verify-full';
  if (!['disable', 'require', 'verify-full'].includes(mode)) throw new Error('Invalid sslmode');
  if (mode === 'disable' && host !== 'localhost' && host !== '::1' && !(isIP(host) === 4 && host.startsWith('127.'))) {
    throw new Error('TLS can only be disabled for a local server');
  }
  const schema = settings.get('schema');
  const timeout = positive(options.operationTimeout ?? 30000, 'operationTimeout');
  return new Pool(dialect, async () => {
    const wire = new Wire(host, port);
    const session = new Connection(wire, timeout);
    try {
      await wire.timed(timeout, async () => {
        if (mode !== 'disable') {
          await wire.write(frame('', int32(80877103)));
          if ((await wire.read(1))[0] !== 83) throw new Error('The PostgreSQL server does not offer TLS');
          await wire.tls(host, mode === 'verify-full', options.ca);
        }
        await session.login(user, database, options.password ?? process.env.PGPASSWORD, mode !== 'disable');
        if (schema !== null) await session.query("SELECT pg_catalog.set_config('search_path', pg_catalog.quote_ident($1), false)", [schema]);
      });
      return session;
    } catch (error) { session.destroy(); throw error; }
  }, options.max, options.acquireTimeout);
}
