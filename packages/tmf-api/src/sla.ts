// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF623 SLA Management v2 (the latest release; TM Forum publishes it as a specification document, without an OpenAPI
// file): SLA policies as `sla` and SLA deadlines that have passed as `slaViolation`. Read-only.
//
// - sla: one per SLA policy. Each target time per priority is a rule: `p<priority>-response` and
//   `p<priority>-resolution`, in (business) minutes, operator `.le`.
// - slaViolation: one per open case and deadline that has passed: `<case number>-response` when there is no first
//   response yet, `<case number>-resolution` when the case is not resolved and not waiting for the customer. This is
//   the same rule as the Prometheus metric `servry_cases_sla_breached`. Deadlines missed by cases that are closed by
//   now are not listed (see the package README).

import { NotFoundError, ValidationError } from '@servry/core';
import type { Platform, Row, Subject } from '@servry/core';
import { has, listParts, parseFields, parsePaging, refName, resourceRoutes, selectFields, sendList, tmfRoute, type FilterSpec, type TmfContext } from './base.ts';
import { partyRef } from './party.ts';
import { SLA_PATH, SLA_VIOLATION_PATH, TROUBLE_TICKET_PATH, hrefOf } from './paths.ts';
import { ROLE_ACCOUNT, ROLE_CONTACT } from './tmf621.ts';

export type SlaKind = 'response' | 'resolution';
const KINDS: SlaKind[] = ['response', 'resolution'];

const unitOf = (policy: Row): string => (policy.schedule === '24x7' ? 'minutes' : 'businessMinutes');
const ruleId = (priority: string, kind: SlaKind) => `p${priority}-${kind}`;
const metricOf = (kind: SlaKind) => (kind === 'response' ? 'responseTime' : 'resolutionTime');

async function toSla(_ctx: TmfContext, row: Row): Promise<Record<string, unknown>> {
  const a: Record<string, unknown> = { id: String(row.id), href: hrefOf(SLA_PATH, row.id) };
  if (has(row, 'name')) a.name = row.name;
  if (has(row, 'description')) a.description = row.description;
  if ('active' in row) a.state = row.active ? 'active' : 'inactive';
  if (row.targets && typeof row.targets === 'object') {
    const rules: Record<string, unknown>[] = [];
    const targets = row.targets as Record<string, { response?: number; resolution?: number }>;
    for (const priority of Object.keys(targets).sort()) {
      for (const kind of KINDS) {
        const minutes = targets[priority]?.[kind];
        if (typeof minutes !== 'number') continue;
        const rule: Record<string, unknown> = { id: ruleId(priority, kind), metric: metricOf(kind) };
        if ('schedule' in row) rule.unit = unitOf(row);
        rule.referenceValue = String(minutes);
        rule.operator = '.le';
        rule.tolerance = '0';
        rule.description = `${kind === 'response' ? 'First response' : 'Resolution'} within ${minutes} minutes for priority ${priority}`;
        rule['@type'] = 'SlaRule';
        rules.push(rule);
      }
    }
    a.rule = rules;
  }
  a['@type'] = 'SLA';
  return a;
}

const OPEN = ['new', 'in_progress', 'awaiting_customer'];

/** The cases whose deadline of this kind has passed, as a filter that works for every role that may read the fields. */
function breachedFilter(kind: SlaKind, now: string, extra: Record<string, unknown> | undefined): Record<string, unknown> {
  const base =
    kind === 'response'
      ? { status: OPEN, first_response_at: null, response_due: { $lt: now } }
      : // Waiting for the customer pauses the resolution SLA, so it does not count as breached.
        { status: ['new', 'in_progress'], resolution_due: { $lt: now } };
  return extra ? { $and: [base, extra] } : base;
}

const relatedParty = (row: Row, field: string, role: string, kind: 'Organization' | 'Individual') => ({
  role,
  ...partyRef(kind, row[field], refName(row, field)),
  '@type': 'RelatedParty',
  '@referredType': kind,
});

