// SPDX-License-Identifier: AGPL-3.0-or-later
// Business logic for cases: numbering, entitlement (contract → SLA), deadlines, pausing and state transitions.

import type { HookContext, Platform, Row, Subject, SubjectEnricher, TableHooks } from '@servry/core';
import { CASE_STATUSES } from './tables.ts';
import {
  EVENT_TYPE_PREFIX,
  SYSTEM_SUBJECT,
  ValidationError,
  addBusinessMinutes,
  businessMinutesBetween,
  calendarFromPolicy,
  notify,
  targetMinutes,
} from '@servry/core';

const isCustomer = (s: Subject): boolean => !s.system && s.roles.includes('customer') && !s.roles.includes('staff');
const isStaff = (s: Subject): boolean => !s.system && s.roles.includes('staff');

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

async function defaultPolicy(p: Platform): Promise<Row | undefined> {
  return (await p.records.find('sla_policy', { is_default: true, active: true }))[0];
}

/** A personal contract of a contact, such as a consumer's subscription. */
async function findContactContract(p: Platform, contactId: string, today: string): Promise<Row | undefined> {
  return (await p.records.find('contract', { contact: contactId })).find(
    (c) => c.active && (!c.start_date || c.start_date <= today) && (!c.end_date || c.end_date >= today),
  );
}

/** The contract of the case: a personal contract of the contact first, then the account's (or a parent's). */
async function applyEntitlement(p: Platform, row: Row, now: Date): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  const contract =
    (row.contact ? await findContactContract(p, String(row.contact), today) : undefined) ??
    (row.account ? await findContract(p, String(row.account), today) : undefined);
  row.contract = contract?.id ?? null;
  row.sla_policy = contract?.sla_policy ?? (await defaultPolicy(p))?.id ?? null;
}

async function policyOf(p: Platform, row: Row): Promise<Row | undefined> {
  return row.sla_policy ? p.records.load('sla_policy', String(row.sla_policy)) : undefined;
}

/** Calculates deadlines from the moment of creation; paused time only moves the resolution deadline. */
export async function computeDues(p: Platform, row: Row): Promise<void> {
  const policy = await policyOf(p, row);
  if (!policy) {
    row.response_due = null;
    row.resolution_due = null;
    return;
  }
  const cal = calendarFromPolicy(policy);
  const start = new Date(row.created_at);
  const response = targetMinutes(policy, row.priority, 'response');
  const resolution = targetMinutes(policy, row.priority, 'resolution');
  row.response_due = response ? addBusinessMinutes(start, response, cal).toISOString() : null;
  row.resolution_due = resolution
    ? addBusinessMinutes(start, resolution + Number(row.sla_paused_minutes ?? 0), cal).toISOString()
    : null;
}

async function validateRelations(p: Platform, row: Row): Promise<void> {
  if (!row.account && !row.contact) {
    throw new ValidationError('A case needs an account or a contact', { fields: { account: 'Fill in an account or a contact' } });
  }
  if (row.contact && row.account) {
    const contact = await p.records.load('contact', String(row.contact));
    // A contact without an account (a consumer) may still report for an account, e.g. as a contractor.
    if (contact && contact.account && !(await ancestors(p, String(row.account))).includes(String(contact.account))) {
      throw new ValidationError('The contact does not belong to this account', { fields: { contact: 'Does not belong to this account' } });
    }
  }
  if (row.assigned_to && row.assignment_group) {
    const member = await p.records.find('group_member', { group: row.assignment_group, user: row.assigned_to });
    if (!member.length) {
      throw new ValidationError('The assignee is not a member of the chosen group', {
        fields: { assigned_to: 'Not a member of the group' },
      });
    }
  }
}

const STATUS_LABEL: Record<string, string> = Object.fromEntries(CASE_STATUSES.map((c) => [c.value, c.label]));

/** The portal user of the case's contact, if any. */
async function requesterOf(p: Platform, c: Row): Promise<string | null> {
  if (!c.contact) return null;
  const contact = await p.records.load('contact', String(c.contact));
  return contact?.user ? String(contact.user) : null;
}

const label = (c: Row): string => `${String(c.number)} ${String(c.subject ?? '')}`.trim();

/**
 * Notifications (T20): the assignee when a case is assigned to them; the assignee and the requester when the status
 * changes; the other party when a reply is posted. notify() leaves out the actor and anyone who may not read the case.
 */
async function notifyCase(p: Platform, row: Row, prev: Row | undefined, s: Subject): Promise<void> {
  const actor = s.system ? null : s.id;
  if (row.assigned_to && row.assigned_to !== prev?.assigned_to) {
    await notify(p, { user: String(row.assigned_to), kind: 'assigned', table: 'case', record: row, title: `Assigned to you: ${label(row)}`, actor });
  }
  if (prev && row.status !== prev.status) {
    const title = `${label(row)} is now ${STATUS_LABEL[String(row.status)] ?? String(row.status)}`;
    const users = new Set([row.assigned_to ? String(row.assigned_to) : null, await requesterOf(p, row)]);
    for (const user of users) if (user) await notify(p, { user, kind: 'status_changed', table: 'case', record: row, title, actor });
  }
}

/**
 * A customer who is not anyone's contact yet reports their first case (allowed by cm.case.customer.create-first):
 * create their contact, without an account, from the user record. A customer who is a contact but sent account
 * and contact empty gets their own, as the field defaults would give. The subject of this request learns the new
 * contact too, so the customer can read the case they just created.
 */
