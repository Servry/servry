// SPDX-License-Identifier: AGPL-3.0-or-later
// Processes data from an external CRM: accounts, contacts and contracts are updated
// by (external_source, external_id). The SLA level from the CRM becomes a contract with an SLA policy,
// so Servry calculates the deadlines while the CRM stays the source for who has which level.

import type { Platform, Row } from '@servry/core';
import { SYSTEM_SUBJECT, isRetryable } from '@servry/core';

export interface EntityMapping {
  /** Path after base_url (only when fetching). */
  path?: string;
  /** Where the list is in the response, e.g. 'results' or 'data.items'. Empty = the response itself. */
  items?: string;
  /** Where the URL of the next page is in the response, e.g. 'paging.next'. */
  next?: string;
  /**
   * Query parameter for an incremental pull, e.g. 'updated_after' or 'modifiedSince'. When set and the connector
   * has synchronised before, the first page is requested with this parameter set to the time of the previous
   * successful pull (ISO 8601, minus a safety margin), so only changed records are fetched.
   */
  since?: string;
  /**
   * Searching the CRM from a reference field (T36): `path` (default: the entity's path), `param` (the query
   * parameter that takes the search text, e.g. 'q' or 'name') and `items` (default: the entity's items). The
   * results go through the same `fields` mapping.
   */
  search?: { path?: string; param: string; items?: string };
  /** Servry field → path in the CRM record. */
  fields: Record<string, string>;
}

export interface ConnectorMapping {
  accounts?: EntityMapping;
  contacts?: EntityMapping;
  contracts?: EntityMapping;
}

export interface Batch {
  accounts?: Row[];
  contacts?: Row[];
  contracts?: Row[];
  /** Entities whose pull stopped at the page limit before the last page (set by fetchBatch). */
  incomplete?: string[];
}

export interface SyncResult {
  created: number;
  updated: number;
  unchanged: number;
  deactivated: number;
  errors: string[];
}

