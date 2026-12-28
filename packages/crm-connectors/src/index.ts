// SPDX-License-Identifier: AGPL-3.0-or-later
// CRM connectors module: fetch accounts, contacts and SLA levels from an external CRM (pull),
// or let the CRM deliver them through a webhook (push). Free and open: no paid connectors.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { ServryModule, Platform, Row, Subject } from '@servry/core';
import { ForbiddenError, NotFoundError, SYSTEM_SUBJECT, UnauthorizedError, ValidationError, readCloudEvent, sha256 } from '@servry/core';
import type { Batch, ConnectorMapping, SyncResult } from './sync.ts';
import { CrmSync, mapItems } from './sync.ts';
import { MAX_PAGES, fetchBatch, searchEntity } from './rest.ts';
import { migrations } from './migrations/index.ts';

export { CrmSync, getPath, mapItems } from './sync.ts';
export type { Batch, ConnectorMapping, EntityMapping, SyncResult } from './sync.ts';
export { fetchBatch, MAX_PAGES, SEARCH_LIMIT, SECRET_ENV, searchEntity } from './rest.ts';

/** Margin subtracted from the cursor on an incremental pull. */
const SINCE_MARGIN_MS = 5 * 60_000;

const isAdmin = (s: Subject | null): boolean => !!s?.roles.includes('admin');

async function loadConnector(p: Platform, id: string): Promise<Row> {
  const c = await p.records.load('crm_connector', id);
  if (!c) throw new NotFoundError('Unknown connector');
  if (!c.active) throw new ValidationError('This connector is turned off');
  return c;
}

/**
 * Applies a batch and records the result on the connector, all in one transaction. A retryable database error
 * re-runs the whole batch with fresh counters, so the stored result always matches what was committed.
 */
export async function applyBatch(p: Platform, connector: Row, batch: Batch, kind: 'pull' | 'push', extra: Row = {}): Promise<SyncResult> {
  return p.store.transaction(async () => {
    const result = await new CrmSync(p, String(connector.source), (connector.tier_map ?? {}) as Record<string, string>).apply(batch);
    for (const key of batch.incomplete ?? []) {
      result.errors.push(`${key}: stopped after ${MAX_PAGES} pages; the rest is fetched on the next sync`);
    }
    const at = p.now().toISOString();
    await p.records.update(SYSTEM_SUBJECT, 'crm_connector', String(connector.id), { ...extra, last_sync_at: at, last_result: { kind, ...result } });
    await p.addTimeline('crm_connector', String(connector.id), 'sync', 'system', { kind, ...result });
    return result;
  });
}

/** Converts a push message: per entity the raw CRM records, mapped through the connector's mapping. */
function batchFromPush(body: unknown, mapping: ConnectorMapping): Batch {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON object with accounts, contacts and/or contracts');
  const b = body as Record<string, unknown>;
  const batch: Batch = {};
  for (const key of ['accounts', 'contacts', 'contracts'] as const) {
    if (b[key] === undefined) continue;
    if (!Array.isArray(b[key])) throw new ValidationError(`'${key}' must be a list`);
    if ((b[key] as unknown[]).length > 5000) throw new ValidationError(`Too many records in '${key}' (at most 5000 per message)`);
    batch[key] = mapItems(b[key] as unknown[], mapping?.[key]);
  }
  return batch;
}

/** Tables that can be looked up in a CRM, with their entity in the mapping. */
const LOOKUP: Record<string, 'accounts' | 'contacts'> = { account: 'accounts', contact: 'contacts' };

function restConfig(c: Row) {
  return {
    base_url: String(c.base_url ?? ''),
    auth_header: c.auth_header,
    auth_scheme: c.auth_scheme,
    secret_env: c.secret_env,
    mapping: (c.mapping ?? {}) as ConnectorMapping,
  };
}

/**
 * Who may search the CRM and take a record over: staff who may create records in that table. Taking over creates
 * the record, so this is the same permission as creating it by hand. Customers never search the CRM, not even a
 * customer administrator who may add contacts to their own account: the CRM holds everyone's records.
 */
async function lookupTable(p: Platform, subject: Subject | null, table: unknown): Promise<'accounts' | 'contacts'> {
  const entity = typeof table === 'string' ? LOOKUP[table] : undefined;
  if (!entity) throw new ValidationError("table must be 'account' or 'contact'");
  const access = subject?.roles.includes('staff') ? await p.access.tableAccess(subject, String(table)) : null;
  if (!access?.canCreate) throw new ForbiddenError(`You may not add records to ${String(table)}`);
  return entity;
}

