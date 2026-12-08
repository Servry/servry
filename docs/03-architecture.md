# 03 – Architecture

*Proposal. The platform choice is confirmed in phase 0 with a technical spike.*

## Principles

1. **Platform first.** One data model, one CMDB, one workflow engine, one access-control model. Every module is an app on [Servry Core](../projects/core.md).
2. **One instance per organisation.** Every organisation gets its own database and environment, as with ServiceNow and Frappe "sites". That gives strong isolation; all those instances are managed centrally.
3. **Upgrade-safe customisation.** Core and customisation are strictly separated (custom fields, property overrides, own apps). An upgrade does not break customisation; this is tested automatically.
4. **Configuration as code.** All configuration can be exported to git, reviewed through pull requests and rolled out through CI from test to production. This replaces ServiceNow's update sets.
5. **Integrate through fixed contracts.** External engines (monitoring, scanners, identity management) deliver data in a fixed format. Servry owns the workflow, the record and the CMDB.
6. **AI is optional, replaceable and verifiable.**
7. **OSI licences only** in all dependencies.
8. **Open standards:** OIDC/SAML/SCIM, OpenAPI, BPMN 2.0/DMN, OpenTelemetry, CycloneDX/SPDX, OSCAL, MCP.
9. **TM Forum at the edge.** TM Forum Open APIs as an outward translation layer, with the same permissions; the core and the data model stay Servry's own. See [09 – Target architecture and releases](09-target-architecture-and-releases.md).

## Overview

*The full target architecture and the releases (Servry 1.0, 2.0 and 3.0) are in [09 – Target architecture and releases](09-target-architecture-and-releases.md).*

```mermaid
flowchart TB
  subgraph Channels
    direction LR
    Portal[Portals] --- Mail[Email] --- Chat[Chat / WhatsApp] --- Mob[Mobile] --- API[API / MCP]
  end

  subgraph Apps["Apps (modules)"]
    direction LR
    ITSM --- CSM --- HR --- Field --- ITOM --- SecOps --- GRC --- Other[...]
  end

  subgraph Core["Servry Core"]
    direction LR
    Data[Data model + task base + permissions] --- Flow[Flow: workflow, SLA, BPMN] --- CMDB[CMDB + service model] --- AI[AI layer + governance] --- Connect[Connect + Bridge] --- Insight[Insight]
  end

  subgraph Storage
    direction LR
    DB[(Relational database)] --- Obj[(S3-compatible object storage)] --- OLAP[(Analytical storage - later)]
  end

  Sources["External sources: monitoring (Zabbix, Prometheus, OTel), scanners (DefectDojo, Wazuh), IAM (Keycloak, Entra), NetBox, cloud APIs, ERP"]

  Channels --> Apps --> Core --> Storage
  Sources --> Connect
```

## Platform choice: Frappe or own core

**Why this changed compared with the first plan.** For one scoped product, building anew in TypeScript was logical. Now that the goal is the full breadth of ServiceNow, reusing an existing metadata-driven platform becomes decisive. Otherwise years go into the foundation.

