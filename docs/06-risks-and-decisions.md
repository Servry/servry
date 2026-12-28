# 06 – Risks and open decisions

## Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| 1 | **Too much at once:** the breadth fragments team and money | High | High | Modules with their own go/no-go; a project starts only with validation and funding; at most 2 new projects at a time in years 1–2 |
| 2 | **ServiceNow is a moving target** (Otto, Action Fabric, RaptorDB, ...) | High | Medium | Focus on the functions people actually use (80/20, measured in interviews), not on every SKU; open standards (MCP) instead of copying |
| 3 | **Dependence on Frappe Technologies** (direction, PostgreSQL support, interface) | Medium | High | Spike with hard criteria; the MIT licence makes forking possible; contribute upstream actively; fork scenario worked out; our own core as a fallback |
| 4 | **A shared task base turns out to be hard** on the chosen platform | Medium | High | Hard spike criterion; TaskIndex design (see [architecture](03-architecture.md#modular-structure)) |
| 5 | **Organisations avoid risk** when they adopt new software; long procurement processes and tenders | High | High | Start with design partners and MSPs; CSM focuses on the private sector; references per project |
| 6 | **Funding at scale** (order of €10–15 million over 5 years) | High | High | Fund per project (seed + first customers + consortia); let the pace follow; let partners lead projects |
| 7 | **Quality and licences of integrated components** change | Medium | Medium | Licence check in phase 0 and per release; OSI only; integrate through fixed contracts so a component can be replaced |
| 8 | **Free open-source competitors per domain** (GLPI, Zammad, Chatwoot, ...) | Medium | Medium | Stand out with one platform (everything connected), interface, AI, Dutch compliance and migration; integrate or collaborate where possible |
| 9 | **AI quality and cost** | Medium | Medium | Always a person who confirms; evaluation per instance; small and local models; cost limits |
| 10 | **Compliance load** (ISO 27001, BIO, GDPR, EU AI Act, DORA for financial organisations) | High | Medium | Plan early; compliance content as open OSCAL; certification for Servry Cloud |
| 11 | **Distrust of the licence** (after HashiCorp, Elastic, Redis) | Low | High | AGPLv3, DCO, trademark held by the foundation, no enterprise edition |
| 12 | **Cbw or DORA templates are legally wrong** | Low | High | Have them reviewed by lawyers or base them on NCSC/regulator material; the organisation using them stays responsible |
| 13 | **Name clash** (Servry resembles Servy, a restaurant app; ServiceNow guards names with "Now") | Medium | Low | No "Now" in names; trademark search at EUIPO, BOIP and USPTO in phase 0; secure domains and accounts |
| 14 | **Dependence on one project owner** | Medium | High | A co-founder or core team early; document everything in the repository |

## Decisions made

| Date | Decision | Notes |
|---|---|---|
| 2026-12-02 | Goal: **the full functionality of ServiceNow as open source** | Decision of the project owner |
| 2026-12-02 | **Split into modules** on a shared core (for example a CSM project) | Decision of the project owner |
| 2026-12-02 | **100% open source, no closed enterprise edition** | Follows from the goal; see [use and maintenance](05-business-model.md) |

## Open decisions for the project owner

### 1. Ambition and role
- **A.** Start-up with external funding (fits the full breadth best)
- **B.** Bootstrapped company (services + hosting fund development; slower)
- **C.** Community or foundation project with partners and public funding

### 2. Time and budget for phase 0
How many hours per week and how much own budget are available for the next three months?

### 3. First app project — *decided: B (Case Management)*
- **A.** ITSM (flagship, Cbw tailwind, public sector and mid-market)
- **B.** CSM / Case Management (private B2B, faster adoption) ← *chosen by the project owner*
- **C.** Both from the start (needs more budget in year 1)

### 4. Platform — *decided: B (own core)*
- **A.** Frappe Framework, after a successful spike
- **B.** Own core in TypeScript ← *chosen: permissions are the central feature and the foundation turned out to be quick to build (see [03 – Architecture](03-architecture.md#platform-choice-frappe-or-own-core))*

### 5. Licence
- **A.** AGPLv3 for all apps ← *proposal*
- **B.** Apache 2.0 (maximum adoption, less protection against closed SaaS variants)

### 6. Governance
- **A.** Foundation (trademark, licence guarantee) + private company (commercial) ← *proposal*
- **B.** Only a private company, with a foundation later
- **C.** Join an existing foundation (for example Linux Foundation Europe or the Eclipse Foundation)

### 7. Name — *decided: Servry*
**Servry** — *service you own*. Derived from the English *servery*: the counter where you are helped (the working title was the Dutch "Balie", counter). Pronounceable internationally, short, and as a made-up word strong as a trademark.

- **The pun is in the slogan, not in the name.** *NOW → OWN*: the same letters as in ServiceNow, but yours (open source, your own data, no lock-in). In the slogan, "own" is simply descriptive and carries no trademark risk.
- **Modules:** Servry Core, Servry CSM (first module: Case Management), Servry ITSM, Servry Connect (integrations), later Servry Field, Servry HR, and so on.
- **Technical:** packages `@servry/*`, environment variables `SERVRY_*`, Helm chart `servry`, CloudEvents types `io.servry.*`.

Rejected:

| Name | Why not |
|---|---|
| NowService, ServiceOwn, ServiceLater | ServiceNow holds "SERVICENOW", "SERVICE NOW" and "NOW" as trademarks and objects to names containing "Now" (for example PlatformNow, SmartBen Now). A reversal or anagram in the same market carries a high risk of confusion. |
| LibreService | Too close to Libredesk, an existing open-source help desk with SLAs |
| ServiceCommons | Descriptive and therefore hard to protect as a trademark |
| Pursera | Name taken on GitHub |
| Existing words (Purser, Bosun, Steward, Halyard, ...) | Already in use everywhere (GitHub, npm, domains) |

Checked on 2 December 2026: the GitHub name `servry`, the npm package `servry`, `servry.org` and `servry.io` were available; no software named Servry was found. **Still to do in phase 0:** a trademark search at EUIPO, BOIP (Benelux) and USPTO in classes 9 and 42 by a trademark attorney, then secure domains, the GitHub organisation and the npm scope, and register the trademark.

### 8. Integrations — *decided: cloud native first*
Servry itself does not need to become a CNCF project. Where Servry integrates with something (streaming, database, monitoring, sign-in), it supports the cloud-native way by default: open standards and CNCF projects such as CloudEvents, Strimzi, Knative, Prometheus, Helm, CloudNativePG, Keycloak/Dex and OpenTelemetry. Where no CNCF project exists (for example CRMs), Servry integrates through the common open standard. See [08 – Cloud-native integrations](08-cloud-native-integrations.md).

Observability falls under this too: next to Prometheus `/metrics`, Servry supports OpenTelemetry by default. Traces, metrics and logs go over OTLP/HTTP with the `OTEL_*` variables from the specification, and CloudEvents carry a `traceparent`. That way it works directly with an OpenTelemetry Collector and the Operator.

### 9. TM Forum — *decided: at the edge*
Servry does not become fully TM Forum-based, but it does work in a way telecom organisations recognise:

- **TM Forum Open APIs (Apache 2.0) as the API edge.** Every TMF resource is a translation of a Servry table and goes through the same access-control model. First TMF621 Trouble Ticket on cases, with TMF632/629 (Party, Customer), TMF651 (Agreement) and TMF688 (notifications).
- **Own core and data model.** SID and eTOM are not built in; the documentation gets a map to them.
- **ODA Component.** Servry can be installed as an ODA Component on the ODA Canvas; the regular Helm chart stays the default.
- **Certification later**, when users ask for it (requires TM Forum membership).

Rejected: *fully TM Forum* (SID as the internal model; too big, makes the core slow and hard to understand outside telecom) and *no TM Forum* (then Servry fits less easily into telecom landscapes). See [09 – Target architecture and releases](09-target-architecture-and-releases.md).

### 10. Database — *decided: simple and with a connector*
- **Simple:** Servry ships its own PostgreSQL (a Compose container, or CloudNativePG in Kubernetes). No database choices needed.
- **With a connector:** a short setup (`servry setup`) lets you choose an existing database from a supported family: PostgreSQL (also YugabyteDB) or MySQL (also MariaDB, Vitess, TiDB).
- **SQL databases only**, because the access-control model translates rules into SQL filters. A connector is only supported when the full test suite passes against it.
- **Still open:** an own protocol implementation or one driver per connector (`pg`, `mysql2`). See [09](09-target-architecture-and-releases.md#database-simple-or-with-a-connector).

### 11. NoSQL — *decided: only as a supplement*
The SQL database (see [decision 10](#10-database--decided-simple-and-with-a-connector)) is always the **source of truth**. NoSQL stores are welcome as a supplement: they get a copy of the data through the CloudEvents Servry already emits, and they can always be rebuilt from the database.

- **Why not NoSQL by default:** the access-control model translates every rule into an SQL filter (lists, counts and paging are filtered in the database); the data is strongly relational (case → account → contract → SLA, groups, account hierarchy); a change and its event must be stored in one transaction; and the best-known document database (MongoDB) is under the SSPL, which OSI has not approved.
- **What NoSQL usually offers is already in SQL:** a flexible schema through tables as data and JSON columns; horizontal scaling through distributed SQL (Vitess, TiDB, YugabyteDB).
- **Where NoSQL fits:** full-text search (for example OpenSearch), reporting over large volumes (for example ClickHouse), caching (for example Valkey) and further distribution of events (Kafka through Strimzi).
- **Permissions still apply:** whatever comes from a supplementary store (for example a search result) goes through the access-control model again when it is opened.

### 12. Repository layout for modules — *decided: A (one repository, separate packages)*
- **A.** One repository with separate packages; modules selectable at run time, later published per package and built into images per selection ← *chosen by the project owner*
- **B.** A repository per module
- **C.** Core and Case Management in one repository, other modules in their own repositories

See [10 – Modules and packaging](10-modules-and-packaging.md#repository-layout--decided-a).

### 13. Service model — *decided: own open specification with CSDM layers*
- **Chosen:** Servry defines its own service model and publishes it as an open specification: the layering of CSDM (business, design, technical, resource), one table for all configuration items with classes as data, relations with a fixed vocabulary, the customer as a party (account, contact or both), and a mapping to TMF638/639 and to CSDM. The contract is fixed before 1.0; the CMDB is built in 2.0.
- **Rejected:** adopting CSDM itself as the model (a vendor publication, not an open standard, and it has no place for a service instance per consumer); TM Forum SID as the internal model (see [decision 9](#9-tm-forum--decided-at-the-edge)); a table per class (references in Servry point to one table, and every new class would need a schema change).

See [11 – Service model and CMDB](11-service-model.md).

### 14. Order after 1.0 — *decided: assurance first, telecom products before ITSM*
- **Chosen by the project owner:** after Servry 1.0 comes service assurance, then the telecom products (Commerce, Fulfilment and Billing), then ITSM. The first target is a small internet provider that uses another party's fibre network.
- **Why assurance first:** a provider can use it next to its existing sales and billing systems, and it answers the question that matters most: what does a customer have, and does it work?
- **Design that follows from it:** assurance lives in this repository. The telecom products become modules on Servry Core in one separate repository, created when that work starts; they have their own audience and release rhythm, which [decision 12](#12-repository-layout-for-modules--decided-a-one-repository-separate-packages) names as a reason to split. Rating of usage stays outside Core.
- **Recovery in steps:** Servry only runs tested runbooks, first after approval. A scenario may run without approval only after it has proven itself, within fixed limits and with an emergency stop.
- **Still open:** Kill Bill or an own billing engine, after a trial at the start of the billing phase.

See [12 – Telecom architecture](12-telecom-architecture.md).

## Decision log

| Date | Decision | By | Notes |
|---|---|---|---|
| 2026-12-02 | First plan: a scoped service desk for the mid-market | — | Replaced |
| 2026-12-02 | Full ServiceNow breadth, split into modules, 100% open source | Project owner | Current direction |
| 2026-12-02 | Build straight away; Case Management as the first module; everything free and open source, including CRM integrations | Project owner | First version built |
| 2026-12-02 | Own core instead of Frappe, with a modern access-control model (rules as data, SQL filter + record check from one rule) | Project owner + builder | See [07 – Access-control model](07-access-control-model.md) |
| 2026-12-02 | Integrations cloud native first (CNCF where possible); Servry itself not a CNCF project | Project owner | Built: CloudEvents outbox, Strimzi Kafka Bridge, Prometheus metrics, Helm chart. See [08](08-cloud-native-integrations.md) |
| 2026-12-02 | Name: **Servry** — *service you own*; no "Now" in the name because of ServiceNow's trademarks | Project owner | Trademark search in phase 0. See [decision 7](#7-name--decided-servry) |
| 2026-12-03 | Observability by default through OpenTelemetry (OTLP/HTTP, `OTEL_*` variables, W3C Trace Context), next to Prometheus; without npm dependencies | Project owner + builder | Built: traces, metrics and logs over OTLP, `traceparent` in CloudEvents, JSON logs. Not yet: gRPC, baggage. See [08](08-cloud-native-integrations.md#observability-opentelemetry) |
| 2026-12-03 | **TM Forum at the edge**: Open APIs as a translation layer (first TMF621 on cases), own core, ODA Component | Project owner | See [decision 9](#9-tm-forum--decided-at-the-edge) and [09](09-target-architecture-and-releases.md) |
| 2026-12-03 | **Three large releases** instead of many small steps: 1.0 service desk, 2.0 assurance and automation, 3.0 ITSM; milestones as pre-releases. Servry is described as an open-source product that anyone can use freely | Project owner | See [09](09-target-architecture-and-releases.md#releases) |
| 2026-12-03 | **Database simple and with a connector**: bundled PostgreSQL, or through `servry setup` a connector for the PostgreSQL or MySQL family; SQLite only for trying | Project owner | See [decision 10](#10-database--decided-simple-and-with-a-connector) |
| 2026-12-03 | **NoSQL only as a supplement**: the SQL database is the source of truth; search, analytics and cache get a copy through the CloudEvents | Project owner | See [decision 11](#11-nosql--decided-only-as-a-supplement) |
| 2026-12-05 | **Release policy**: SemVer with one version for all packages (lockstep); a release is a tag `vX.Y.Z` on `main` after a release pull request; change files per pull request bundled into `CHANGELOG.md`; signed image and Helm chart on ghcr.io; numbered migrations with a registry and an upgrade test as release gate; security fixes for the previous minor for 3 months and the previous major for 6 months | Project owner | Built in [T28](../tasks/T28-release-pipeline.md) and [T29](../tasks/T29-migration-registry.md). Each release needs the project owner's go-ahead; the reviewer may ship a security-only patch and reports it straight away |
| 2026-12-05 | **Releases without a go-ahead per release**: the reviewer decides when a release ships and reports it straight away; this replaces "each release needs the project owner's go-ahead" in the release policy | Project owner | See [releasing](releasing.md#release-flow). The release button (`release-tag.yml`) still runs every gate before it creates a tag |
| 2026-12-06 | **Modules in one repository, as separate packages**: an installation chooses its modules at run time (`SERVRY_MODULES`); packages are published and images built per module selection later; a module moves to its own repository only when the module contract is stable, it has its own maintainers or it needs its own release rhythm | Project owner | See [decision 12](#12-repository-layout-for-modules--decided-a-one-repository-separate-packages) and [10 – Modules and packaging](10-modules-and-packaging.md) |
| 2026-12-07 | **AI-native positioning**: Servry is the open system of record where people and AI agents from any vendor work side by side, under the same permissions, audit trail and open standards (MCP, A2A, OpenTelemetry, CloudEvents); no mandatory AI provider or model | Project owner | See [Servry in an AI-native organisation](09-target-architecture-and-releases.md#servry-in-an-ai-native-organisation); tasks T30–T34 |
| 2026-12-07 | **Consumers as customers before 1.0**: an account (organisation) becomes optional for contacts and cases, so a consumer can be a customer in their own right; contacts may be created on first contact instead of synchronising every consumer; reference fields get search, including search in the CRM through the connector | Project owner | Tasks [T35](../tasks/T35-consumer-customers.md) and [T36](../tasks/T36-reference-lookup.md); scales to large consumer bases without copying every person from the CRM |
| 2026-12-08 | **Service model as an own open specification with CSDM layers**: one table for all configuration items, services included; classes and relation types as data; customer as a party; mapping to TMF638/639 and CSDM; names fixed before 1.0, CMDB built in 2.0 | Reviewer, on the project owner's instruction to decide | See [decision 13](#13-service-model--decided-own-open-specification-with-csdm-layers), [11](11-service-model.md), tasks [T38](../tasks/T38-service-model-contract.md) and [T39](../tasks/T39-cmdb-core.md) |
| 2026-12-24 | **Telecom before ITSM**: after 1.0, products for telecom providers come before Servry 3.0 (ITSM); the first target is a small internet provider on another party's fibre network | Project owner | See [decision 14](#14-order-after-10--decided-assurance-first-telecom-products-before-itsm) |
| 2026-12-28 | **Assurance first**: service register, service health, impact and recovery come before sales, delivery and billing | Project owner | See [12 – Telecom architecture](12-telecom-architecture.md); tasks T39 to T55 |
