# 1. Install

At the end of this chapter Servry runs with PostgreSQL, and you have a first administrator with an API token.
Pick **one** of the three ways. All details and the other variants (an existing database with Compose, SQLite)
are in [Installation](../installation.md).

Use a fixed version, never `latest`: `1.0.0-alpha.10` in the examples below. The
[releases page](https://github.com/Servry/servry/releases) lists the versions; images and charts are signed (see
[Verify a release](../releasing.md#verify-a-release)).

## A. Compose on one host

Needs Docker 24 or newer with Compose v2, or Podman 4.7 or newer with `podman compose`. Compose v2 comes as the
`docker compose` plugin or as the standalone `docker-compose` command; both work, so where the guide says
`docker compose`, type `docker-compose` if that is what you have. The old Compose v1 (`docker-compose` 1.x) does not
work. `docker compose version` or `docker-compose version` tells you which you have.

**On macOS** without Docker Desktop, [Colima](https://github.com/abiosoft/colima) works: `brew install colima docker
docker-compose`. To try Servry in a separate environment that you can throw away afterwards, give it its own Colima
profile:

```bash
colima start --profile servry      # a new VM; docker now talks to it (context colima-servry)
# ... follow this guide ...
colima delete --profile servry     # removes the VM with all containers, volumes and data
docker context use colima          # back to your default Colima environment, if you have one
```

### Quick install with the installer

[`install.sh`](../../install.sh) does steps 1 to 4 below for you. It checks the prerequisites, downloads the
Compose file and settings of one version into a folder, writes `.env` with a random password, starts Servry,
waits until it is healthy and creates the first administrator. It works with `sh` on Linux and macOS, and with
`docker compose`, `docker-compose` or `podman compose`. Running it again changes nothing that already exists.

```bash
mkdir servry && cd servry           # the installation lives in this folder
curl -fsSLO https://raw.githubusercontent.com/Servry/servry/v1.0.0-alpha.10/install.sh
less install.sh                     # read what it does before you run it
sh install.sh --email you@example.org
```

Options: `--dir` (default: the current folder), `--version`, `--email`, `--name`, `--port`, `--bind`, `--project`,
`--demo` (fictional [demo data](../demo-data.md), for example `--demo telecom-b2c,telecom-b2b`), `--reset`; `sh install.sh --help` lists them. Each folder is one installation: run the installer again in the same
folder and it keeps what is there. If the host already has a Servry installation from another folder, the installer
stops and offers three ways on: use that folder, install a second one next to it with its own `--project` and
`--port`, or `--reset`, which deletes the other installation's data after you type its name. Before it starts, it checks that the port (4310 unless
you give `--port`) is free on this machine; afterwards it checks that the address it prints really reaches Servry.
To move an installation to another port, run the installer again in its folder with `--port`. It prints the administrator's API token once. If it stops, the message says why; then
continue with the step below where it stopped, or see [troubleshooting](troubleshooting.md). To let an AI agent
do the installation, see [installing with an AI agent](agent.md).

### Step by step

1. Make a folder and download the Compose file and the example settings of your version:

   ```bash
   mkdir servry && cd servry
   V=v1.0.0-alpha.10
   curl -fsSLO "https://raw.githubusercontent.com/Servry/servry/$V/compose.yaml"
   curl -fsSL -o .env "https://raw.githubusercontent.com/Servry/servry/$V/.env.example"
   ```

2. Set a database password and pin the version in `.env`:

   ```bash
   grep -v '^SERVRY_DB_PASSWORD=' .env > .env.new
   echo "SERVRY_DB_PASSWORD=$(openssl rand -hex 32)" >> .env.new
   echo "SERVRY_VERSION=1.0.0-alpha.10" >> .env.new
   mv .env.new .env
   chmod 600 .env
   ```

   This works the same on Linux and macOS. **Check:** `ls -a` lists `.env` (files that start with a dot are
   hidden from a plain `ls`), and `grep -E '^SERVRY_(DB_PASSWORD|VERSION)=' .env` shows a password of 64 characters
   and the version.

   `.env` holds secrets from now on: keep it out of git and readable only by you.

3. Start Servry and PostgreSQL:

   ```bash
   docker compose up -d
   docker compose ps
   ```

   After half a minute both `servry` and `postgres` are `healthy`. On the first start a one-off container creates
   a TLS certificate for PostgreSQL; Servry checks the database against it.

4. Create the first administrator:

   ```bash
   docker compose exec servry node apps/server/src/cli.ts create-admin --name "Admin" --email admin@example.org
   ```

   It prints an API token (`servry_...`) once. Store it in your password manager.

Servry listens on `127.0.0.1:4310` of the host. Chapter 2 puts a reverse proxy with TLS in front of it.

Three named volumes hold the state: `pgdata` (the database), `pgtls` (its certificate) and `servrydata` (attached
files). `docker compose down` keeps them; `docker compose down -v` deletes them, and with them all your data.

## B. Kubernetes with Helm

Needs Kubernetes 1.29 or newer, Helm 3.8 or newer and a default StorageClass. Optional but recommended: the
[CloudNativePG](https://cloudnative-pg.io) operator, which then runs PostgreSQL with backups and failover.

1. Install the chart with PostgreSQL (`database.mode=simple`):

   ```bash
   kubectl create namespace servry
   kubectl config set-context --current --namespace servry
   helm install servry oci://ghcr.io/servry/charts/servry --version 0.1.10 --set database.mode=simple
   kubectl rollout status deploy/servry --timeout 5m
   ```

   The chart version (`0.1.10`) belongs to Servry `1.0.0-alpha.10`; `helm show chart` shows the `appVersion`.
   With CloudNativePG installed, the chart creates a `Cluster`; otherwise it runs one PostgreSQL StatefulSet with a
   generated password and a private CA.

2. Create the first administrator:

   ```bash
   kubectl exec deploy/servry -- node apps/server/src/cli.ts create-admin --name "Admin" --email admin@example.org
   ```

3. Reach it before you have an ingress:

   ```bash
   kubectl port-forward svc/servry 4310:80
   ```

Keep your settings in a values file (`helm install ... -f servry-values.yaml`) from now on; the next chapters add
to it. All settings are in the chart's [values.yaml](../../deploy/helm/servry/values.yaml).

## C. An existing PostgreSQL or MySQL database

When you already run PostgreSQL 14 or newer, or MySQL 8.0.17 or newer (for example a managed database), let
`servry setup` check the database and write the configuration for Compose or Helm. Create an empty database, a user
that may create tables in it, and a file with the user's password, then:

```bash
docker run --rm -it --user "$(id -u)" -v "$PWD:/work" -w /work ghcr.io/servry/servry:1.0.0-alpha.10 \
  node /app/apps/server/src/setup.ts
```

It asks where Servry runs and how to reach the database, checks the connection, TLS and permissions, creates the
tables, and says what to do next. Then continue with [Compose, connector](../installation.md#compose-connector) or
[Helm, connector](../installation.md#helm-connector), and create the first administrator as above.

## Check

With the token from `create-admin`:

```bash
export SERVRY=http://127.0.0.1:4310
export TOKEN=servry_...                       # the token create-admin printed
curl -fsS -H "Authorization: Bearer $TOKEN" "$SERVRY/api/me"
```

The answer names your administrator with the roles `admin` and `staff`. Open `http://127.0.0.1:4310` in a
browser (for Compose on a remote host: `ssh -L 4310:127.0.0.1:4310 <host>`), choose **Sign in with token** and
paste the token: you see the workspace with an empty case list.

To try Servry with realistic cases first, load fictional [demo data](../demo-data.md), for example telecom
consumers and business customers: `docker compose exec servry node apps/server/src/cli.ts seed telecom-b2c telecom-b2b`.

Next: [2. Configure](2-configure.md).
