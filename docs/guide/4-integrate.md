# 4. Integrate

At the end of this chapter another system works with Servry: it reads and changes records through the REST API,
hears about every change through CloudEvents, and, if you want, talks TM Forum Open APIs or MCP. Workflow and
automation tools such as n8n, Temporal, Flowable and Operaton connect the same way. Servry has no product-specific
connectors for them, and needs none.

Two rules hold for every interface:

- **An integration is a Servry user.** It signs in with a token and may do exactly what that user may do, no more.
  The REST API, the TM Forum APIs and MCP apply the same permissions.
- **Every change is an event.** Whatever changes a record, the web interface, an API or a background process, the
  change is on the record's timeline and is sent as a CloudEvent.

The examples use the `api` helper from [chapter 2](2-configure.md).

## Give the integration its own user and token

Create a user for each integration, so its work is easy to tell apart on the timeline and you can give it only the
roles it needs. The role `agent` may work on cases; `case_manager` may also manage accounts and contracts. See
[the access-control model](../07-access-control-model.md) for all roles.

```bash
BOT=$(api -X POST "$SERVRY/api/t/user" -d '{"name": "Automation", "email": "automation@example.org", "kind": "staff", "roles": ["agent"]}' | id)
api -X POST "$SERVRY/api/users/$BOT/token"
```

The answer has the token; it is shown once, and issuing a new one makes the previous one stop working. Store it as a
secret in the other system. When your identity provider issues access tokens to the system (client credentials),
Servry can accept those instead ([chapter 3](3-sign-in.md#tools-and-workflow-engines)).

```bash
export BOT_TOKEN=servry_...
bot() { curl -fsS -H "Authorization: Bearer $BOT_TOKEN" -H 'Content-Type: application/json' "$@"; }
```

## REST API

Every table is at `/api/t/<table>`. What a user may read and change is in `/api/meta`.

| Request | What it does |
|---|---|
| `GET /api/meta` | The tables, fields and actions this user may use |
| `GET /api/t/case?filter={"status":"new"}&limit=50&offset=0` | A page of records: `{rows, total, limit, offset}` |
| `GET /api/t/case/<id>` | One record |
| `POST /api/t/case` | Create; the answer is the new record with its `id` |
| `PATCH /api/t/case/<id>` | Change only the fields you send |
| `GET /api/t/case/<id>/timeline` | Who changed what and when |

For example, pick up a new case and start working on it:

```bash
CASE=$(bot -G "$SERVRY/api/t/case" --data-urlencode 'filter={"status":"new"}' --data-urlencode 'limit=1' \
  | sed -n 's/^{"rows":\[{"id":"\([^"]*\)".*/\1/p')
bot -X PATCH "$SERVRY/api/t/case/$CASE" -d '{"status": "in_progress"}'
bot "$SERVRY/api/t/case/$CASE/timeline"
```

The timeline shows the change with **Automation** as the actor. A request the user may not do is answered with 403
and a message that names the reason; a record the user may not see is answered with 404.

### Do not overwrite someone else's change

A single record comes with an `ETag` header that identifies its current version. Send it back in `If-Match` and
Servry saves only when nobody changed the record since you read it; otherwise it answers 412, saves nothing, and you
read the record again. Without `If-Match` the last save wins.

```bash
ETAG=$(bot -D - -o /dev/null "$SERVRY/api/t/case/$CASE" | tr -d '\r' | sed -n 's/^[Ee][Tt]ag: //p')
bot -X PATCH "$SERVRY/api/t/case/$CASE" -H "If-Match: $ETAG" -d '{"priority": "2"}'
```

The answers to `POST` and `PATCH` have the new `ETag`. It covers the stored fields you may read, except `updated_at`
and `updated_by`; calculated fields such as the time left on an SLA, and fields hidden from you, do not change it.

## CloudEvents

Servry sends every change as a [CloudEvent](https://cloudevents.io) to one address (the sink), over HTTP. Event
types are `io.servry.<table>.created`, `.updated` and `.deleted`, plus domain events such as
`io.servry.case.status_changed`. Events leave through a transactional outbox: an event is sent only when its change
is saved, in order, and retried until the sink accepts it.

- **Compose:** `SERVRY_EVENTS_SINK=https://events.example.org/servry` in `.env`, then `docker compose up -d`.
  Add `SERVRY_EVENTS_TOKEN` when the sink needs a bearer token.
- **Helm:** `events.enabled: true` and `events.sink: <address>`, for example a Knative Broker
  (`http://broker-ingress.knative-eventing.svc.cluster.local/<namespace>/default`) or the Strimzi Kafka Bridge
  with `events.kind: kafka-bridge`.

The sink can be a broker that passes events on (Knative, Kafka, Dapr, Argo Events) or a single receiver such as a
webhook trigger of a workflow tool. **Check:** the start-up log says `Events (CloudEvents) via http to <sink>`, and
after the `PATCH` above the sink receives `io.servry.case.updated` and `io.servry.case.status_changed`:

```json
{"specversion":"1.0","type":"io.servry.case.status_changed","source":"urn:servry:default","subject":"case/<id>",
 "datacontenttype":"application/json","data":{"number":"CS0000001","from":"new","to":"in_progress","actor":"<user id>"}}
```

Events are not filtered by permissions: everything that changes is sent. Send them only to a system you trust with
all Servry data, and let the broker route them onwards. Settings and Kafka are described in
[cloud-native integrations](../08-cloud-native-integrations.md#configuring-events).

## Workflow and automation tools

Each tool drives Servry through the REST API with its own token and reacts to CloudEvents:

- **n8n:** an **HTTP Request** node with a header credential `Authorization: Bearer <token>` calls the REST API. A
  **Webhook** node as the sink (or behind your broker) starts a workflow on an event; filter on the `type` field.
- **Temporal:** activities call the REST API; a small receiver of the sink (or a Kafka consumer) starts or signals
  workflows on events, using the event `id` as idempotency key.
- **Flowable and Operaton (BPMN):** an HTTP task or external-task worker calls the REST API; a message start or
  intermediate event receives the CloudEvent through your broker or a webhook.

Keep the business rules that Servry already knows, such as SLA deadlines, status rules and permissions, in Servry:
the tool calls the API and Servry enforces them.

## TM Forum Open APIs

When the `tmf-api` module is on (it is by default), Servry speaks TM Forum Open APIs under `/tmf-api/`: TMF621
trouble tickets, TMF632 parties, TMF629 customers, TMF651 agreements, TMF681 communication, TMF683 interactions,
TMF623 SLAs, and TMF669/TMF672 roles and permissions. They use the same tokens and permissions:

```bash
bot "$SERVRY/tmf-api/troubleTicket/v5/troubleTicket?limit=1"
```

A system can subscribe to trouble ticket changes with `POST /tmf-api/troubleTicket/v5/hub` and a `callback`
address (https and public by default). Versions, attribute mapping and limits are in
[the TM Forum API reference](../../packages/tmf-api/README.md); running Servry as an ODA Component is in
[ODA Canvas](../oda-canvas.md).

## MCP for AI agents

AI assistants that speak the Model Context Protocol use `https://servry.example.org/mcp` with an API token of their
own user. They can search, read, create and change records, and every change shows **via MCP** on the timeline.

```bash
bot -X POST "$SERVRY/mcp" -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2025-06-18' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

returns the tools. Client configuration is in [MCP](../mcp.md).

Next: [5. Operate](5-operate.md).
