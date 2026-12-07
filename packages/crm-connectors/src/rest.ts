// SPDX-License-Identifier: AGPL-3.0-or-later
// Generic JSON/REST connector: works with any CRM that has a JSON API (open source or not),
// by configuring per entity a path, the location of the list, pagination and a field mapping.

import type { Row } from '@servry/core';
import { ValidationError, tracedFetch } from '@servry/core';
import type { Batch, ConnectorMapping, EntityMapping } from './sync.ts';
import { getPath, mapItems } from './sync.ts';

export const MAX_PAGES = 100;
/** A query parameter name for `since`: letters, digits and a few separators, so it cannot rewrite the URL. */
const PARAM_NAME = /^[A-Za-z0-9_.\-[\]]{1,64}$/;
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

async function fetchEntity(
  cfg: RestConfig,
  m: EntityMapping,
  h: Record<string, string>,
  fetchFn: typeof fetch,
  since: string | undefined,
): Promise<{ rows: Row[]; complete: boolean }> {
  const out: Row[] = [];
  const first = new URL(m.path ?? '', cfg.base_url.endsWith('/') ? cfg.base_url : `${cfg.base_url}/`);
  if (m.since) {
    if (!PARAM_NAME.test(m.since)) throw new ValidationError('mapping since must be a query parameter name');
    if (since) first.searchParams.set(m.since, since);
  }
  let url: string | null = first.toString();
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
  return { rows: out, complete: url === null };
}

export async function fetchBatch(
  cfg: RestConfig,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
  opts: { since?: string } = {},
): Promise<Batch> {
  if (!/^https?:\/\//.test(cfg.base_url ?? '')) throw new ValidationError('base_url must start with http:// or https://');
  const h = headers(cfg, env);
  const batch: Batch = {};
  for (const key of ['accounts', 'contacts', 'contracts'] as const) {
    const m = cfg.mapping?.[key];
    if (!m) continue;
    const { rows, complete } = await fetchEntity(cfg, m, h, fetchFn, opts.since);
    batch[key] = rows;
    if (!complete) (batch.incomplete ??= []).push(key);
  }
  return batch;
}

/** At most this many search results per connector. */
export const SEARCH_LIMIT = 20;

/**
 * Searches one entity in the CRM (T36): one request to the search path with the text in the configured query
 * parameter, mapped through the entity's field mapping. Returns at most SEARCH_LIMIT records.
 */
export async function searchEntity(
  cfg: RestConfig,
  key: 'accounts' | 'contacts',
  text: string,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<Row[]> {
  const m = cfg.mapping?.[key];
  if (!m?.search) return [];
  if (!/^https?:\/\//.test(cfg.base_url ?? '')) throw new ValidationError('base_url must start with http:// or https://');
  if (!PARAM_NAME.test(m.search.param ?? '')) throw new ValidationError('mapping search.param must be a query parameter name');
  const url = new URL(m.search.path ?? m.path ?? '', cfg.base_url.endsWith('/') ? cfg.base_url : `${cfg.base_url}/`);
  if (url.origin !== new URL(cfg.base_url).origin) throw new ValidationError('mapping search.path must stay on the CRM');
  url.searchParams.set(m.search.param, text);
  const res = await tracedFetch(
    fetchFn,
    url.toString(),
    { headers: headers(cfg, env), signal: AbortSignal.timeout(10_000), redirect: 'error' },
    { 'servry.crm.entity': m.path ?? '' },
  );
  if (!res.ok) throw new Error(`The CRM search returned status ${res.status}`);
  const items = getPath(await res.json(), m.search.items ?? m.items);
  return mapItems(Array.isArray(items) ? items.slice(0, SEARCH_LIMIT) : [], m);
}
