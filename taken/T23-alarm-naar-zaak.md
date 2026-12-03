# T23 — Alarm naar zaak (Alertmanager en Zabbix)

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T01

## Doel
Alarmen uit Prometheus Alertmanager en Zabbix maken direct een zaak aan, zonder CMDB (die komt in 2.0).

## Scope
- Webhooks `POST /api/alerts/alertmanager` (webhookformaat van Alertmanager) en `POST /api/alerts/zabbix` (JSON uit een Zabbix-mediatype), met een eigen token per bron.
- Configuratietabel per bron: account (bijv. uit een label), prioriteit uit de ernst, groep.
- **Ontdubbelen:** zelfde fingerprint en nog open zaak → notitie in plaats van een nieuwe zaak. `resolved` → notitie, en (instelbaar) de zaak oplossen.
- Gebeurtenissen gaan via de outbox zoals altijd.

## Acceptatiecriteria
- Tests met echte voorbeeldberichten van beide bronnen; ontdubbelen; ongeldig token.
- Documentatie: Alertmanager- en Zabbix-instellingen.
