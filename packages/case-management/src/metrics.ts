// SPDX-License-Identifier: AGPL-3.0-or-later
// Prometheus metrics for Case Management: open cases and breached SLAs. One SQL query per metric,
// so a scrape stays fast with many cases. Suitable for Alertmanager alerts and dashboards.

import type { MetricFamily, Platform } from '@servry/core';
import { OPEN_STATUSES } from './tables.ts';

const open = OPEN_STATUSES.map(() => '?').join(', ');

export async function caseMetrics(p: Platform): Promise<MetricFamily[]> {
  const now = p.now().toISOString();
  const byState = await p.store.all(
    `SELECT "priority", "status", COUNT(*) AS n FROM "case" WHERE "status" IN (${open}) GROUP BY "priority", "status"`,
    OPEN_STATUSES,
  );
  const responseBreached = await p.store.get(
    `SELECT COUNT(*) AS n FROM "case" WHERE "status" IN (${open}) AND "first_response_at" IS NULL AND "response_due" IS NOT NULL AND "response_due" < ?`,
    [...OPEN_STATUSES, now],
  );
  // A paused case (waiting for the customer) does not count as breached: the pause moves the deadline.
  const resolutionBreached = await p.store.get(
    `SELECT COUNT(*) AS n FROM "case" WHERE "status" IN (${open}) AND "sla_paused_at" IS NULL AND "resolution_due" IS NOT NULL AND "resolution_due" < ?`,
    [...OPEN_STATUSES, now],
  );
  return [
    {
      name: 'servry_cases_open',
      help: 'Open cases by priority and status',
      type: 'gauge',
      samples: byState.map((r) => ({ labels: { priority: String(r.priority ?? 'none'), status: String(r.status) }, value: Number(r.n) })),
    },
    {
      name: 'servry_cases_sla_breached',
      help: 'Open cases whose SLA deadline has passed',
      type: 'gauge',
      samples: [
        { labels: { sla: 'response' }, value: Number(responseBreached?.n ?? 0) },
        { labels: { sla: 'resolution' }, value: Number(resolutionBreached?.n ?? 0) },
      ],
    },
  ];
}
