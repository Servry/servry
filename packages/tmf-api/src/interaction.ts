// SPDX-License-Identifier: AGPL-3.0-or-later
// TMF683 Party Interaction Management v5: every case is one interaction with the customer, through the channel it
// came in on (portal, email, phone, chat or API). Read-only. The id is the case number, like the TMF621 trouble
// ticket the interaction refers to, so both APIs speak of the same thing.

import { ValidationError } from '@servry/core';
import type { Row } from '@servry/core';
import { has, refName, resourceRoutes, type FilterSpec, type TmfContext } from './base.ts';
import { partyRef } from './party.ts';
import { PARTY_INTERACTION_PATH, TROUBLE_TICKET_PATH, hrefOf } from './paths.ts';
import { ROLE_ACCOUNT, ROLE_CONTACT } from './tmf621.ts';

/** Case status to the interaction status of TMF683 (opened, inProgress, completed). */
export const INTERACTION_STATUS: Record<string, string> = {
  new: 'opened',
  in_progress: 'inProgress',
  awaiting_customer: 'inProgress',
  resolved: 'completed',
  closed: 'completed',
  cancelled: 'completed',
};

function statusFilter(v: string): string[] {
  const statuses = Object.keys(INTERACTION_STATUS).filter((k) => INTERACTION_STATUS[k] === v);
  if (!statuses.length) throw new ValidationError(`Unknown status '${v}': use opened, inProgress or completed`);
  return statuses;
}

/** Cases always start with the customer reaching out; Servry has no outbound interactions yet. */
function directionFilter(v: string): unknown {
  if (v === 'inbound') return { $null: false };
  if (v === 'outbound') return { $null: true };
  throw new ValidationError(`Unknown direction '${v}': use inbound or outbound`);
}

const relatedParty = (row: Row, field: string, role: string, kind: 'Organization' | 'Individual') => ({
  role,
  partyOrPartyRole: partyRef(kind, row[field], refName(row, field)),
  '@type': 'RelatedPartyOrPartyRole',
});

async function toInteraction(_ctx: TmfContext, row: Row): Promise<Record<string, unknown>> {
  const id = String(row.number);
  const i: Record<string, unknown> = { id, href: hrefOf(PARTY_INTERACTION_PATH, id) };
  i.direction = 'inbound';
  if (has(row, 'subject')) i.reason = row.subject;
  if (has(row, 'description')) i.description = row.description;
  if (has(row, 'status')) i.status = INTERACTION_STATUS[String(row.status)] ?? String(row.status);
  if (has(row, 'created_at')) {
    const period: Record<string, unknown> = { startDateTime: row.created_at };
    const end = has(row, 'closed_at') ? row.closed_at : has(row, 'resolved_at') ? row.resolved_at : null;
    if (end && i.status === 'completed') period.endDateTime = end;
    i.interactionDate = period;
    i.creationDate = row.created_at;
  }
  if (has(row, 'updated_at')) i.lastUpdate = row.updated_at;
  if (has(row, 'channel')) {
    i.relatedChannel = [
      {
        role: 'interactionChannel',
        channel: { id: String(row.channel), name: String(row.channel), '@type': 'ChannelRef', '@referredType': 'Channel' },
        '@type': 'RelatedChannel',
      },
    ];
  }
  const parties = [];
  if (has(row, 'account')) parties.push(relatedParty(row, 'account', ROLE_ACCOUNT, 'Organization'));
  if (has(row, 'contact')) parties.push(relatedParty(row, 'contact', ROLE_CONTACT, 'Individual'));
  if (parties.length) i.relatedParty = parties;
  // What the interaction was about: the trouble ticket in TMF621.
  i.interactionItem = [
    {
      id: '1',
      ...(has(row, 'subject') ? { reason: row.subject } : {}),
      item: {
        role: 'troubleTicket',
        entity: { id, href: hrefOf(TROUBLE_TICKET_PATH, id), '@type': 'EntityRef', '@referredType': 'TroubleTicket' },
        '@type': 'RelatedEntityRefOrValue',
      },
      '@type': 'InteractionItem',
    },
  ];
  i['@type'] = 'PartyInteraction';
  return i;
}

const FILTERS: Record<string, FilterSpec> = {
  id: { field: 'number' },
  status: { field: 'status', value: statusFilter },
  direction: { field: 'number', value: directionFilter },
  'relatedChannel.channel.id': { field: 'channel' },
  creationDate: { field: 'created_at', ordered: true },
  lastUpdate: { field: 'updated_at', ordered: true },
};

export function interactionRoutes() {
  return resourceRoutes({
    path: PARTY_INTERACTION_PATH,
    table: 'case',
    idField: 'number',
    filters: FILTERS,
    sortable: { id: 'number', creationDate: 'created_at', lastUpdate: 'updated_at' },
    toResource: toInteraction,
  });
}
