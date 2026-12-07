---
type: changed
pr: 81
breaking: false
---
Compose: every setting in `.env` now reaches Servry (`env_file`), so sign-in (`SERVRY_OIDC_*`), email (`SERVRY_SMTP_*`), events and `SERVRY_PUBLIC_URL` work by adding them to `.env`. Attached files are kept in a new `servrydata` volume (`SERVRY_ATTACHMENTS_DIR=/data/attachments`), in `compose.yaml` and `compose.connector.yaml`; before, Compose installations with PostgreSQL had no attachment storage. `.env.example` lists the optional settings. Download the new Compose file when you upgrade. A new step-by-step guide in `docs/guide/` covers installing, configuring, sign-in, integrating, operating and upgrading.
