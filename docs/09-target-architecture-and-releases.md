# 09 – Doelarchitectuur en opleveringen

*Vastgesteld op 3 december 2026. Dit document beschrijft waar Servry naartoe groeit en in welke versies. [03 – Architectuur](03-architecture.md) beschrijft de principes en keuzes.*

Servry is een **open source product dat iedereen vrij kan gebruiken**: downloaden, installeren, aanpassen en in productie draaien, zonder betaalde editie en zonder functies achter slot (AGPLv3). Elke oplevering is daarom een complete, zelfstandig bruikbare versie, met documentatie om hem zelf te installeren en te beheren.

## Uitgangspunt: TM Forum aan de rand, eigen kern

Servry werkt **herkenbaar voor telecomorganisaties** zonder de kern om te bouwen naar TM Forum-modellen. Zie [beslissing 9](06-risks-and-decisions.md#9-tm-forum--besloten-aan-de-rand).

| Wel | Niet |
|---|---|
| **TM Forum Open API's** (Apache 2.0) als API-rand: elke TMF-resource is een vertaling van een Servry-tabel | SID als intern datamodel: te groot en te generiek voor een kern die snel en begrijpelijk moet blijven |
| **Dezelfde rechten** voor elke TMF-aanroep: de vertaallaag gaat door het rechtenmodel, net als de eigen REST-API | Een tweede, eigen rechtenmodel voor de TMF-rand |
| **TMF688-meldingen** naast CloudEvents: dezelfde outbox, twee formaten | Een aparte gebeurtenisstroom |
| Servry verpakt als **ODA-component** voor de ODA Canvas (Kubernetes) | De Canvas als vereiste: de gewone Helm-chart blijft de standaard |
| Een **kaart naar eTOM en SID** in de documentatie, zodat architecten Servry kunnen plaatsen | eTOM-processen in het product inbouwen |
| Conformiteit en certificering **later**, als gebruikers erom vragen | Nu lid worden of certificeren |

## Doelarchitectuur

```mermaid
flowchart TB
  subgraph Kanalen
    direction LR
    Werkplek[Werkplek] --- Portaal[Portaal voor aanvragers] --- Mail[E-mail en chat] --- MCP[MCP voor AI-agents] --- Mob[Mobiel]
  end

  subgraph Rand["API-rand"]
    direction LR
    REST[Servry REST-API] --- TMF[TM Forum Open API's] --- IAM[OIDC / SCIM]
  end

  subgraph Apps["Modules"]
    direction LR
    CM[Case Management] --- SA[Service assurance] --- ITSM --- Overig[Field, Assets, HR, SecOps, GRC]
  end

  subgraph Core["Servry Core"]
    direction LR
    Data[Tabellen als data] --- Rechten[Rechtenmodel] --- Tijdlijn[Tijdlijn en audit] --- SLA[SLA-motor] --- Taak[Taakindex en wachtrijen] --- Flow[Flows] --- CMDB[CMDB en dienstenmodel] --- AI[AI-laag] --- Inzicht
  end

  subgraph Integratie
    direction LR
    CRM[CRM-koppelingen] --- CE[CloudEvents in en uit] --- Alarm[Alarminname] --- Conn[Connectorframework] --- Bridge[Bridge-agent]
  end

  subgraph Opslag
    direction LR
    DB[(PostgreSQL of connector)] --- Obj[(Objectopslag)] --- Zoek[(Zoek- en vectorindex)]
  end

  Run["Draaien (dwars): Helm, Kubernetes, ODA-component, Prometheus, OpenTelemetry, back-up"]

  Kanalen --> Rand --> Apps --> Core --> Opslag
  Integratie <--> Core
  Run -.- Core
```

Elke laag heeft één taak:

- **Kanalen** zijn de plekken waar mensen en agents binnenkomen. Ze gebruiken alleen de API-rand.
- **API-rand** vertaalt naar buiten: de eigen REST-API, de TM Forum Open API's en identiteit. Geen bedrijfslogica; alles gaat door Core en het rechtenmodel.
- **Modules** zijn losse pakketten (`@servry/*`) met tabellen, regels en hooks als data. Je installeert alleen wat je gebruikt.
- **Core** is het gedeelde platform. Een module mag Core niet forken.
- **Integratie** haalt gegevens binnen en stuurt gebeurtenissen weg, met vaste contracten.
- **Opslag** is eenvoudig PostgreSQL, of via een connector een andere SQL-database (zie [Database](#database-eenvoudig-of-met-connector)), plus objectopslag en een zoekindex.
- **Draaien** is de cloud native basis: zie [08 – Cloud native koppelingen](08-cloud-native-integrations.md).

## Opleveringen

Drie grote versies in plaats van veel kleine stappen. Binnen een versie zijn er mijlpalen; na elke mijlpaal verschijnt een **pre-release** (bijv. `1.0.0-alpha.1`) die iedereen kan proberen. Feedback loopt via issues en discussies in de repository.

De huidige code (versie 0.1) is het **fundament**: tabellen als data, het [rechtenmodel](07-access-control-model.md), tijdlijn, SLA-motor, REST-API, werkplek, Case Management, CRM-koppelingen, CloudEvents-outbox, Prometheus, OpenTelemetry en een Helm-chart.

### Servry 1.0 — servicedesk

Een complete servicedesk die je zelf in productie draait.

| Onderdeel | Inhoud |
|---|---|
| **Installeren** | Compose op één machine of Helm in Kubernetes, ook als ODA-component. Database: [eenvoudig of met connector](#database-eenvoudig-of-met-connector) |
| **Productie** | Inloggen via OIDC (Keycloak, Dex, Entra), SCIM, meerdere replica's, back-up en herstel, configuratie als code |
| **Werken** | Zaken, taakindex, wachtrijen en "mijn werk", e-mail in en uit, portaal voor aanvragers, notificaties, kennisbank, bijlagen, SLA's |
| **Koppelen** | REST-API; TM Forum Open API's; CloudEvents; CRM-koppelingen; alarmen uit Alertmanager en Zabbix maken direct een zaak aan; MCP-server voor AI-agents onder dezelfde rechten en audit |
| **Beheren** | Prometheus, OpenTelemetry, rechtenuitleg per record |
| **TM Forum** | TMF621 Trouble Ticket, TMF632 Party, TMF629 Customer, TMF651 Agreement, TMF688 Event, TMF669 Party Role, TMF672 User Roles and Permissions, TMF681 Communication, TMF683 Party Interaction, TMF623 SLA |

Mijlpalen: **TM Forum-rand** (alpha 1) → **productieklaar**: opslaglaag met PostgreSQL- en MySQL-connector, `servry setup`, SSO, back-up (alpha 2) → **werkplek en kanalen** (beta) → 1.0.

**Klaar als:**
- iemand die Servry niet kent, het met alleen de documentatie zelf kan installeren en in productie kan draaien;
- een TMF621-client zaken kan aanmaken, zoeken en volgen, onder dezelfde rechten als in Servry;
- API's en configuratieformaat stabiel zijn: binnen 1.x geen brekende wijzigingen (semver), en een upgrade binnen 1.x werkt zonder handwerk.

### Servry 2.0 — assurance en automatisering

Van storing naar impact, en zelf automatiseren zonder code.

- **Service assurance:** CMDB en dienstenmodel, correlatie van alarmen, serviceproblemen met de geraakte accounts en diensten, proactieve zaken. TMF642 Alarm, TMF656 Service Problem, TMF638 Service Inventory, TMF639 Resource Inventory.
- **Flow en Connect:** workflowmotor (statussen, goedkeuringen, regels; BPMN later), connectorframework met vast contract, Bridge-agent voor systemen op locatie (alleen uitgaande verbindingen). Optioneel TMF701 Process Flow.
- **AI-laag:** AI-gateway (EU-providers of lokaal), RAG op kennis en opgeloste zaken, suggesties met evaluatie, zoek- en vectorindex.

**Klaar als:** een storing in een dienst automatisch een serviceprobleem en zaken voor de geraakte accounts oplevert, en een beheerder een goedkeuringsflow kan bouwen zonder code.

### Servry 3.0 — ITSM

Ook IT-servicemanagement op hetzelfde platform: incident, probleem, change, verzoek, catalogus en Cbw-melding. TMF641 Service Ordering, TMF633 Service Catalog.

**Klaar als:** een IT-afdeling haar ITSM-tool kan vervangen door Servry.

### Daarna: verdere modules

Field (TMF646 Appointment, TMF697 Work Order), Assets, HR, SecOps, GRC, Portfolio en Inzicht. Elke module is een los pakket met een eigen versie en kan ook door de community worden gebouwd en onderhouden.

```mermaid
flowchart LR
  F[0.1 Fundament] --> V1[1.0 Servicedesk] --> V2[2.0 Assurance en automatisering] --> V3[3.0 ITSM] --> M[Verdere modules]
```

## Database: eenvoudig of met connector

Servry biedt twee manieren om de database op te zetten. Beide zijn volledig en vrij te gebruiken.

| | **Eenvoudig** | **Met connector** |
|---|---|---|
| Voor wie | Wie Servry gewoon wil draaien | Wie al een database heeft of een andere wil gebruiken |
| Database | PostgreSQL, die Servry zelf meelevert | Een bestaande database naar keuze uit een ondersteunde familie |
| Opzetten | Geen databasekeuzes: Compose start een PostgreSQL-container; Helm maakt een cluster via CloudNativePG als die operator er is, anders één eenvoudige PostgreSQL-pod | Een korte setup (`servry setup`) met een paar keuzes, zie hieronder |
| Beheer | Back-up en herstel volgens de Servry-documentatie | Back-up en beheer van de database zelf blijven bij de eigenaar van die database |

SQLite blijft ingebouwd om Servry **op één machine te proberen** en voor de tests, maar is geen productievariant.

### Setup met connector

`servry setup` stelt een paar vragen. Dezelfde keuzes kun je ook als opties meegeven, zodat het zonder vragen werkt (bijv. in CI):

1. **Waar draai je Servry?** Op één machine (Compose) of in Kubernetes (Helm).
2. **Welke database?** Een van de ondersteunde families, zie de tabel hieronder.
3. **Verbinding:** adres, poort, databasenaam en gebruiker. Het wachtwoord komt uit een Kubernetes-Secret of een bestand, nooit uit de configuratie zelf.
4. **TLS:** verplicht, met controle van het certificaat; alleen lokaal uit te zetten.
5. **Controle:** de setup test de verbinding, de versie en de rechten (tabellen mogen aanmaken) en zet de tabellen klaar.

Het resultaat is een configuratiebestand: Helm-values of een `.env` voor Compose. Zo valt ook de databasekeuze onder configuratie als code.

### Ondersteunde databasefamilies

De connectors gaan per **familie** (hetzelfde protocol en SQL-dialect), niet per product. Zo dekken drie connectors bijna het hele SQL-deel van het [CNCF-landschap](https://landscape.cncf.io/).

| Familie | Doel: getest met | Opmerking |
|---|---|---|
| **PostgreSQL** | PostgreSQL 14 en nieuwer (ook via CloudNativePG en beheerde diensten), YugabyteDB | De eenvoudige variant gebruikt deze familie |
| **MySQL** | MySQL 8 en nieuwer, MariaDB, Vitess, TiDB | Vitess is een CNCF-project voor MySQL op grote schaal |
| **SQLite** | Ingebouwd in Node | Alleen proberen en tests |

**Niet ondersteund:**
- **Key-value- en documentdatabases** (zoals TiKV, etcd en MongoDB). Het [rechtenmodel](07-access-control-model.md) vertaalt elke regel naar een SQL-filter, zodat lijsten in de database zelf worden gefilterd. Zonder SQL zou dat speerpunt verdwijnen.
- **CockroachDB** valt sinds eind 2024 niet meer onder een open source licentie en staat daarom niet in de testlijst.

**Een connector is pas ondersteund als de volledige testsuite van Servry ertegen slaagt.** Dezelfde tests draaien tegen elke familie.

**Tested versions (T04).** CI runs the full test suite against PostgreSQL 14 and 17 and against MySQL 8.0 and 8.4 (MySQL 8.0.17 is the minimum, for the `utf8mb4_0900_bin` collation), next to SQLite; locally it was also run against PostgreSQL 16 and MySQL 8.0 with TLS and a private CA. The other products in the table (YugabyteDB, MariaDB, Vitess, TiDB) are not tested yet and therefore not supported yet. Run the suite yourself with `npm run test:postgres` or `npm run test:mysql` (see `scripts/test-db/`). Servry picks the database from `SERVRY_DB_URL` (`postgres://…`, `mysql://…` or `sqlite:path`); the password comes from `SERVRY_DB_PASSWORD` or `SERVRY_DB_PASSWORD_FILE`, an own CA from `SERVRY_DB_CA_FILE`, never from the URL.

**NoSQL als aanvulling.** Zoeken (bijv. OpenSearch), rapportages (bijv. ClickHouse) en cache (bijv. Valkey) kunnen naast de SQL-database draaien. Ze krijgen een kopie via de CloudEvents en zijn altijd opnieuw op te bouwen; wat eruit komt, gaat bij het openen opnieuw door het rechtenmodel. Zie [beslissing 11](06-risks-and-decisions.md#11-nosql--besloten-alleen-als-aanvulling).

### Wat dit vraagt van de kern

- **One asynchronous storage interface (done in T01).** All SQL goes through `Store` in `packages/core/src/db.ts`, which is asynchronous and runs on a driver (`packages/core/src/db/types.ts`). Records, hooks, the HTTP layer, CRM sync and events are `async`. Transactions follow the call chain through `AsyncLocalStorage`; nested transactions are savepoints. SQLite runs on one connection behind a mutex.
- **One dialect per family (done in T04)** in `packages/core/src/db/dialects.ts` for the differences: parameters (`?` or `$1`), identifiers, automatic numbering, upsert, booleans, case-insensitive search, NULL order and introspection. Text compares byte by byte in every database (`COLLATE "C"` in PostgreSQL, `utf8mb4_0900_bin` in MySQL, which unlike `utf8mb4_bin` does not ignore trailing spaces), so the SQL filter of the access-control model gives the same answer as its JavaScript evaluation. Integer fields accept whole numbers between −(2^53 − 1) and 2^53 − 1, the range JavaScript represents exactly; a value stored earlier outside that range stays as it is until the field is written again.
- **Tabellen uit de metadata.** Omdat tabellen als data zijn gedefinieerd, maakt elke connector zijn eigen `CREATE TABLE` en migraties.
- **Meerdere replica's.** De outbox en volgnummers krijgen vergrendeling in de database (`FOR UPDATE SKIP LOCKED` in PostgreSQL en MySQL 8), zodat meerdere Servry-pods tegelijk kunnen draaien.

## Kaart: TM Forum ↔ Servry

| TM Forum Open API | Servry | Versie |
|---|---|---|
| TMF621 Trouble Ticket **v5** (`/tmf-api/troubleTicket/v5`, see [`packages/tmf-api`](../packages/tmf-api/README.md)) | `case` (+ `case_note` als notities, tijdlijn als statusgeschiedenis) | 1.0 |
| TMF632 Party Management **v5** (`/tmf-api/partyManagement/v5`: `organization`, `individual`) | `account` (organisatie) en `contact` (persoon) | 1.0 |
| TMF629 Customer Management **v5** (`/tmf-api/customer/v5`, read-only) | `account` in de rol klant | 1.0 |
| TMF651 Agreement Management **v4** (`/tmf-api/agreementManagement/v4`, read-only; v4 is the stable release) | `contract` | 1.0 |
| TMF688 Event Management (TMF event format) and `/hub` on TMF621 v5 (`/tmf-api/troubleTicket/v5/hub`) | Meldingen per abonnee in TMF-formaat, transactioneel vastgelegd zoals de CloudEvents-outbox, met rechtencontrole bij aflevering | 1.0 |
| TMF669 Party Role, TMF672 User Roles and Permissions | `user`, `group`, rollen en de [toegangsregels](07-access-control-model.md) | 1.0 |
| TMF681 Communication, TMF683 Party Interaction | E-mail en berichten op de tijdlijn | 1.0 |
| TMF623 SLA Management | `sla_policy` en SLA-stand | 1.0 |
| TMF642 Alarm, TMF656 Service Problem | Alarminname en serviceproblemen | 2.0 |
| TMF638 Service Inventory, TMF639 Resource Inventory | CMDB en dienstenmodel (afnemen of aanbieden) | 2.0 |
| TMF641 Service Ordering, TMF633 Service Catalog | Verzoeken en catalogus (ITSM) | 3.0 |
| TMF646 Appointment, TMF697 Work Order | Field | Module |

## Open punten

- **Databasedrivers.** Node heeft geen ingebouwde client voor PostgreSQL of MySQL. Kiezen tussen een eigen implementatie van de protocollen (geen npm-pakketten) of per connector één bewezen driver (`pg` en `mysql2`, beide MIT) in een los pakket; de kern blijft dan zonder afhankelijkheden.
- **API-versie.** Per API kiezen tussen versie 4 (breed in gebruik) en versie 5 (nieuwste). Voorstel: versie 5 waar die er is; bij de eerste mijlpaal per API controleren. Chosen so far: TMF621 v5 (OpenAPI v5.0.1, T08); TMF632 v5 (v5.0.0), TMF629 v5 (v5.0.1) and TMF651 v4 (v4.0.0, the release TM Forum marks as stable; v5 is not yet stable) in T09.
- **Conformiteitstests.** Nagaan of de Conformance Test Kits van TM Forum zonder lidmaatschap te gebruiken zijn. Zo niet: eigen contracttests op basis van de OpenAPI-specificaties.
- **ODA Canvas.** Settled in T11: the Canvas reference implementation is Apache-2.0. Servry copies nothing from it; the Helm chart's `Component` manifest is written from the v1 component specification. See [Installing Servry on the ODA Canvas](oda-canvas.md).
- **eTOM/SID-kaart.** Een korte kaart van Servry naar eTOM-processen en SID-entiteiten, voor architecten bij telecomorganisaties. Kan met de `oda-review`-skill worden getoetst.
