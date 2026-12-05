// SPDX-License-Identifier: AGPL-3.0-or-later
// Bedrijfslogica van zaken: nummering, entitlement (contract → SLA), deadlines, pauzeren en statusovergangen.

import type { HookContext, Platform, Row, Subject, SubjectEnricher, TableHooks } from '@servry/core';
import {
  EVENT_TYPE_PREFIX,
  SYSTEM_SUBJECT,
  ValidationError,
  addBusinessMinutes,
  businessMinutesBetween,
  calendarFromPolicy,
  targetMinutes,
} from '@servry/core';

const isCustomer = (s: Subject): boolean => !s.system && s.roles.includes('customer') && !s.roles.includes('staff');
const isStaff = (s: Subject): boolean => !s.system && s.roles.includes('staff');

/** Account plus bovenliggende accounts (maximaal 5 niveaus). */
export async function ancestors(p: Platform, accountId: string): Promise<string[]> {
  const out: string[] = [];
  let current = await p.records.load('account', accountId);
  for (let i = 0; current && i < 6; i++) {
    out.push(String(current.id));
    current = current.parent ? await p.records.load('account', String(current.parent)) : undefined;
  }
  return out;
}

/** Zoekt het geldende contract: eerst op het account zelf, dan op bovenliggende accounts die onderliggende dekken. */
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

async function applyEntitlement(p: Platform, row: Row, now: Date): Promise<void> {
  const contract = row.account ? await findContract(p, String(row.account), now.toISOString().slice(0, 10)) : undefined;
  row.contract = contract?.id ?? null;
  row.sla_policy = contract?.sla_policy ?? (await defaultPolicy(p))?.id ?? null;
}

async function policyOf(p: Platform, row: Row): Promise<Row | undefined> {
  return row.sla_policy ? p.records.load('sla_policy', String(row.sla_policy)) : undefined;
}

/** Berekent deadlines vanaf het moment van aanmaken; pauzetijd schuift alleen de oplosdeadline op. */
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
  if (row.contact && row.account) {
    const contact = await p.records.load('contact', String(row.contact));
    if (contact && !(await ancestors(p, String(row.account))).includes(String(contact.account))) {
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

const caseHooks: TableHooks = {
  beforeCreate: async ({ platform: p, row, subject: s, now, changed }: HookContext) => {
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
      // Pauze beëindigen: de gepauzeerde werkminuten schuiven de oplosdeadline op.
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

    if (changed.has('account')) await applyEntitlement(p, row, now);
    if (
      row.priority !== before.priority ||
      row.sla_policy !== before.sla_policy ||
      row.sla_paused_minutes !== before.sla_paused_minutes
    ) {
      await computeDues(p, row);
    }
    await validateRelations(p, row);
  },

  // Domeingebeurtenis naast de standaard 'updated': handig om in een broker op te filteren (bijv. een Knative Trigger).
  afterUpdate: async ({ platform: p, row, prev, subject: s }: HookContext) => {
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
  },
};

export const hooks: Record<string, TableHooks> = { case: caseHooks, case_note: noteHooks };

/**
 * Leidt per verzoek de klantcontext af uit de contactpersonen van de gebruiker:
 * contact_ids, account_ids, admin_account_ids (inclusief onderliggende accounts) en de rol customer_admin.
 * Daarna is elke regel een simpele, indexeerbare IN-lijst in SQL.
 */
export const enrichCustomer: SubjectEnricher = async (subject, p) => {
  if (!subject.roles.includes('customer')) return;
  const contacts = await p.records.find('contact', { user: subject.id });
  const adminRoots = [...new Set(contacts.filter((c) => c.is_account_admin).map((c) => String(c.account)))];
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
  subject.attrs.account_ids = [...new Set([...contacts.map((c) => String(c.account)), ...adminAccounts])];
  subject.attrs.admin_account_ids = adminAccounts;
  subject.attrs.primary_account_id = contacts[0] ? String(contacts[0].account) : null;
  if (adminAccounts.length) subject.roles.push('customer_admin');
};
