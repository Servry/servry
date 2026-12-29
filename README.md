# Servry

*service you own*

> **Open-source service management that anyone can run, change and share.**

Servry helps teams handle what the people they serve ask of them: customer cases, response and resolution
deadlines, and who may see what. It runs on infrastructure you control, stores everything in an ordinary SQL
database, and connects to other tools only through open standards. Every module is free under the
AGPL-3.0-or-later; there is no closed enterprise edition.

**Status:** release candidate. [`1.0.0-rc.1`](https://github.com/Servry/servry/releases) is out: every feature planned
for 1.0 is in, and only fixes follow until 1.0. Not recommended for production use until 1.0.
**Try it** with the [quickstart](docs/quickstart.md) or the [installation guide](docs/guide/1-install.md), and
share what you find in an [issue](https://github.com/Servry/servry/issues/new/choose).

## See it in action

[![A 78-second animated introduction to Servry: open standards at every edge, AI agents under the same permissions, modules and an end-to-end test on every change](docs/media/servry-product-animation-poster.jpg)](docs/media/servry-product-animation.mp4)

**[▶ Watch the 78-second introduction (with voice-over)](docs/media/servry-product-animation.mp4)**: what Servry
does and what sets it apart: one permission model that explains itself, AI agents from any vendor through MCP,
open standards such as CloudEvents, OIDC, SCIM and TM Forum Open APIs, automation from Temporal, Flowable,
Operaton or n8n, modules you choose, and an [end-to-end test](docs/proving-it-works.md) on every change. Voice:
Kokoro TTS (Apache-2.0); the music was generated for the video.

[![A 2½-minute tour of Servry: an agent logs a case, the SLA starts, a customer sees only what they may see, and the permission rules explain why](docs/media/servry-demo-preview.gif)](docs/media/servry-demo.mp4)

**[▶ Watch the full product tour (2½ min, no sound, English captions)](docs/media/servry-demo.mp4)**: an agent
logs a case, the SLA clocks start from the customer's contract, a reply goes to the customer and an internal
note stays with staff, the customer sees only their own organisation's cases, and Servry explains which
permission rules gave access. All data in the video is fictional demo data from `npm run demo`.

## The problems Servry solves

| The problem | What Servry does about it |
|---|---|
| **Your service desk lives on someone else's platform.** Closed products price per seat, keep your data in their cloud and your processes in their scripting language. | Self-hosted and open source. Your data stays in your own SQLite, PostgreSQL or MySQL database, and every module and connector is free to use, change and share. |
| **Nobody can say why someone sees a record.** Permissions spread over per-record scripts are hard to review or audit. | Permission rules are stored as data. One rule is both the SQL filter and the record check, and Servry explains for each record why a person may or may not see it. See the [access-control model](docs/07-access-control-model.md). |
| **Integrations lock you in.** Vendor SDKs and product-specific connectors make every link hard to replace. | A REST API with tokens and the same permissions as any user, record changes sent as CloudEvents when an event sink is configured, OpenTelemetry and Prometheus for operations, and TM Forum Open APIs at the edge. Workflow tools such as Temporal, Flowable, Operaton or n8n can drive Servry from outside. |
| **AI agents become another closed silo.** Agent platforms tie you to one vendor's agents, models and control tower. | Agents from any vendor connect through the [MCP server](docs/mcp.md) and other open standards, sign in as their own user under the same permissions, and every change they make is in the timeline. See [Servry in an AI-native organisation](docs/09-target-architecture-and-releases.md#servry-in-an-ai-native-organisation). |
| **SLAs drift away from what was agreed.** Contract terms sit in the CRM while deadlines are tracked by hand in the ticket tool. | SLAs come from the customer's contract, in business hours with time zones, holidays and pausing while waiting for the customer. A CRM connector turns the CRM's SLA level into a contract, so Servry calculates the deadlines. |
| **Running it is a project of its own.** Large platforms need many services and a long list of dependencies. | Node.js 24 and nothing else: no npm dependencies, no build step. Start with SQLite on a laptop; PostgreSQL and MySQL work today. A container image and a Helm chart run Servry on Kubernetes, with PostgreSQL run by the chart or your own database, and several replicas. |

## Who it is for

- **Support and service desk teams** that handle cases from customers or colleagues and want SLAs and
  permissions they can trust and explain.
- **Organisations that want to own their service tooling**, for example public bodies, schools, non-profits and
  companies that need their data on their own infrastructure.
- **Telecom operators and others in the TM Forum ecosystem** that work with Open APIs and the ODA Canvas.
- **AI-native organisations** that let AI agents from any vendor do part of the service work, and want those
  agents under the same permissions, audit trail and open standards as their staff.
- **Developers and integrators** who automate service processes and want stable, open interfaces instead of a
  vendor SDK.

## How it fits together

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/servry-architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/servry-architecture-light.svg">
  <img alt="Servry architecture: customers, support agents and administrators use Servry. Case Management, CRM connectors and TM Forum Open APIs run on Servry Core (data model, access control, SLA engine, records with an audit timeline, REST API and a CloudEvents outbox), stored in SQLite, PostgreSQL or MySQL. Servry connects to workflow tools, event brokers, observability and external CRMs through open standards." src="docs/images/servry-architecture-light.svg" width="100%">
</picture>

- **A platform first, then apps.** Every module shares the same data model, permissions, timeline, SLA engine
  and events from [Servry Core](projects/core.md). A new module follows the same pattern and can be built and
  tested on its own.
- **Open standards at every integration point.** CloudEvents, OpenTelemetry, Prometheus, TM Forum Open APIs,
  OpenID Connect sign-in, SCIM provisioning and Helm today. No proprietary
  protocols or vendor SDKs. See [cloud-native integrations](docs/08-cloud-native-integrations.md).
- **What works today and what is next.** Servry Core, Case Management, CRM connectors and the first TM Forum
  Open APIs work on SQLite, PostgreSQL and MySQL, with sign-in through OpenID Connect, email in and out,
  notifications, a knowledge base and a requester portal. What is still missing is listed under
  [Not built yet](#not-built-yet); the [roadmap](docs/09-target-architecture-and-releases.md) shows what Servry 1.0, 2.0 and 3.0 will contain.

People who know platforms such as ServiceNow will recognise the scope: one shared platform with service desk,
customer service and IT service management on top. Servry is not a copy of any product. It takes its own
approach where that is simpler or more open, for example configuration as code instead of update sets, and an
explainable permission model instead of per-record ACL scripts.

## Run Servry

You need Git and Node.js 24 or later.

```bash
git clone https://github.com/Servry/servry.git
cd servry
npm ci          # links the local workspace packages; there are no dependencies to download
npm run demo    # starts http://127.0.0.1:4310 with fictional data in memory
npm test        # runs the project tests
```

In the demo, pick a user in the top-right corner (an agent or a customer) to see how permissions work. That
user switcher only exists in development mode and is not authentication; keep the demo local.

`npm run dev` keeps data in `data/servry.db` and restarts on changes. Outside development mode, people sign in
through an OpenID Connect provider such as Keycloak, Dex or Entra ID, or with an API token issued by an
administrator; see [sign-in](docs/sign-in.md). Create the first administrator with:

```bash
node apps/server/src/cli.ts create-admin --name "Admin" --email admin@example.org
```

To install for real, follow [the guide](docs/guide/README.md): install, configure, sign-in, integrate, operate and
upgrade, step by step with a check after each. It uses [`compose.yaml`](compose.yaml) with PostgreSQL on one host or
the Helm chart in Kubernetes; the reference is in [installation](docs/installation.md). For a database you already run, `node apps/server/src/setup.ts`
checks it and writes the Helm values or Compose `.env`. Choose the database yourself with `SERVRY_DB_URL`: `sqlite:path`, `postgres://user@host:5432/db?sslmode=verify-full` or
`mysql://user@host:3306/db?ssl-mode=verify-identity`. Supply the password through `SERVRY_DB_PASSWORD_FILE` or
`SERVRY_DB_PASSWORD`, never in the URL.

**Cloud native:** a management port (9464 by default) with `/healthz`, `/readyz` and Prometheus `/metrics`;
record changes as CloudEvents, when configured, to a broker (Knative, Argo Events, Dapr) or to Kafka through the Strimzi Kafka
Bridge with `SERVRY_EVENTS_SINK`; OpenTelemetry traces, metrics and logs over OTLP/HTTP with the standard
`OTEL_*` variables, and JSON log lines with `trace_id`. A [`Containerfile`](Containerfile) and a Helm chart in
[`deploy/helm/servry`](deploy/helm/servry) are included. Every push to `main` publishes an `edge` image to
`ghcr.io/servry/servry`; versioned releases follow [docs/releasing.md](docs/releasing.md).

## Modules

Servry is a set of modules on one engine. Pick the modules for your problem and switch on only those; the
others are not loaded. Each module has a setup guide.

| Your problem | Module | Needs | Setup guide |
|---|---|---|---|
| Know who your customers are: organisations with their hierarchy, contacts, consumers and contracts, where everyone sees only what they may | `customer-data` | core | [Customer data](packages/customer-data/README.md) |
| Handle customer questions and complaints, with SLAs per contract and a customer portal where everyone sees only what they may | `case-management` | customer-data (comes along) | [Case Management](packages/case-management/README.md) |
| Drive the service desk from a workflow or automation tool (Temporal, Flowable, Operaton, n8n) or a script | `core`: REST API and CloudEvents | — | [Core](packages/core/README.md#drive-it-from-a-workflow-or-automation-tool) |
| Keep accounts, contacts and SLA levels in sync with your CRM | `crm-connectors` | customer-data | [CRM connectors](packages/crm-connectors/README.md) |
| Let OSS/BSS and telecom systems open and follow tickets through TM Forum Open APIs | `tmf-api` | case-management | [TM Forum Open APIs](packages/tmf-api/README.md) |
| Write answers down once: internal procedures for staff, published articles for requesters, linked to cases | `knowledge` | case-management | [Knowledge base](packages/knowledge/README.md) |
| Turn alarms from Prometheus Alertmanager and Zabbix into cases, without duplicates | `alerts` | case-management | [Alerts](packages/alerts/README.md) |
| Let AI agents work on cases under the same permissions | `core`: MCP server | — | [Connecting an AI agent](docs/mcp.md) |
| Let customers open and answer cases by email, and email them replies and resolutions | `email` | case-management | [Email](docs/email.md) |
| Tell people when a case needs them: in the web interface and, for staff who want it, by email | `core` with `case-management` | — | [Notifications](docs/notifications.md) |
| See what each customer has and whether it works; from an alarm to the affected customers | planned for 2.0 | | [Telecom architecture](docs/12-telecom-architecture.md#assurance) |
| Incidents, problems and changes (ITSM) | planned for 3.0 | | [Releases](docs/09-target-architecture-and-releases.md#releases) |

Choose modules with `SERVRY_MODULES` (core is always on; without it, every module loads). The `modules`
command shows what each module solves, what it needs and whether it is on:

```sh
SERVRY_MODULES=case-management,tmf-api npm start
node apps/server/src/main.ts modules
```

In Helm, set `servry.modules`, for example `--set 'servry.modules={case-management,tmf-api}'`. Switching a module
off keeps its data. `case-management` brings `customer-data` along, so a selection from before the two were split
keeps working. To leave the code of other modules out of the container image altogether, build it with a
selection: `docker build -f Containerfile --build-arg SERVRY_MODULES=case-management,tmf-api -t servry-slim .` How the modules are cut and why: [10 – Modules and packaging](docs/10-modules-and-packaging.md).

| Package | What it does |
|---|---|
| [`packages/core`](packages/core) | Data model as metadata, storage on SQLite, PostgreSQL and MySQL with migrations, the **access-control model**, SLA engine (business hours, time zones, holidays, pausing), records with an audit timeline, REST API, an MCP server for AI agents, CloudEvents outbox, Prometheus metrics and OpenTelemetry |
| [`packages/customer-data`](packages/customer-data) | Accounts with a hierarchy, contacts, consumers and contracts, and which customer may see what; works without cases |
| [`packages/case-management`](packages/case-management) | Cases, replies and internal notes, SLA per contract, customer portal permissions |
| [`packages/crm-connectors`](packages/crm-connectors) | Connections to external CRMs through any JSON/REST API or a webhook. The SLA level from the CRM becomes a contract, so Servry calculates the deadlines |
| [`packages/email`](packages/email) | Email in and out: incoming mail from a relay opens cases or adds replies, linked by Message-ID or case number; replies and resolutions go out through SMTP with templates |
| [`packages/alerts`](packages/alerts) | Webhooks for Prometheus Alertmanager and Zabbix that open cases, add notes for updates and repeats, and resolve cases on recovery |
| [`packages/knowledge`](packages/knowledge) | Knowledge articles in Markdown for staff and requesters, with search, versions and links to cases; a safe Markdown renderer for the web interface |
| [`packages/tmf-api`](packages/tmf-api) | TM Forum Open APIs as a translation layer over Servry records, under the same permissions as the REST API: TMF621 Trouble Ticket v5, TMF632 Party v5, TMF629 Customer v5, TMF651 Agreement v4, TMF669 Party Role v5 and TMF672 User Roles and Permissions v5 (read-only) |
| [`apps/server`](apps/server) | Assembles the platform from the modules and starts the server, the management port and event delivery; `create-admin` command |
| [`apps/web`](apps/web) | Web interface in plain JavaScript without a framework: generic lists and forms, timeline and permission explanations; modules add their own pages, such as the cases, conversation and SLA views of Case Management |
| [`deploy/helm/servry`](deploy/helm/servry) | Helm chart with probes, a hardened pod, ServiceMonitor and alerts, events to Knative or Strimzi, OpenTelemetry to a Collector |

A module provides tables, permission rules, hooks for business logic, derived user attributes, API routes,
background services, metrics, sample data and its own pages in the web workspace. See [`packages/case-management/src/index.ts`](packages/case-management/src/index.ts)
for the pattern.

### What Case Management does today

- Cases with automatic numbering, priority, category, channel, group and assignee.
- **SLA per contract:** the contract of the account, or of a parent account that covers its children, sets the
  SLA policy; without a contract the default policy applies. Response and resolution deadlines run in business
  hours. "Waiting for customer" pauses the resolution SLA, and a customer reply resumes it.
- Replies that the customer sees and internal notes that they don't. The first agent reply counts as the first
  response.
- Business rules: a resolution is required to resolve a case, the assignee must be a member of the group,
  customers can only close or reopen a resolved case, and closed cases are locked except for case managers.
- Permissions per role: agents see everything except confidential cases of other groups; customers see only
  their own cases without internal fields; customer administrators see all cases of their account and its
  child accounts and manage their own contacts.

### Not built yet

Reporting, translations of the user interface into other languages, and an admin UI for permission rules. Most of these are planned for Servry 1.0 in [the backlog](tasks/README.md).

## Contributing

Everyone is welcome, people and AI agents alike. Start with [CONTRIBUTING.md](CONTRIBUTING.md). The working
agreements and hard requirements are in [AGENTS.md](AGENTS.md); the planned work is in [`tasks/`](tasks/README.md).
Every pull request is reviewed before it is merged. Please follow the [code of conduct](CODE_OF_CONDUCT.md).

Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## Design documents

| Document | Contents |
|---|---|
| [Quickstart](docs/quickstart.md) | Run the demo and follow one case from both sides |
| [Demo data](docs/demo-data.md) | Load fictional scenarios (telecom consumers, telecom business customers, managed IT) into an installation |
| [Guide](docs/guide/README.md) | Install, configure, sign-in, integrate, operate and upgrade Servry in production, step by step |
| [01 – Feasibility](docs/01-feasibility.md) | Shared core, existing systems, migration and maintenance |
| [02 – Product and feature map](docs/02-product-and-feature-map.md) | Vision, design rules, audiences and the feature map per module |
| [03 – Architecture](docs/03-architecture.md) | Principles, platform choice, task base, data model, integration, AI, hosting |
| [04 – Modules and roadmap](docs/04-subprojects-and-roadmap.md) | Dependencies, deliveries and contributions per module |
| [05 – Use and maintenance](docs/05-business-model.md) | Licence, self-hosting, contributing and support |
| [06 – Risks and decisions](docs/06-risks-and-decisions.md) | Risks, decisions made and open, decision log |
| [07 – Access-control model](docs/07-access-control-model.md) | Rules as data, how a decision is made, the explanation API |
| [08 – Cloud-native integrations](docs/08-cloud-native-integrations.md) | Events (CloudEvents, Strimzi, Knative), metrics, OpenTelemetry, Kubernetes |
| [09 – Target architecture and releases](docs/09-target-architecture-and-releases.md) | Target architecture, TM Forum at the edge, Servry 1.0, 2.0 and 3.0 |
| [10 – Modules and packaging](docs/10-modules-and-packaging.md) | Building blocks, the module contract, problem → module map, choosing modules, repository layout |
| [11 – Service model and CMDB](docs/11-service-model.md) | Open specification of the service model: layers, CI classes, relation types, identification, mapping to TMF638/639 and CSDM |
| [12 – Telecom architecture](docs/12-telecom-architecture.md) | Building blocks for a telecom provider, existing open source per block, assurance and recovery, phases |
| [Installing on the ODA Canvas](docs/oda-canvas.md) | Servry as an ODA Component: the chart's `Component` resource, values and licence |
| [Installation](docs/installation.md) | Compose with PostgreSQL, Helm with PostgreSQL in the chart or an existing database |
| [Email](docs/email.md) | Cases by email: linking replies, templates, SMTP settings and setting up a relay such as Postfix |
| [Attachments](docs/attachments.md) | Files on cases and other records: permissions, API, storage on disk or in S3-compatible object storage |
| [Operations](docs/operations.md) | Backup and restore for every installation, and events after a restore |
| [Sign-in](docs/sign-in.md) | OpenID Connect (Keycloak, Dex, Entra ID), API tokens and access tokens on the API |
| [Connecting an AI agent (MCP)](docs/mcp.md) | The MCP server at `/mcp`: tools, sign-in with a token, the same permissions as the user |
| [User provisioning with SCIM](docs/scim.md) | SCIM 2.0 for users and groups from Entra ID, Keycloak and other providers |
| [Database migrations](docs/migrations.md) | How migrations and upgrades work |
| [Releasing](docs/releasing.md) | Versioning, changelog and signed release artifacts |
| [Issue intake](docs/issue-intake.md) | How an issue moves forward |
| [How we prove it works](docs/proving-it-works.md) | The end-to-end journey in CI, from a customer's report to resolution through REST, TMF621, MCP and CloudEvents, and what checks each promise |

## Licence

Servry is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). See [NOTICE](NOTICE).
