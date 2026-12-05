// SPDX-License-Identifier: AGPL-3.0-or-later
// Module CRM-koppelingen: haal accounts, contactpersonen en SLA-niveaus op uit een extern CRM (pull),
// of laat het CRM ze aanleveren via een webhook (push). Gratis en open: geen betaalde connectoren.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { ServryModule, Platform, Row, Subject } from '@servry/core';
import { ForbiddenError, NotFoundError, SYSTEM_SUBJECT, UnauthorizedError, ValidationError, readCloudEvent, sha256 } from '@servry/core';
import type { Batch, ConnectorMapping, SyncResult } from './sync.ts';
import { CrmSync, mapItems } from './sync.ts';
import { fetchBatch } from './rest.ts';
import { migrations } from './migrations/index.ts';

export { CrmSync, getPath, mapItems } from './sync.ts';
export type { Batch, ConnectorMapping, EntityMapping, SyncResult } from './sync.ts';
export { fetchBatch, SECRET_ENV } from './rest.ts';

const isAdmin = (s: Subject | null): boolean => !!s?.roles.includes('admin');

async function loadConnector(p: Platform, id: string): Promise<Row> {
  const c = await p.records.load('crm_connector', id);
  if (!c) throw new NotFoundError('Onbekende connector');
  if (!c.active) throw new ValidationError('Deze connector staat uit');
  return c;
}

/**
 * Applies a batch and records the result on the connector, all in one transaction. A retryable database error
 * re-runs the whole batch with fresh counters, so the stored result always matches what was committed.
 */
export async function applyBatch(p: Platform, connector: Row, batch: Batch, kind: 'pull' | 'push'): Promise<SyncResult> {
  return p.store.transaction(async () => {
    const result = await new CrmSync(p, String(connector.source), (connector.tier_map ?? {}) as Record<string, string>).apply(batch);
    const at = p.now().toISOString();
    await p.records.update(SYSTEM_SUBJECT, 'crm_connector', String(connector.id), { last_sync_at: at, last_result: { kind, ...result } });
    await p.addTimeline('crm_connector', String(connector.id), 'sync', 'system', { kind, ...result });
    return result;
  });
}

/** Zet een push-bericht om: per entiteit de ruwe CRM-records, omgezet via de mapping van de connector. */
function batchFromPush(body: unknown, mapping: ConnectorMapping): Batch {
  if (!body || typeof body !== 'object') throw new ValidationError('Verwacht een JSON-object met accounts, contacts en/of contracts');
  const b = body as Record<string, unknown>;
  const batch: Batch = {};
  for (const key of ['accounts', 'contacts', 'contracts'] as const) {
    if (b[key] === undefined) continue;
    if (!Array.isArray(b[key])) throw new ValidationError(`'${key}' moet een lijst zijn`);
    if ((b[key] as unknown[]).length > 5000) throw new ValidationError(`Te veel records in '${key}' (maximaal 5000 per bericht)`);
    batch[key] = mapItems(b[key] as unknown[], mapping?.[key]);
  }
  return batch;
}

export const crmConnectorsModule: ServryModule = {
  name: 'crm-connectors',
  label: 'CRM-koppelingen',
  version: '0.1.0',
  description: 'Synchroniseer accounts, contactpersonen en SLA-niveaus met een extern CRM',
  dependsOn: ['core', 'case-management'],
  migrations,
  tables: [
    {
      name: 'crm_connector',
      label: 'CRM-koppelingen',
      display: 'name',
      fields: [
        { name: 'name', type: 'string', label: 'Naam', required: true },
        {
          name: 'kind',
          type: 'choice',
          label: 'Soort',
          required: true,
          default: 'push',
          choices: [
            { value: 'push', label: 'Webhook (CRM levert aan)' },
            { value: 'json_rest', label: 'JSON/REST (Servry haalt op)' },
          ],
        },
        { name: 'source', type: 'string', label: 'Bronnaam (external_source)', required: true },
        { name: 'base_url', type: 'string', label: 'Basis-URL van de API' },
        { name: 'auth_header', type: 'string', label: 'Auth-header', default: 'Authorization' },
        { name: 'auth_scheme', type: 'string', label: 'Auth-schema', default: 'Bearer' },
        { name: 'secret_env', type: 'string', label: 'Omgevingsvariabele met token (SERVRY_CRM_…)' },
        { name: 'mapping', type: 'json', label: 'Veldmapping', default: {} },
        { name: 'tier_map', type: 'json', label: 'SLA-niveau → SLA-beleid', default: {} },
        { name: 'active', type: 'boolean', label: 'Actief', default: true },
        { name: 'push_token_hash', type: 'string', label: 'Push-token (hash)', secret: true },
        { name: 'last_sync_at', type: 'datetime', label: 'Laatste synchronisatie', system: true },
        { name: 'last_result', type: 'json', label: 'Laatste resultaat', system: true },
      ],
    },
  ],
  // Geen extra beleid: alleen beheerders (core.admin.all) zien en beheren koppelingen.
  routes: [
    {
      method: 'POST',
      path: '/api/connectors/:id/sync',
      handler: async ({ platform: p, params, subject }) => {
        if (!isAdmin(subject)) throw new ForbiddenError('Alleen beheerders kunnen synchroniseren');
        const c = await loadConnector(p, params.id);
        if (c.kind !== 'json_rest') throw new ValidationError('Deze connector haalt niet zelf op (soort: webhook)');
        const batch = await fetchBatch({
          base_url: String(c.base_url ?? ''),
          auth_header: c.auth_header,
          auth_scheme: c.auth_scheme,
          secret_env: c.secret_env,
          mapping: (c.mapping ?? {}) as ConnectorMapping,
        });
        return applyBatch(p, c, batch, 'pull');
      },
    },
    {
      method: 'POST',
      path: '/api/connectors/:id/push-token',
      handler: async ({ platform: p, params, subject }) => {
        if (!isAdmin(subject)) throw new ForbiddenError('Alleen beheerders kunnen tokens uitgeven');
        await loadConnector(p, params.id);
        const token = `servry_push_${randomBytes(24).toString('base64url')}`;
        await p.records.update(SYSTEM_SUBJECT, 'crm_connector', params.id, { push_token_hash: sha256(token) });
        return { token, note: 'Bewaar dit token: het wordt niet opnieuw getoond.' };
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
        // Altijd dezelfde vergelijking uitvoeren, ook als de connector niet bestaat (geen timing-verschil).
        const ok = expected.length === given.length && expected.length > 0 && timingSafeEqual(expected, given);
        if (!c || !ok) throw new UnauthorizedError('Ongeldig push-token');
        if (!c.active) throw new ValidationError('Deze connector staat uit');
        // Gewone JSON of een CloudEvent (structured of binary mode), bijv. afgeleverd door Knative, Argo Events of Dapr.
        const { data } = readCloudEvent(req, body);
        return applyBatch(p, c, batchFromPush(data, (c.mapping ?? {}) as ConnectorMapping), 'push');
      },
    },
  ],
  seed: async (p) => {
    await p.records.create(SYSTEM_SUBJECT, 'crm_connector', {
      id: 'crm-demo',
      name: 'Demo-CRM (webhook)',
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
      tier_map: { gold: 'Goud', silver: 'Zilver', bronze: 'Brons' },
    });
  },
};