function searchText(q: unknown): string {
  const text = typeof q === 'string' ? q.trim() : '';
  if (text.length < 2 || text.length > 100) throw new ValidationError('Search with 2 to 100 characters');
  return text;
}

const searchable = (c: Row, entity: 'accounts' | 'contacts'): boolean =>
  !!c.active && c.kind === 'json_rest' && !!((c.mapping ?? {}) as ConnectorMapping)[entity]?.search;

export const crmConnectorsModule: ServryModule = {
  name: 'crm-connectors',
  label: 'CRM connectors',
  version: '0.1.0',
  description: 'Synchronise accounts, contacts and SLA tiers with an external CRM',
  summary: 'Keep accounts, contacts and SLA levels in sync with your CRM through its JSON/REST API or a CloudEvents webhook.',
  docs: 'packages/crm-connectors/README.md',
  web: { dir: fileURLToPath(new URL('../web/', import.meta.url)) },
  dependsOn: ['core', 'case-management'],
  migrations,
  tables: [
    {
      name: 'crm_connector',
      label: 'CRM connectors',
      display: 'name',
      config: true,
      fields: [
        { name: 'name', type: 'string', label: 'Name', required: true },
        {
          name: 'kind',
          type: 'choice',
          label: 'Kind',
          required: true,
          default: 'push',
          choices: [
            { value: 'push', label: 'Webhook (the CRM pushes)' },
            { value: 'json_rest', label: 'JSON/REST (Servry pulls)' },
          ],
        },
        { name: 'source', type: 'string', label: 'Source name (external_source)', required: true },
        { name: 'base_url', type: 'string', label: 'API base URL' },
        { name: 'auth_header', type: 'string', label: 'Auth header', default: 'Authorization' },
        { name: 'auth_scheme', type: 'string', label: 'Auth scheme', default: 'Bearer' },
        { name: 'secret_env', type: 'string', label: 'Environment variable with the token (SERVRY_CRM_…)' },
        { name: 'mapping', type: 'json', label: 'Field mapping', default: {} },
        { name: 'tier_map', type: 'json', label: 'SLA tier → SLA policy', default: {} },
        { name: 'active', type: 'boolean', label: 'Active', default: true },
        { name: 'push_token_hash', type: 'string', label: 'Push token (hash)', secret: true },
        { name: 'last_sync_at', type: 'datetime', label: 'Last sync', system: true },
        { name: 'last_result', type: 'json', label: 'Last result', system: true },
        { name: 'pull_cursor', type: 'datetime', label: 'Changes fetched up to', system: true },
      ],
    },
  ],
  // No extra policy: only administrators (core.admin.all) see and manage connectors.
  routes: [
    {
      // T36: search the CRMs for a record that is not in Servry yet, from a reference field.
      method: 'GET',
      path: '/api/connectors/lookup',
      handler: async ({ platform: p, query, subject }) => {
        const table = query.get('table');
        const entity = await lookupTable(p, subject, table);
        const text = searchText(query.get('q'));
        const results: Row[] = [];
        const failed: string[] = [];
        for (const c of await p.records.find('crm_connector', {})) {
          if (!searchable(c, entity)) continue;
          let rows: Row[];
          try {
            rows = await searchEntity(restConfig(c), entity, text);
          } catch {
            // No details: the error may name the CRM's internals; the administrator sees them when syncing.
            failed.push(String(c.name));
            continue;
          }
          for (const r of rows) {
            const ext = r.external_id === undefined || r.external_id === null ? '' : String(r.external_id);
            if (!ext) continue;
            const existing = (await p.records.find(String(table), { external_source: c.source, external_id: ext }))[0];
            results.push({
              connector: c.id,
              crm: c.name,
              external_id: ext,
              name: r.name ?? null,
              email: r.email ?? null,
              existing: existing ? existing.id : null,
            });
          }
        }
        return { results, failed };
      },
    },
    {
      // Takes one search result over into Servry. The record is fetched from the CRM again by the same search, so
      // what is stored always comes from the CRM, never from the request.
      method: 'POST',
      path: '/api/connectors/:id/import',
      handler: async ({ platform: p, params, body, subject }) => {
        const b = (body ?? {}) as Record<string, unknown>;
        const entity = await lookupTable(p, subject, b.table);
        const text = searchText(b.q);
        const ext = typeof b.external_id === 'string' ? b.external_id : '';
        if (!ext) throw new ValidationError('external_id is required');
        const c = await loadConnector(p, params.id);
        if (!searchable(c, entity)) throw new ValidationError('This connector cannot search this table');
        const item = (await searchEntity(restConfig(c), entity, text)).find((r) => String(r.external_id ?? '') === ext);
        if (!item) throw new NotFoundError('The CRM did not return this record for this search');
        const result = await p.store.transaction(async () => {
          const r = await new CrmSync(p, String(c.source), (c.tier_map ?? {}) as Record<string, string>).apply({ [entity]: [item] });
          await p.addTimeline('crm_connector', String(c.id), 'import', subject!.id, { table: b.table, external_id: ext, ...r });
          return r;
        });
        if (result.errors.length) throw new ValidationError(`Could not take the record over: ${result.errors.join('; ')}`);
        const row = (await p.records.find(String(b.table), { external_source: c.source, external_id: ext }))[0];
        return { id: row?.id ?? null, created: result.created > 0 };
      },
    },
    {
      method: 'POST',
      path: '/api/connectors/:id/sync',
      handler: async ({ platform: p, params, query, subject }) => {
        if (!isAdmin(subject)) throw new ForbiddenError('Only administrators can synchronise');
        const c = await loadConnector(p, params.id);
        if (c.kind !== 'json_rest') throw new ValidationError('This connector does not pull data itself (kind: webhook)');
        const full = query.get('full');
        if (full !== null && full !== 'true' && full !== 'false') throw new ValidationError("full must be 'true' or 'false'");
        // The cursor is the moment this pull starts, so changes made while it runs are fetched again next time.
        // The next pull asks for changes since the cursor minus a margin, for clock differences with the CRM;
        // records fetched twice are simply unchanged.
        const startedAt = p.now();
        const cursor = full === 'true' || !c.pull_cursor ? null : Date.parse(String(c.pull_cursor));
        const since = cursor === null || Number.isNaN(cursor) ? undefined : new Date(cursor - SINCE_MARGIN_MS).toISOString();
        const batch = await fetchBatch({
          base_url: String(c.base_url ?? ''),
          auth_header: c.auth_header,
          auth_scheme: c.auth_scheme,
          secret_env: c.secret_env,
          mapping: (c.mapping ?? {}) as ConnectorMapping,
        }, process.env, fetch, { since });
        // After a pull that stopped at the page limit the cursor stays put, so the next pull fetches the rest.
        const extra = batch.incomplete?.length ? {} : { pull_cursor: startedAt.toISOString() };
        return applyBatch(p, c, batch, 'pull', extra);
      },
    },
    {
      method: 'POST',
      path: '/api/connectors/:id/push-token',
      handler: async ({ platform: p, params, subject }) => {
        if (!isAdmin(subject)) throw new ForbiddenError('Only administrators can issue tokens');
        await loadConnector(p, params.id);
        const token = `servry_push_${randomBytes(24).toString('base64url')}`;
        await p.records.update(SYSTEM_SUBJECT, 'crm_connector', params.id, { push_token_hash: sha256(token) });
        return { token, note: 'Store this token: it is shown only once.' };
      },
    },
    {
      method: 'POST',
      path: '/api/connectors/:id/push',
      auth: 'none',
      handler: async ({ platform: p, params, req, body }) => {
        const auth = req.headers.authorization ?? '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        const c = await p.records.load('crm_connector', params.id);
        const expected = Buffer.from(String(c?.push_token_hash ?? ''), 'utf8');
        const given = Buffer.from(token ? sha256(token) : '', 'utf8');
        // Always run the same comparison, even when the connector does not exist (no timing difference).
        const ok = expected.length === given.length && expected.length > 0 && timingSafeEqual(expected, given);
        if (!c || !ok) throw new UnauthorizedError('Invalid push token');
        if (!c.active) throw new ValidationError('This connector is turned off');
        // Plain JSON or a CloudEvent (structured or binary mode), e.g. delivered by Knative, Argo Events or Dapr.
        const { data } = readCloudEvent(req, body);
        return applyBatch(p, c, batchFromPush(data, (c.mapping ?? {}) as ConnectorMapping), 'push');
      },
    },
  ],
  seed: async (p) => {
    await p.records.create(SYSTEM_SUBJECT, 'crm_connector', {
      id: 'crm-demo',
      name: 'Demo CRM (webhook)',
      kind: 'push',
      source: 'demo-crm',
      mapping: {
        accounts: {
          fields: {
            external_id: 'id',
            name: 'company',
            parent_external_id: 'parentId',
            industry: 'industry',
            sla_tier: 'supportTier',
          },
        },
        contacts: { fields: { external_id: 'id', name: 'fullName', email: 'email', account_external_id: 'companyId' } },
      },
      tier_map: { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' },
    });
  },
};
