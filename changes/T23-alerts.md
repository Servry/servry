---
type: added
pr: 72
breaking: false
---
Alarm to case: the new `alerts` module takes webhooks from Prometheus Alertmanager (`POST /api/alerts/alertmanager`) and Zabbix (`POST /api/alerts/zabbix`). A new problem opens a case on the account named by a label or tag, with the priority from the severity. A repeat adds nothing, a problem that comes back or a Zabbix update adds a note, and a recovery adds a note and can resolve the case. Each source has its own token. See `packages/alerts/README.md`.
