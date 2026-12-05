// SPDX-License-Identifier: AGPL-3.0-or-later
// Generic JSON/REST connector: works with any CRM that has a JSON API (open source or not),
// by configuring per entity a path, the location of the list, pagination and a field mapping.

import type { Row } from '@servry/core';
import { ValidationError, tracedFetch } from '@servry/core';
import type { Batch, ConnectorMapping, EntityMapping } from './sync.ts';
import { getPath, mapItems } from './sync.ts';

const MAX_PAGES = 100;
/** Only environment variables with this prefix can serve as a secret, so a connector cannot read other secrets. */
export const SECRET_ENV = /^SERVRY_CRM_[A-Z0-9_]+$/;

export interface RestConfig {
  base_url: string;
  auth_header?: string | null;
  auth_scheme?: string | null;
  secret_env?: string | null;
  mapping: ConnectorMapping;
}

function headers(cfg: RestConfig, env: Record<string, string | undefined>): Record<string, string> {
  const h: Record<string, string> = { accept: 'application/json' };
  if (cfg.secret_env) {
    if (!SECRET_ENV.test(cfg.secret_env)) throw new ValidationError('secret_env must start with SERVRY_CRM_');
    const secret = env[cfg.secret_env];
    if (!secret) throw new ValidationError(`Environment variable ${cfg.secret_env} is not set`);
    const scheme = cfg.auth_scheme ?? 'Bearer';
    h[(cfg.auth_header || 'authorization').toLowerCase()] = scheme ? `${scheme} ${secret}` : secret;
  }
  return h;
}

async function fetchEntity(cfg: RestConfig, m: EntityMapping, h: Record<string, string>, fetchFn: typeof fetch): Promise<Row[]> {
  const out: Row[] = [];
  let url: string | null = new URL(m.path ?? '', cfg.base_url.endsWith('/') ? cfg.base_url : `${cfg.base_url}/`).toString();
  const origin = new URL(cfg.base_url).origin;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    // A CLIENT span per page; the traceparent is passed on, so a CRM with tracing can link the call.
    const res = await tracedFetch(fetchFn, url, { headers: h, signal: AbortSignal.timeout(15_000), redirect: 'error' }, { 'servry.crm.entity': m.path ?? '' });
    if (!res.ok) throw new Error(`${url} returned status ${res.status}`);
    const body = await res.json();
    const items = getPath(body, m.items);
    out.push(...mapItems(Array.isArray(items) ? items : [], m));
    const next = m.next ? getPath(body, m.next) : null;
    url = typeof next === 'string' && next ? new URL(next, url).toString() : null;
    // Do not follow pagination links to another domain: the token only goes to the configured CRM.
    if (url && new URL(url).origin !== origin) throw new Error('The next page points to another domain');
  }
  return out;
}

export async function fetchBatch(
  cfg: RestConfig,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<Batch> {
  if (!/^https?:\/\//.test(cfg.base_url ?? '')) throw new ValidationError('base_url must start with http:// or https://');
  const h = headers(cfg, env);
  const batch: Batch = {};
  for (const key of ['accounts', 'contacts', 'contracts'] as const) {
    const m = cfg.mapping?.[key];
    if (m) batch[key] = await fetchEntity(cfg, m, h, fetchFn);
  }
  return batch;
}
