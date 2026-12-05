// SPDX-License-Identifier: AGPL-3.0-or-later
// Servry's internal tables, described with abstract column kinds so that every dialect can create them.

import type { TableSpec } from './dialects.ts';

export const INTERNAL_TABLES: TableSpec[] = [
  {
    // Audit trail of every record change.
    name: '_timeline',
    columns: [
      { name: 'id', kind: 'autoid' },
      { name: 'table_name', kind: 'key', notNull: true },
      { name: 'record_id', kind: 'key', notNull: true },
      { name: 'kind', kind: 'text', notNull: true },
      { name: 'actor', kind: 'text' },
      { name: 'at', kind: 'text', notNull: true },
      { name: 'data', kind: 'text' },
    ],
    indexes: [{ name: 'ix__timeline_record', columns: ['table_name', 'record_id'] }],
  },
  {
    // Named counters, e.g. for case numbers.
    name: '_sequence',
    columns: [
      { name: 'name', kind: 'key', notNull: true },
      { name: 'value', kind: 'bigint', notNull: true },
    ],
    primaryKey: ['name'],
  },
  {
    // Transactional outbox of CloudEvents (see events.ts).
    name: '_outbox',
    columns: [
      { name: 'seq', kind: 'autoid' },
      { name: 'event_id', kind: 'text', notNull: true },
      { name: 'type', kind: 'text', notNull: true },
      { name: 'subject', kind: 'text' },
      { name: 'payload', kind: 'text', notNull: true },
      { name: 'created_at', kind: 'text', notNull: true },
      { name: 'attempts', kind: 'bigint', notNull: true, default: 0 },
      { name: 'next_attempt_at', kind: 'key', notNull: true },
      { name: 'status', kind: 'key', notNull: true, default: 'pending' },
      { name: 'delivered_at', kind: 'text' },
      { name: 'last_error', kind: 'text' },
    ],
    indexes: [{ name: 'ix__outbox_status', columns: ['status', 'seq'] }],
  },
  {
    // Leases so that one replica at a time runs a background job (used from T05 on).
    name: '_lease',
    columns: [
      { name: 'name', kind: 'key', notNull: true },
      { name: 'owner', kind: 'text' },
      { name: 'until', kind: 'text' },
    ],
    primaryKey: ['name'],
  },
];
