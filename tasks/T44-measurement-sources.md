# T44 — Connect measurement sources

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T42

## Goal
Servry knows the last measured state of each part of a service, and how old that measurement is.

## Scope
- A standard interface for measurement sources, with source and timestamp on every state. Product-specific adapters are optional and sit behind it.
- First adapters: modem management (GenieACS), internet sessions (FreeRADIUS accounting), metrics (Prometheus) and the line status of a network partner.
- Only the latest state and its changes are stored in Servry. Time series stay in the monitoring system.
- A maximum age per source; after that the state is `unknown`.

## Acceptance criteria
- Every part of a service in the simulator shows its latest state, or `unknown` when the measurement is too old.
- A source that is down never makes a service look healthy.
- Credentials come from the environment or files and never appear in logs.

## Not in scope
- Storing time series, inspecting the content of traffic, and anomaly detection.
