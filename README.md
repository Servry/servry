# Servry

*service you own*

> **Open-source service management that anyone can run, change and share.**
> One platform with one data model and one access-control model, on which modules such as case management,
> IT service management and field service run as apps. Self-hosted, AGPL-3.0-or-later, with no closed
> enterprise edition.

**Status:** early development, heading for the first alpha (`1.0.0-alpha.1`). Servry Core, Case Management,
CRM connectors and the first TM Forum Open APIs work today on SQLite, PostgreSQL and MySQL. It is not ready for
production use yet. The [roadmap](docs/09-target-architecture-and-releases.md) shows what Servry 1.0, 2.0 and
3.0 will contain.

**Try it.** Follow the [quickstart](docs/quickstart.md): start the local demo, create a case as a customer and
look at the same case as a support agent. Share what you find in an
[issue](https://github.com/Servry/servry/issues/new/choose).

---

## What Servry is

- **A platform first, then apps.** Every module shares the same data model, permissions, timeline, SLA engine
  and events from [Servry Core](projects/core.md). A new module follows the same pattern and can be built and
  tested on its own.
- **Access control at the centre.** Permissions are rules stored as data. One rule is both an SQL filter and a
  record check, and Servry can explain for each record why someone may or may not see it. See the
  [access-control model](docs/07-access-control-model.md).
- **Open standards at every integration point.** CloudEvents, OpenTelemetry, Prometheus, TM Forum Open APIs
  and Helm today; sign-in with OIDC and user provisioning with SCIM are planned for 1.0. External workflow
  and automation tools, such as Temporal, Flowable, Operaton or n8n, can drive Servry through its REST API
  and CloudEvents with the same permissions as any user. No proprietary protocols or vendor SDKs. See [cloud-native integrations](docs/08-cloud-native-integrations.md).
- **Fully open source.** Every module and connector is free to use under the AGPL. There are no paid editions
  and no features held back.
- **Few moving parts.** Node.js 24 or later and nothing else: no npm dependencies, no build step. Protocols
  such as PostgreSQL, MySQL and OTLP are implemented in the project.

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

`npm run dev` keeps data in `data/servry.db` and restarts on changes. Outside development mode, users sign in
with an API token issued by an administrator. Create the first administrator with:

```bash
node apps/server/src/cli.ts create-admin --name "Admin" --email admin@example.org
```

Choose the database with `SERVRY_DB_URL`: `sqlite:path`, `postgres://user@host:5432/db?sslmode=verify-full` or
`mysql://user@host:3306/db?ssl-mode=verify-identity`. Supply the password through `SERVRY_DB_PASSWORD_FILE` or
`SERVRY_DB_PASSWORD`, never in the URL.

**Cloud native:** a management port (9464 by default) with `/healthz`, `/readyz` and Prometheus `/metrics`;
every change as a CloudEvent to a broker (Knative, Argo Events, Dapr) or to Kafka through the Strimzi Kafka
Bridge with `SERVRY_EVENTS_SINK`; OpenTelemetry traces, metrics and logs over OTLP/HTTP with the standard
`OTEL_*` variables, and JSON log lines with `trace_id`. A [`Containerfile`](Containerfile) and a Helm chart in
[`deploy/helm/servry`](deploy/helm/servry) are included. Every push to `main` publishes an `edge` image to
`ghcr.io/servry/servry`; versioned releases follow [docs/releasing.md](docs/releasing.md).

## Modules

| Package | What it does |
|---|---|
| [`packages/core`](packages/core) | Data model as metadata, storage on SQLite, PostgreSQL and MySQL with migrations, the **access-control model**, SLA engine (business hours, time zones, holidays, pausing), records with an audit timeline, REST API, CloudEvents outbox, Prometheus metrics and OpenTelemetry |
| [`packages/case-management`](packages/case-management) | Accounts with a hierarchy, contacts, contracts, cases, replies and internal notes, SLA per contract, customer portal permissions |
| [`packages/crm-connectors`](packages/crm-connectors) | Connections to external CRMs through any JSON/REST API or a webhook. The SLA level from the CRM becomes a contract, so Servry calculates the deadlines |
| [`packages/tmf-api`](packages/tmf-api) | TM Forum Open APIs as a translation layer over Servry records, under the same permissions as the REST API: TMF621 Trouble Ticket v5, TMF632 Party v5, TMF629 Customer v5 and TMF651 Agreement v4 |
| [`apps/server`](apps/server) | Assembles the platform from the modules and starts the server, the management port and event delivery; `create-admin` command |
| [`apps/web`](apps/web) | Web interface in plain JavaScript without a framework: cases, conversation, timeline, SLA and permission explanations |
| [`deploy/helm/servry`](deploy/helm/servry) | Helm chart with probes, a hardened pod, ServiceMonitor and alerts, events to Knative or Strimzi, OpenTelemetry to a Collector |

A module provides tables, permission rules, hooks for business logic, derived user attributes, API routes,
metrics and sample data. See [`packages/case-management/src/index.ts`](packages/case-management/src/index.ts)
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

Email in and out, sign-in with OIDC, SCIM, knowledge base, notifications, attachments, reporting, an MCP server
for AI agents, translations of the user interface into other languages, and an admin UI for permission rules. Most of
these are planned for Servry 1.0 in [the backlog](tasks/README.md).

## Contributing

Everyone is welcome, people and AI agents alike. Start with [CONTRIBUTING.md](CONTRIBUTING.md). The working
agreements and hard requirements are in [AGENTS.md](AGENTS.md); the planned work is in [`tasks/`](tasks/README.md).
Every pull request is reviewed before it is merged. Please follow the [code of conduct](CODE_OF_CONDUCT.md).

Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## Design documents

Most design documents are still in Dutch; translations are tracked in
[issue #6](https://github.com/Servry/servry/issues/6).

| Document | Contents |
|---|---|
| [Quickstart](docs/quickstart.md) | Run the demo and follow one case from both sides |
| [01 – Feasibility](docs/01-feasibility.md) | Shared core, existing systems, migration and maintenance |
| [02 – Product and feature map](docs/02-product-and-feature-map.md) | Vision, design rules, audiences and the feature map per module |
| [03 – Architecture](docs/03-architecture.md) | Principles, platform choice, task base, data model, integration, AI, hosting |
| [04 – Modules and roadmap](docs/04-subprojects-and-roadmap.md) | Dependencies, deliveries and contributions per module |
| [05 – Use and maintenance](docs/05-business-model.md) | Licence, self-hosting, contributing and support |
| [06 – Risks and decisions](docs/06-risks-and-decisions.md) | Risks, decisions made and open, decision log |
| [07 – Access-control model](docs/07-access-control-model.md) | Rules as data, how a decision is made, the explanation API |
| [08 – Cloud-native integrations](docs/08-cloud-native-integrations.md) | Events (CloudEvents, Strimzi, Knative), metrics, OpenTelemetry, Kubernetes |
| [09 – Target architecture and releases](docs/09-target-architecture-and-releases.md) | Target architecture, TM Forum at the edge, Servry 1.0, 2.0 and 3.0 |
| [Installing on the ODA Canvas](docs/oda-canvas.md) | Servry as an ODA Component: the chart's `Component` resource, values and licence |
| [Database migrations](docs/migrations.md) | How migrations and upgrades work |
| [Releasing](docs/releasing.md) | Versioning, changelog and signed release artifacts |
| [Issue intake](docs/issue-intake.md) | How an issue moves forward |

## Licence

Servry is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). See [NOTICE](NOTICE).
