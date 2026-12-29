// SPDX-License-Identifier: AGPL-3.0-or-later
// Business logic for customers: which contract applies, who a contract is for, and what a customer may reach.

import type { HookContext, Platform, Row, SubjectEnricher, TableHooks } from '@servry/core';
import { ValidationError } from '@servry/core';

/** Account plus parent accounts (at most 5 levels). */
export async function ancestors(p: Platform, accountId: string): Promise<string[]> {
  const out: string[] = [];
  let current = await p.records.load('account', accountId);
  for (let i = 0; current && i < 6; i++) {
    out.push(String(current.id));
    current = current.parent ? await p.records.load('account', String(current.parent)) : undefined;
  }
  return out;
}

/** Finds the applicable contract: first on the account itself, then on parent accounts that cover their children. */
export async function findContract(p: Platform, accountId: string, today: string): Promise<Row | undefined> {
  const valid = (c: Row) => c.active && (!c.start_date || c.start_date <= today) && (!c.end_date || c.end_date >= today);
  const chain = await ancestors(p, accountId);
  for (let i = 0; i < chain.length; i++) {
    const contracts = (await p.records.find('contract', { account: chain[i] })).filter(valid);
    const usable = i === 0 ? contracts : contracts.filter((c) => c.covers_child_accounts);
    if (usable.length) return usable[0];
  }
  return undefined;
}

/** A personal contract of a contact, such as a consumer's subscription. */
export async function findContactContract(p: Platform, contactId: string, today: string): Promise<Row | undefined> {
  return (await p.records.find('contract', { contact: contactId })).find(
    (c) => c.active && (!c.start_date || c.start_date <= today) && (!c.end_date || c.end_date >= today),
  );
}

const contractHooks: TableHooks = {
  beforeCreate: async ({ row }: HookContext) => contractParty(row),
  beforeUpdate: async ({ row }: HookContext) => contractParty(row),
};

function contractParty(row: Row): void {
  if (!row.account && !row.contact) {
    throw new ValidationError('A contract needs an account or a contact', { fields: { account: 'Fill in an account or a contact' } });
  }
}

export const hooks: Record<string, TableHooks> = { contract: contractHooks };

/**
 * Derives the customer context per request from the user's contacts:
 * contact_ids, account_ids, admin_account_ids (including child accounts) and the role customer_admin.
 * After that every rule is a simple, indexable IN list in SQL.
 */
export const enrichCustomer: SubjectEnricher = async (subject, p) => {
  if (!subject.roles.includes('customer')) return;
  const contacts = await p.records.find('contact', { user: subject.id });
  const adminRoots = [...new Set(contacts.filter((c) => c.is_account_admin && c.account).map((c) => String(c.account)))];
  let adminAccounts: string[] = [];
  if (adminRoots.length) {
    adminAccounts = (
      await p.store.all(
        `WITH RECURSIVE tree("id", "depth") AS (
           SELECT "id", 0 FROM "account" WHERE "id" IN (${adminRoots.map(() => '?').join(', ')})
           UNION SELECT a."id", t."depth" + 1 FROM "account" a JOIN tree t ON a."parent" = t."id" WHERE t."depth" < 5
         ) SELECT DISTINCT "id" FROM tree`,
        adminRoots,
      )
    ).map((r) => String(r.id));
  }
  subject.attrs.contact_ids = contacts.map((c) => String(c.id));
  // Contacts without an account (consumers) add no account.
  const withAccount = contacts.filter((c) => c.account);
  subject.attrs.account_ids = [...new Set([...withAccount.map((c) => String(c.account)), ...adminAccounts])];
  subject.attrs.admin_account_ids = adminAccounts;
  subject.attrs.primary_account_id = withAccount[0] ? String(withAccount[0].account) : null;
  if (adminAccounts.length) subject.roles.push('customer_admin');
};
