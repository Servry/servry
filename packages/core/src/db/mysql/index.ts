// SPDX-License-Identifier: AGPL-3.0-or-later
import { login, deprecateEof } from './auth.ts';
import { binaryRow, column, parameters } from './binary.ts';
import { le, MysqlError, Packets, Reader, response } from './packets.ts';
import { Pool, positive } from './pool.ts';
import type { QueryResult, SqlValue } from './pool.ts';
import { invalid, target, Wire } from './wire.ts';

export interface MysqlOptions {
  password?: string;
  ca?: string | Buffer;
  allowPublicKeyRetrieval?: boolean;
  max?: number;
  acquireTimeout?: number;
  operationTimeout?: number;
  statementCacheSize?: number;
}

interface Statement { id: number; count: number }
class Connection {
  private packets: Packets;
  private modern: boolean;
  private timeout: number;
  private cacheSize: number;
  private cache = new Map<string, Statement>();
  private status = 0;

  constructor(packets: Packets, flags: number, timeout: number, cacheSize: number) {
    this.packets = packets;
    this.modern = Boolean(flags & deprecateEof);
    this.timeout = timeout;
    this.cacheSize = cacheSize;
  }
  reusable() { return this.packets.wire.alive() && (this.status & 3) === 2; }
  ref() { this.packets.wire.socket.ref(); }
  unref() { this.packets.wire.socket.unref(); }
  destroy() { this.packets.wire.socket.destroy(); }

  private statusFlags(flags: number) {
    if (flags & 8) throw new Error('Meerdere resultaatsets worden niet ondersteund');
    this.status = flags;
  }
  private ok(packet: Buffer): QueryResult {
    const r = new Reader(packet);
    if (![0, 254].includes(r.uint(1))) invalid();
    const affected = r.length(), insertId = r.length();
    this.statusFlags(r.uint(2));
    r.bytes(2);
    return insertId ? { rows: [], affected, insertId } : { rows: [], affected };
  }
  private eof(packet: Buffer) {
    if (packet.length !== 5 || packet[0] !== 254) invalid();
    this.statusFlags(packet.readUInt16LE(3));
  }

  async setup() {
    for (const sql of ['SET NAMES utf8mb4 COLLATE utf8mb4_bin',
      "SET SESSION sql_mode = 'STRICT_ALL_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'"]) {
      await this.packets.command(3, Buffer.from(sql));
      this.ok(await response(this.packets));
    }
  }

  private async fields(count: number) {
    const fields = [];
    for (let i = 0; i < count; i++) fields.push(column(await response(this.packets)));
    if (count && !this.modern) this.eof(await response(this.packets));
    return fields;
  }

  private async statement(sql: string) {
    const existing = this.cache.get(sql);
    if (existing) {
      this.cache.delete(sql);
      this.cache.set(sql, existing);
      return existing;
    }
    if (this.cache.size === this.cacheSize) {
      const first = this.cache.entries().next().value!;
      await this.packets.command(0x19, le(first[1].id, 4));
      this.cache.delete(first[0]);
    }
    await this.packets.command(0x16, Buffer.from(sql));
    const r = new Reader(await response(this.packets));
    if (r.uint(1) !== 0) invalid();
    const id = r.uint(4), columns = r.uint(2), count = r.uint(2);
    r.bytes(3); r.end();
    await this.fields(count);
    await this.fields(columns);
    const statement = { id, count };
    this.cache.set(sql, statement);
    return statement;
  }

  async query(sql: string, params: SqlValue[] = []): Promise<QueryResult> {
    try {
      return await this.packets.wire.timed(this.timeout, async () => {
        // MySQL 8.4 weigert deze transactiecommando's in COM_STMT_PREPARE (1295).
        // Alleen vaste grammatica zonder waarden of meerdere statements mag via COM_QUERY.
        const control = /^(?:BEGIN|START TRANSACTION|(?:SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO(?: SAVEPOINT)?) [a-z_][a-z0-9_]{0,63})$/i;
        if (params.length === 0 && control.test(sql.trim())) {
          await this.packets.command(3, Buffer.from(sql.trim()));
          return this.ok(await response(this.packets));
        }
        const statement = await this.statement(sql);
        if (statement.count !== params.length) throw new Error('Onjuist aantal parameters');
        await this.packets.command(0x17, parameters(statement.id, params));
        const first = await response(this.packets);
        if (first[0] === 0) return this.ok(first);
        const r = new Reader(first);
        const count = r.length(); r.end();
        if (count < 1 || count > 65535) invalid();
        const fields = await this.fields(count);
        const result: QueryResult = { rows: [], affected: 0 };
        for (;;) {
          const packet = await response(this.packets);
          if (packet[0] === 254) {
            if (this.modern) this.ok(packet);
            else this.eof(packet);
            return result;
          }
          result.rows.push(binaryRow(packet, fields));
        }
      });
    } catch (error) {
      if (!(error instanceof MysqlError)) this.destroy();
      throw error;
    }
  }
}

export function createMysqlDriver<Dialect>(url: string, dialect: Dialect, options: MysqlOptions = {}) {
  const { host, port, user, database, options: settings } = target(url, ['mysql:'], 3306);
  const mode = settings.get('ssl-mode') ?? 'verify-identity';
  if (!['disabled', 'required', 'verify-identity'].includes(mode)) throw new Error('Ongeldige ssl-mode');
  const timeout = positive(options.operationTimeout ?? 30000, 'operationTimeout');
  const cacheSize = positive(options.statementCacheSize ?? 256, 'statementCacheSize');
  return new Pool(dialect, async () => {
    const wire = new Wire(host, port);
    try {
      return await wire.timed(timeout, async () => {
        const packets = new Packets(wire);
        const flags = await login(packets, host, user, database, mode, options.password ?? process.env.MYSQL_PWD ?? '',
          options.ca, options.allowPublicKeyRetrieval);
        const session = new Connection(packets, flags, timeout, cacheSize);
        await session.setup();
        return session;
      });
    } catch (error) { wire.socket.destroy(); throw error; }
  }, options.max, options.acquireTimeout);
}
