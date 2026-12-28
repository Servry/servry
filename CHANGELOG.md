# Changelog

All notable changes to Servry are recorded in this file. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and Servry uses
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). One version covers every package, the
container image and the application version of the Helm chart. See [docs/releasing.md](docs/releasing.md).

## [Unreleased]

Changes that are merged but not released yet are in [`changes/`](changes/), one file per pull request.
`npm run release:prepare` bundles them into a new section below when a release is prepared.

## [1.0.0-rc.1] - 2026-12-28

### Added

- Two people who edit the same record no longer overwrite each other without a warning. The web interface keeps both changes when they are in different fields, and otherwise shows what the other person saved and lets you choose. In the REST API, a single record has an `ETag`, and `PATCH` with `If-Match` answers 412 when the record changed in the meantime; requests without `If-Match` work as before. ([#118](https://github.com/Servry/servry/pull/118))
- Operations guide: a restore exercise that brings back the database together with the attachments, on disk or in S3-compatible storage, and checks the digest and the permissions of a restored file. ([#123](https://github.com/Servry/servry/pull/123))

### Fixed

- Web interface: a half-written reply or long text field is no longer lost when you save another part of the case, open another page or have to sign in again; a case with more than 200 messages shows the newest ones; a slow page no longer replaces the page you opened after it; an expired session leads to the sign-in page; and customers no longer see "TMF event subscriptions" in the menu. ([#113](https://github.com/Servry/servry/pull/113))
- Web interface: rows in lists open with the keyboard and in a new tab, and are announced as links by a screen reader; on a phone every row is a card, so no column falls outside the screen. ([#121](https://github.com/Servry/servry/pull/121))
- The demo SLA policies are called Bronze, Silver and Gold instead of Brons, Zilver and Goud. This applies to new demo data only; an existing installation keeps its names, and record ids such as `sla-goud` stay the same. ([#122](https://github.com/Servry/servry/pull/122))

## [1.0.0-beta.1] - 2026-12-10

### Upgrade notes

- The alerts in the Helm chart's PrometheusRule (`metrics.prometheusRule.enabled`) have English names, in line with the project language: `ServryEventsAchterstand` is now `ServryEventsBacklog`, `ServryEventsOpgegeven` is now `ServryEventsDead` and `ServryServerfouten` is now `ServryServerErrors`. Expressions, labels, annotations and metric names are unchanged. If your Alertmanager routes, inhibitions or silences match on `alertname`, update them to the new names when you upgrade. ([#104](https://github.com/Servry/servry/pull/104))

### Changed

- **Breaking:** The alerts in the Helm chart's PrometheusRule (`metrics.prometheusRule.enabled`) have English names, in line with the project language: `ServryEventsAchterstand` is now `ServryEventsBacklog`, `ServryEventsOpgegeven` is now `ServryEventsDead` and `ServryServerfouten` is now `ServryServerErrors`. Expressions, labels, annotations and metric names are unchanged. If your Alertmanager routes, inhibitions or silences match on `alertname`, update them to the new names when you upgrade. ([#104](https://github.com/Servry/servry/pull/104))
- OIDC sign-in: the log now says why a sign-in was refused in every case, including a deactivated user (with its Servry id in `servry.user`), and carries `servry.oidc.subject_ref`, the first 12 hex characters of the SHA-256 of the subject, so an operator can match a refusal to a subject without the subject (often an e-mail address) being logged. docs/sign-in.md lists the messages and what to do. ([#105](https://github.com/Servry/servry/pull/105))

### Fixed

- SQLite: a transaction now takes the write lock at its start (`BEGIN IMMEDIATE`) and waits for it up to the busy timeout. Before, a second process writing to the same database file, such as `cli.ts create-admin` right after the server started, could fail at once with "database is locked". PostgreSQL and MySQL are unchanged. ([#103](https://github.com/Servry/servry/pull/103))

## [1.0.0-alpha.12] - 2026-12-10

### Added

- AI agents as their own kind of user (T30): a user has `actor_type` `person` (the default; existing users are set to it by core migration 0001) or `agent`. Changes by an agent's user are marked `actor_type: agent` in the record timeline, shown as "AI agent" in the web interface, and record CloudEvents carry `actor_type` (`person` or `agent`) next to `actor` as a backwards-compatible addition. It grants or removes no permissions. ([#100](https://github.com/Servry/servry/pull/100))
- Service model contract (T38): the open service model of docs/11 is published in machine-readable form under `spec/service-model/v1/` (classes, relation types, identifier schemes and JSON Schemas for a configuration item and a relation). The schema registry now reserves the table names `configuration_item`, `ci_class`, `ci_relation`, `ci_relation_type`, `ci_identifier` and `ci_data_source` for the CMDB module and `location` for core; another module that defines one fails at start-up with a clear message. No tables are added. ([#101](https://github.com/Servry/servry/pull/101))

## [1.0.0-alpha.11] - 2026-12-08

### Added

- Consumers as customers (T35): the account is now optional on contacts, cases and contracts, so a consumer can be a customer without an organisation. A case needs an account, a contact, or both. A consumer sees only their own cases, contact and personal contracts. Their first case in the portal creates their contact from their user record, and a mail inbox set to `new_contacts` turns an unknown sender into a contact. A contract can name a contact instead of an account; a personal contract comes before the account's when the SLA is chosen. Integrations: the `account` field of cases and contacts (and of `io.servry.case.status_changed`) can now be null. Also fixed: by email, a contact without an account could add to another accountless case by naming its number. ([#93](https://github.com/Servry/servry/pull/93))
- Search fields for references (T36): in the web forms, a reference to a table with more than 50 records the user may read becomes a search field that searches as you type, instead of a list that stopped at 200 records. With the CRM connectors, staff who may create accounts or contacts can also search the CRM from that field (`search` in the connector's mapping) and take a record over in one step (`GET /api/connectors/lookup`, `POST /api/connectors/<id>/import`). A synchronised contact without an account in the CRM now becomes a consumer instead of an error. ([#96](https://github.com/Servry/servry/pull/96))
- Demo data you can choose: `node apps/server/src/cli.ts seed telecom-b2c telecom-b2b managed-it` (or `install.sh --demo telecom-b2c`) loads fictional scenarios into an installation that is already in use, and loading again adds nothing; see docs/demo-data.md. ([#97](https://github.com/Servry/servry/pull/97))

## [1.0.0-alpha.10] - 2026-12-07

### Added

- CRM connectors can pull incrementally: set `since` in an entity's mapping to the CRM's "changed since" query parameter, and each sync after the first fetches only records changed since the previous successful pull (`pull_cursor` on the connector; `?full=true` fetches everything). A pull that reaches the 100-page limit now says so in its result instead of stopping silently, and keeps the cursor so the next sync continues. Accounts and contacts get an index on `external_id`, so synchronising a large CRM no longer scans the table for every record. ([#92](https://github.com/Servry/servry/pull/92))

### Changed

- The web menu no longer scrolls sideways: the top bar shows the items that fit, and the Menu button or Ctrl+K (⌘K on macOS) opens every menu item grouped by module, with a search field that filters as you type. ([#91](https://github.com/Servry/servry/pull/91))

## [1.0.0-alpha.9] - 2026-12-07

### Added

- `node apps/server/src/cli.ts create-token --email <address>` issues a new API token for an active administrator, for when the token from `create-admin` or the installer was lost; the previous token stops working. The installer points to it when the administrator already exists. ([#90](https://github.com/Servry/servry/pull/90))

### Changed

- `install.sh` handles a host that already has a Servry installation from another folder: instead of only stopping, it offers to install a second one next to it (`--project servry2 --port 4311`, stored as `COMPOSE_PROJECT_NAME` in `.env`) or to delete the other installation first (`--reset`, which asks you to type its name). It never reuses or deletes that data on its own. It also checks that the port is free, and running it again in the same folder keeps the installation under its own project name. ([#87](https://github.com/Servry/servry/pull/87))

### Fixed

- `install.sh` no longer reports success when another program already uses the port: before starting it checks that the port is free on the machine (not only among containers, which matters with Colima and Podman machine), and afterwards it checks that the printed address reaches Servry itself. `--port` on a second run moves an existing installation to another port. The installer now installs in the current folder by default (`--dir` for another one) and prints the full path. ([#88](https://github.com/Servry/servry/pull/88))

## [1.0.0-alpha.8] - 2026-12-07

### Added

- `install.sh`: installs Servry with PostgreSQL on one host in one command (`sh install.sh --email you@example.org`). It checks the prerequisites, works with `docker compose`, standalone `docker-compose` (v2 or later) or `podman compose` on Linux and macOS, writes `.env` with a random password, waits until Servry is healthy and creates the first administrator. Running it again keeps the existing installation. `docs/guide/agent.md` has a prompt that lets a coding agent install and check Servry by following the guide. ([#85](https://github.com/Servry/servry/pull/85))

## [1.0.0-alpha.7] - 2026-12-07

### Added

- Three more TM Forum Open APIs, read-only and under the same permissions as the REST API: TMF681 Communication v4 (`/tmf-api/communicationManagement/v4/communicationMessage`: replies on cases and, with the email module, email in and out; internal notes are never included and email stays staff-only), TMF683 Party Interaction v5 (`/tmf-api/partyInteraction/v5/partyInteraction`: every case as an inbound interaction through its channel, linked to the TMF621 ticket) and TMF623 SLA Management v2 (`/tmf-api/slaManagement/v2/sla` for SLA policies with a rule per priority, and `/slaViolation` for passed deadlines of open cases). The ODA Component now also exposes TMF681 and TMF683. See `packages/tmf-api/README.md`. ([#80](https://github.com/Servry/servry/pull/80))

### Changed

- Compose: every setting in `.env` now reaches Servry (`env_file`), so sign-in (`SERVRY_OIDC_*`), email (`SERVRY_SMTP_*`), events and `SERVRY_PUBLIC_URL` work by adding them to `.env`. Attached files are kept in a new `servrydata` volume (`SERVRY_ATTACHMENTS_DIR=/data/attachments`), in `compose.yaml` and `compose.connector.yaml`; before, Compose installations with PostgreSQL had no attachment storage. `.env.example` lists the optional settings. Download the new Compose file when you upgrade. A new step-by-step guide in `docs/guide/` covers installing, configuring, sign-in, integrating, operating and upgrading. ([#81](https://github.com/Servry/servry/pull/81))

## [1.0.0-alpha.6] - 2026-12-06

### Added

- Attachments on any record, such as a case: `GET/POST /api/t/<table>/<id>/attachments`, `GET /api/attachments/<id>/content` and `DELETE /api/attachments/<id>`. Whoever may read the record may download its files, and whoever may change it may add and remove them. Files are stored in S3-compatible object storage (`SERVRY_ATTACHMENTS_S3_*`, with Servry's own Signature V4 client) or in a folder on disk; a SQLite installation uses an `attachments` folder next to the database file. Downloads are always sent as attachments with `nosniff` and a sandbox policy. The case page has a Files section. See `docs/attachments.md`. ([#75](https://github.com/Servry/servry/pull/75))
- Email in and out (new module `email`). A mail relay such as Postfix posts incoming mail to `POST /api/mail/inbound` with an inbox token; Servry links it to a case by Message-ID or the case number in the subject, adds it as a reply, or opens a new case for a known contact. Automatic mail (auto-replies, bounces, lists) is ignored, so no mail loops start. Case confirmations, staff replies and resolutions go out through any SMTP relay (`SERVRY_SMTP_*`, STARTTLS or TLS, AUTH PLAIN or LOGIN) with templates per event, in one thread per case, with retries. Servry has its own SMTP client and MIME parser in `@servry/core`. See `docs/email.md`. ([#76](https://github.com/Servry/servry/pull/76))
- Notifications: users are notified when a case is assigned to them, when the status of their case changes, and when the other party replies. Nobody is notified about their own action or about a record they may not read. The web interface has a bell with the number of unread notifications; the API is `GET /api/notifications`, `POST /api/notifications/<id>/read`, `POST /api/notifications/read-all` and `/api/notifications/preferences`. Staff can have notifications emailed (off by default; needs the email module and SMTP), with a link when `SERVRY_PUBLIC_URL` is set. New table `notification`, new user field `notify_email`, and a new CloudEvent type `io.servry.notification.created`. See `docs/notifications.md`. ([#77](https://github.com/Servry/servry/pull/77))
- Requester portal: users of kind `customer` now start on a portal page with knowledge base search (when the `knowledge` module is on), a button to report a problem, their open requests (the ones that wait for their reply are marked) and recently closed ones. Case pages tell a requester when a reply is expected from them or when a resolved case can be closed. The menu for requesters is shorter. No new permissions: the portal only uses the REST API and the existing policies. Module web parts can now give `nav` and `home` a `when` condition and a menu label as a function, and read the signed-in user with `kit.me()`. ([#78](https://github.com/Servry/servry/pull/78))

## [1.0.0-alpha.5] - 2026-12-06

### Added

- "My work" and group queues: `GET /api/work?view=mine|unassigned|group:<id>` lists open work items across every table that declares them (cases for now), sorted by deadline, with each table's own read permissions. The web workspace has a "My work" page with a tab per group. Module authors declare work items with `task` in a table definition; see docs/03-architecture.md. ([#69](https://github.com/Servry/servry/pull/69))
- Knowledge base, a new module `knowledge` (on by default): articles in Markdown with a category, status (draft, published, retired), audience (internal or public) and a version that goes up with each text change, and links between articles and cases. Staff read and write every article; requesters read published public articles and the links on their own cases. Search goes through the list API (`q`). The web workspace has a **Knowledge** page that renders Markdown without ever interpreting HTML. See packages/knowledge/README.md. ([#70](https://github.com/Servry/servry/pull/70))
- MCP server for AI agents at `/mcp` (Model Context Protocol 2026-07-28, and 2025-11-25 and earlier through `initialize`): tools to list tables, search, read, create and change records, read the timeline, explain access and list work. An agent signs in with an API token or OIDC access token, works under exactly that user's permissions, and its changes show `via: mcp` in the timeline. See `docs/mcp.md`. ([#71](https://github.com/Servry/servry/pull/71))
- Alarm to case: the new `alerts` module takes webhooks from Prometheus Alertmanager (`POST /api/alerts/alertmanager`) and Zabbix (`POST /api/alerts/zabbix`). A new problem opens a case on the account named by a label or tag, with the priority from the severity. A repeat adds nothing, a problem that comes back or a Zabbix update adds a note, and a recovery adds a note and can resolve the case. Each source has its own token. See `packages/alerts/README.md`. ([#72](https://github.com/Servry/servry/pull/72))

## [1.0.0-alpha.4] - 2026-12-06

### Added

- Configuration as code: `node apps/server/src/cli.ts config export <folder>` writes SLA policies, groups and CRM connectors to one JSON file per table, without secret or system fields. `config import <folder>` shows what would be added, changed or removed (`--dry-run`) and applies it in one transaction, with the timeline and CloudEvents as for any change. Records that are not in the files are only removed with `--prune`. Module authors mark such tables with `config: true`. See docs/03-architecture.md. ([#66](https://github.com/Servry/servry/pull/66))
- TM Forum roles and permissions, read-only: TMF669 Party Role Management v5 (`partyRole` per user and role, `partyRoleSpecification` per role) and TMF672 User Roles and Permissions v5 (`permissionSpecification` per policy and action, `permissionSpecificationSet` per role, `permissionSet` per user). Both are computed from the access-control model. Administrators see every user; anyone else sees only their own roles and the permissions that apply to them. The ODA Component announces both APIs. See packages/tmf-api/README.md. ([#67](https://github.com/Servry/servry/pull/67))

## [1.0.0-alpha.3] - 2026-12-06

### Added

- User provisioning with SCIM 2.0 at `/scim/v2`: identity providers such as Microsoft Entra ID create, change, deactivate and delete users and groups, including group members. Create the token with `node apps/server/src/cli.ts create-scim-token`; it can only manage people and groups, never roles or tokens. Users get the new fields `user_name` and `external_id`, groups get `external_id`. A provisioned user is linked at the first OIDC sign-in when their externalId equals the token's subject, and the new `SERVRY_OIDC_SUBJECT_CLAIM` (Helm: `oidc.subjectClaim`) chooses that claim, for example `oid` for Entra ID. See docs/scim.md. ([#59](https://github.com/Servry/servry/pull/59))
- Ready-made installations with PostgreSQL: `compose.yaml` runs Servry with PostgreSQL on one host (password in `.env`, TLS between them with a generated certificate), and the Helm chart has `database.mode`: `simple` runs PostgreSQL in the chart (through CloudNativePG when its operator is installed, otherwise a StatefulSet with a generated password and TLS certificate), `connector` uses an existing PostgreSQL or MySQL with the password from a Secret. `sqlite` stays the default, so existing installations keep their data. See docs/installation.md. ([#60](https://github.com/Servry/servry/pull/60))
- `servry setup` (`node apps/server/src/setup.ts`) connects Servry to an existing PostgreSQL or MySQL database: with a few questions or with options for CI, it checks the connection, TLS, version and permissions, prepares the tables and writes Helm values, a `.env` for the new `compose.connector.yaml`, or an environment file, never with the password in it. Database connection errors now keep the underlying network or certificate error code, so the setup can explain a refused connection or an untrusted certificate. ([#61](https://github.com/Servry/servry/pull/61))
- Backup and restore for every installation, described in the new operations chapter (`docs/operations.md`). With CloudNativePG, the Helm chart can archive WAL and take scheduled base backups to S3-compatible object storage through the Barman Cloud Plugin (`database.simple.backup`), and create the database from such a backup at a chosen point in time (`database.simple.recovery`). `node apps/server/src/cli.ts backup <file>` makes a consistent copy of a SQLite database. After a restore, events can be delivered again with the same CloudEvents `id`, so consumers should deduplicate on it. ([#62](https://github.com/Servry/servry/pull/62))
- Several Servry replicas can run on PostgreSQL or MySQL. Replicas that start together migrate one at a time under a database lock. One replica at a time delivers CloudEvents and TM Forum notifications, holding a lease that another replica takes over when it stops or after 30 seconds without renewal. The Helm chart allows `replicaCount` above 1 when `database.mode` is not `sqlite`, and then uses a rolling update and a PodDisruptionBudget. ([#64](https://github.com/Servry/servry/pull/64))

## [1.0.0-alpha.2] - 2026-12-06

### Added

- Choose which modules an installation loads with `SERVRY_MODULES` (Helm: `servry.modules`), for example `case-management,tmf-api`; core is always on and without the variable every module loads as before. `node apps/server/src/main.ts modules` shows what each module solves, what it needs and whether it is on, `/api/meta` lists the same per module, and every package has a setup guide. Modules can now bring background services, so the TM Forum `/hub` dispatcher only runs when the TM Forum module is loaded. ([#52](https://github.com/Servry/servry/pull/52))
- Build a container image with only the modules you need: `docker build -f Containerfile --build-arg SERVRY_MODULES=case-management,tmf-api .` leaves the code of the other modules out of the image and makes the selection the image's default. `node apps/server/src/main.ts modules` lists modules that are not in the image as not installed, and selecting one stops the start with a clear message. ([#54](https://github.com/Servry/servry/pull/54))
- Sign-in through OpenID Connect with any standard provider, such as Keycloak, Dex, Authentik or Microsoft Entra ID: Authorization Code with PKCE in the web interface, a signed session cookie, and optionally access tokens (JWT) from the provider on the REST API next to Servry API tokens. Users are linked on the new `oidc_subject` field; they can be created at the first sign-in, and roles and group memberships can follow a claim. Configure it with the `SERVRY_OIDC_*` variables or `oidc` in the Helm chart; see docs/sign-in.md. ([#57](https://github.com/Servry/servry/pull/57))

### Changed

- Modules now bring their own pages to the web workspace: the case list and case page come with Case Management and the connector buttons with CRM connectors, so an installation without those modules shows no pages for them. Module pages are served at `/modules/<name>/` and listed in `/api/meta`; see `apps/web/README.md` to add pages to your own module. ([#53](https://github.com/Servry/servry/pull/53))

### Fixed

- The case list and the generic record lists in the web interface now page through all results: they show the range and total, with First, Previous and Next controls, instead of stopping after the first 100 (cases) or 200 (other tables). A new search or tab starts at the first page. ([#56](https://github.com/Servry/servry/pull/56))

## [1.0.0-alpha.1] - 2026-12-05

### Added

- PostgreSQL client, written in the project: SCRAM-SHA-256 authentication, TLS with certificate checks and
  bound parameters. ([#1](https://github.com/Servry/servry/pull/1))
- MySQL client, written in the project: `caching_sha2_password` authentication, TLS with certificate checks and
  bound parameters. ([#2](https://github.com/Servry/servry/pull/2))
- PostgreSQL (14 and later) and MySQL (8.0.17 and later) as databases, next to SQLite. Choose the database with
  `SERVRY_DB_URL`; the password comes from `SERVRY_DB_PASSWORD` or `SERVRY_DB_PASSWORD_FILE`. The whole test suite
  runs against each of them. ([#22](https://github.com/Servry/servry/pull/22))
- Release pipeline: one SemVer version for all packages, `CHANGELOG.md` built from change files, a container
  image for `linux/amd64` and `linux/arm64` at `ghcr.io/servry/servry` and a Helm chart at
  `oci://ghcr.io/servry/charts/servry`, both signed with cosign and shipped with an SBOM and provenance. See
  `docs/releasing.md` for how to verify them. ([#26](https://github.com/Servry/servry/pull/26))
- TMF621 Trouble Ticket v5 at `/tmf-api/troubleTicket/v5/troubleTicket`: create, search, follow and update cases
  through the TM Forum Open API, with the same tokens and permissions as the REST API. ([#27](https://github.com/Servry/servry/pull/27))
- Numbered migrations with a registry: Servry records which migrations ran, refuses to start on a database that is
  newer than the code or whose migrations changed, and `node apps/server/src/main.ts migrate-status` shows the state.
  Every release passes an upgrade test from the previous release. See `docs/migrations.md`. ([#28](https://github.com/Servry/servry/pull/28))
- TM Forum Open APIs for accounts, contacts and contracts: TMF632 Party Management v5 (accounts as organizations, contacts as individuals; read, create and update), TMF629 Customer Management v5 (read-only) and TMF651 Agreement Management v4 (contracts with their service level; read-only), with the same permissions as the REST API. TMF621 trouble tickets now link their related parties to these resources. ([#29](https://github.com/Servry/servry/pull/29))
- TMF621 subscriptions: external systems can register a callback with `POST /tmf-api/troubleTicket/v5/hub` and receive TM Forum trouble ticket events (create, status change, attribute value change, delete). Each notification only goes to subscribers who may read the ticket at delivery time, with only the fields they may see. Callbacks must use https and may not point to private or loopback addresses unless `SERVRY_TMF_HUB_ALLOW_PRIVATE=1` is set. ([#30](https://github.com/Servry/servry/pull/30))
- Helm chart: with `oda.enabled=true`, Servry registers itself as a TM Forum ODA Component on the ODA Canvas, announcing its TMF621, TMF632, TMF629 and TMF651 APIs, trouble ticket events, metrics and roles. Without the Canvas CRD nothing changes. See docs/oda-canvas.md. ([#32](https://github.com/Servry/servry/pull/32))

### Changed

- The storage layer is asynchronous and works through database drivers and SQL dialects, so the same code runs on
  SQLite, PostgreSQL and MySQL. ([#21](https://github.com/Servry/servry/pull/21))
- The web interface, data model labels, permission rule descriptions, demo data, API error messages, log lines,
  metric help texts and the `create-admin` command are now in English. Stored values, identifiers, event types and
  payloads are unchanged; clients that matched Dutch error texts need to match the English texts. ([#35](https://github.com/Servry/servry/pull/35))
- The remaining Dutch texts are now in English: the "Why do I have access?" explanation shows `not:` and `empty`
  instead of `niet:` and `leeg`, `/readyz` answers `shutting down` during shutdown, the PostgreSQL driver's withheld
  error detail and unexpected-authentication error are in English, the `process_resident_memory_bytes` help text is
  in English, CRM sync errors name a `contact` instead of a `contactpersoon`, the Helm chart's validation messages and
  PrometheusRule alert texts are in English, and newly seeded demo staff accounts use `@example.test` email addresses (customer sample domains and addresses already stored do not change). `/readyz` still answers HTTP 503 during shutdown; only its body text changed. Source
  comments, test names and the driver READMEs are translated too. Stored values, identifiers, event types and
  payloads are unchanged. ([#39](https://github.com/Servry/servry/pull/39))
- Repository paths and contributor commands are now English: the backlog moved from `taken/` to `tasks/`, project cards
  from `projecten/` to `projects/`, the design documents in `docs/` have English file names, and the rules check runs with
  `npm run rules` (`npm run regels` still works as an alias). Links to the old paths need updating. ([#40](https://github.com/Servry/servry/pull/40))
- The remaining Dutch text is now English: server startup comments and log text in `apps/server`, the Helm chart's
  `values.yaml` comments and install notes (`NOTES.txt`), and the cloud-native integrations and target architecture
  documents. Links to renamed headings in `docs/09-target-architecture-and-releases.md` were updated. ([#43](https://github.com/Servry/servry/pull/43))

### Fixed

- Transactions keep their scope strictly, and CRM batches retry transient errors. ([#24](https://github.com/Servry/servry/pull/24))
- The customer case form starts at Normal priority, so a case created without touching the field gets the
  server's default instead of an empty priority. ([#25](https://github.com/Servry/servry/pull/25))

## [0.1.0] - 2026-12-03

First working development version. Not published as a release; there is no image or chart for it.

### Added

- Servry Core: metadata-driven data model, the access-control model as data (one rule is both an SQL filter and
  a record check, with an explanation per record), SLA engine, timeline, REST API, CloudEvents through a
  transactional outbox, Prometheus metrics and OpenTelemetry export over OTLP/HTTP.
- Case Management: cases, customer accounts, contacts and contracts.
- CRM connectors.
- Server with a web interface without a framework, the `create-admin` command, a container image definition
  and a Helm chart.
