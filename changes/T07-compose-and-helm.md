---
type: added
pr: 60
---
Ready-made installations with PostgreSQL: `compose.yaml` runs Servry with PostgreSQL on one host (password in `.env`, TLS between them with a generated certificate), and the Helm chart has `database.mode`: `simple` runs PostgreSQL in the chart (through CloudNativePG when its operator is installed, otherwise a StatefulSet with a generated password and TLS certificate), `connector` uses an existing PostgreSQL or MySQL with the password from a Secret. `sqlite` stays the default, so existing installations keep their data. See docs/installation.md.
