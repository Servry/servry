// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF629 Customer Management v5: every Servry account in the role of customer. Read-only.
// The engaged party is the same account as TMF632 organization; agreements are the contracts the user may see.

import type { Platform, Row, Subject } from '@servry/core';
import { ForbiddenError } from '@servry/core';
import { has, refName, resourceRoutes, wants, type TmfContext } from './base.ts';
import { AGREEMENT_PATH, CUSTOMER_PATH, hrefOf } from './paths.ts';
import { partyRef } from './party.ts';

/** Contracts of an account that the user may see, as AgreementRef. */
async function agreementsOf(p: Platform, s: Subject, accountId: string): Promise<Record<string, unknown>[]> {
  let rows: Row[];
  try {
    rows = (await p.records.list(s, 'contract', { filter: { account: accountId }, order: 'asc', limit: 200 })).rows;
  } catch (err) {
    if (err instanceof ForbiddenError) return [];
    throw err;
  }
  return rows.map((c) => {
    const ref: Record<string, unknown> = { id: String(c.id), href: hrefOf(AGREEMENT_PATH, c.id) };
    if (has(c, 'name')) ref.name = c.name;
    ref['@type'] = 'AgreementRef';
    ref['@referredType'] = 'Agreement';
    return ref;
  });
}

async function toCustomer(ctx: TmfContext, row: Row, fields: Set<string> | null): Promise<Record<string, unknown>> {
  const c: Record<string, unknown> = { id: String(row.id), href: hrefOf(CUSTOMER_PATH, row.id) };
  if (has(row, 'name')) c.name = row.name;
  c.role = 'customer';
  c.engagedParty = partyRef('Organization', row.id, has(row, 'name') ? String(row.name) : refName(row, 'id'));
  if (wants(fields, 'agreement')) {
    const agreements = await agreementsOf(ctx.platform, ctx.subject, String(row.id));
    if (agreements.length) c.agreement = agreements;
  }
  if (has(row, 'phone')) c.contactMedium = [{ contactType: 'phone', preferred: true, phoneNumber: row.phone, '@type': 'PhoneContactMedium' }];
  c['@type'] = 'Customer';
  return c;
}

export function customerRoutes() {
  return resourceRoutes({
    path: CUSTOMER_PATH,
    table: 'account',
    filters: { id: { field: 'id' }, name: { field: 'name' }, 'engagedParty.id': { field: 'id' } },
    sortable: { name: 'name', id: 'id' },
    toResource: toCustomer,
  });
}
