# T06 — `servry setup`: choosing a database with a short setup

status: review
owner: Claude
release: Servry 1.0 · milestone production-ready
depends on: T04

## Goal
The connector variant from [docs/09](../docs/09-target-architecture-and-releases.md#setup-with-a-connector): choose an existing database and configure Servry with a few questions.

## Scope
- CLI command `servry setup` (`apps/server/src/setup.ts`, with `node:readline`). Questions:
  1. where Servry runs (Compose or Kubernetes);
  2. which database family (PostgreSQL or MySQL);
  3. host, port, database, user; the password through a file or a Kubernetes Secret (the setup asks for the name, not for the password itself to put in the configuration);
  4. TLS (required by default, with certificate verification);
  5. check: connect, version, permission to create tables, migrate.
- **Without questions** using options (`--db-url`, `--password-file`, `--target compose|helm`, `--yes`), for CI.
- **Output:** a Helm values file or a `.env` for Compose. Never a password in the output file.
- Clear messages for common errors (connection refused, wrong password, certificate mismatch, insufficient permissions, version too old).

## Acceptance criteria
- Tests for the non-interactive path against SQLite and (when the test variables are set) PostgreSQL and MySQL.
- A test: the output file never contains the password.
- The README and docs/09 describe the command.