> **Decision (2 December 2026): own core.** The first version is built as a light core in TypeScript on Node.js, without external dependencies (see [Run Servry](../README.md#run-servry)). Reasons:
> 1. **Permissions are the central feature.** Frappe's permission model (role per DocType plus "user permissions") is too coarse for conditional rules at record and field level that both filter lists and check single records. See [07 – Access-control model](07-access-control-model.md).
> 2. **Modules as separate packages.** Every module is an npm package with tables, rules and hooks as data, and can become its own repository.
> 3. **Build speed.** With AI assistance the foundation can be built in days instead of the estimated 1.5–2 years; Frappe's advantage (time) therefore weighs much less.
>
> The spike criteria below still apply as requirements for our own core. Existing open-source apps (Frappe Helpdesk, CRM, HR) remain useful as inspiration and for import, not as a code base.

*Original assessment, for background:*

| | **Frappe Framework** | **Own core (TypeScript + PostgreSQL)** |
|---|---|---|
| Licence | MIT [1] | Our own choice |
| Resembles the Now Platform | Strongly: DocTypes (metadata-driven tables and forms), automatic REST API, permissions, workflows, scripts, apps, sites per organisation | Everything must be built |
| Reusable apps | Helpdesk and CRM (AGPLv3), ERPNext (GPLv3, incl. assets, projects, procurement), Frappe HR (GPLv3), Insights, Builder [1] | None |
| Time to a usable foundation | Months | 1.5–2 years |
| Database | MariaDB by default; PostgreSQL in beta and largely maintained by the community [2] | PostgreSQL |
| Language and stack | Python + Vue (Frappe UI) | TypeScript + React |
| Risks | Depends on the direction of Frappe Technologies (mitigated: MIT, forkable); the old "Desk" interface looks like an ERP; inheritance between tables not standard | A lot of building; the breadth comes slowly |

### Spike criteria

Four weeks, with one real flow (incident → problem → change, with a CMDB link and a customer case that escalates):

| # | Criterion | Hard? |
|---|---|---|
| 1 | **Shared task base** can be modelled: one "my work" queue across ITSM, CSM and HR, with a shared SLA engine (see below) | Yes |
| 2 | **Performance:** list and search response time p95 < 1 s with 10 million tasks and 2 million CIs | Yes |
| 3 | **Permissions at record and field level**, including conditional rules ("own group only", "own account only") | Yes |
| 4 | **Upgrade-safe customisation:** customisation survives a minor and a major upgrade of the framework | Yes |
| 5 | **Configuration as code:** export and import the full app configuration through git, without manual work | Yes |
| 6 | **Interface:** the agent workspace in Frappe UI reaches the level of modern tools (tested with 5 service desk agents) | No, but weighs heavily |
| 7 | **Database:** MariaDB is enough; vector search through MariaDB (vector support in recent versions, to be checked) or separate vector storage | No |
| 8 | **Governance:** contact with Frappe maintainers; a fork scenario is worked out | No |

**Does one hard criterion fail?** Then we build our own core in TypeScript + PostgreSQL. That is slower; the first wave of the roadmap then moves by ~6–9 months.

## Modular structure

- **Every module is its own package and repository** (`@servry/core`, `@servry/case-management`, `@servry/crm-connectors`, later `@servry/itsm`, ...). Installations only include what they use.
- **Task base.** ServiceNow lets all work items inherit from one `task` table. Servry does not use inheritance between tables, so the proposal is:
  - Every work item (Incident, Case, HRCase, WorkOrder, SecurityIncident...) is its own DocType that implements a shared **task interface** (fields + behaviour through a shared controller).
  - A central **TaskIndex** keeps the shared fields per work item (assigned to, group, priority, SLA state, status). Queues, the SLA engine, "my work" and reports across apps run on it.
- **Extension points in Core:** hooks for task events, shared components for the workspace, registration of AI tasks, CMDB classes, portal widgets.
- **An app may not fork Core.** If an app needs something, it goes to Core through the architecture board.

## Core of the data model

```
Core
 ├─ Organisation, Person, Department, Location, BusinessHours
 ├─ User, Group, Role, AccessRule
 ├─ TaskIndex           (shared fields of every work item)
 ├─ Timeline            (immutable: changes, notes, messages, AI actions)
 ├─ SLAPolicy, SLATimer, Approval
 ├─ KnowledgeArticle    (+ vector)
 ├─ ConfigurationItem, CIRelation, CIClass
 ├─ Service model       (business service → service offering → application service → CI; technical service)
 ├─ AIAction            (model, prompt version, input hash, output, accepted/edited/rejected, by whom)
 ├─ AIAgent             (register: purpose, permissions, owner, status)
 └─ CustomFieldDefinition (per object type)

Apps (examples)
 ├─ ITSM:  Incident, Problem, Change, Request, CatalogItem, CbwReport
 ├─ CSM:   Account, Contract, Entitlement, InstalledBaseItem, CustomerCase, Survey
 ├─ HR:    HRCase, LifeEvent, EmployeeDocument
 └─ Field: WorkOrder, Appointment, Technician, PartUsage
```

### Work items: "my work" and queues (T17)

`TaskIndex` is not a copied table. A table that holds work items declares how its own fields map to the shared ones:

```ts
task: { assignedTo: 'assigned_to', group: 'assignment_group', status: 'status', open: ['new', 'in_progress'], priority: 'priority', due: 'resolution_due' }
```

`GET /api/work?view=mine|unassigned|group:<id>` (with `offset`, `limit` and `order=asc|desc`) builds one `UNION ALL` over those tables. Each part carries that table's own read filter, the same SQL filter as `GET /api/t/:table`, so the list only ever holds open records the user may open. The list is sorted by deadline, and items without one come last. A shared field the user may not filter on is left out: a table whose view fields are hidden from the user drops out of the list, and a hidden deadline does not count for sorting. Each item has `table`, `id`, `display`, `assignedTo`, `group`, `status`, `priority` and `due`, plus `record`, the record as `GET /api/t/:table/:id` presents it. The fields get an index automatically. The web workspace shows the list under "My work", with a tab per group of the user. Cases are the first such table; incidents and work orders will follow the same declaration.

The **service model** follows the layering of ServiceNow's CSDM (business services and offerings, applications, technical services, resources), as Servry's own open specification that other tools can use too: see [11 – Service model and CMDB](11-service-model.md).

## Integration: Connect and Bridge

- **Cloud native first.** Where Servry integrates, it supports the CNCF way by default: CloudEvents for events (to Knative, Argo Events, Dapr or Kafka through Strimzi), Prometheus and OpenTelemetry (OTLP) for metrics, traces and logs, Helm for deployment, later CloudNativePG and OIDC (Keycloak/Dex). Servry itself does not need to become a CNCF project. See [08 – Cloud-native integrations](08-cloud-native-integrations.md).
- **Connect** is the integration layer: connectors with a fixed contract (authentication, mapping, error handling, logging), plus a library of ready-made integrations. The Activepieces core (MIT) is being evaluated as a foundation. n8n is unsuitable as a built-in engine because of its licence.
- **Bridge** is the counterpart of the MID Server: a light agent in the organisation's network. It only makes outgoing connections and does discovery (osquery, SNMP, cloud APIs) and integrations with on-premises systems.
- **Event intake:** webhooks for Prometheus Alertmanager and Zabbix, plus OpenTelemetry. Deduplication and correlation happen in Servry Events.
- **Identification and reconciliation:** every import (discovery, NetBox, Intune, ERP) runs through one engine that decides which CI it is and which source leads, like ServiceNow's Identification & Reconciliation Engine.

## AI layer and governance

- **AI gateway** with an OpenAI-compatible interface: Mistral (EU), Azure OpenAI (EU region), Anthropic, and locally through vLLM or Ollama. Selectable per instance.
- **RAG** over knowledge, resolved work items and the CMDB.
- **Agents** get explicit permissions (like a user), are listed in the agent register and can be switched off per action. Automatic execution only happens with approval and a way to roll back.
- **MCP server:** external agents (including those of the organisations using Servry) work through the same permissions and the same audit. This is the open answer to ServiceNow's Action Fabric and AI Control Tower.
- **Evaluation:** every accepted, edited or rejected suggestion becomes a data point; per instance it is visible how well the AI works. That also supports the transparency requirements of the EU AI Act.
- **Privacy:** personal data can optionally be masked for external providers. No training on an organisation's data without consent.

## Configuration as code and upgrades

- All configuration (custom fields, forms, permissions, flows, SLA policies, catalogue items) can be exported as JSON to a git repository per installation.
- **Way of working:** change in the test environment → export → pull request → review → CI applies it to acceptance and production.
- Upgrades first run automatically on a copy, with a report of conflicts. That way there are no surprises afterwards.

### Exporting and importing configuration (T15)

A table that holds configuration rather than operational data marks itself with `config: true` in its definition.
Today these are **SLA policies** (`sla_policy`), **groups** (`group`), **CRM connectors** (`crm_connector`) and **alert sources** (`alert_source`).
Fields, forms and rules follow as they become data.

```bash
node apps/server/src/cli.ts config export config/                 # one JSON file per table
node apps/server/src/cli.ts config import config/ --dry-run       # what would change
node apps/server/src/cli.ts config import config/                 # apply it, in one transaction
node apps/server/src/cli.ts config import config/ --prune         # also remove records that are not in the files
```

- **Export.** `config/<table>.json` holds every record with its `id` and its fields. Records are sorted by `id` and
  keys alphabetically, so a diff in git shows only real changes. Fields managed by the system (timestamps,
  `created_by`, a connector's last sync) and **secret fields** (such as a connector's push token hash) are never
  exported. Secrets stay in environment variables or Secrets, and a CRM connector names its token variable in
  `secret_env`.
- **Import.** The import first shows a plan: `+` added, `~` changed (with the fields), `-` removed, and how many
  are unchanged. Without `--dry-run`, it applies the whole plan in one transaction through `RecordService`. Every
  change is therefore on the timeline of the record and is sent as a CloudEvent, as for a change in the web
  interface.
- **What stays.** A record is matched on its `id`. A field that a file leaves out stays as it is. A record that
  is not in the files stays too, unless you pass `--prune`. A table without a file is left alone.
- **Between installations.** A reference to a record that is not configuration, such as a group's manager (a
  user), is kept when that record exists in the target, and left empty with a warning when it does not.
- **Checks.** The import refuses files with unknown or non-configuration tables, unknown, system or secret
  fields, records without an `id`, or the same `id` twice. Nothing is changed then.

The import runs as the system, like `create-admin`: whoever can run the command on the server already manages the
installation. To apply configuration from outside, use the REST API with a token, under the same permissions as
anyone else.

## Hosting and deployment

| Variant | For whom | How |
|---|---|---|
| **Self-hosted (small)** | Schools, small organisations, MSPs | Docker Compose |
| **Self-hosted (large)** | Larger organisations | Helm chart for Kubernetes (built: [`deploy/helm/servry`](../deploy/helm/servry)); simple with PostgreSQL (CloudNativePG) or with an own database through a connector |
| **Servry Cloud** | Anyone who does not want to host it themselves | One instance per organisation on a European cloud provider (choice in phase 0/1: for example Scaleway, OVHcloud or Hetzner); data only in the EU |

## Security and compliance

- Target level **OWASP ASVS level 2**; a yearly penetration test per app from v1.0.
- **Supply chain:** an SBOM per release, signed images, automatic dependency scanning.
- **ISO 27001** for Servry Cloud; a **BIO** mapping for Dutch government organisations.
- GDPR: a data processing agreement template, retention periods per object type, export and deletion per person.
- The audit log is append-only; export to a SIEM.

## Open technical choices

| Choice | Options | For now |
|---|---|---|
| Platform | Frappe · own core (TypeScript + PostgreSQL) | **Own core** (decided, built) |
| Database | PostgreSQL only · several databases through connectors | **Both** (decided): simple with bundled PostgreSQL, or through `servry setup` a connector for the PostgreSQL or MySQL family. SQLite only for trying and for tests. NoSQL only as a supplement through the events ([decision 11](06-risks-and-decisions.md#11-nosql--decided-only-as-a-supplement)). See [09](09-target-architecture-and-releases.md#database-simple-or-with-a-connector) |
| Events | Own webhooks · CloudEvents through a broker | **CloudEvents with a transactional outbox** to one broker (decided, built) |
| Observability | Prometheus only · OpenTelemetry SDK (npm) · own OTel implementation | **Prometheus `/metrics` plus OpenTelemetry over OTLP/HTTP** with the standard `OTEL_*` variables, without npm dependencies (built). gRPC and database spans later |
| Workflow engine | Frappe Workflow + own extension · SpiffWorkflow (BPMN, LGPL) · Flowable (Apache 2.0) | Frappe Workflow in v1; evaluate BPMN for Studio |
| Integration foundation | Activepieces core (MIT) · own connector framework | Evaluate in the Studio & Connect project |
| Analytical layer | Frappe Insights · Apache Superset · ClickHouse/DuckDB | Insights in v1; analytical storage later |
| Cloud provider | Scaleway · OVHcloud · Hetzner · other | Choose in phase 0/1 |

## Sources

1. [Frappe – License and trademark](https://docs.frappe.io/legal/others/license-and-trademark)
2. [Frappe Framework – Basics (MariaDB by default, PostgreSQL in beta)](https://docs.frappe.io/framework/basics) and [Frappe Forum – Postgres support](https://discuss.frappe.io/t/postgres-support/162440)
