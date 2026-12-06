# @servry/core — the engine

Every Servry installation runs Core. It is also useful on its own: a headless, permission-aware record and SLA
engine that people, scripts and workflow engines drive through open interfaces.

## Problem it solves

You need a place where work items live with an audit trail, deadlines in business hours and fine-grained
permissions, and you want to drive it from your own tools, such as a workflow engine (Temporal, Flowable,
Operaton), an automation tool (n8n) or a script, without a product-specific SDK.

## What is in it

- **Tables as data:** tables and fields are metadata, synchronised to the database at start-up, with numbered
  migrations for what that cannot do ([migrations](../../docs/migrations.md)).
- **Access-control model:** rules as data, enforced as an SQL filter on lists and as a check on every record,
  with an explanation API ([07 – Access-control model](../../docs/07-access-control-model.md)).
- **Records with a timeline:** every change goes through `RecordService` and is recorded.
- **SLA engine:** business hours, time zones, holidays and pausing. SLA policies are a Core table, so every
  module uses the same ones.
- **Users, groups and API tokens.**
- **REST API** (`/api/t/<table>`, `/api/meta`, `/api/access/explain`, ...).
- **Attachments** on any record, stored on disk or in S3-compatible object storage, with access that follows the
  record ([attachments](../../docs/attachments.md)).
- **MCP server** (`/mcp`) for AI agents, with the same sign-in, permissions and timeline as the REST API
  ([connecting an agent](../../docs/mcp.md)).
- **CloudEvents** for every change, through a transactional outbox, to Knative, Argo Events, Dapr or the
  Strimzi Kafka Bridge.
- **Operations:** `/healthz`, `/readyz`, Prometheus `/metrics` and OpenTelemetry (OTLP/HTTP).
- **Databases:** SQLite, PostgreSQL and MySQL, with protocol clients written in the project (no npm packages).

## Needs

Node.js 24 or later, and a database: SQLite for trying, PostgreSQL or MySQL for real use.

## Switch it on

Core is always on. To run only the engine, without any module:

```sh
SERVRY_MODULES=core npm start
```

In Helm: `--set 'servry.modules={core}'`. For an image that contains only the engine:
`docker build -f Containerfile --build-arg SERVRY_MODULES=core -t servry-engine .`

## Configure

The environment variables are listed at the top of [`apps/server/src/main.ts`](../../apps/server/src/main.ts):
the database (`SERVRY_DB_URL`, `SERVRY_DB_PASSWORD_FILE`, `SERVRY_DB_CA_FILE`), events (`SERVRY_EVENTS_*`),
logging and OpenTelemetry (`OTEL_*`). Create the first administrator and an API token with:

```sh
node apps/server/src/cli.ts create-admin --name "Ada Admin" --email ada@example.org
```

## Check that it works

```sh
node apps/server/src/main.ts modules          # which modules are on
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4310/api/meta
curl http://127.0.0.1:9464/readyz
```

## Drive it from a workflow or automation tool

Use only the public interfaces, with an API token for a user whose roles fit the job:

1. **Act** through the REST API: create and update records with `POST` and `PATCH /api/t/<table>`. The same
   permissions apply as for any user.
2. **React** to CloudEvents: every change is published as `io.servry.<table>.created`, `.updated` or `.deleted`,
   plus domain events such as `io.servry.case.status_changed`. Point `SERVRY_EVENTS_SINK` at your tool's
   webhook or at a broker it reads from. See [08 – Cloud-native integrations](../../docs/08-cloud-native-integrations.md).

## Switch it off

Core cannot be switched off.
