# 08 – Cloud native koppelingen

**Uitgangspunt** (besloten 2 december 2026): Servry zelf hoeft geen CNCF-project te worden. Maar waar Servry iets koppelt, zoals streaming, een database, monitoring of inloggen, ondersteunt het standaard de **cloud native manier**: open standaarden en projecten van de [Cloud Native Computing Foundation](https://www.cncf.io/projects/) (CNCF). Alles blijft open source en gratis.

De code staat in [`packages/core/src/events.ts`](../packages/core/src/events.ts), [`metrics.ts`](../packages/core/src/metrics.ts), [`ops.ts`](../packages/core/src/ops.ts) en [`otel/`](../packages/core/src/otel); de uitrol in [`Containerfile`](../Containerfile) en [`deploy/helm/servry`](../deploy/helm/servry).

## Ontwerpkeuzes

1. **Koppelen via open standaarden, niet via eigen protocollen.** CloudEvents voor gebeurtenissen, het Prometheus-formaat voor metrics, OIDC voor inloggen, OpenTelemetry voor tracing.
2. **Eén afnemer; de broker verspreidt.** Servry levert gebeurtenissen af bij één broker (Knative, Kafka via Strimzi, ...). Verspreiden, filteren en opnieuw proberen richting afnemers is het werk van de broker. Zo blijft Servry eenvoudig en kies je zelf je broker.
3. **Een nette Kubernetes-workload.** Probes, metrics op een aparte poort, geen toegang tot de Kubernetes-API, alleen-lezen bestandssysteem, geen root, netjes afsluiten bij SIGTERM.
4. **Alles optioneel.** Zonder instellingen gedraagt Servry zich als een gewone server; je hebt geen Kubernetes nodig.

## Kaart: behoefte → standaard of CNCF-project → Servry

CNCF-status gecontroleerd op cncf.io op 2 december 2026.

| Behoefte | Standaard / CNCF-project | CNCF-status | In Servry | Stand |
|---|---|---|---|---|
| Gebeurtenissen (formaat) | CloudEvents 1.0 | Graduated | Elke wijziging als `io.servry.<tabel>.created`, `.updated` of `.deleted`, plus domeingebeurtenissen zoals `io.servry.case.status_changed`. Via een transactionele outbox | **Gebouwd** |
| Streaming (Kafka) | Strimzi | Incubating | Afnemer `kafka-bridge` via de Strimzi Kafka Bridge. Sleutel = record, dus volgorde per record | **Gebouwd** |
| Eventing en routering | Knative Eventing, Argo Events, Dapr | Graduated | Afnemer `http` volgens de CloudEvents HTTP-binding. De CRM-webhook ontvangt CloudEvents (structured en binary mode) | **Gebouwd** |
| Metrics | Prometheus (Thanos of Cortex voor langetermijnopslag) | Graduated (Thanos, Cortex: Incubating) | `/metrics` op een aparte poort: HTTP, outbox, open zaken, verlopen SLA's, proces. ServiceMonitor en PrometheusRule in de Helm-chart | **Gebouwd** |
| Health | Kubernetes-probes | Graduated | `/healthz` en `/readyz` (geeft 503 tijdens afsluiten) | **Gebouwd** |
| Uitrol | Kubernetes, Helm | Graduated | Containerfile en Helm-chart | **Gebouwd** |
| GitOps | Argo CD, Flux | Graduated | De Helm-chart werkt direct met beide | Werkt |
| Database | CloudNativePG (PostgreSQL-operator) | Incubating | PostgreSQL-adapter; daarna meerdere replica's en hoge beschikbaarheid | Gepland: volgende grote stap |
| Berichten | NATS | Graduated | Eigen NATS-afnemer (JetStream). Tot die tijd via Knative of Dapr | Gepland |
| Inloggen en rollen | Keycloak (Incubating), Dex (Sandbox), via OIDC | — | OIDC-login; rollen en groepen uit de claims; later SCIM | Gepland |
| Tracing, metrics en logs | OpenTelemetry (OTLP), W3C Trace Context; backends zoals Jaeger en Prometheus | Graduated | Traces, metrics en logs via OTLP/HTTP met de standaard `OTEL_*`-variabelen; `traceparent` in CloudEvents; JSON-logs naar stdout met `trace_id`. Werkt met de Collector en de Operator. Zie [Observability](#observability-opentelemetry) | **Gebouwd** |
| Alerts → zaken | Prometheus Alertmanager | Graduated (onderdeel van Prometheus) | Webhook-ontvanger die alerts omzet in zaken of incidenten, ontdubbeld op fingerprint | Gepland, met ITSM |
| Beleid | Open Policy Agent (Graduated), OpenFGA (Incubating) | — | De eigen rechtenmotor blijft leidend, want die vertaalt naar SQL ([07](07-access-control-model.md)). Export naar OPA/Rego als extra beslispunt en voor audit | Onderzoek |
| Autoschalen | KEDA | Graduated | Na PostgreSQL: schalen op de outbox-achterstand | Later |
| Feature flags | OpenFeature | Incubating | Flags via een OpenFeature-provider | Later |
| Identiteit en certificaten | SPIFFE/SPIRE, cert-manager | Graduated | mTLS naar broker en CRM's | Later |
| Registry en supply chain | Harbor, in-toto | Graduated | Ondertekende images, SBOM per release | Later |
| Beveiliging | Falco (Graduated), Kubescape (Incubating) | — | Chart toetsen aan Kubescape-controls | Later |
| Developer portal | Backstage | Incubating | Plugin: zaken en diensten in Backstage | Later |

**Waar geen CNCF-project bestaat**, koppelt Servry via de gangbare open standaard:

- **Database:** PostgreSQL zelf is geen CNCF-project; CloudNativePG is de cloud native manier om het te draaien en is de eenvoudige variant. Wie een andere SQL-database wil (bijv. Vitess, TiDB of YugabyteDB), gebruikt een connector; zie [09](09-target-architecture-and-releases.md#database-eenvoudig-of-met-connector). SQLite blijft om te proberen en voor tests.
- **CRM's:** via REST, webhooks en CloudEvents ([`crm-connectors`](../packages/crm-connectors)).
- **Monitoring buiten Kubernetes** (bijv. Zabbix): via webhooks.
- Grafana, OpenSearch, Valkey en Trivy zijn open source, maar geen CNCF-project (niet gevonden op cncf.io). Ze mogen gebruikt worden, maar niet als "de cloud native standaard".

## Gebeurtenissen instellen

| Variabele | Betekenis |
|---|---|
| `SERVRY_EVENTS_SINK` | URL van de afnemer. Zonder deze variabele staan gebeurtenissen uit |
| `SERVRY_EVENTS_KIND` | `http` (standaard) of `kafka-bridge` |
| `SERVRY_EVENTS_TOPIC` | Kafka-topic bij `kafka-bridge` (standaard `servry.events`) |
| `SERVRY_EVENTS_TOKEN` | Optioneel bearer-token |
| `SERVRY_EVENTS_SOURCE` | CloudEvents-`source` (standaard `urn:servry:default`; de Helm-chart zet `urn:servry:<release>.<namespace>`) |

**Knative Eventing** (Helm-waarden):

```yaml
events:
  enabled: true
  kind: http
  sink: http://broker-ingress.knative-eventing.svc.cluster.local/servry/default
```

Een afnemer abonneert zich met een Trigger, bijvoorbeeld alleen op statuswijzigingen van zaken:

```yaml
apiVersion: eventing.knative.dev/v1
kind: Trigger
metadata:
  name: escalatie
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
      name: escalatie
```

**Kafka met Strimzi**: een KafkaBridge naast je Kafka-cluster, daarna de Helm-waarden:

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

### Wat er in een gebeurtenis zit

```json
{
  "specversion": "1.0",
  "id": "5f0c3c1e-6d0a-4c8e-9a39-2b8d7c1f4e21",
  "source": "urn:servry:servry.productie",
  "type": "io.servry.case.updated",
  "subject": "case/8d3f…",
  "time": "2026-12-02T09:14:03.120Z",
  "datacontenttype": "application/json",
  "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-5e1f0c9a7b3d2e18-01",
  "data": {
    "table": "case",
    "id": "8d3f…",
    "actor": "u-fatima",
    "record": { "number": "CS0000042", "status": "in_progress", "priority": "2", "...": "..." },
    "changes": { "status": { "from": "new", "to": "in_progress" } }
  }
}
```

`traceparent` is de CloudEvents-extensie voor tracing: de trace van het verzoek dat de wijziging deed. Een broker of afnemer met OpenTelemetry kan zo de keten volgen van verzoek naar workflow. De extensie staat er alleen in als er een trace was, dus als de aanroeper een `traceparent` stuurde of als Servry zelf traces exporteert.

### Garanties

- **Niets verloren, niets te veel.** De gebeurtenis wordt in dezelfde databasetransactie vastgelegd als de wijziging. Wordt de wijziging teruggedraaid, dan is er ook geen gebeurtenis. Is de broker weg, dan wacht de gebeurtenis in de outbox.
- **Minstens één keer (at-least-once).** Na een herstart midden in een aflevering kan een afnemer een gebeurtenis twee keer krijgen; ontdubbel op `id`.
- **Op volgorde.** Servry levert op volgorde af. Bij Kafka komen gebeurtenissen van één record in dezelfde partitie.
- **Opnieuw proberen:** wachttijd 1, 2, 4, ... seconden, hooguit 5 minuten. Na 20 mislukte pogingen wordt een gebeurtenis opgegeven (status `dead`), zodat de rest doorgaat. Daar zijn een metric en een alert voor.
- **Geheime velden** (token-hashes) gaan nooit mee. Voorbeelddata maakt geen gebeurtenissen.
- **Privacy:** gebeurtenissen bevatten persoonsgegevens, zoals namen en e-mailadressen. De broker valt daarmee onder je AVG-verwerking: regel daar ook toegang en bewaartermijn.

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

| Metric | Type | Betekenis |
|---|---|---|
| `servry_http_requests_total{method,route,status}` | counter | Verzoeken per routepatroon (geen id's in labels) |
| `servry_http_request_duration_seconds{method,route}` | histogram | Duur van verzoeken |
| `servry_cases_open{priority,status}` | gauge | Open zaken |
| `servry_cases_sla_breached{sla}` | gauge | Open zaken met een verstreken reactie- of oplosdeadline (zelfde uitkomst als de SLA-badge in de UI; zo getest) |
| `servry_outbox_events{status}` | gauge | Gebeurtenissen die wachten (`pending`) of zijn opgegeven (`dead`) |
| `servry_outbox_oldest_pending_age_seconds` | gauge | Achterstand van de aflevering |
| `servry_events_delivered_total`, `servry_events_delivery_failures_total`, `servry_events_dead_total` | counter | Aflevering per soort afnemer |
| `servry_module_info{module,version}` | gauge | Geladen modules |
| `process_*`, `nodejs_heap_*` | — | Standaard procesmetrics |

Modules leveren eigen metrics via `metrics` in de moduledefinitie; zie [`case-management/src/metrics.ts`](../packages/case-management/src/metrics.ts).

## Observability: OpenTelemetry

Servry ondersteunt **OpenTelemetry** (OTel) via de standaard `OTEL_*`-omgevingsvariabelen uit de OTel-specificatie. Een OpenTelemetry Collector, de OpenTelemetry Operator of een backend die OTLP ontvangt, werkt daardoor zonder iets Servry-specifieks. Servry gebruikt geen npm-pakketten: tracing, OTLP-export (protobuf en JSON) en logging zitten in [`packages/core/src/otel/`](../packages/core/src/otel).

| Signaal | Wat Servry levert |
|---|---|
| **Traces** | <ul><li>Een SERVER-span per HTTP-verzoek: `POST /api/t/:table`, met de attributen `http.route`, `http.response.status_code`, enzovoort.</li><li>CLIENT-spans voor uitgaande aanroepen: CRM-pagina's, Knative en de Kafka Bridge.</li><li>Een PRODUCER-span `send <bestemming>` per aflevering van gebeurtenissen.</li><li>Een binnenkomende `traceparent` (W3C Trace Context) zet de trace van de aanroeper voort.</li><li>Uitgaande aanroepen sturen de `traceparent` mee.</li></ul> |
| **Gebeurtenissen** | Elk CloudEvent krijgt de [Distributed Tracing-extensie](https://github.com/cloudevents/spec/blob/main/cloudevents/extensions/distributed-tracing.md) (`traceparent`, `tracestate`) van het verzoek dat het veroorzaakte. Dat gebeurt ook als Servry zelf niets exporteert. De afleverspan linkt naar die traces. |
| **Metrics** | Dezelfde metrics als op `/metrics` (zie [Metrics](#metrics)), periodiek via OTLP: tellers als monotone som zonder `_total`, histogrammen met grenzen. Na de OTLP-naar-Prometheus-vertaling van de Collector werken dezelfde PromQL-queries. |
| **Logs** | <ul><li>Altijd naar stdout/stderr: JSON in een container (`NODE_ENV=production`), anders leesbare tekst.</li><li>Binnen een verzoek met `trace_id` en `span_id`.</li><li>Met een endpoint gaan dezelfde regels ook als OTLP-logs naar de Collector.</li></ul> |

### Instellingen

Zonder `OTEL_EXPORTER_OTLP_ENDPOINT` exporteert Servry niets. Ook een variant per signaal telt als endpoint. Servry blijft dan ook stil: het blijft geen `localhost:4318` proberen. Zet je `OTEL_TRACES_EXPORTER=otlp` (of `METRICS`, `LOGS`) expliciet zonder endpoint, dan gebruikt Servry wel de standaard uit de specificatie: `http://localhost:4318`.

| Variabele | Standaard | Betekenis |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | — | Basis-URL van de Collector (OTLP/HTTP), bijv. `http://otel-collector:4318`. Servry voegt `/v1/traces`, `/v1/metrics` of `/v1/logs` toe |
| `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_ENDPOINT` | — | Volledige URL per signaal (wordt niet aangevuld) |
| `OTEL_EXPORTER_OTLP_PROTOCOL` (ook per signaal) | `http/protobuf` | `http/protobuf` of `http/json`. `grpc` wordt niet ondersteund: Servry waarschuwt en zet dat signaal uit |
| `OTEL_EXPORTER_OTLP_HEADERS` (ook per signaal) | — | Extra headers, bijv. `authorization=Bearer%20<token>` (waarden percent-gecodeerd) |
| `OTEL_EXPORTER_OTLP_COMPRESSION` (ook per signaal) | `none` | `gzip` of `none` |
| `OTEL_EXPORTER_OTLP_TIMEOUT` (ook per signaal) | `10000` | Milliseconden per export. Bij 429, 502, 503 en 504 probeert Servry het opnieuw, en volgt het `Retry-After` |
| `OTEL_{TRACES,METRICS,LOGS}_EXPORTER` | `otlp` | `otlp` of `none`. Bij metrics mag ook `prometheus`; `/metrics` op de beheerpoort is er altijd |
| `OTEL_SERVICE_NAME` | `servry` | `service.name` |
| `OTEL_RESOURCE_ATTRIBUTES` | — | Extra resource-attributen, bijv. `deployment.environment.name=productie` |
| `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG` | `parentbased_always_on` | Ook `always_on`, `always_off`, `traceidratio`, `parentbased_always_off` en `parentbased_traceidratio` (met bijv. arg `0.1`) |
| `OTEL_PROPAGATORS` | `tracecontext,baggage` | Alleen `tracecontext` (W3C) wordt uitgevoerd; `none` zet doorgeven uit. Baggage wordt geaccepteerd maar niet doorgegeven; voor b3 en jaeger geeft Servry een waarschuwing |
| `OTEL_BSP_*`, `OTEL_BLRP_*` | 5000 / 1000 ms; wachtrij 2048; batch 512 | Batching van spans en logs. Bij een volle wachtrij vallen items weg; dat telt `servry_otel_dropped_total` |
| `OTEL_METRIC_EXPORT_INTERVAL`, `OTEL_METRIC_EXPORT_TIMEOUT` | 60000 / 30000 ms | Metrics-push |
| `OTEL_SDK_DISABLED` | `false` | `true` zet alle export uit |
| `SERVRY_LOG_FORMAT` | `json` in productie, anders `text` | Formaat van de logregels op stdout/stderr |
| `SERVRY_LOG_LEVEL` | `info` | `debug`, `info`, `warn` of `error` |

Servry rapporteert ook over de eigen export, op `/metrics`:

- `servry_otel_exported_total{signal}`;
- `servry_otel_export_failures_total{signal}`;
- `servry_otel_dropped_total{signal}`.

Als de Collector onbereikbaar is, waarschuwt Servry daar hooguit eens per vijf minuten over in de log.

### Voorbeeld: Collector met Jaeger, Prometheus en Loki

Servry stuurt alles naar één Collector, en de Collector verdeelt. In onderstaand voorbeeld zijn Jaeger (traces) en Prometheus (metrics) CNCF-projecten. Loki (logs) is open source, maar geen CNCF-project. Grafana Tempo is een alternatief voor Jaeger.

```yaml
# OpenTelemetry Collector (bijv. via de Helm-chart of de Operator)
receivers:
  otlp:
    protocols:
      http:
        endpoint: 0.0.0.0:4318      # Servry gebruikt OTLP/HTTP
processors:
  batch: {}
exporters:
  otlp/jaeger:                     # Jaeger v2 (en Tempo) ontvangen OTLP rechtstreeks
    endpoint: jaeger-collector.observability.svc:4317
    tls:
      insecure: true
  otlphttp/prometheus:             # Prometheus 3 met --web.enable-otlp-receiver
    endpoint: http://prometheus.observability.svc:9090/api/v1/otlp
  otlphttp/loki:                   # Loki 3 ontvangt OTLP-logs
    endpoint: http://loki.observability.svc:3100/otlp
service:
  pipelines:
    traces:  { receivers: [otlp], processors: [batch], exporters: [otlp/jaeger] }
    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp/prometheus] }
    logs:    { receivers: [otlp], processors: [batch], exporters: [otlphttp/loki] }
```

In de Helm-chart:

```yaml
otel:
  endpoint: http://otel-collector.observability.svc:4318
  # protocol: http/protobuf
  # sampler: parentbased_traceidratio
  # samplerArg: "0.1"
  # headersSecret: { name: otel-auth, key: headers }   # bijv. voor een SaaS-backend
  resourceAttributes:
    deployment.environment.name: productie
logs:
  format: json
```

De chart zet altijd de volgende variabelen, ook zonder endpoint:

- `OTEL_SERVICE_NAME`;
- `OTEL_RESOURCE_ATTRIBUTES` met `k8s.namespace.name`, `k8s.pod.name`, `k8s.node.name`, `k8s.deployment.name` en `service.namespace`, via de downward API.

Bij `otel.protocol: grpc` weigert de chart te renderen.

**Met de OpenTelemetry Operator** kan het ook zonder `otel.endpoint`. Zet daarvoor `podAnnotations: { instrumentation.opentelemetry.io/inject-sdk: "true" }`. De Operator zet dan de `OTEL_*`-variabelen uit je `Instrumentation`-resource in de pod, en Servry leest die gewoon. Let op: het exporter-endpoint in die resource moet OTLP/HTTP zijn (meestal poort 4318), niet gRPC (4317).

**Kies één route voor metrics.** Stuur metrics óf via OTLP óf via een Prometheus-scrape naar dezelfde opslag. Een scrape gaat via de ServiceMonitor of de `prometheus.io`-annotaties. Bij allebei krijg je dubbele reeksen met andere labels. Voorbeelden:

- Met de Collector: `otel.metrics: true` en `metrics.podAnnotations: false`.
- Zonder Collector: `otel.metrics: false` en scrapen.

### Beperkingen

- **Geen OTLP over gRPC**, alleen OTLP/HTTP (protobuf of JSON). Elke Collector ondersteunt dat standaard op poort 4318.
- **Geen baggage**: Servry geeft alleen `traceparent` en `tracestate` door.
- **Geen automatische instrumentatie** van SQLite-queries of interne functies. De spans zitten op HTTP, uitgaande aanroepen en de aflevering van gebeurtenissen. Spans voor databasequeries komen met de PostgreSQL-adapter.
- **Niet getest met een echte Collector of backend.** Er is getest tegen een lokale OTLP-ontvanger in de tests: JSON, protobuf met gzip, en het decoderen van de protobuf-berichten. De berichten volgen opentelemetry-proto v1. Een test met een echte Collector op kind is een volgende stap.

## Kubernetes

```bash
docker build -f Containerfile -t <registry>/servry:0.1.0 .
helm install servry deploy/helm/servry -n servry --create-namespace --set image.repository=<registry>/servry
kubectl -n servry exec deploy/servry -- node apps/server/src/cli.ts create-admin --name "Beheerder" --email beheer@example.org
```

- **Eén replica** zolang Servry op SQLite draait (strategie `Recreate`; de chart weigert meer). Meer replica's komen met PostgreSQL via CloudNativePG.
- **PostgreSQL and MySQL** work as databases since T04 (`SERVRY_DB_URL`, password from `SERVRY_DB_PASSWORD_FILE`); tested in CI with PostgreSQL 14 and 17 and MySQL 8.0 and 8.4 (MySQL 8.0.17 or newer is required). The chart does not offer them yet (T07), and more than one replica waits for T05.
- **Beveiliging:** geen root, alleen-lezen bestandssysteem, alle Linux-capabilities uit, seccomp `RuntimeDefault`, geen serviceaccount-token in de pod.
- **Beheerpoort** 9464 (`/healthz`, `/readyz`, `/metrics`) zit wel in de Service, maar niet in de Ingress.
- **Getest:** `helm lint` en `helm template` met alle opties, ook die voor OpenTelemetry en logs, en de uitvoer is geldige YAML. Nog niet gedraaid op een echt cluster (kind of minikube); dat is een volgende stap.

## Volgende stappen

1. **PostgreSQL in the chart** with an example using CloudNativePG, and multiple replicas with high availability (the adapter itself is done in T04).
2. **OIDC-login** met Keycloak of Dex: rollen en groepen uit het identiteitssysteem.
3. **NATS-afnemer** (JetStream).
4. **Alertmanager-webhook → zaken**, samen met ITSM.
5. **Test op kind** in CI: chart installeren, probes, een gebeurtenis van begin tot eind, en een OpenTelemetry Collector die traces, metrics en logs ontvangt.
