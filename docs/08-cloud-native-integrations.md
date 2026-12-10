# 08 – Cloud-native integrations

**Starting point** (decided 2 December 2026): Servry itself does not need to become a CNCF project. But wherever Servry connects to something, such as streaming, a database, monitoring or sign-in, it supports the **cloud-native way** by default: open standards and projects of the [Cloud Native Computing Foundation](https://www.cncf.io/projects/) (CNCF). Everything stays open source and free.

The code is in [`packages/core/src/events.ts`](../packages/core/src/events.ts), [`metrics.ts`](../packages/core/src/metrics.ts), [`ops.ts`](../packages/core/src/ops.ts) and [`otel/`](../packages/core/src/otel); deployment is in [`Containerfile`](../Containerfile) and [`deploy/helm/servry`](../deploy/helm/servry).

## Design choices

1. **Connect through open standards, not custom protocols.** CloudEvents for events, the Prometheus format for metrics, OIDC for sign-in, OpenTelemetry for tracing.
2. **One sink; the broker distributes.** Servry delivers events to one broker (Knative, Kafka via Strimzi, ...). Distributing, filtering and retrying towards consumers is the broker's job. This keeps Servry simple and lets you choose your own broker.
3. **A well-behaved Kubernetes workload.** Probes, metrics on a separate port, no access to the Kubernetes API, read-only file system, no root, graceful shutdown on SIGTERM.
4. **Everything optional.** Without settings, Servry behaves like an ordinary server; you do not need Kubernetes.

## Map: need → standard or CNCF project → Servry

CNCF status checked on cncf.io on 2 December 2026.

| Need | Standard / CNCF project | CNCF status | In Servry | Status |
|---|---|---|---|---|
| Events (format) | CloudEvents 1.0 | Graduated | Every change as `io.servry.<table>.created`, `.updated` or `.deleted`, plus domain events such as `io.servry.case.status_changed`. Through a transactional outbox | **Built** |
| Streaming (Kafka) | Strimzi | Incubating | Sink `kafka-bridge` through the Strimzi Kafka Bridge. Key = record, so ordering per record | **Built** |
| Eventing and routing | Knative Eventing, Argo Events, Dapr | Graduated | Sink `http` following the CloudEvents HTTP binding. The CRM webhook receives CloudEvents (structured and binary mode) | **Built** |
| Metrics | Prometheus (Thanos or Cortex for long-term storage) | Graduated (Thanos, Cortex: Incubating) | `/metrics` on a separate port: HTTP, outbox, open cases, breached SLAs, process. ServiceMonitor and PrometheusRule in the Helm chart | **Built** |
| Health | Kubernetes probes | Graduated | `/healthz` and `/readyz` (returns 503 during shutdown) | **Built** |
| Deployment | Kubernetes, Helm | Graduated | Containerfile and Helm chart | **Built** |
| GitOps | Argo CD, Flux | Graduated | The Helm chart works directly with both | Works |
| Database | CloudNativePG (PostgreSQL operator) | Incubating | `database.mode: simple` in the Helm chart lets the operator run PostgreSQL, with backups to S3-compatible storage through the Barman Cloud Plugin. Several Servry replicas on PostgreSQL or MySQL. See [installation](installation.md) and [operations](operations.md) | **Built** |
| Messaging | NATS | Graduated | Dedicated NATS sink (JetStream). Until then through Knative or Dapr | Planned |
| Sign-in and roles | Keycloak (Incubating), Dex (Sandbox), through OIDC and SCIM | — | OIDC sign-in; roles and groups from the claims; users and groups through SCIM 2.0. See [sign-in](sign-in.md) and [SCIM](scim.md) | **Built** |
| Tracing, metrics and logs | OpenTelemetry (OTLP), W3C Trace Context; backends such as Jaeger and Prometheus | Graduated | Traces, metrics and logs through OTLP/HTTP with the standard `OTEL_*` variables; `traceparent` in CloudEvents; JSON logs to stdout with `trace_id`. Works with the Collector and the Operator. See [Observability](#observability-opentelemetry) | **Built** |
| Alerts → cases | Prometheus Alertmanager | Graduated (part of Prometheus) | Webhook receiver that turns alerts into cases or incidents, deduplicated on fingerprint | Planned, with ITSM |
| Policy | Open Policy Agent (Graduated), OpenFGA (Incubating) | — | Servry's own access engine stays authoritative, because it translates to SQL ([07](07-access-control-model.md)). Export to OPA/Rego as an extra decision point and for audit | Research |
| Autoscaling | KEDA | Graduated | After PostgreSQL: scale on the outbox backlog | Later |
| Feature flags | OpenFeature | Incubating | Flags through an OpenFeature provider | Later |
| Identity and certificates | SPIFFE/SPIRE, cert-manager | Graduated | mTLS to the broker and CRMs | Later |
| Registry and supply chain | Harbor, in-toto | Graduated | Signed images, SBOM per release | Later |
| Security | Falco (Graduated), Kubescape (Incubating) | — | Check the chart against Kubescape controls | Later |
| Developer portal | Backstage | Incubating | Plugin: cases and services in Backstage | Later |

**Where no CNCF project exists**, Servry connects through the common open standard:

- **Database:** PostgreSQL itself is not a CNCF project; CloudNativePG is the cloud-native way to run it and is the simple option. Anyone who wants another SQL database (for example Vitess, TiDB or YugabyteDB) uses a connector; see [09](09-target-architecture-and-releases.md#database-simple-or-with-a-connector). SQLite remains for trying Servry out and for tests.
- **CRMs:** through REST, webhooks and CloudEvents ([`crm-connectors`](../packages/crm-connectors)).
- **Monitoring outside Kubernetes** (for example Zabbix): through webhooks.
- Grafana, OpenSearch, Valkey and Trivy are open source, but not CNCF projects (not found on cncf.io). They may be used, but not as "the cloud-native standard".

## Configuring events

| Variable | Meaning |
|---|---|
| `SERVRY_EVENTS_SINK` | URL of the sink. Without this variable, events are off |
| `SERVRY_EVENTS_KIND` | `http` (default) or `kafka-bridge` |
| `SERVRY_EVENTS_TOPIC` | Kafka topic for `kafka-bridge` (default `servry.events`) |
| `SERVRY_EVENTS_TOKEN` | Optional bearer token |
| `SERVRY_EVENTS_SOURCE` | CloudEvents `source` (default `urn:servry:default`; the Helm chart sets `urn:servry:<release>.<namespace>`) |

**Knative Eventing** (Helm values):

```yaml
events:
  enabled: true
  kind: http
  sink: http://broker-ingress.knative-eventing.svc.cluster.local/servry/default
```

A consumer subscribes with a Trigger, for example only to status changes of cases:

```yaml
apiVersion: eventing.knative.dev/v1
kind: Trigger
metadata:
  name: escalation
  namespace: servry
spec:
  broker: default
  filter:
    attributes:
      type: io.servry.case.status_changed
  subscriber:
    ref:
      apiVersion: serving.knative.dev/v1
      kind: Service
      name: escalation
```

**Kafka with Strimzi**: a KafkaBridge next to your Kafka cluster, then the Helm values:

```yaml
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaBridge
metadata:
  name: servry
  namespace: kafka
spec:
  replicas: 1
  bootstrapServers: my-cluster-kafka-bootstrap:9092
  http:
    port: 8080
```

```yaml
events:
  enabled: true
  kind: kafka-bridge
  sink: http://servry-bridge-service.kafka.svc:8080
  topic: servry.events
```

### What an event contains

```json
{
  "specversion": "1.0",
  "id": "5f0c3c1e-6d0a-4c8e-9a39-2b8d7c1f4e21",
  "source": "urn:servry:servry.production",
  "type": "io.servry.case.updated",
  "subject": "case/8d3f…",
  "time": "2026-12-02T09:14:03.120Z",
  "datacontenttype": "application/json",
  "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-5e1f0c9a7b3d2e18-01",
  "data": {
    "table": "case",
    "id": "8d3f…",
    "actor": "u-fatima",
    "actor_type": "person",
    "record": { "number": "CS0000042", "status": "in_progress", "priority": "2", "...": "..." },
    "changes": { "status": { "from": "new", "to": "in_progress" } }
  }
}
```

`actor_type` is `person` or `agent` (an AI agent's user, see [MCP](mcp.md)); it is absent when a system process made the change, such as an SLA or CRM synchronisation. Consumers that do not know it can ignore it.

`traceparent` is the CloudEvents extension for tracing: the trace of the request that made the change. A broker or consumer with OpenTelemetry can use it to follow the chain from request to workflow. The extension is only present when there was a trace, that is when the caller sent a `traceparent` or when Servry exports traces itself.

### Guarantees

- **Nothing lost, nothing extra.** The event is recorded in the same database transaction as the change. If the change is rolled back, there is no event either. If the broker is down, the event waits in the outbox.
- **At least once.** After a restart in the middle of a delivery, a consumer can receive an event twice; deduplicate on `id`.
- **In order.** Servry delivers in order. With Kafka, events of one record go to the same partition. With several replicas, one replica at a time delivers (see [Kubernetes](#kubernetes)).
- **Retries:** wait 1, 2, 4, ... seconds, at most 5 minutes. After 20 failed attempts an event is given up (status `dead`), so the rest can continue. There is a metric and an alert for this.
- **Secret fields** (token hashes) are never included. Demo data creates no events.
- **Privacy:** events contain personal data, such as names and email addresses. The broker therefore falls under your GDPR processing: arrange access and retention there as well.

### TM Forum subscriptions (`/hub`)

Besides the CloudEvents sink for the whole installation, each user or system can subscribe to TMF621 notifications in the TM Forum way, with its own token and permissions:

```http
POST /tmf-api/troubleTicket/v5/hub
Authorization: Bearer <token>
Content-Type: application/json

{ "callback": "https://listener.example.org/tmf", "query": "eventType=TroubleTicketStatusChangeEvent" }
```

- Servry POSTs each notification to `<callback>/listener/<eventType>`, for example `/listener/troubleTicketCreateEvent`, in the TMF event format (`eventId`, `eventTime`, `eventType`, `event.troubleTicket`). Events: `TroubleTicketCreateEvent`, `TroubleTicketAttributeValueChangeEvent`, `TroubleTicketStatusChangeEvent` and `TroubleTicketDeleteEvent`.
- **Permissions at delivery:** a notification is sent only if the subscriber may read the ticket at that moment, and only with the fields they may see. A change they may not see sends nothing: an attribute change only when at least one changed field is readable for them, a new note only when they may read that note (a customer never hears about an internal work note). A ticket that was deleted before delivery is only announced by its delete event.
- **Private to the subscriber:** subscriptions and their callbacks are not part of the shared CloudEvents stream.
- **Same guarantees as the outbox:** notifications are queued in the transaction of the change, delivered per subscription in order, at least once (deduplicate on `eventId`), with the same backoff; after 20 failed attempts a notification is given up (`dead`).
- **Callback security (SSRF):** only `https`; no private, loopback or link-local addresses, also after DNS resolution at every delivery; no redirects; 10 s timeout. `SERVRY_TMF_HUB_ALLOW_PRIVATE=1` allows private addresses over `https` (for example a listener inside the cluster). Development mode (`SERVRY_DEV=1`) is the only exception to `https`, and only for a listener on the same machine (loopback addresses); `http` to any other address is always refused.
- Cancel with `DELETE /tmf-api/troubleTicket/v5/hub/{id}`. Details in [`packages/tmf-api`](../packages/tmf-api/README.md).

## Metrics

| Metric | Type | Meaning |
|---|---|---|
| `servry_http_requests_total{method,route,status}` | counter | Requests per route pattern (no ids in labels) |
| `servry_http_request_duration_seconds{method,route}` | histogram | Request duration |
| `servry_cases_open{priority,status}` | gauge | Open cases |
| `servry_cases_sla_breached{sla}` | gauge | Open cases with a passed response or resolution deadline (same outcome as the SLA badge in the UI; tested that way) |
| `servry_outbox_events{status}` | gauge | Events that are waiting (`pending`) or were given up (`dead`) |
| `servry_outbox_oldest_pending_age_seconds` | gauge | Delivery backlog |
| `servry_events_delivered_total`, `servry_events_delivery_failures_total`, `servry_events_dead_total` | counter | Delivery per kind of sink |
| `servry_module_info{module,version}` | gauge | Loaded modules |
| `process_*`, `nodejs_heap_*` | — | Standard process metrics |

Modules provide their own metrics through `metrics` in the module definition; see [`case-management/src/metrics.ts`](../packages/case-management/src/metrics.ts).

## Observability: OpenTelemetry

Servry supports **OpenTelemetry** (OTel) through the standard `OTEL_*` environment variables from the OTel specification. An OpenTelemetry Collector, the OpenTelemetry Operator or a backend that receives OTLP therefore works without anything Servry-specific. Servry uses no npm packages: tracing, OTLP export (protobuf and JSON) and logging are in [`packages/core/src/otel/`](../packages/core/src/otel).

| Signal | What Servry provides |
|---|---|
| **Traces** | <ul><li>A SERVER span per HTTP request: `POST /api/t/:table`, with the attributes `http.route`, `http.response.status_code`, and so on.</li><li>CLIENT spans for outgoing calls: CRM pages, Knative and the Kafka Bridge.</li><li>A PRODUCER span `send <destination>` per event delivery.</li><li>An incoming `traceparent` (W3C Trace Context) continues the caller's trace.</li><li>Outgoing calls send the `traceparent` along.</li></ul> |
| **Events** | Every CloudEvent gets the [Distributed Tracing extension](https://github.com/cloudevents/spec/blob/main/cloudevents/extensions/distributed-tracing.md) (`traceparent`, `tracestate`) of the request that caused it. This also happens when Servry exports nothing itself. The delivery span links to those traces. |
| **Metrics** | The same metrics as on `/metrics` (see [Metrics](#metrics)), periodically through OTLP: counters as a monotonic sum without `_total`, histograms with bounds. After the Collector's OTLP-to-Prometheus translation, the same PromQL queries work. |
| **Logs** | <ul><li>Always to stdout/stderr: JSON in a container (`NODE_ENV=production`), readable text otherwise.</li><li>Within a request with `trace_id` and `span_id`.</li><li>With an endpoint, the same lines also go to the Collector as OTLP logs.</li></ul> |

### Settings

Without `OTEL_EXPORTER_OTLP_ENDPOINT`, Servry exports nothing. A per-signal variant also counts as an endpoint. Servry then also stays quiet: it does not keep trying `localhost:4318`. If you set `OTEL_TRACES_EXPORTER=otlp` (or `METRICS`, `LOGS`) explicitly without an endpoint, Servry does use the default from the specification: `http://localhost:4318`.

| Variable | Default | Meaning |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | — | Base URL of the Collector (OTLP/HTTP), for example `http://otel-collector:4318`. Servry appends `/v1/traces`, `/v1/metrics` or `/v1/logs` |
| `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_ENDPOINT` | — | Full URL per signal (not extended) |
| `OTEL_EXPORTER_OTLP_PROTOCOL` (also per signal) | `http/protobuf` | `http/protobuf` or `http/json`. `grpc` is not supported: Servry warns and turns that signal off |
| `OTEL_EXPORTER_OTLP_HEADERS` (also per signal) | — | Extra headers, for example `authorization=Bearer%20<token>` (values percent-encoded) |
| `OTEL_EXPORTER_OTLP_COMPRESSION` (also per signal) | `none` | `gzip` or `none` |
| `OTEL_EXPORTER_OTLP_TIMEOUT` (also per signal) | `10000` | Milliseconds per export. On 429, 502, 503 and 504 Servry retries, and follows `Retry-After` |
| `OTEL_{TRACES,METRICS,LOGS}_EXPORTER` | `otlp` | `otlp` or `none`. For metrics, `prometheus` is also allowed; `/metrics` on the management port is always there |
| `OTEL_SERVICE_NAME` | `servry` | `service.name` |
| `OTEL_RESOURCE_ATTRIBUTES` | — | Extra resource attributes, for example `deployment.environment.name=production` |
| `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG` | `parentbased_always_on` | Also `always_on`, `always_off`, `traceidratio`, `parentbased_always_off` and `parentbased_traceidratio` (with for example arg `0.1`) |
| `OTEL_PROPAGATORS` | `tracecontext,baggage` | Only `tracecontext` (W3C) is implemented; `none` turns propagation off. Baggage is accepted but not propagated; for b3 and jaeger Servry logs a warning |
| `OTEL_BSP_*`, `OTEL_BLRP_*` | 5000 / 1000 ms; queue 2048; batch 512 | Batching of spans and logs. When the queue is full, items are dropped; `servry_otel_dropped_total` counts them |
| `OTEL_METRIC_EXPORT_INTERVAL`, `OTEL_METRIC_EXPORT_TIMEOUT` | 60000 / 30000 ms | Metrics push |
| `OTEL_SDK_DISABLED` | `false` | `true` turns off all export |
| `SERVRY_LOG_FORMAT` | `json` in production, `text` otherwise | Format of the log lines on stdout/stderr |
| `SERVRY_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

Servry also reports on its own export, on `/metrics`:

- `servry_otel_exported_total{signal}`;
- `servry_otel_export_failures_total{signal}`;
- `servry_otel_dropped_total{signal}`.

If the Collector is unreachable, Servry warns about it in the log at most once every five minutes.

### Example: Collector with Jaeger, Prometheus and Loki

Servry sends everything to one Collector, and the Collector distributes it. In the example below, Jaeger (traces) and Prometheus (metrics) are CNCF projects. Loki (logs) is open source, but not a CNCF project. Grafana Tempo is an alternative to Jaeger.

```yaml
# OpenTelemetry Collector (for example through the Helm chart or the Operator)
receivers:
  otlp:
    protocols:
      http:
        endpoint: 0.0.0.0:4318      # Servry uses OTLP/HTTP
processors:
  batch: {}
exporters:
  otlp/jaeger:                     # Jaeger v2 (and Tempo) receive OTLP directly
    endpoint: jaeger-collector.observability.svc:4317
    tls:
      insecure: true
  otlphttp/prometheus:             # Prometheus 3 with --web.enable-otlp-receiver
    endpoint: http://prometheus.observability.svc:9090/api/v1/otlp
  otlphttp/loki:                   # Loki 3 receives OTLP logs
    endpoint: http://loki.observability.svc:3100/otlp
service:
  pipelines:
    traces:  { receivers: [otlp], processors: [batch], exporters: [otlp/jaeger] }
    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp/prometheus] }
    logs:    { receivers: [otlp], processors: [batch], exporters: [otlphttp/loki] }
```

In the Helm chart:

```yaml
otel:
  endpoint: http://otel-collector.observability.svc:4318
  # protocol: http/protobuf
  # sampler: parentbased_traceidratio
  # samplerArg: "0.1"
  # headersSecret: { name: otel-auth, key: headers }   # for example for a SaaS backend
  resourceAttributes:
    deployment.environment.name: production
logs:
  format: json
```

The chart always sets the following variables, also without an endpoint:

- `OTEL_SERVICE_NAME`;
- `OTEL_RESOURCE_ATTRIBUTES` with `k8s.namespace.name`, `k8s.pod.name`, `k8s.node.name`, `k8s.deployment.name` and `service.namespace`, through the downward API.

With `otel.protocol: grpc`, the chart refuses to render.

**With the OpenTelemetry Operator**, it also works without `otel.endpoint`. To do so, set `podAnnotations: { instrumentation.opentelemetry.io/inject-sdk: "true" }`. The Operator then puts the `OTEL_*` variables from your `Instrumentation` resource into the pod, and Servry simply reads them. Note: the exporter endpoint in that resource must be OTLP/HTTP (usually port 4318), not gRPC (4317).

**Choose one route for metrics.** Send metrics either through OTLP or through a Prometheus scrape to the same storage. A scrape goes through the ServiceMonitor or the `prometheus.io` annotations. With both, you get duplicate series with different labels. Examples:

- With the Collector: `otel.metrics: true` and `metrics.podAnnotations: false`.
- Without a Collector: `otel.metrics: false` and scraping.

### Limitations

- **No OTLP over gRPC**, only OTLP/HTTP (protobuf or JSON). Every Collector supports that by default on port 4318.
- **No baggage**: Servry only propagates `traceparent` and `tracestate`.
- **No automatic instrumentation** of SQLite queries or internal functions. The spans are on HTTP, outgoing calls and event delivery. Spans for database queries come with the PostgreSQL adapter.
- **Not tested with a real Collector or backend.** Testing was done against a local OTLP receiver in the tests: JSON, protobuf with gzip, and decoding the protobuf messages. The messages follow opentelemetry-proto v1. A test with a real Collector on kind is a next step.

## Kubernetes

```bash
docker build -f Containerfile -t <registry>/servry:0.1.0 .
helm install servry deploy/helm/servry -n servry --create-namespace --set image.repository=<registry>/servry
kubectl -n servry exec deploy/servry -- node apps/server/src/cli.ts create-admin --name "Administrator" --email admin@example.org
```

- **Several replicas** with PostgreSQL or MySQL (`replicaCount` above 1, with `database.mode` `simple` or `connector`). The chart then uses a rolling update and a PodDisruptionBudget. With SQLite it keeps one replica (strategy `Recreate`) and refuses more. How the replicas share the work:
  - **Migrations:** replicas that start together migrate one at a time, under a database lock (`pg_try_advisory_lock` in PostgreSQL, `GET_LOCK` in MySQL, on one dedicated connection). The next replica finds the database up to date. `/readyz` only answers after the migration, so a pod gets traffic only then.
  - **Events and TM Forum notifications:** one replica at a time delivers, the holder of a lease in the `_lease` table (`servry.outbox` and `tmf.hub`). It renews the lease every round. A replica that shuts down gives the lease up, so another takes over at once. After a crash, another takes over when the lease expires (30 seconds). Keep the clocks of the nodes in sync (NTP).
  - **Everything else** (the REST API, the web interface, sign-in, SCIM, TM Forum) works on any replica: all state is in the database, and sign-in cookies are signed with the shared `SERVRY_OIDC_SESSION_SECRET`.
  - **Rolling upgrades:** old and new pods run side by side for a moment. A minor release only adds to the schema, so that is safe ([migrations](migrations.md)). A major release may need a stop: its release notes say so.
- **PostgreSQL and MySQL** work as databases since T04 (`SERVRY_DB_URL`, password from `SERVRY_DB_PASSWORD_FILE`). They are tested in CI with PostgreSQL 14 and 17 and MySQL 8.0 and 8.4 (MySQL 8.0.17 or newer is required). The chart offers them as `database.mode` `simple` and `connector` ([installation](installation.md)).
- **Security:** no root, read-only file system, all Linux capabilities dropped, seccomp `RuntimeDefault`, no service account token in the pod.
- **Management port** 9464 (`/healthz`, `/readyz`, `/metrics`) is in the Service, but not in the Ingress.
- **Tested:** `helm lint` and `helm template` with all options, including those for OpenTelemetry and logs, and the output is valid YAML. Not yet run on a real cluster (kind or minikube); that is a next step.

## Next steps

1. **NATS sink** (JetStream).
2. **Alertmanager webhook → cases**, together with ITSM.
3. **Test on kind** in CI: install the chart, probes, an event from start to finish, and an OpenTelemetry Collector that receives traces, metrics and logs.
