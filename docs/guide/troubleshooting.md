# Troubleshooting

Start with the log: `docker compose logs --tail 50 servry` or `kubectl logs deploy/servry`. Servry says in the log
why it refuses something, without showing secrets or data.

## Installation

**`Set SERVRY_DB_PASSWORD in .env`.** Compose cannot find the password. Run the command in the folder with
`compose.yaml` and `.env`, and check that `.env` has `SERVRY_DB_PASSWORD=...` without spaces around `=`.

**Servry restarts with `password authentication failed` (code `28P01`).** PostgreSQL sets its password only when it
creates the database, the first time. This happens when you changed the password in `.env` later, or when an earlier
installation on the same host left its volumes behind: the Compose project is called `servry` unless `.env` sets `COMPOSE_PROJECT_NAME`, so its volumes
are shared by every folder. For a new installation without data, remove the old volumes with `docker compose down -v`
and start again, or give the new installation its own project name with `COMPOSE_PROJECT_NAME=servry2` in its
`.env` (the installer does this with `--project`). To keep the data, change the password in PostgreSQL as well:
`docker compose exec postgres psql -U servry -d servry -c "ALTER USER servry PASSWORD '<new password>'"`, then
`docker compose up -d`.

**`http://127.0.0.1:4310` does not answer.** Check `docker compose ps`: Servry must be `(healthy)`. Compose
publishes the port on `127.0.0.1` only; set `SERVRY_BIND=0.0.0.0` in `.env` to reach it from other machines, or
better, put a reverse proxy with TLS in front ([chapter 2](2-configure.md#public-address-and-tls)). Use
`SERVRY_PORT` if 4310 is taken.

**I lost the administrator token.** Issue a new one; the old one then stops working:
`docker compose exec servry node apps/server/src/cli.ts create-token --email admin@example.org` (with Helm:
`kubectl exec deploy/servry -- node apps/server/src/cli.ts create-token --email ...`). It works for active
administrators; other users get a new token from an administrator (`POST /api/users/<id>/token`).

**The token is not accepted on the sign-in page.** Check that you opened the address the installer printed, with
its port: another program on another port does not know the token. Then check the token itself:
`curl -s -H "Authorization: Bearer <token>" http://127.0.0.1:4310/api/me` shows the administrator. Running the
installer again does not make a new token for an existing administrator; use `create-token` above.

## API

**`403 Field 'id' is managed by the system`** (or another field). The field is filled in by Servry, or the user may
not set it. Leave it out; `GET /api/meta` shows which fields the user may fill in.

**`404` for a record that exists.** The user may not see it. Servry answers 404 instead of 403, so it does not reveal
that the record exists. An administrator can open the record in the web interface and use **Why do I have access?** in the **Access** card, choosing the user, or call `GET /api/access/explain`.

**An empty list.** Same cause: lists show only what the user may see. Check the user's roles with
`GET /api/me` using their token.

## Sign-in

**"Signing in did not work" after the provider.** The log line `OIDC sign-in refused: ...` gives the reason:

- `no Servry user is linked to this subject`: the person has no Servry user with their subject. Link them, or turn
  on automatic creation ([chapter 3](3-sign-in.md#who-may-sign-in)).
- `missing, expired, reused or mismatched state`: the sign-in took longer than ten minutes, or the browser came back
  on another address than the one it started on. Open Servry on exactly the address in
  `SERVRY_OIDC_REDIRECT_URI` and try again.
- a message about `iss`, `aud` or the signature: `SERVRY_OIDC_ISSUER` or `SERVRY_OIDC_CLIENT_ID` does not match the
  provider. The issuer must be exactly the `issuer` in `<issuer>/.well-known/openid-configuration`.

**The provider shows "invalid redirect URI".** Register exactly `SERVRY_OIDC_REDIRECT_URI` at the provider,
including `https` and without a trailing slash.

**I am signed in but the page stays on the sign-in screen.** With a redirect URI on `https`, the session cookie is
`Secure`, so Servry must be opened over `https`. Check that the proxy passes the original `Host` header.

**Someone who left can still sign in.** Deactivate the user in Servry (`active: false`) or through SCIM: their next
request is refused, with a session or a token.

## Events and email

**The sink receives no events.** The start-up log must say `Events (CloudEvents) via http to <sink>`. If it does, see
`servry_outbox_events` and the log for delivery errors: Servry retries with growing pauses and keeps the order, so
one refused event holds back the rest. After 20 failed attempts it gives up on that event and continues.

**Email is not sent.** Outgoing email needs `SERVRY_SMTP_HOST`. Messages that failed are in
`/api/t/mail_message?filter={"status":"failed"}` with the error; see [email](../email.md).

## Upgrades

### Servry does not start after an upgrade

Servry refuses to start on a database it cannot handle, and the log says what to do:

- **The database is newer than this version** (for example after going back to an older version without a
  restore): start the newer version again, or restore the backup made before the upgrade
  ([chapter 6](6-upgrade.md#going-back)).
- **A migration failed:** on PostgreSQL and SQLite a failed migration leaves nothing behind and runs again at the next
  start. If it keeps failing, restore the backup, start the old version, and report the log message as an issue.

`migrate-status` tells you, read-only, whether this version may start and which migrations are pending.

## Getting help

Search or open an issue at [github.com/Servry/servry/issues](https://github.com/Servry/servry/issues). Include the
version, how you installed (Compose or Helm, which database), and the relevant log lines. Remove tokens, passwords
and personal data first. Report security problems privately, as described in [SECURITY.md](../../SECURITY.md).
