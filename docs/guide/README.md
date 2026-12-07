# Servry guide: install, operate, upgrade

This guide takes you from nothing to Servry in production, and keeps it running. Follow the chapters in order;
each ends with a check, so you know a step worked before you build on it. You do not need to know Servry or
read its source code.

| Chapter | You end up with |
|---|---|
| [1. Install](1-install.md) | Servry and its database running, and a first administrator with an API token |
| [2. Configure](2-configure.md) | A public address with TLS, your teams, SLA policies, customers and email |
| [3. Sign-in](3-sign-in.md) | People signing in with your identity provider (OIDC), and optionally users and groups kept in step (SCIM) |
| [4. Integrate](4-integrate.md) | Other systems working with Servry: REST API, CloudEvents, TM Forum Open APIs, MCP |
| [5. Operate](5-operate.md) | Health checks, metrics, logs, backups and a restore you have tried |
| [6. Upgrade](6-upgrade.md) | A new 1.x version installed, and a way back if something goes wrong |
| [Troubleshooting](troubleshooting.md) | Answers to the problems people run into most |
| [Installing with an AI agent](agent.md) | A prompt that lets a coding agent install and check Servry for you |

## Before you start

Choose where Servry runs. The guide shows each step for the two common ways:

- **Compose on one host** (Docker with Compose, or Podman with `podman compose`). Servry and PostgreSQL in one
  Compose project. Fine for teams up to a few hundred people.
- **Kubernetes with Helm**. Servry from the Helm chart, with PostgreSQL run by the chart (through CloudNativePG
  when it is installed) or a PostgreSQL or MySQL database you already have.

You need:

- a machine or cluster that can pull `ghcr.io/servry/servry` and, for Compose, `docker.io/library/postgres`;
- for production: a DNS name for Servry and a TLS certificate (or a reverse proxy or ingress that gets one);
- `curl` and `openssl` to follow the checks.

Commands that start with `docker compose` run in the folder with `compose.yaml`. Commands that start with
`kubectl` run against the namespace you install into. Replace `servry.example.org` with your own address.

## What you should know about Servry

- **One engine, several modules.** Case Management, email, knowledge base, alerts, CRM connectors and the TM Forum
  APIs are modules; all are on by default. `SERVRY_MODULES` switches some off ([modules](../10-modules-and-packaging.md)).
- **One access-control model.** The web interface, the REST API, the TM Forum APIs and the MCP server all apply
  the same permissions ([access-control model](../07-access-control-model.md)). A token never grants more than
  its user may do.
- **The database is the only state.** Back up the database (and attached files, if they are on disk) and you can
  restore Servry completely.
- **Settings are environment variables.** Secrets come from environment variables or files, never from the
  database or the chart's values.

The reference documents behind this guide are listed in [the docs folder](..), and each module has its own
setup guide (see the [module table in the README](../../README.md#modules)).
