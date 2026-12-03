// SPDX-License-Identifier: AGPL-3.0-or-later
// Generieke JSON/REST-connector: werkt met elk CRM dat een JSON-API heeft (open source of niet),
// door per entiteit een pad, de plek van de lijst, paginering en een veldmapping op te geven.

import type { Row } from '@servry/core';
import { ValidationError, tracedFetch } from '@servry/core';
import type { Batch, ConnectorMapping, EntityMapping } from './sync.ts';
import { getPath, mapItems } from './sync.ts';

const MAX_PAGES = 100;
/** Alleen omgevingsvariabelen met dit voorvoegsel kunnen als geheim dienen, zodat een connector geen andere geheimen kan uitlezen. */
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
    if (!SECRET_ENV.test(cfg.secret_env)) throw new ValidationError('secret_env moet beginnen met SERVRY_CRM_');
    const secret = env[cfg.secret_env];
    if (!secret) throw new ValidationError(`Omgevingsvariabele ${cfg.secret_env} is niet gezet`);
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
    // CLIENT-span per pagina; de traceparent gaat mee, zodat een CRM met tracing de aanroep kan koppelen.
    const res = await tracedFetch(fetchFn, url, { headers: h, signal: AbortSignal.timeout(15_000), redirect: 'error' }, { 'servry.crm.entity': m.path ?? '' });
    if (!res.ok) throw new Error(`${url} gaf status ${res.status}`);
    const body = await res.json();
    const items = getPath(body, m.items);
    out.push(...mapItems(Array.isArray(items) ? items : [], m));
    const next = m.next ? getPath(body, m.next) : null;
    url = typeof next === 'string' && next ? new URL(next, url).toString() : null;
    // Volg geen paginalinks naar een ander domein: het token gaat alleen naar het ingestelde CRM.
    if (url && new URL(url).origin !== origin) throw new Error('Volgende pagina wijst naar een ander domein');
  }
  return out;
}

export async function fetchBatch(
  cfg: RestConfig,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<Batch> {
  if (!/^https?:\/\//.test(cfg.base_url ?? '')) throw new ValidationError('base_url moet met http:// of https:// beginnen');
  const h = headers(cfg, env);
  const batch: Batch = {};
  for (const key of ['accounts', 'contacts', 'contracts'] as const) {
    const m = cfg.mapping?.[key];
    if (m) batch[key] = await fetchEntity(cfg, m, h, fetchFn);
  }
  return batch;
}