/** Reads a value through a dotted path, e.g. 'properties.name'. */
export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj;
  let cur: any = obj;
  for (const key of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** Converts raw CRM records to Servry fields according to the mapping. */
export function mapItems(items: unknown[], mapping: EntityMapping | undefined): Row[] {
  if (!mapping) return items.filter((i): i is Row => typeof i === 'object' && i !== null);
  return items.map((item) => {
    const out: Row = {};
    for (const [field, path] of Object.entries(mapping.fields)) {
      const v = getPath(item, path);
      if (v !== undefined) out[field] = v;
    }
    return out;
  });
}

const ACCOUNT_FIELDS = ['name', 'industry', 'website', 'phone'];
const CONTACT_FIELDS = ['name', 'email', 'phone'];
const CONTRACT_FIELDS = ['name', 'start_date', 'end_date', 'active'];

const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

export class CrmSync {
  private p: Platform;
  private source: string;
  private tierMap: Record<string, string>;
  private result: SyncResult = { created: 0, updated: 0, unchanged: 0, deactivated: 0, errors: [] };

  constructor(platform: Platform, source: string, tierMap: Record<string, string> = {}) {
    this.p = platform;
    this.source = source;
    this.tierMap = tierMap;
  }

  private async byExternal(table: string, externalId: string): Promise<Row | undefined> {
    return (await this.p.records.find(table, { external_source: this.source, external_id: externalId }))[0];
  }

  private async upsert(table: string, externalId: string, data: Row): Promise<Row> {
    const existing = await this.byExternal(table, externalId);
    // Count only after the write succeeded, so a rejected item never shows up as created or updated.
    if (!existing) {
      const row = await this.p.records.create(SYSTEM_SUBJECT, table, { ...data, external_source: this.source, external_id: externalId });
      this.result.created++;
      return row;
    }
    const changes: Row = {};
    for (const [k, v] of Object.entries(data)) {
      if (JSON.stringify(existing[k] ?? null) !== JSON.stringify(v ?? null)) changes[k] = v;
    }
    if (!Object.keys(changes).length) {
      this.result.unchanged++;
      return existing;
    }
    const row = await this.p.records.update(SYSTEM_SUBJECT, table, String(existing.id), changes);
    this.result.updated++;
    return row;
  }

  private async resolvePolicy(tier: unknown): Promise<string | null> {
    const key = str(tier);
    if (!key) return null;
    const target = this.tierMap[key] ?? this.tierMap[key.toLowerCase()];
    if (!target) return null;
    const byId = await this.p.records.load('sla_policy', target);
    if (byId) return String(byId.id);
    const byName = (await this.p.records.find('sla_policy', { name: target }))[0];
    return byName ? String(byName.id) : null;
  }

  private pick(row: Row, fields: string[]): Row {
    const out: Row = {};
    for (const f of fields) if (row[f] !== undefined) out[f] = row[f];
    return out;
  }

  /**
   * Records a failing item and carries on with the rest. A retryable database error (conflict, deadlock, busy)
   * is not a problem with the item: it propagates, so the whole batch is retried by the outer transaction.
   */
  private async safely(label: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      if (isRetryable(e)) throw e;
      this.result.errors.push(`${label}: ${(e as Error).message}`);
    }
  }

  async apply(batch: Batch): Promise<SyncResult> {
    const accountIds = new Map<string, string>();
    const accountRow = async (ext: unknown): Promise<string | undefined> => {
      const key = str(ext);
      if (!key) return undefined;
      return accountIds.get(key) ?? ((await this.byExternal('account', key))?.id as string | undefined);
    };

    // 1. Accounts (first without parent account, then the hierarchy)
    for (const a of batch.accounts ?? []) {
      const ext = str(a.external_id);
      if (!ext) {
        this.result.errors.push('skipped an account without external_id');
        continue;
      }
      await this.safely(`account ${ext}`, async () => {
        const row = await this.upsert('account', ext, this.pick(a, ACCOUNT_FIELDS));
        accountIds.set(ext, String(row.id));
      });
    }
    for (const a of batch.accounts ?? []) {
      const ext = str(a.external_id);
      if (!ext || a.parent_external_id === undefined || !accountIds.has(ext)) continue;
      await this.safely(`account ${ext}`, async () => {
        const parent = (await accountRow(a.parent_external_id)) ?? null;
        const current = await this.p.records.load('account', accountIds.get(ext)!);
        if (current && current.parent !== parent) {
          await this.p.records.update(SYSTEM_SUBJECT, 'account', String(current.id), { parent });
        }
      });
    }

    // 2. SLA level of the account → contract with the matching SLA policy
    for (const a of batch.accounts ?? []) {
      const ext = str(a.external_id);
      if (!ext || !accountIds.has(ext) || a.sla_tier === undefined) continue;
      await this.safely(`SLA tier ${ext}`, async () => {
        const policy = await this.resolvePolicy(a.sla_tier);
        const contractExt = `tier:${ext}`;
        if (policy) {
          await this.upsert('contract', contractExt, {
            name: `SLA ${a.sla_tier} (${this.source})`,
            account: accountIds.get(ext),
            sla_policy: policy,
            active: true,
            covers_child_accounts: true,
          });
        } else {
          const existing = await this.byExternal('contract', contractExt);
          if (existing?.active) {
            await this.p.records.update(SYSTEM_SUBJECT, 'contract', String(existing.id), { active: false });
            this.result.deactivated++;
          }
          if (str(a.sla_tier)) this.result.errors.push(`account ${ext}: unknown SLA tier '${a.sla_tier}'`);
        }
      });
    }

    // 3. Contacts
    for (const c of batch.contacts ?? []) {
      const ext = str(c.external_id);
      if (!ext) {
        this.result.errors.push('skipped a contact without external_id');
        continue;
      }
      await this.safely(`contact ${ext}`, async () => {
        // A contact without an account in the CRM is a consumer (T35); a named account must exist.
        const account = str(c.account_external_id) ? await accountRow(c.account_external_id) : null;
        if (account === undefined) throw new Error(`unknown account '${c.account_external_id}'`);
        await this.upsert('contact', ext, { ...this.pick(c, CONTACT_FIELDS), account });
      });
    }

    // 4. Explicit contracts
    for (const k of batch.contracts ?? []) {
      const ext = str(k.external_id);
      if (!ext) {
        this.result.errors.push('skipped a contract without external_id');
        continue;
      }
      await this.safely(`contract ${ext}`, async () => {
        const account = await accountRow(k.account_external_id);
        if (!account) throw new Error(`unknown account '${k.account_external_id}'`);
        const policy = await this.resolvePolicy(k.sla_tier);
        if (!policy) throw new Error(`unknown SLA tier '${k.sla_tier}'`);
        await this.upsert('contract', ext, { ...this.pick(k, CONTRACT_FIELDS), account, sla_policy: policy });
      });
    }
    return this.result;
  }
}