async function contactOnFirstCase(p: Platform, row: Row, s: Subject): Promise<void> {
  if (!isCustomer(s) || row.contact) return;
  if (Array.isArray(s.attrs.contact_ids) && s.attrs.contact_ids.length) {
    // Already a contact (the form sent the fields empty): fill them in as the defaults would.
    row.contact = String(s.attrs.contact_ids[0]);
    if (!row.account && s.attrs.primary_account_id) row.account = String(s.attrs.primary_account_id);
    return;
  }
  const user = await p.records.load('user', s.id);
  if (!user) return;
  const contact = await p.records.create(SYSTEM_SUBJECT, 'contact', {
    name: String(user.name ?? user.email ?? s.id),
    email: user.email ?? null,
    user: s.id,
  });
  row.contact = contact.id;
  s.attrs.contact_ids = [String(contact.id)];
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

const caseHooks: TableHooks = {
  beforeCreate: async ({ platform: p, row, subject: s, now, changed }: HookContext) => {
    await contactOnFirstCase(p, row, s);
    if (!row.number) row.number = `CS${String(await p.store.nextSequence('case')).padStart(7, '0')}`;
    if (isCustomer(s) && !changed.has('channel')) row.channel = 'portal';
    if (!changed.has('sla_policy')) await applyEntitlement(p, row, now);
    await computeDues(p, row);
    if (row.status === 'awaiting_customer' && !row.sla_paused_at) row.sla_paused_at = now.toISOString();
    if ((row.status === 'resolved' || row.status === 'closed') && !row.resolved_at) row.resolved_at = now.toISOString();
    if ((row.status === 'closed' || row.status === 'cancelled') && !row.closed_at) row.closed_at = now.toISOString();
    await validateRelations(p, row);
  },

  beforeUpdate: async ({ platform: p, row, prev, subject: s, now, changed }: HookContext) => {
    const before = prev!;
    const stamp = now.toISOString();

    if (row.status !== before.status) {
      if (isCustomer(s) && !(before.status === 'resolved' && (row.status === 'closed' || row.status === 'in_progress'))) {
        throw new ValidationError('You can only close or reopen a case after it has been resolved');
      }
      if (isStaff(s) && row.status === 'resolved' && !String(row.resolution_notes ?? '').trim()) {
        throw new ValidationError('Fill in the resolution notes first', { fields: { resolution_notes: 'Required when resolving' } });
      }
      // End the pause: the paused working minutes move the resolution deadline.
      if (before.sla_paused_at) {
        const cal = calendarFromPolicy(await policyOf(p, row));
        row.sla_paused_minutes =
          Number(row.sla_paused_minutes ?? 0) + businessMinutesBetween(new Date(before.sla_paused_at), now, cal);
        row.sla_paused_at = null;
      }
      if (row.status === 'awaiting_customer') row.sla_paused_at = stamp;
      if (before.status === 'new' && isStaff(s) && !row.first_response_at) row.first_response_at = stamp;
      if (row.status === 'resolved') row.resolved_at = stamp;
      if (before.status === 'resolved' && row.status !== 'closed') row.resolved_at = null;
      if (row.status === 'closed') {
        row.closed_at = stamp;
        if (!row.resolved_at) row.resolved_at = stamp;
      }
      if (row.status === 'cancelled') row.closed_at = stamp;
    }

    if (changed.has('account') || changed.has('contact')) await applyEntitlement(p, row, now);
    if (
      row.priority !== before.priority ||
      row.sla_policy !== before.sla_policy ||
      row.sla_paused_minutes !== before.sla_paused_minutes
    ) {
      await computeDues(p, row);
    }
    await validateRelations(p, row);
  },

  afterCreate: async ({ platform: p, row, subject: s }: HookContext) => notifyCase(p, row, undefined, s),

  // Domain event next to the standard 'updated': useful to filter on in a broker (e.g. a Knative Trigger).
  afterUpdate: async ({ platform: p, row, prev, subject: s }: HookContext) => {
    await notifyCase(p, row, prev, s);
    if (!prev || row.status === prev.status) return;
    await p.events.emit({
      type: `${EVENT_TYPE_PREFIX}.case.status_changed`,
      subject: `case/${row.id}`,
      data: { id: row.id, number: row.number, from: prev.status, to: row.status, priority: row.priority, account: row.account, actor: s.id },
    });
  },
};

const noteHooks: TableHooks = {
  afterCreate: async ({ platform: p, row, subject: s, now }: HookContext) => {
    const c = await p.records.load('case', String(row.case));
    if (!c) return;
    if (isStaff(s) && row.kind === 'comment' && !c.first_response_at) {
      await p.records.update(SYSTEM_SUBJECT, 'case', String(c.id), { first_response_at: now.toISOString() });
    }
    if (isCustomer(s) && c.status === 'awaiting_customer') {
      await p.records.update(SYSTEM_SUBJECT, 'case', String(c.id), { status: 'in_progress' });
    }
    // A reply from the other party: staff reply to the requester; the requester (in the portal, or by email
    // through the email module) to the assignee.
    if (row.kind !== 'comment') return;
    const fromRequester = isCustomer(s) || (!!s.system && s.via === 'email');
    const user = isStaff(s) ? await requesterOf(p, c) : fromRequester ? (c.assigned_to ? String(c.assigned_to) : null) : null;
    if (user) await notify(p, { user, kind: 'reply', table: 'case', record: c, title: `New reply on ${label(c)}`, actor: s.system ? null : s.id });
  },
};

export const hooks: Record<string, TableHooks> = { case: caseHooks, case_note: noteHooks, contract: contractHooks };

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
