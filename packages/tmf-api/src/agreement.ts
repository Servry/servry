// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF651 Agreement Management v4 (TM Forum has not published a v5): Servry contracts, read-only.
// A contract gives an account its SLA policy for a period; that is shown as characteristics and agreementPeriod.

import type { Row } from '@servry/core';
import { has, refName, resourceRoutes, type FilterSpec, type TmfContext } from './base.ts';
import { AGREEMENT_PATH, ORGANIZATION_PATH, hrefOf } from './paths.ts';

/** Servry contract dates are calendar dates (UTC, as entitlement compares them); TMF uses date-times. */
const startOf = (d: unknown) => `${String(d)}T00:00:00.000Z`;
const endOf = (d: unknown) => `${String(d)}T23:59:59.999Z`;

/** active, inactive, pending (not started) or expired, from the active flag and the period. */
export function agreementStatus(row: Row, today: string): string | undefined {
  if (!('active' in row)) return undefined;
  if (!row.active) return 'inactive';
  if (has(row, 'start_date') && String(row.start_date) > today) return 'pending';
  if (has(row, 'end_date') && String(row.end_date) < today) return 'expired';
  return 'active';
}

async function toAgreement(ctx: TmfContext, row: Row): Promise<Record<string, unknown>> {
  const a: Record<string, unknown> = { id: String(row.id), href: hrefOf(AGREEMENT_PATH, row.id) };
  if (has(row, 'name')) a.name = row.name;
  a.agreementType = 'contract';
  const status = agreementStatus(row, ctx.platform.now().toISOString().slice(0, 10));
  if (status) a.status = status;
  if (has(row, 'start_date') || has(row, 'end_date')) {
    const period: Record<string, string> = {};
    if (has(row, 'start_date')) period.startDateTime = startOf(row.start_date);
    if (has(row, 'end_date')) period.endDateTime = endOf(row.end_date);
    a.agreementPeriod = period;
  }
  if (has(row, 'account')) {
    const party: Record<string, unknown> = { id: String(row.account), href: hrefOf(ORGANIZATION_PATH, row.account) };
    const name = refName(row, 'account');
    if (name) party.name = name;
    party.role = 'customer';
    party['@type'] = 'RelatedParty';
    party['@referredType'] = 'Organization';
    a.engagedParty = [party];
  }
  // agreementItem is mandatory in v4 (minItems 1). A Servry contract has no product items; its one term is the
  // service level, as a term or condition valid for the agreement period. If the user may not see the SLA policy,
  // the item is left empty rather than made up.
  const item: Record<string, unknown> = {};
  if (has(row, 'sla_policy')) {
    const term: Record<string, unknown> = { id: String(row.sla_policy) };
    const slaName = refName(row, 'sla_policy');
    term.description = slaName ? `Service level: ${slaName}` : 'Service level';
    if (a.agreementPeriod) term.validFor = a.agreementPeriod;
    term['@type'] = 'AgreementTermOrCondition';
    item.termOrCondition = [term];
  }
  item['@type'] = 'AgreementItem';
  a.agreementItem = [item];
  const chars: Record<string, unknown>[] = [];
  if (has(row, 'sla_policy')) {
    chars.push({ name: 'slaPolicyId', value: String(row.sla_policy), valueType: 'string' });
    const name = refName(row, 'sla_policy');
    if (name) chars.push({ name: 'slaPolicy', value: name, valueType: 'string' });
  }
  if (has(row, 'covers_child_accounts')) chars.push({ name: 'coversChildAccounts', value: !!row.covers_child_accounts, valueType: 'boolean' });
  if (chars.length) a.characteristic = chars;
  a['@type'] = 'Agreement';
  return a;
}

const FILTERS: Record<string, FilterSpec> = {
  id: { field: 'id' },
  name: { field: 'name' },
  'engagedParty.id': { field: 'account' },
};

export function agreementRoutes() {
  return resourceRoutes({
    path: AGREEMENT_PATH,
    table: 'contract',
    filters: FILTERS,
    sortable: { name: 'name', id: 'id' },
    toResource: toAgreement,
  });
}
