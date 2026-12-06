# Installation

Servry runs with SQLite, PostgreSQL or MySQL ([database: simple or with a connector](09-target-architecture-and-releases.md#database-simple-or-with-a-connector)).
Pick one of the ways below. After installing, create the first administrator and set up
[sign-in](sign-in.md); [SCIM](scim.md) can then keep users and groups in step with your identity provider.

| Way | Database | For |
|---|---|---|
| [Compose](#compose-one-host) | PostgreSQL in the same Compose project | One host, small teams |
| [Helm, simple](#helm-simple) | PostgreSQL run by the chart, through CloudNativePG when it is installed | Kubernetes, without an existing database |
| [Helm, connector](#helm-connector) | An existing PostgreSQL (14+) or MySQL (8.0.17+) | Kubernetes, with a managed or shared database |
| Helm, SQLite (default) | One file on a volume | Trying Servry in Kubernetes |

Passwords never go into a values file, a Compose file or git: they live in `.env` (Compose) or in a Kubernetes
Secret.

## Compose: one host

Needs Docker with Compose, or Podman with `podman compose`.

1. Get [`compose.yaml`](../compose.yaml) and [`.env.example`](../.env.example), copy `.env.example` to `.env` and
   set a database password:

   ```bash
   cp .env.example .env
   sed -i "s|^SERVRY_DB_PASSWORD=.*|SERVRY_DB_PASSWORD=$(openssl rand -base64 32)|" .env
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

## Helm: connector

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

## SQLite in Kubernetes

`database.mode: sqlite` is the default so that installations from before this option keep their data. It stores
one file on a volume and runs one replica. Use it to try Servry; choose `simple` or `connector` for production.
Moving the data from SQLite to PostgreSQL is not automated yet.
