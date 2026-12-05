# Changelog

All notable changes to Servry are recorded in this file. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and Servry uses
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). One version covers every package, the
container image and the application version of the Helm chart. See [docs/releasing.md](docs/releasing.md).

## [Unreleased]

Changes that are merged but not released yet are in [`changes/`](changes/), one file per pull request.
`npm run release:prepare` bundles them into a new section below when a release is prepared.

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
