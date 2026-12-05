# T23 — Alarm to case (Alertmanager and Zabbix)

status: open
door: —
oplevering: Servry 1.0 · milestone workspace and channels
afhankelijk van: T01

## Goal
Alarms from Prometheus Alertmanager and Zabbix create a case directly, without a CMDB (that comes in 2.0).

## Scope
- Webhooks `POST /api/alerts/alertmanager` (the Alertmanager webhook format) and `POST /api/alerts/zabbix` (JSON from a Zabbix media type), with an own token per source.
- A configuration table per source: account (for example from a label), priority from the severity, group.
- **Deduplication:** same fingerprint and a case that is still open → a note instead of a new case. `resolved` → a note and (configurable) resolving the case.
- Events go through the outbox as always.

## Acceptance criteria
- Tests with real sample messages from both sources; deduplication; invalid token.
- Documentation: Alertmanager and Zabbix settings.
