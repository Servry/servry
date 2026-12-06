// SPDX-License-Identifier: AGPL-3.0-or-later
// Turns the webhook messages of Prometheus Alertmanager and Zabbix into one shape: a list of alerts, each with a
// fingerprint (the same for every message about the same problem), a status, a severity and readable text.

import { ValidationError } from '@servry/core';

export interface Alert {
  /** Stable id of the problem: Alertmanager's fingerprint, or the Zabbix problem event id. */
  fingerprint: string;
  status: 'firing' | 'resolved';
  /** An update to a problem that is already known, such as a Zabbix acknowledgement; only adds a note. */
  update?: boolean;
  /** When this occurrence started; a new start for the same fingerprint means the problem came back. */
  startsAt: string | null;
  name: string;
  severity: string;
  summary: string;
  description: string;
  /** Labels (Alertmanager) or tags (Zabbix), used to find the account. */
  labels: Record<string, string>;
  link: string | null;
}

export const MAX_ALERTS = 500;
const MAX_TEXT = 4000;

function str(v: unknown, max = 500): string {
  if (v === undefined || v === null) return '';
  const s = typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function stringMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 100)) out[str(k, 100)] = str(val);
  return out;
}

/** Only http(s) links are kept, so a note never carries a javascript: or data: link. */
function httpLink(v: unknown): string | null {
  const s = str(v, 2000);
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function isoOrNull(v: unknown): string | null {
  const s = str(v, 64);
  if (!s || s.startsWith('0001-01-01')) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Alertmanager webhook, version 4 (https://prometheus.io/docs/alerting/latest/configuration/#webhook_config).
 * One message holds the alerts of one group; each alert has its own fingerprint and status.
 */
export function parseAlertmanager(body: unknown): Alert[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Expected an Alertmanager webhook message');
  const msg = body as Record<string, unknown>;
  if (msg.version !== '4') throw new ValidationError(`Unsupported Alertmanager webhook version '${str(msg.version, 20)}'; expected '4'`);
  if (!Array.isArray(msg.alerts)) throw new ValidationError("'alerts' must be a list");
  if (msg.alerts.length > MAX_ALERTS) throw new ValidationError(`At most ${MAX_ALERTS} alerts per message`);
  const common = stringMap(msg.commonLabels);
  return msg.alerts.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new ValidationError(`Alert ${i} is not an object`);
    const a = raw as Record<string, unknown>;
    const labels = { ...common, ...stringMap(a.labels) };
    const annotations = stringMap(a.annotations);
    const fingerprint = str(a.fingerprint, 200);
    if (!fingerprint) throw new ValidationError(`Alert ${i} has no fingerprint`);
    const status = a.status === 'resolved' ? 'resolved' : a.status === 'firing' ? 'firing' : null;
    if (!status) throw new ValidationError(`Alert ${i} has an unknown status`);
    const name = labels.alertname || 'Alert';
    const summary = annotations.summary || annotations.message || name;
    const description = [annotations.description, annotations.runbook_url ? `Runbook: ${annotations.runbook_url}` : '']
      .filter(Boolean)
      .join('\n');
    return {
      fingerprint,
      status,
      startsAt: isoOrNull(a.startsAt),
      name,
      severity: (labels.severity || '').toLowerCase(),
      summary,
      description,
      labels,
      link: httpLink(a.generatorURL),
    };
  });
}

/** The Zabbix severity names, by number ({EVENT.NSEVERITY}). */
const ZABBIX_SEVERITIES = ['not classified', 'information', 'warning', 'average', 'high', 'disaster'];

/**
 * The JSON that the Servry media type in Zabbix sends (see the README): one message per event, with the macros
 * {EVENT.ID}, {EVENT.VALUE}, {EVENT.UPDATE.STATUS}, {EVENT.NAME}, {EVENT.NSEVERITY}, {HOST.NAME}, {EVENT.TAGSJSON}
 * and the alert message. In recovery and update messages {EVENT.ID} is still the id of the problem event.
 */
export function parseZabbix(body: unknown): Alert[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Expected a Zabbix webhook message');
  const m = body as Record<string, unknown>;
  const eventId = str(m.event_id, 40);
  if (!/^\d+$/.test(eventId)) throw new ValidationError("'event_id' must be the Zabbix event id ({EVENT.ID})");
  const value = str(m.event_value, 4);
  if (value !== '0' && value !== '1') throw new ValidationError("'event_value' must be 1 (problem) or 0 (recovery)");
  const update = str(m.event_update_status, 4) === '1';
  const n = Number(str(m.event_nseverity, 4));
  const severity = Number.isInteger(n) && n >= 0 && n < ZABBIX_SEVERITIES.length ? ZABBIX_SEVERITIES[n] : str(m.event_severity, 40).toLowerCase();
  const labels: Record<string, string> = {};
  let tags: unknown = m.event_tags;
  if (typeof tags === 'string') {
    try {
      tags = tags.trim() ? JSON.parse(tags) : [];
    } catch {
      throw new ValidationError("'event_tags' must be the JSON list from {EVENT.TAGSJSON}");
    }
  }
  if (Array.isArray(tags)) {
    for (const t of tags.slice(0, 100)) {
      if (t && typeof t === 'object' && 'tag' in t) labels[str((t as Record<string, unknown>).tag, 100)] = str((t as Record<string, unknown>).value);
    }
  }
  const host = str(m.host_name, 200);
  if (host) labels.host = host;
  const name = str(m.event_name, 300) || 'Zabbix problem';
  return [
    {
      fingerprint: `event-${eventId}`,
      status: value === '1' ? 'firing' : 'resolved',
      update: update && value === '1',
      startsAt: null,
      name,
      severity,
      summary: host ? `${name} on ${host}` : name,
      description: str(m.message, MAX_TEXT),
      labels,
      link: httpLink(m.url),
    },
  ];
}
