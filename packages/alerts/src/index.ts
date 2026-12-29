// SPDX-License-Identifier: AGPL-3.0-or-later
// Alerts module (T23): alarms from Prometheus Alertmanager and Zabbix create a case directly, with deduplication
// on the alert's fingerprint. Each source has its own token, account, group and priority mapping.

import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { ForbiddenError, NotFoundError, SYSTEM_SUBJECT, UnauthorizedError, sha256 } from '@servry/core';
import type { Platform, PolicyInput, Row, Route, ServryModule, Subject, TableDef } from '@servry/core';
import { parseAlertmanager, parseZabbix, type Alert } from './formats.ts';
import { processAlerts } from './intake.ts';

export { parseAlertmanager, parseZabbix, MAX_ALERTS } from './formats.ts';
export type { Alert } from './formats.ts';
export { DEFAULT_PRIORITY_MAP, priorityFor, processAlerts } from './intake.ts';
export type { AlertOutcome, AlertAction } from './intake.ts';

const KINDS = [
  { value: 'alertmanager', label: 'Prometheus Alertmanager' },
  { value: 'zabbix', label: 'Zabbix' },
];

export const tables: TableDef[] = [
  {
    name: 'alert_source',
    label: 'Alert sources',
    display: 'name',
    config: true,
    fields: [
      { name: 'name', type: 'string', label: 'Name', required: true },
      { name: 'kind', type: 'choice', label: 'Kind', required: true, default: 'alertmanager', choices: KINDS },
      { name: 'active', type: 'boolean', label: 'Active', default: true },
      { name: 'account', type: 'reference', ref: 'account', label: 'Account (when no label names one)', required: true },
      { name: 'account_label', type: 'string', label: 'Label or tag with the account id or external id' },
      { name: 'assignment_group', type: 'reference', ref: 'group', label: 'Assignment group' },
      { name: 'priority_map', type: 'json', label: 'Severity → priority (1-4)', default: {} },
      {
        name: 'default_priority',
        type: 'choice',
        label: 'Priority for an unknown severity',
        default: '3',
        choices: ['1', '2', '3', '4'].map((v) => ({ value: v, label: v })),
      },
      { name: 'resolve_on_recovery', type: 'boolean', label: 'Resolve the case when the alert recovers', default: false },
      { name: 'token_hash', type: 'string', label: 'Token (hash)', secret: true },
    ],
  },
  {
    name: 'alert_link',
    label: 'Alerts',
    display: 'name',
    fields: [
      { name: 'source', type: 'reference', ref: 'alert_source', label: 'Source', required: true },
      { name: 'fingerprint', type: 'string', label: 'Fingerprint', required: true },
      { name: 'case', type: 'reference', ref: 'case', label: 'Case', required: true },
      { name: 'name', type: 'string', label: 'Alert' },
      {
        name: 'status',
        type: 'choice',
        label: 'Status',
        default: 'firing',
        choices: [
          { value: 'firing', label: 'Firing' },
          { value: 'resolved', label: 'Resolved' },
        ],
      },
      { name: 'starts_at', type: 'datetime', label: 'Started at' },
      { name: 'last_seen_at', type: 'datetime', label: 'Last message' },
    ],
  },
];

export const policies: PolicyInput[] = [
  // Sources: only administrators (core.admin.all) see and manage them.
  {
    id: 'alerts.link.staff.read',
    description: 'Staff see which alert opened a case, when they may read the case.',
    table: 'alert_link',
    actions: ['read'],
    roles: ['staff'],
    when: { case: { $can: 'read' } },
  },
];

const isAdmin = (s: Subject | null): boolean => !!s?.roles.includes('admin');

/** Finds the active source of this kind that the bearer token belongs to. */
async function sourceFor(p: Platform, req: IncomingMessage, kind: string): Promise<Row> {
  const auth = req.headers.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) throw new UnauthorizedError('Missing alert source token');
  // The hash is compared in the database, as for API tokens: the token itself is never stored.
  const [source] = await p.records.find('alert_source', { token_hash: sha256(token) });
  if (!source || source.kind !== kind) throw new UnauthorizedError('Invalid alert source token');
  if (!source.active) throw new ForbiddenError('This alert source is turned off');
  return source;
}

function webhook(kind: string, parse: (body: unknown) => Alert[]): Route {
  return {
    method: 'POST',
    path: `/api/alerts/${kind}`,
    auth: 'none',
    handler: async ({ platform: p, req, body }) => {
      const source = await sourceFor(p, req, kind);
      const alerts = parse(body);
      return { source: source.id, results: await processAlerts(p, source, alerts) };
    },
  };
}

export const routes: Route[] = [
  webhook('alertmanager', parseAlertmanager),
  webhook('zabbix', parseZabbix),
  {
    method: 'POST',
    path: '/api/alert-sources/:id/token',
    handler: async ({ platform: p, params, subject }) => {
      if (!isAdmin(subject)) throw new ForbiddenError('Only administrators can issue tokens');
      if (!(await p.records.load('alert_source', params.id))) throw new NotFoundError();
      const token = `servry_alert_${randomBytes(24).toString('base64url')}`;
      await p.records.update(SYSTEM_SUBJECT, 'alert_source', params.id, { token_hash: sha256(token) });
      return { token, note: 'Store this token: it is shown only once. A new token replaces the previous one.' };
    },
  },
];

export const alertsModule: ServryModule = {
  name: 'alerts',
  label: 'Alerts',
  version: '0.1.0',
  description: 'Alarms from Prometheus Alertmanager and Zabbix open cases, with deduplication and optional resolving on recovery.',
  summary: 'Turn alarms from Prometheus Alertmanager and Zabbix into cases, without duplicates.',
  docs: 'packages/alerts/README.md',
  dependsOn: ['core', 'customer-data', 'case-management'],
  tables,
  policies,
  routes,
  seed: async (p) => {
    const [account] = await p.records.find('account', {});
    if (!account) return;
    await p.records.create(SYSTEM_SUBJECT, 'alert_source', {
      id: 'alerts-demo',
      name: 'Demo Alertmanager',
      kind: 'alertmanager',
      account: account.id,
      account_label: 'customer',
      priority_map: {},
    });
  },
};

