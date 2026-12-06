// SPDX-License-Identifier: AGPL-3.0-or-later
// Leases in the "_lease" table, so that one Servry process at a time runs a background job, such as delivering
// the event outbox in order (T05). A process takes or renews a lease with one UPDATE that only succeeds when the
// lease is free, expired or already its own; this works the same in SQLite, PostgreSQL and MySQL. A process that
// stops releases its leases; one that crashes loses them when they expire, after which another process takes over.
//
// Expiry compares the clocks of the processes, so keep them in sync (NTP); the lease duration should be well
// above the largest clock difference.

import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import type { Store } from './db.ts';

/** An id for this process, unique enough to tell replicas apart: host name, process id and random bytes. */
export const processId = (): string => `${hostname().slice(0, 60)}:${process.pid}:${randomBytes(4).toString('hex')}`;

export interface LeaseOptions {
  /** How long the lease lasts after each renewal. Default 30 seconds. */
  durationMs?: number;
  /** The holder's id; default processId(). */
  owner?: string;
  /** Clock; default the system clock. */
  now?: () => Date;
}

export class Lease {
  readonly name: string;
  readonly owner: string;
  readonly durationMs: number;
  private store: Store;
  private now: () => Date;
  private held = false;

  constructor(store: Store, name: string, opts: LeaseOptions = {}) {
    this.store = store;
    this.name = name;
    this.owner = opts.owner ?? processId();
    this.durationMs = Math.max(1000, opts.durationMs ?? 30_000);
    this.now = opts.now ?? (() => new Date());
  }

  /** True while this process held the lease at its last acquire(). */
  get isHeld(): boolean {
    return this.held;
  }

  /** Takes the lease, or renews it when this process already holds it. Returns whether this process holds it now. */
  async acquire(): Promise<boolean> {
    this.held = (await this.claim()) || ((await this.ensureRow()) && (await this.claim()));
    return this.held;
  }

  /** Gives the lease up, so another process can take it at once. */
  async release(): Promise<void> {
    this.held = false;
    await this.store.run(`UPDATE "_lease" SET "owner" = NULL, "until" = NULL WHERE "name" = ? AND "owner" = ?`, [this.name, this.owner]);
  }

  private async claim(): Promise<boolean> {
    const now = this.now();
    const result = await this.store.run(
      `UPDATE "_lease" SET "owner" = ?, "until" = ? WHERE "name" = ? AND ("owner" = ? OR "owner" IS NULL OR "until" IS NULL OR "until" < ?)`,
      [this.owner, new Date(now.getTime() + this.durationMs).toISOString(), this.name, this.owner, now.toISOString()],
    );
    return result.affected === 1;
  }

  /** Creates the lease row when it does not exist yet. Returns true when it had to be created. */
  private async ensureRow(): Promise<boolean> {
    if (await this.store.get(`SELECT 1 AS x FROM "_lease" WHERE "name" = ?`, [this.name])) return false;
    await this.store.run(this.store.dialect.insertIgnore('_lease', ['name', 'owner', 'until'], ['name']), [this.name, null, null]);
    return true;
  }
}
