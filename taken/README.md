# Takenlijst

Alles wat er gebouwd moet worden voor [Servry 1.0](../docs/09-doelarchitectuur-en-opleveringen.md#servry-10--servicedesk), als losse taken. Lees eerst [AGENTS.md](../AGENTS.md): daar staat hoe je een taak oppakt, claimt en oplevert.

## Volgorde

1. **Nu te starten, naast elkaar:** T01, T02, T03 en T26. T02 en T03 raken alleen hun eigen map en kunnen dus parallel met T01.
2. **Na T01:** T08, T12, T13, T15, T17, T18, T21, T22, T23, T24. Na T01, T02 en T03: T04.
3. **Daarna:** T05, T06 en T07 (na T04); T09, T10 en T11 (na T08); T14 (na T12); T16 (na T07); T19 (na T17); T20 (na T18); T25 (na T10 en T18).
4. **Release and upgrades:** T28 can start now. T29 after T01; T05 also waits for T29.
5. **Als laatste:** T27.

```mermaid
flowchart LR
  T01 --> T04
  T02 --> T04
  T03 --> T04
  T04 --> T05 & T06 & T07
  T01 --> T29 --> T05
  T07 --> T16
  T01 --> T08 --> T09 & T10 & T11
  T01 --> T12 --> T14
  T01 --> T13 & T15 & T21 & T22 & T23 & T24
  T01 --> T17 --> T19
  T01 --> T18 --> T20
  T10 --> T25
  T18 --> T25
  T05 & T06 & T07 & T12 & T16 --> T27
```

## Overzicht

De status in deze tabel is een momentopname; de status in het taakbestand zelf telt.

| Taak | Titel | Mijlpaal | Afhankelijk van | Status |
|---|---|---|---|---|
| [T01](T01-opslaglaag-async.md) | Opslaglaag asynchroon met dialecten | mijlpaal productieklaar | — | klaar |
| [T02](T02-postgres-client.md) | PostgreSQL-client (eigen implementatie van het protocol) | mijlpaal productieklaar | — (kan parallel met T01) | klaar |
| [T03](T03-mysql-client.md) | MySQL-client (eigen implementatie van het protocol) | mijlpaal productieklaar | — (kan parallel met T01 en T02) | klaar |
| [T04](T04-dialecten-en-testmatrix.md) | Dialecten PostgreSQL en MySQL, en dezelfde tests tegen elke database | mijlpaal productieklaar | T01, T02, T03 | klaar |
| [T05](T05-meerdere-replicas.md) | Meerdere replica's: vergrendeling voor outbox en migraties | mijlpaal productieklaar | T04, T29 | open |
| [T06](T06-servry-setup.md) | `servry setup`: databasekeuze met een korte setup | mijlpaal productieklaar | T04 | open |
| [T07](T07-compose-en-helm-varianten.md) | Compose en Helm: eenvoudige variant en connectorvariant | mijlpaal productieklaar | T04 | open |
| [T08](T08-tmf621-trouble-ticket.md) | TMF621 Trouble Ticket op zaken | mijlpaal TM Forum-rand | T01 | klaar |
| [T09](T09-tmf632-629-651.md) | TMF632 Party, TMF629 Customer en TMF651 Agreement | mijlpaal TM Forum-rand | T08 | review |
| [T10](T10-tmf688-hub-meldingen.md) | TMF688 en `/hub`: abonnementen en meldingen | mijlpaal TM Forum-rand | T08 | review |
| [T11](T11-oda-component.md) | ODA-componentmanifest in de Helm-chart | mijlpaal TM Forum-rand | T08 | open |
| [T12](T12-oidc-inloggen.md) | Inloggen via OIDC (Keycloak, Dex, Entra) | mijlpaal productieklaar | T01 | open |
| [T13](T13-scim.md) | SCIM 2.0 voor gebruikers en groepen | mijlpaal productieklaar | T01 | open |
| [T14](T14-tmf669-672.md) | TMF669 Party Role en TMF672 User Roles and Permissions | mijlpaal productieklaar | T12 | open |
| [T15](T15-configuratie-als-code.md) | Configuratie als code: exporteren en importeren | mijlpaal productieklaar | T01 | open |
| [T16](T16-back-up-en-herstel.md) | Back-up en herstel | mijlpaal productieklaar | T07 | open |
| [T17](T17-taakindex-en-wachtrijen.md) | Wachtrijen en "mijn werk" over modules heen | mijlpaal werkplek en kanalen | T01 | open |
| [T18](T18-e-mail.md) | E-mail in en uit | mijlpaal werkplek en kanalen | T01 | open |
| [T19](T19-portaal-aanvragers.md) | Portaal voor aanvragers | mijlpaal werkplek en kanalen | T17 | open |
| [T20](T20-notificaties.md) | Notificaties | mijlpaal werkplek en kanalen | T18 | open |
| [T21](T21-kennisbank.md) | Kennisbank | mijlpaal werkplek en kanalen | T01 | open |
| [T22](T22-bijlagen.md) | Bijlagen in objectopslag | mijlpaal werkplek en kanalen | T01 | open |
| [T23](T23-alarm-naar-zaak.md) | Alarm naar zaak (Alertmanager en Zabbix) | mijlpaal werkplek en kanalen | T01 | open |
| [T24](T24-mcp-server.md) | MCP-server voor AI-agents | mijlpaal werkplek en kanalen | T01 | open |
| [T25](T25-tmf681-683-623.md) | TMF681 Communication, TMF683 Party Interaction en TMF623 SLA | mijlpaal werkplek en kanalen | T10, T18 | open |
| [T26](T26-docs-open-source.md) | Documentatie omschrijven naar "open source voor iedereen" | Doorlopend | — (kan nu) | klaar |
| [T28](T28-release-pipeline.md) | Release pipeline: versioning, changelog and signed artifacts | before milestone TM Forum edge | — (can start now) | open |
| [T29](T29-migration-registry.md) | Migration registry, downgrade protection and upgrade test | mijlpaal productieklaar | T01 | klaar |
| [T27](T27-documentatie-1.0.md) | Documentatie voor Servry 1.0: installeren, beheren, upgraden | laatste stap | T05, T06, T07, T12, T16 | open |

## Een nieuwe taak toevoegen

Kopieer de opbouw van een bestaande taak: kop met `status`, `door`, `oplevering` en `afhankelijk van`, dan **Doel**, **Scope**, **Acceptatiecriteria** en eventueel **Niet doen**. Nieuwe taken worden voorgesteld in een pull request; de initiatiefnemer beslist.
