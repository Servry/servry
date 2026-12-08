// SPDX-License-Identifier: AGPL-3.0-or-later
// Small builders that keep the scenario files readable: a case with consistent timestamps, and a note on a case.

import type { ScenarioContext, ScenarioRecord } from './index.ts';

export const H = 60;
export const D = 24 * H;

export interface CaseSpec {
  id: string;
  subject: string;
  description?: string;
  account?: string;
  contact?: string;
  priority: '1' | '2' | '3' | '4';
  status: 'new' | 'in_progress' | 'awaiting_customer' | 'resolved' | 'closed';
  channel?: 'portal' | 'email' | 'phone' | 'chat' | 'api';
  category: 'question' | 'incident' | 'request' | 'billing' | 'complaint';
  group?: string;
  assignee?: string;
  /** The user who reported or registered the case. */
  by: string;
  /** Minutes ago that the case was created. */
  age: number;
  /** Minutes after creation of the first response; every status except new has one (default 30). */
  response?: number;
  /** Minutes after creation that the case was resolved (resolved and closed cases). */
  resolved?: number;
  /** Minutes after creation that the case waits for the customer (awaiting_customer). */
  paused?: number;
  resolution?: string;
  confidential?: boolean;
}

export function caseRecord(ctx: ScenarioContext, c: CaseSpec): ScenarioRecord {
  const at = (afterCreation: number) => ctx.ago(Math.max(c.age - afterCreation, 0));
  const data: ScenarioRecord['data'] = {
    id: c.id,
    subject: c.subject,
    priority: c.priority,
    status: c.status,
    channel: c.channel ?? 'portal',
    category: c.category,
    created_at: ctx.ago(c.age),
    created_by: c.by,
  };
  if (c.description) data.description = c.description;
  if (c.account) data.account = c.account;
  if (c.contact) data.contact = c.contact;
  if (c.group) data.assignment_group = c.group;
  if (c.assignee) data.assigned_to = c.assignee;
  if (c.confidential) data.confidential = true;
  if (c.status !== 'new') data.first_response_at = at(c.response ?? 30);
  if (c.status === 'awaiting_customer') data.sla_paused_at = at(c.paused ?? (c.response ?? 30) + 30);
  if (c.status === 'resolved' || c.status === 'closed') {
    const resolved = c.resolved ?? Math.round(c.age / 2);
    data.resolved_at = at(resolved);
    if (c.resolution) data.resolution_notes = c.resolution;
    if (c.status === 'closed') data.closed_at = at(Math.min(resolved + D, c.age));
  }
  return { table: 'case', data };
}

export function noteRecord(
  ctx: ScenarioContext,
  id: string,
  caseId: string,
  kind: 'comment' | 'work_note',
  by: string,
  minutesAgo: number,
  body: string,
): ScenarioRecord {
  return { table: 'case_note', data: { id, case: caseId, kind, body, created_by: by, created_at: ctx.ago(minutesAgo) } };
}
