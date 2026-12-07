---
type: added
pr: 85
breaking: false
---
`install.sh`: installs Servry with PostgreSQL on one host in one command (`sh install.sh --email you@example.org`). It checks the prerequisites, works with `docker compose`, standalone `docker-compose` (v2 or later) or `podman compose` on Linux and macOS, writes `.env` with a random password, waits until Servry is healthy and creates the first administrator. Running it again keeps the existing installation. `docs/guide/agent.md` has a prompt that lets a coding agent install and check Servry by following the guide.