function toViolation(row: Row, kind: SlaKind): Record<string, unknown> {
  const number = String(row.number);
  const id = `${number}-${kind}`;
  const v: Record<string, unknown> = { id, href: hrefOf(SLA_VIOLATION_PATH, id) };
  const due = row[`${kind}_due`];
  if (due) v.date = due;
  if (has(row, 'sla_policy')) {
    const sla: Record<string, unknown> = { id: String(row.sla_policy), href: hrefOf(SLA_PATH, row.sla_policy) };
    const name = refName(row, 'sla_policy');
    if (name) sla.name = name;
    sla['@referredType'] = 'SLA';
    v.sla = sla;
  }
  const parties = [];
  if (has(row, 'account')) parties.push(relatedParty(row, 'account', ROLE_ACCOUNT, 'Organization'));
  if (has(row, 'contact')) parties.push(relatedParty(row, 'contact', ROLE_CONTACT, 'Individual'));
  if (parties.length) v.relatedParty = parties;
  const state = row[`${kind}_sla`] as { target_minutes?: number | null; remaining_minutes?: number | null } | undefined;
  const violation: Record<string, unknown> = {};
  if (has(row, 'priority')) {
    const rule: Record<string, unknown> = { id: ruleId(String(row.priority), kind) };
    if (has(row, 'sla_policy')) rule.href = `${hrefOf(SLA_PATH, row.sla_policy)}#${rule.id}`;
    violation.rule = rule;
  }
  if (state && typeof state.target_minutes === 'number') {
    violation.referenceValue = String(state.target_minutes);
    violation.operator = '.le';
    if (typeof state.remaining_minutes === 'number') violation.actualValue = String(state.target_minutes - state.remaining_minutes);
    violation.tolerance = '0';
  }
  violation.comment = `${kind === 'response' ? 'No first response' : 'Not resolved'} before the deadline on trouble ticket ${number} (${hrefOf(TROUBLE_TICKET_PATH, number)})`;
  v.violation = violation;
  v['@type'] = 'SLAViolation';
  return v;
}

/** One violation by id: `<case number>-response` or `-resolution`; a deadline that has not passed is 404. */
async function readViolation(p: Platform, s: Subject, id: string): Promise<Record<string, unknown>> {
  const dash = id.lastIndexOf('-');
  const kind = id.slice(dash + 1) as SlaKind;
  if (dash <= 0 || !KINDS.includes(kind)) throw new NotFoundError();
  const filter = breachedFilter(kind, p.now().toISOString(), { number: id.slice(0, dash) });
  const { items } = await listParts([{ fetch: (o, l) => p.records.list(s, 'case', { filter, offset: o, limit: l }), map: (r) => toViolation(r, kind) }], 0, 1);
  if (!items.length) throw new NotFoundError();
  return items[0];
}

export function slaRoutes() {
  return [
    ...resourceRoutes({
      path: SLA_PATH,
      table: 'sla_policy',
      filters: { id: { field: 'id' }, name: { field: 'name' } } satisfies Record<string, FilterSpec>,
      sortable: { id: 'id', name: 'name' },
      toResource: toSla,
    }),
    tmfRoute('GET', SLA_VIOLATION_PATH, async (ctx: TmfContext) => {
      const { platform: p, subject: s, query } = ctx;
      const fields = parseFields(query);
      const { offset, limit } = parsePaging(query);
      let extra: Record<string, unknown> | undefined;
      for (const key of query.keys()) {
        if (['fields', 'offset', 'limit'].includes(key)) continue;
        if (key !== 'sla.id') throw new ValidationError(`Filtering on '${key}' is not supported`);
        extra = { sla_policy: query.get(key) };
      }
      const now = p.now().toISOString();
      // Response deadlines first, then resolution deadlines; within each the earliest deadline first.
      const parts = KINDS.map((kind) => ({
        fetch: (o: number, l: number) =>
          p.records.list(s, 'case', { filter: breachedFilter(kind, now, extra), sort: `${kind}_due`, order: 'asc' as const, offset: o, limit: l }),
        map: (row: Row) => toViolation(row, kind),
      }));
      const { items, total } = await listParts(parts, offset, limit);
      sendList(ctx, items.map((v) => selectFields(v, fields)), total);
    }),
    tmfRoute('GET', `${SLA_VIOLATION_PATH}/:id`, async (ctx: TmfContext) =>
      selectFields(await readViolation(ctx.platform, ctx.subject, ctx.params.id), parseFields(ctx.query)),
    ),
  ];
}
