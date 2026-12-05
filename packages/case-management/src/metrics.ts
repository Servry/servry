// SPDX-License-Identifier: AGPL-3.0-or-later
// Prometheus-metrics van Case Management: open zaken en verlopen SLA's. Eén SQL-query per metric,
// zodat een scrape ook bij veel zaken snel blijft. Geschikt voor alerts in Alertmanager en dashboards.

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
  // Een gepauzeerde zaak (wacht op klant) telt niet als verlopen: de pauze schuift de deadline op.
  const resolutionBreached = await p.store.get(
    `SELECT COUNT(*) AS n FROM "case" WHERE "status" IN (${open}) AND "sla_paused_at" IS NULL AND "resolution_due" IS NOT NULL AND "resolution_due" < ?`,
    [...OPEN_STATUSES, now],
  );
  return [
    {
      name: 'servry_cases_open',
      help: 'Open zaken per prioriteit en status',
      type: 'gauge',
      samples: byState.map((r) => ({ labels: { priority: String(r.priority ?? 'none'), status: String(r.status) }, value: Number(r.n) })),
    },
    {
      name: 'servry_cases_sla_breached',
      help: 'Open zaken waarvan de SLA-deadline is verstreken',
      type: 'gauge',
      samples: [
        { labels: { sla: 'response' }, value: Number(responseBreached?.n ?? 0) },
        { labels: { sla: 'resolution' }, value: Number(resolutionBreached?.n ?? 0) },
      ],
    },
  ];
}
