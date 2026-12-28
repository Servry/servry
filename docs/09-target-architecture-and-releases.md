# 09 – Target architecture and releases

*Adopted on 3 December 2026. This document describes where Servry is growing and in which versions. [03 – Architecture](03-architecture.md) describes the principles and choices.*

Servry is an **open-source product that anyone can use freely**: download, install, change and run in production, without a paid edition and without features behind a lock (AGPLv3). Every release is therefore a complete version that can be used on its own, with documentation to install and run it yourself.

## Starting point: TM Forum at the edge, own core

Servry works in a way **telecom organisations recognise**, without rebuilding the core around TM Forum models. See [decision 9](06-risks-and-decisions.md#9-tm-forum--decided-at-the-edge).

| Yes | No |
|---|---|
| **TM Forum Open APIs** (Apache 2.0) as the API edge: every TMF resource is a translation of a Servry table | SID as the internal data model: too big and too generic for a core that must stay fast and understandable |
| **The same permissions** for every TMF call: the translation layer goes through the access-control model, just like Servry's own REST API | A second, separate access-control model for the TMF edge |
| **TMF688 notifications** next to CloudEvents: the same outbox, two formats | A separate event stream |
| Servry packaged as an **ODA component** for the ODA Canvas (Kubernetes) | The Canvas as a requirement: the ordinary Helm chart stays the default |
| A **map to eTOM and SID** in the documentation, so architects can place Servry | Building eTOM processes into the product |
| Conformance and certification **later**, when users ask for it | Joining or certifying now |

## Target architecture

```mermaid
flowchart TB
  subgraph Channels
    direction LR
    Workspace[Workspace] --- Portal[Requester portal] --- Mail[Email and chat] --- MCP[MCP for AI agents] --- Mob[Mobile]
  end

  subgraph Edge["API edge"]
    direction LR
    REST[Servry REST API] --- TMF[TM Forum Open APIs] --- IAM[OIDC / SCIM]
  end

  subgraph Apps["Modules"]
    direction LR
    CM[Case Management] --- SA[Service assurance] --- ITSM --- Other[Field, Assets, HR, SecOps, GRC]
  end

  subgraph Core["Servry Core"]
    direction LR
    Data[Tables as data] --- Access[Access-control model] --- Timeline[Timeline and audit] --- SLA[SLA engine] --- Tasks[Task index and queues] --- Flow[Flows] --- CMDB[CMDB and service model] --- AI[AI layer] --- Insight
  end

  subgraph Integration
    direction LR
    CRM[CRM connectors] --- CE[CloudEvents in and out] --- Alarm[Alarm intake] --- Conn[Connector framework] --- Bridge[Bridge agent]
  end

  subgraph Storage
    direction LR
    DB[(PostgreSQL or connector)] --- Obj[(Object storage)] --- Search[(Search and vector index)]
  end

  Run["Running (cross-cutting): Helm, Kubernetes, ODA component, Prometheus, OpenTelemetry, backup"]

  Channels --> Edge --> Apps --> Core --> Storage
  Integration <--> Core
  Run -.- Core
```

Each layer has one job:

- **Channels** are where people and agents come in. They use only the API edge.
- **API edge** translates outward: Servry's own REST API, the TM Forum Open APIs and identity. No business logic; everything goes through Core and the access-control model.
- **Modules** are separate packages (`@servry/*`) with tables, rules and hooks as data. You install only what you use.
- **Core** is the shared platform. A module must not fork Core.
- **Integration** brings data in and sends events out, with fixed contracts.
- **Storage** is simply PostgreSQL, or through a connector another SQL database (see [Database](#database-simple-or-with-a-connector)), plus object storage and a search index.
- **Running** is the cloud-native foundation: see [08 – Cloud-native integrations](08-cloud-native-integrations.md).

## Servry in an AI-native organisation

More and more organisations let AI agents do part of the service work: triage, answering questions, gathering
facts, preparing changes. Large platforms answer this with their own agents and their own control tower, inside
their own stack. Servry takes the opposite position:

> **Servry is the open system of record where people and AI agents from any vendor work side by side, under the
> same permissions, the same audit trail and open standards.**

- **Bring your own agent and model.** Servry ships no mandatory AI provider or model. Agents connect through open,
  vendor-neutral standards: MCP for tools and context, A2A for handing work between agents, OpenTelemetry for what
  agents do, CloudEvents for changes and the REST API for everything else.
- **An agent is a colleague, not a superuser.** An agent signs in as its own user, gets only the roles it needs,
  and every change it makes is in the timeline, marked as made by an agent. The access-control model
  ([07](07-access-control-model.md)) applies unchanged; there are no separate agent permissions.
- **A person decides where it matters.** Agents can propose changes that a person confirms, in line with
  [risk 9](06-risks-and-decisions.md) ("always a person who confirms").
- **Visible and bounded.** What agents do can be followed with standard OpenTelemetry tooling, with limits per agent.

What already works: the [MCP server](mcp.md) under the same permissions and audit, the REST API with tokens,
CloudEvents, OIDC and SCIM, OpenTelemetry, queues and the knowledge base. The next steps are tasks
[T30](../tasks/T30-agent-identity.md) to [T34](../tasks/T34-knowledge-as-mcp-resources.md), placed in the releases below.

## Releases

Three large versions instead of many small steps. Within a version there are milestones; after each milestone a **pre-release** (e.g. `1.0.0-alpha.1`) appears that anyone can try. Feedback goes through issues and discussions in the repository.

The current code (version 0.1) is the **foundation**: tables as data, the [access-control model](07-access-control-model.md), timeline, SLA engine, REST API, workspace, Case Management, CRM connectors, CloudEvents outbox, Prometheus, OpenTelemetry and a Helm chart.

### Servry 1.0 — service desk

A complete service desk that you run in production yourself.

| Part | Content |
|---|---|
| **Install** | Compose on one machine or Helm in Kubernetes, also as an ODA component. Database: [simple or with a connector](#database-simple-or-with-a-connector) |
| **Production** | Sign-in through OIDC (Keycloak, Dex, Entra), SCIM, multiple replicas, backup and restore, configuration as code |
| **Work** | Cases, task index, queues and "my work", email in and out, requester portal, notifications, knowledge base, attachments, SLAs |
| **Connect** | REST API; TM Forum Open APIs; CloudEvents; CRM connectors; alarms from Alertmanager and Zabbix create a case directly; MCP server for AI agents under the same permissions and audit; agents as their own kind of user ([T30](../tasks/T30-agent-identity.md)) |
| **Operate** | Prometheus, OpenTelemetry, access explanation per record |
| **TM Forum** | TMF621 Trouble Ticket, TMF632 Party, TMF629 Customer, TMF651 Agreement, TMF688 Event, TMF669 Party Role, TMF672 User Roles and Permissions, TMF681 Communication, TMF683 Party Interaction, TMF623 SLA |

Milestones: **TM Forum edge** (alpha 1) → **production-ready**: storage layer with PostgreSQL and MySQL connectors, `servry setup`, SSO, backup (alpha 2) → **workspace and channels** (beta) → 1.0.

**Done when:**
- someone who does not know Servry can install it and run it in production with only the documentation;
- a TMF621 client can create, search and follow cases, under the same permissions as in Servry;
- APIs and the configuration format are stable: no breaking changes within 1.x (semver), and an upgrade within 1.x works without manual steps.

### Servry 1.x — agents as colleagues

Minor releases after 1.0 that build on the MCP server, without breaking 1.0 interfaces:

- **Propose and confirm** ([T31](../tasks/T31-propose-and-confirm.md)): an agent proposes a change, a person confirms or rejects it; through REST, MCP and CloudEvents.
- **Agents pick up work** ([T32](../tasks/T32-a2a-agent-card.md)): an A2A Agent Card, so agents can take tasks from queues like staff do.
- **Agent observability and limits** ([T33](../tasks/T33-agent-observability-and-limits.md)): OpenTelemetry semantic conventions for generative AI and MCP, metrics per agent, and rate limits per agent user.

### Servry 2.0 — assurance and automation

Know end to end what a customer has and how it works, go from outage to impact, and automate yourself without code. Service assurance is built first; the other two parts follow.

- **Service assurance:** CMDB and service model, service health per customer, alarm correlation, service problems with the affected accounts and services, proactive cases and notices. Then diagnosis and recovery with tested runbooks, first after approval and later on their own per proven scenario. TMF638 Service Inventory, TMF639 Resource Inventory, TMF642 Alarm, TMF656 Service Problem, TMF657 Service Quality. See [12 – Telecom architecture](12-telecom-architecture.md#assurance) and tasks T39 to T55 in the [backlog](../tasks/README.md).
- **Flow and Connect:** workflow engine (states, approvals, rules; BPMN later), connector framework with a fixed contract, Bridge agent for on-site systems (outbound connections only). Optionally TMF701 Process Flow.
- **AI layer:** AI gateway (EU providers or local), RAG on knowledge and resolved cases (offered to any agent as MCP resources, [T34](../tasks/T34-knowledge-as-mcp-resources.md)), suggestions with evaluation, search and vector index.

**Done when:** an outage in a service automatically produces a service problem and cases for the affected accounts, an approved runbook recovers a known fault and checks the result, and an administrator can build an approval flow without code.

### Telecom products — sell, deliver and bill

After service assurance, Commerce, Fulfilment and Billing follow as optional products for telecom providers. They are modules on Servry Core in a repository of their own, with their own versions, and connect through TM Forum Open APIs and CloudEvents. The first target is a small internet provider that uses another party's fibre network. The building blocks, existing open source and phases are in [12 – Telecom architecture](12-telecom-architecture.md).

**Done when:** a small internet provider can sell, deliver, support and bill an internet service with these products and the open-source tools around them.

### Servry 3.0 — ITSM

This comes after the telecom products. IT service management on the same platform too: incident, problem, change, request, catalogue and Cbw reporting. TMF641 Service Ordering, TMF633 Service Catalog.

**Done when:** an IT department can replace its ITSM tool with Servry.

### After that: further modules

Field (TMF646 Appointment, TMF697 Work Order), Assets, HR, SecOps, GRC, Portfolio and Insight. Each module is a separate package with its own version and can also be built and maintained by the community.

```mermaid
flowchart LR
  F[0.1 Foundation] --> V1[1.0 Service desk] --> V2[2.0 Assurance and automation] --> T[Telecom products] --> V3[3.0 ITSM] --> M[Further modules]
```

## Database: simple or with a connector

This is the target design: Servry will offer two ways to set up the database, both free to use. **Current status:** the PostgreSQL and MySQL drivers work since T04 (configure them with `SERVRY_DB_URL`); the packaged Compose and Helm variants ([T07](../tasks/T07-compose-and-helm-variants.md)) are described in [installation](installation.md), and so is `servry setup` ([T06](../tasks/T06-servry-setup.md)): `node apps/server/src/setup.ts`, with questions or with options (`--yes`) for CI.

| | **Simple** | **With a connector** |
|---|---|---|
| For whom | Anyone who just wants to run Servry | Anyone who already has a database or wants to use another one |
| Database | PostgreSQL, shipped with Servry | An existing database of your choice from a supported family |
| Setup | No database choices: Compose starts a PostgreSQL container; Helm creates a cluster through CloudNativePG if that operator is present, otherwise one simple PostgreSQL pod | A short setup (`servry setup`) with a few choices, see below |
| Operations | Backup and restore according to the [Servry documentation](operations.md) | Backup and operation of the database itself stay with the owner of that database |

SQLite stays built in to **try Servry on one machine** and for the tests, but it is not a production variant.

### Setup with a connector

`servry setup` asks a few questions. You can also pass the same choices as options, so it works without questions (e.g. in CI):

1. **Where do you run Servry?** On one machine (Compose) or in Kubernetes (Helm).
2. **Which database?** One of the supported families, see the table below.
3. **Connection:** address, port, database name and user. The password comes from a Kubernetes Secret or a file, never from the configuration itself.
4. **TLS:** required, with certificate verification; can only be turned off locally.
5. **Check:** the setup tests the connection, the version and the permissions (may create tables) and prepares the tables.

The result is a configuration file: Helm values, an `.env` for Compose or an environment file for running Servry directly. It never contains the password. This way the database choice also falls under configuration as code.

### Supported database families

The connectors go per **family** (the same protocol and SQL dialect), not per product. This way three connectors cover almost the whole SQL part of the [CNCF landscape](https://landscape.cncf.io/).

| Family | Target: tested with | Note |
|---|---|---|
| **PostgreSQL** | PostgreSQL 14 and newer (also through CloudNativePG and managed services), YugabyteDB | The simple variant uses this family |
| **MySQL** | MySQL 8 and newer, MariaDB, Vitess, TiDB | Vitess is a CNCF project for MySQL at large scale |
| **SQLite** | Built into Node | Trying out and tests only |

**Not supported:**
- **Key-value and document databases** (such as TiKV, etcd and MongoDB). The [access-control model](07-access-control-model.md) translates every rule into a SQL filter, so lists are filtered in the database itself. Without SQL that key feature would disappear.
- **CockroachDB** has not been under an open-source licence since late 2024 and is therefore not on the test list.

**A connector is only supported when the full Servry test suite passes against it.** The same tests run against every family.

**Tested versions (T04).** CI runs the full test suite against PostgreSQL 14 and 17 and against MySQL 8.0 and 8.4 (MySQL 8.0.17 is the minimum, for the `utf8mb4_0900_bin` collation), next to SQLite; locally it was also run against PostgreSQL 16 and MySQL 8.0 with TLS and a private CA. The other products in the table (YugabyteDB, MariaDB, Vitess, TiDB) are not tested yet and therefore not supported yet. Run the suite yourself with `npm run test:postgres` or `npm run test:mysql` (see `scripts/test-db/`). Servry picks the database from `SERVRY_DB_URL` (`postgres://…`, `mysql://…` or `sqlite:path`); the password comes from `SERVRY_DB_PASSWORD` or `SERVRY_DB_PASSWORD_FILE`, an own CA from `SERVRY_DB_CA_FILE`, never from the URL.

**NoSQL as a supplement.** Search (e.g. OpenSearch), reporting (e.g. ClickHouse) and cache (e.g. Valkey) can run next to the SQL database. They get a copy through the CloudEvents and can always be rebuilt; whatever comes out of them goes through the access-control model again when it is opened. See [decision 11](06-risks-and-decisions.md#11-nosql--decided-only-as-a-supplement).

### What this asks of the core

- **One asynchronous storage interface (done in T01).** All SQL goes through `Store` in `packages/core/src/db.ts`, which is asynchronous and runs on a driver (`packages/core/src/db/types.ts`). Records, hooks, the HTTP layer, CRM sync and events are `async`. Transactions follow the call chain through `AsyncLocalStorage`; nested transactions are savepoints. SQLite runs on one connection behind a mutex.
- **One dialect per family (done in T04)** in `packages/core/src/db/dialects.ts` for the differences: parameters (`?` or `$1`), identifiers, automatic numbering, upsert, booleans, case-insensitive search, NULL order and introspection. Text compares byte by byte in every database (`COLLATE "C"` in PostgreSQL, `utf8mb4_0900_bin` in MySQL, which unlike `utf8mb4_bin` does not ignore trailing spaces), so the SQL filter of the access-control model gives the same answer as its JavaScript evaluation. Integer fields accept whole numbers between −(2^53 − 1) and 2^53 − 1, the range JavaScript represents exactly; a value stored earlier outside that range stays as it is until the field is written again.
- **Tables from the metadata.** Because tables are defined as data, each connector creates its own `CREATE TABLE` and migrations.
- **Multiple replicas (done in T05).** Several Servry pods run on PostgreSQL or MySQL at the same time. Migrations run one pod at a time under a database lock, one pod at a time delivers the outbox and TM Forum notifications under a lease in `_lease`, and sequence numbers are atomic upserts.

## Map: TM Forum ↔ Servry

| TM Forum Open API | Servry | Version |
|---|---|---|
| TMF621 Trouble Ticket **v5** (`/tmf-api/troubleTicket/v5`, see [`packages/tmf-api`](../packages/tmf-api/README.md)) | `case` (+ `case_note` as notes, timeline as status history) | 1.0 |
| TMF632 Party Management **v5** (`/tmf-api/partyManagement/v5`: `organization`, `individual`) | `account` (organisation) and `contact` (person) | 1.0 |
| TMF629 Customer Management **v5** (`/tmf-api/customer/v5`, read-only) | `account` in the customer role | 1.0 |
| TMF651 Agreement Management **v4** (`/tmf-api/agreementManagement/v4`, read-only; v4 is the stable release) | `contract` | 1.0 |
| TMF688 Event Management (TMF event format) and `/hub` on TMF621 v5 (`/tmf-api/troubleTicket/v5/hub`) | Notifications per subscriber in TMF format, recorded transactionally like the CloudEvents outbox, with a permission check on delivery | 1.0 |
| TMF669 Party Role, TMF672 User Roles and Permissions | `user`, `group`, roles and the [access rules](07-access-control-model.md) | 1.0 |
| TMF681 Communication **v4** (`/tmf-api/communicationManagement/v4`, read-only; no v5 in the official mirror) | `case_note` replies (never internal notes) and `mail_message` (email module) as `communicationMessage` | 1.0 |
| TMF683 Party Interaction **v5** (`/tmf-api/partyInteraction/v5`, read-only) | `case` as an inbound interaction through its channel, linked to the TMF621 ticket | 1.0 |
| TMF623 SLA Management **v2** (`/tmf-api/slaManagement/v2`, read-only; no OpenAPI file published) | `sla_policy` as `sla` with a rule per priority; passed deadlines of open cases as `slaViolation` | 1.0 |
| TMF642 Alarm, TMF656 Service Problem, TMF657 Service Quality | Alarm correlation, service problems and service health | 2.0 |
| TMF638 Service Inventory, TMF639 Resource Inventory | CMDB and service model (consume or provide), mapped in [11 – Service model and CMDB](11-service-model.md#tmf638-service-inventory-and-tmf639-resource-inventory) | 2.0 |
| TMF641 Service Ordering, TMF633 Service Catalog | Requests and catalogue (ITSM) | 3.0 |
| TMF646 Appointment, TMF697 Work Order | Field | Module |

## Open points

- **Rest of 2.0 next to the telecom products.** Service assurance comes first. Whether Flow and Connect and the AI layer are finished before the telecom products start is decided when assurance is done.
- **Database drivers.** Settled: Node has no built-in client for PostgreSQL or MySQL, so Servry implements both protocols itself, without npm packages (AGENTS.md requirement 1; done in T02, T03 and T04).
- **API version.** Choose per API between version 4 (widely used) and version 5 (newest). Proposal: version 5 where it exists; check per API at the first milestone. Chosen so far: TMF621 v5 (OpenAPI v5.0.1, T08); TMF632 v5 (v5.0.0), TMF629 v5 (v5.0.1) and TMF651 v4 (v4.0.0, the release TM Forum marks as stable; v5 is not yet stable) in T09. TMF669 v5 (v5.0.0) and TMF672 v5 (v5.1.0) in T14.
- **Conformance tests.** Find out whether the TM Forum Conformance Test Kits can be used without membership. If not: own contract tests based on the OpenAPI specifications.
- **ODA Canvas.** Settled in T11: the Canvas reference implementation is Apache-2.0. Servry copies nothing from it; the Helm chart's `Component` manifest is written from the v1 component specification. See [Installing Servry on the ODA Canvas](oda-canvas.md).
- **eTOM/SID map.** A short map from Servry to eTOM processes and SID entities, for architects at telecom organisations. Can be checked with the `oda-review` skill.
