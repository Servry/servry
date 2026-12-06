---
type: added
pr: 61
breaking: false
---
`servry setup` (`node apps/server/src/setup.ts`) connects Servry to an existing PostgreSQL or MySQL database: with a few questions or with options for CI, it checks the connection, TLS, version and permissions, prepares the tables and writes Helm values, a `.env` for the new `compose.connector.yaml`, or an environment file, never with the password in it. Database connection errors now keep the underlying network or certificate error code, so the setup can explain a refused connection or an untrusted certificate.
