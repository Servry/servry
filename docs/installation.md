# Installation

This is the reference. To go from nothing to production step by step, follow [the guide](guide/README.md).

Servry runs with SQLite, PostgreSQL or MySQL ([database: simple or with a connector](09-target-architecture-and-releases.md#database-simple-or-with-a-connector)).
Pick one of the ways below. After installing, create the first administrator and set up
[sign-in](sign-in.md); [SCIM](scim.md) can then keep users and groups in step with your identity provider.
Set up [backups](operations.md) before you rely on it.

| Way | Database | For |
|---|---|---|
| [Compose](#compose-one-host) | PostgreSQL in the same Compose project | One host, small teams |
| [Helm, simple](#helm-simple) | PostgreSQL run by the chart, through CloudNativePG when it is installed | Kubernetes, without an existing database |
| [Helm, connector](#helm-connector) | An existing PostgreSQL (14+) or MySQL (8.0.17+) | Kubernetes, with a managed or shared database |
| [Compose, connector](#compose-connector) | An existing PostgreSQL (14+) or MySQL (8.0.17+) | One host, with a database you already run |
| Helm, SQLite (default) | One file on a volume | Trying Servry in Kubernetes |

Passwords never go into a values file, a Compose file or git: they live in `.env` (Compose), a file of their own
or a Kubernetes Secret. For an existing database, [`servry setup`](#servry-setup-an-existing-database) checks the
database and writes the configuration for you.

## Compose: one host

Needs Docker with Compose, or Podman with `podman compose`.

1. Get [`compose.yaml`](../compose.yaml) and [`.env.example`](../.env.example), copy `.env.example` to `.env` and
   set a database password:

   ```bash
   cp .env.example .env
   grep -v '^SERVRY_DB_PASSWORD=' .env > .env.new && mv .env.new .env
   echo "SERVRY_DB_PASSWORD=$(openssl rand -hex 32)" >> .env && chmod 600 .env
   ```

2. Start Servry and PostgreSQL:

   ```bash
   docker compose up -d
   ```

3. Create the first administrator and keep the API token it prints:

   ```bash
   docker compose exec servry node apps/server/src/cli.ts create-admin --name "Admin" --email admin@example.org
   ```

Servry runs at http://127.0.0.1:4310. Put a reverse proxy with TLS in front of it to reach it from other
machines (`SERVRY_BIND` in `.env` chooses the address the port is published on).

PostgreSQL is only reachable inside the Compose network. On the first start a one-off container creates a TLS
certificate for it in the `pgtls` volume, and Servry checks the server against that certificate
(`sslmode=verify-full`). The data is in the `pgdata` volume; `docker compose down` keeps it, `docker compose down -v`
deletes it. Upgrade by setting `SERVRY_VERSION` in `.env` and running `docker compose up -d` again.

## Helm: simple

1. Optional: install the [CloudNativePG](https://cloudnative-pg.io) operator. When its `Cluster` resource exists,
   the chart lets the operator run PostgreSQL, including its certificates and password. Otherwise the chart runs
   one PostgreSQL StatefulSet itself.
2. Install Servry:

   ```bash
   helm install servry oci://ghcr.io/servry/charts/servry --set database.mode=simple
   ```

3. Create the first administrator:

   ```bash
   kubectl exec deploy/servry -- node apps/server/src/cli.ts create-admin --name "Admin" --email admin@example.org
   ```

Without CloudNativePG, the chart generates a password (Secret `<release>-servry-db-auth`) and a private CA with a
server certificate (Secret `<release>-servry-db-tls`); Servry checks the server against that CA. Both Secrets,
the CloudNativePG `Cluster` and the database volume are kept after `helm uninstall`, so reinstalling finds the
same data. Settings such as the storage size and class are under `database.simple` in
[values.yaml](../deploy/helm/servry/values.yaml). Choose `database.simple.cloudNativePG: true` or `false` to
skip the automatic choice.

## `servry setup`: an existing database

`servry setup` connects Servry to a PostgreSQL or MySQL database you already have. It asks a few questions, checks
the database and writes the configuration: Helm values, a `.env` for [Compose](#compose-connector), or an
environment file for running Servry directly with Node or systemd. Run it from a checkout of Servry with Node 24,
or from the image:

```bash
node apps/server/src/setup.ts
# or, with the image (the current directory is mounted, so the output lands here):
docker run --rm -it --user "$(id -u)" -v "$PWD:/work" -w /work ghcr.io/servry/servry node /app/apps/server/src/setup.ts
```

It asks:

1. where Servry runs: Compose, Kubernetes (Helm) or directly (an environment file);
2. which database: PostgreSQL 14 or newer, or MySQL 8.0.17 or newer;
3. host, port, database and user; for Kubernetes the name of the Secret that will hold the password, otherwise
   the path of a file with the password;
4. TLS: always on with certificate verification, optionally with your own CA file; it can only be turned off for a
   database on the same machine;
5. whether to check the database now. The check connects, reads the version, creates and drops a test table, and
   then creates or updates Servry's tables, so the first start is quick. It needs the password, from a file.

The output never contains the password: only the name of the Secret or the path of the file. The setup says what
to do next, such as the `kubectl create secret` command for the password.

**Without questions** (for CI), give everything as options and add `--yes`:

```bash
node apps/server/src/setup.ts --yes --target helm \
  --db-url 'postgres://servry@db.example.org:5432/servry?sslmode=verify-full' \
  --password-file ./db-password --password-secret servry-db --ca-file ./db-ca.pem
```

| Option | Meaning |
|---|---|
| `--target compose\|helm\|env` | What to write: `.env` for `compose.connector.yaml`, `servry-values.yaml`, or `servry.env` |
| `--db-url URL` | The database, without a password |
| `--password-file PATH` | The password, for the check; Compose and `env` refer to this file |
| `--password-secret NAME[:KEY]` | Helm: the Secret with the password (default `servry-db:password`) |
| `--ca-file PATH`, `--ca-secret NAME[:KEY]` | Your own CA, as a file and (Helm) as a Secret (default `servry-db-ca:ca.crt`) |
| `--output PATH`, `--force` | Where to write, and overwrite an existing file |
| `--no-migrate` | Check, but leave creating the tables to Servry's first start |
| `--no-check` | Write the configuration without connecting, for a database that is only reachable from the cluster |

When the check fails, the setup says why: connection refused, host not found, a certificate that is not trusted
or does not match the host name, a wrong user name or password, a database that does not exist, no permission to
create tables, or a version that is too old. The exit code is 0 on success, 1 when the check fails and 2 for a
wrong option. The tables depend on the modules; set `SERVRY_MODULES` as for the server.

## Helm: connector

`servry setup --target helm` (above) writes the values file for this; the steps below do the same by hand.

1. Create a database and a user for Servry in your PostgreSQL or MySQL server, and a Secret with the password
   (and, if the server's certificate is not signed by a public CA, one with the CA):

   ```bash
   kubectl create secret generic servry-db --from-file=password=./db-password.txt
   kubectl create secret generic servry-db-ca --from-file=ca.crt=./db-ca.pem   # optional
   ```

2. Install Servry with the URL without the password:

   ```bash
   helm install servry oci://ghcr.io/servry/charts/servry \
     --set database.mode=connector \
     --set 'database.connector.url=postgres://servry@db.example.org:5432/servry?sslmode=verify-full' \
     --set database.connector.passwordSecret.name=servry-db \
     --set database.connector.caSecret.name=servry-db-ca
   ```

   For MySQL: `mysql://servry@db.example.org:3306/servry?ssl-mode=verify-identity`.

3. Create the first administrator as above.

The chart refuses a URL with a password in it. Servry needs permission to create tables in its database; it
creates and migrates them at start-up ([migrations](migrations.md)).

## Compose: connector

[`compose.connector.yaml`](../compose.connector.yaml) runs Servry alone, against a database you already run.

1. Put the database password in a file that only you can open and that user 1000 (the user in the container)
   can read, then run the setup:

   ```bash
   node apps/server/src/setup.ts --target compose
   ```

   It writes `.env` with `COMPOSE_FILE=compose.connector.yaml`, the database URL and the paths of the password
   file (`DB_PASSWORD_FILE`) and of an optional CA file (`DB_CA_FILE`). Compose mounts both as secrets.
2. Start Servry with `docker compose up -d` and create the first administrator as for [Compose](#compose-one-host).

## SQLite in Kubernetes

`database.mode: sqlite` is the default so that installations from before this option keep their data. It stores
one file on a volume and runs one replica. Use it to try Servry; choose `simple` or `connector` for production.
Moving the data from SQLite to PostgreSQL is not automated yet.
