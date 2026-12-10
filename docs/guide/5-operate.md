# 5. Operate

At the end of this chapter you know when Servry is healthy, you collect its metrics and logs, and you have made a
backup and restored it once. Do the restore before you need it.

## Health

Servry has a separate management port, **9464**, with:

| Path | Answers 200 when |
|---|---|
| `/healthz` | the process runs |
| `/readyz` | Servry can serve requests (503 while starting or shutting down) |
| `/metrics` | always; metrics in the Prometheus format |

The port is not published to the network, so it stays out of reach of users.

- **Compose:** the `servry` service has a health check on `/readyz`. **Check:** `docker compose ps` shows
  `servry ... (healthy)`. `restart: unless-stopped` restarts Servry after a crash or a reboot.
- **Helm:** the liveness and readiness probes use `/healthz` and `/readyz`. **Check:** `kubectl get pods` shows
  the pods `Running` and `READY 1/1`.

## Metrics and alerts

Important metrics:

| Metric | Watch for |
|---|---|
| `servry_http_requests_total`, `servry_http_request_duration_seconds` | Errors (status 5xx) and slow requests |
| `servry_cases_open`, `servry_cases_sla_breached` | Work piling up, and cases past their SLA deadline |
| `servry_outbox_events`, `servry_outbox_oldest_pending_age_seconds` | CloudEvents the sink does not accept |

- **Compose:** to let Prometheus on the host scrape Servry, publish the port in a `compose.override.yaml` next to
  `compose.yaml` (Compose reads it automatically) and run `docker compose up -d`:

  ```yaml
  services:
    servry:
      ports:
        - "127.0.0.1:9464:9464"
  ```

  Without it, look at the metrics with
  `docker compose exec servry node -e "fetch('http://127.0.0.1:9464/metrics').then(r=>r.text()).then(console.log)"`.
- **Helm:** pods carry `prometheus.io/scrape` annotations. With the Prometheus Operator, set
  `metrics.serviceMonitor.enabled: true`, and `metrics.prometheusRule.enabled: true` for ready-made alerts on the
  event backlog (`ServryEventsBacklog`), given-up events (`ServryEventsDead`) and server errors (`ServryServerErrors`).

## Logs

Servry writes one JSON object per line to standard output, with `time`, `level`, `msg` and, inside a request,
`trace_id`. `SERVRY_LOG_LEVEL` is `info` by default (`debug`, `warn` and `error` also work); `SERVRY_LOG_FORMAT=text`
gives plain lines. Logs do not contain passwords or tokens.

- **Compose:** `docker compose logs -f servry`. Docker keeps logs with its own log driver; set a size limit in the
  Docker daemon configuration for a long-running host.
- **Helm:** `kubectl logs deploy/servry`, collected by your cluster's log collector.

## Traces with OpenTelemetry (optional)

Servry sends traces, metrics and logs through OTLP/HTTP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, for example to an
OpenTelemetry Collector at `http://otel-collector:4318`. With Helm, set `otel.endpoint`. All standard `OTEL_*`
variables work; see [observability](../08-cloud-native-integrations.md#observability-opentelemetry).

## Backup

Everything Servry knows is in the database, plus attached files when they are on disk. Back up both, store the
backup on another machine, and keep the backup from before each upgrade.

- **Compose:** the database with `pg_dump`, and the files in the `servrydata` volume with `tar`:

  ```bash
  docker compose exec -T postgres pg_dump -U servry -d servry -Fc > servry-$(date +%F).dump
  docker compose exec -T servry tar -C /data -czf - . > servry-files-$(date +%F).tgz
  ```

  Run it every night, for example from cron. With attachments in S3, back up the bucket with your storage's own
  tools (versioning or replication) instead of the second line.
- **Helm with `database.mode=simple`:** CloudNativePG makes continuous backups to S3-compatible storage when
  `database.simple.backup` is set. Set it up with [operations: Kubernetes with
  CloudNativePG](../operations.md#kubernetes-with-cloudnativepg).
- **Your own database (connector):** the owner of the database backs it up.

## Restore

Try this once on a test installation, so you know it works and how long it takes.

- **Compose:** with Servry stopped and PostgreSQL running:

  ```bash
  docker compose stop servry
  docker compose exec -T postgres pg_restore -U servry -d servry --clean --if-exists --no-owner --single-transaction < servry-2026-12-06.dump
  docker compose run --rm --no-deps -T servry tar -C /data -xzf - < servry-files-2026-12-06.tgz
  docker compose start servry
  ```

  This works on the same host and on a fresh installation (`docker compose up -d` first).
- **Helm:** restore into a new CloudNativePG cluster from the backup, as in [operations:
  restore](../operations.md#restore).

**Check:** sign in, open a case you know, and download one of its attachments. Then read
[events after a restore](../operations.md#events-after-a-restore): systems that follow Servry's events may have
seen changes that the restore took back.

## More replicas

With PostgreSQL or MySQL, Servry can run as several replicas behind one Service, for availability and rolling
upgrades: set `replicaCount: 2` (or more) in the Helm values. Background work (event delivery, email, the TM Forum
hub) runs on one replica at a time. SQLite allows only one replica.

Next: [6. Upgrade](6-upgrade.md).
