// SPDX-License-Identifier: AGPL-3.0-or-later
// Alarm to case: a new problem opens a case, a known problem with an open case gets a note, and a recovery adds
// a note and, when the source says so, resolves the case. Every change goes through RecordService, so the
// timeline and CloudEvents (through the outbox) are the same as for any other change.

import type { Platform, Row, Subject } from '@servry/core';
import { SYSTEM_SUBJECT } from '@servry/core';
import { OPEN_STATUSES } from '@servry/case-management';
import type { Alert } from './formats.ts';

export type AlertAction = 'created' | 'noted' | 'resolved' | 'unchanged' | 'ignored';

export interface AlertOutcome {
  fingerprint: string;
  action: AlertAction;
  case: string | null;
}

/** Severity names of Alertmanager (by convention) and Zabbix, to the case priority. A source can override this. */
export const DEFAULT_PRIORITY_MAP: Record<string, string> = {
  critical: '1',
  disaster: '1',
  page: '1',
  error: '2',
  high: '2',
  major: '2',
  warning: '3',
  average: '3',
  minor: '3',
  info: '4',
  information: '4',
  'not classified': '4',
  none: '4',
};

const PRIORITIES = new Set(['1', '2', '3', '4']);

export function priorityFor(source: Row, severity: string): string {
  const custom = source.priority_map && typeof source.priority_map === 'object' ? (source.priority_map as Record<string, unknown>) : {};
  const p = String(custom[severity] ?? DEFAULT_PRIORITY_MAP[severity] ?? source.default_priority ?? '3');
  return PRIORITIES.has(p) ? p : '3';
}

/** The account from the label the source names (an account id or external id), or else the source's own account. */
async function accountFor(p: Platform, source: Row, alert: Alert): Promise<string> {
  const label = source.account_label ? String(source.account_label) : '';
  const value = label ? alert.labels[label] : '';
  if (value) {
    const byId = await p.records.load('account', value);
    if (byId) return String(byId.id);
    const [byExternal] = await p.records.find('account', { external_id: value });
    if (byExternal) return String(byExternal.id);
  }
  return String(source.account);
}

function details(alert: Alert): string {
  const labels = Object.entries(alert.labels)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  return [alert.description, labels ? `Labels: ${labels}` : '', alert.link ? `Source: ${alert.link}` : ''].filter(Boolean).join('\n');
}

const subjectText = (alert: Alert) => (alert.summary.length > 200 ? `${alert.summary.slice(0, 199)}…` : alert.summary);

async function note(p: Platform, s: Subject, caseId: string, text: string): Promise<void> {
  await p.records.create(s, 'case_note', { case: caseId, kind: 'work_note', body: text });
}

async function handle(p: Platform, source: Row, alert: Alert): Promise<AlertOutcome> {
  // A system process with its own token; the channel is recorded in the timeline (via).
  const s: Subject = { ...SYSTEM_SUBJECT, via: String(source.kind) };
  const now = p.now().toISOString();
  const links = await p.records.find('alert_link', { source: source.id, fingerprint: alert.fingerprint });
  let link: Row | undefined;
  let openCase: Row | undefined;
  for (const l of links.reverse()) {
    const c = await p.records.load('case', String(l.case));
    if (c && OPEN_STATUSES.includes(String(c.status))) {
      link = l;
      openCase = c;
      break;
    }
  }
  const out = (action: AlertAction): AlertOutcome => ({ fingerprint: alert.fingerprint, action, case: openCase ? String(openCase.id) : null });

  if (alert.status === 'resolved') {
    if (!link || !openCase) return out('ignored');
    if (link.status === 'resolved') {
      await p.records.update(s, 'alert_link', String(link.id), { last_seen_at: now });
      return out('unchanged');
    }
    await p.records.update(s, 'alert_link', String(link.id), { status: 'resolved', last_seen_at: now });
    await note(p, s, String(openCase.id), `Alert resolved: ${alert.summary}`);
    if (source.resolve_on_recovery) {
      await p.records.update(s, 'case', String(openCase.id), {
        status: 'resolved',
        resolution_notes: `Resolved automatically: the alert '${alert.name}' recovered.`,
      });
      return out('resolved');
    }
    return out('noted');
  }

  if (link && openCase) {
    const cameBack = link.status === 'resolved' || (alert.startsAt !== null && alert.startsAt !== link.starts_at);
    await p.records.update(s, 'alert_link', String(link.id), { status: 'firing', last_seen_at: now, starts_at: alert.startsAt ?? link.starts_at });
    if (alert.update) {
      await note(p, s, String(openCase.id), `Update from ${source.kind}: ${alert.description || alert.summary}`);
      return out('noted');
    }
    if (cameBack) {
      await note(p, s, String(openCase.id), `Alert fired again: ${alert.summary}\n${details(alert)}`);
      return out('noted');
    }
    // A repeat notification of a problem that is still firing adds nothing new.
    return out('unchanged');
  }
  // An update or acknowledgement for a problem without an open case does not open one.
  if (alert.update) return out('ignored');

  const created = await p.records.create(s, 'case', {
    subject: subjectText(alert),
    description: details(alert),
    account: await accountFor(p, source, alert),
    priority: priorityFor(source, alert.severity),
    category: 'incident',
    channel: 'api',
    assignment_group: source.assignment_group ?? null,
  });
  await p.records.create(s, 'alert_link', {
    source: source.id,
    fingerprint: alert.fingerprint,
    case: created.id,
    name: alert.name.slice(0, 200),
    status: 'firing',
    starts_at: alert.startsAt,
    last_seen_at: now,
  });
  return { fingerprint: alert.fingerprint, action: 'created', case: String(created.id) };
}

/**
 * Processes the alerts of one message in order. Replicas take a database lock first, so two deliveries of the same
 * problem never open two cases.
 */
export async function processAlerts(p: Platform, source: Row, alerts: Alert[]): Promise<AlertOutcome[]> {
  return p.store.withLock(
    'servry.alerts',
    () =>
      p.store.transaction(async () => {
        const results: AlertOutcome[] = [];
        for (const a of alerts) results.push(await handle(p, source, a));
        return results;
      }),
    { timeoutMs: 30_000, pollMs: 50 },
  );
}
