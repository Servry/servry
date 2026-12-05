// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Row } from '../../schema.ts';

// Contract uit T01. T04 levert het concrete dialect bij het samenstellen van de driver.
export type SqlValue = string | number | bigint | null | Uint8Array;
export interface QueryResult { rows: Row[]; affected: number; insertId?: number }
export interface DbConnection { query(sql: string, params?: SqlValue[]): Promise<QueryResult>; }
export interface PooledConnection extends DbConnection { release(): void; }
export interface DbDriver<Dialect> { readonly dialect: Dialect; acquire(): Promise<PooledConnection>; close(): Promise<void>; }

export interface Session extends DbConnection {
  reusable(): boolean;
  ref(): void;
  unref(): void;
  destroy(): void;
}

interface Waiter {
  resolve(connection: PooledConnection): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

export function positive(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 0x7fffffff) throw new Error('Invalid option ' + name);
  return value;
}

export class Pool<Dialect> implements DbDriver<Dialect> {
  readonly dialect: Dialect;
  private connect: () => Promise<Session>;
  private max: number;
  private timeout: number;
  private sessions = new Set<Session>();
  private idle: Session[] = [];
  private queue: Waiter[] = [];
  private opening = new Set<Promise<void>>();
  private closed = false;

  constructor(dialect: Dialect, connect: () => Promise<Session>, max = 10, timeout = 10000) {
    this.dialect = dialect;
    this.connect = connect;
    this.max = positive(max, 'max');
    this.timeout = positive(timeout, 'acquireTimeout');
  }

  acquire(): Promise<PooledConnection> {
    if (this.closed) return Promise.reject(new Error('The pool is closed'));
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, timer: setTimeout(() => {
        this.queue.splice(this.queue.indexOf(waiter), 1);
        reject(new Error('Timed out waiting for a connection'));
      }, this.timeout) };
      this.queue.push(waiter);
      this.dispatch();
    });
  }

  private dispatch() {
    while (!this.closed && this.queue.length && this.idle.length) {
      const session = this.idle.pop()!;
      if (!session.reusable()) {
        this.drop(session);
        continue;
      }
      const waiter = this.queue.shift()!;
      clearTimeout(waiter.timer);
      session.ref();
      waiter.resolve(this.lease(session));
    }
    while (!this.closed && this.opening.size < this.queue.length &&
        this.sessions.size + this.opening.size < this.max) {
      const attempt = this.connect().then(session => {
        if (this.closed) return session.destroy();
        this.sessions.add(session);
        session.unref();
        this.idle.push(session);
      }, error => {
        const waiter = this.queue.shift();
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.reject(error);
        }
      }).finally(() => {
        this.opening.delete(attempt);
        this.dispatch();
      });
      this.opening.add(attempt);
    }
  }

  private drop(session: Session) {
    this.sessions.delete(session);
    session.destroy();
  }

  private lease(session: Session): PooledConnection {
    let released = false;
    let pending = 0;
    let tail = Promise.resolve();
    const recycle = () => {
      if (!released || pending) return;
      if (this.closed || !session.reusable()) this.drop(session);
      else {
        session.unref();
        this.idle.push(session);
      }
      this.dispatch();
    };
    return {
      query: (sql, params) => {
        if (released || this.closed) return Promise.reject(new Error('The connection has been released'));
        pending++;
        const result = tail.then(() => session.query(sql, params));
        tail = result.then(() => {}, () => {}).finally(() => { pending--; recycle(); });
        return result;
      },
      release: () => {
        if (released) return;
        released = true;
        recycle();
      },
    };
  }

  async close() {
    this.closed = true;
    for (const waiter of this.queue.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('The pool is closed'));
    }
    this.idle.length = 0;
    for (const session of this.sessions) this.drop(session);
    await Promise.all(this.opening);
  }
}
