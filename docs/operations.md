# Operations: backup and restore

Each way of [installing Servry](installation.md) has its own backup and restore procedure. All of Servry's data
is in its database, including the event outbox and the TM Forum hub queue, except the contents of
[attachments](attachments.md#backups): those are in object storage or an attachments folder, so back that up as well.
The container keeps nothing else, so a database backup plus the attachments is a full backup; the [restore exercise](#restore-exercise-with-attachments) shows how to check both. Configuration lives in your Helm values or `.env`, and secrets live in your
Secrets or files: keep those under version control or in your secret store, not in the database backup.

| Installation | Backup | Restore | Point in time |
|---|---|---|---|
| [Helm, simple with CloudNativePG](#kubernetes-with-cloudnativepg) | Continuous, to S3-compatible object storage | A new Cluster from the backup | Yes |
| [Helm, simple without CloudNativePG](#kubernetes-without-cloudnativepg) | `pg_dump` | `pg_restore` | No |
| [Compose](#compose) | `pg_dump` | `pg_restore` | No |
| [Connector](#connector-an-existing-database) | By the owner of the database | By the owner of the database | Depends on the database |
| [SQLite](#sqlite-for-trying-servry) | `cli.ts backup` | Copy the file back | No |

Make a backup before every upgrade: migrations only go forward, so going back to an older version means
restoring the backup made before the upgrade ([migrations](migrations.md)). After any restore, read
[events after a restore](#events-after-a-restore).

## Kubernetes with CloudNativePG

With `database.mode: simple` and the [CloudNativePG](https://cloudnative-pg.io) operator, the chart can turn on
continuous backup: PostgreSQL's write-ahead log (WAL) is archived as it is written, and a full base backup is
taken on a schedule. Together they allow a restore to any moment since the oldest base backup. The backups go
to S3-compatible object storage (AWS S3, or an S3-compatible service or server of your choice) through the
[Barman Cloud Plugin](https://cloudnative-pg.io/plugin-barman-cloud/docs/intro/).

The plugin is installed once per cluster, next to the operator and cert-manager, as its documentation
describes. Then:

1. Create a bucket and a Secret with an access key for it:

   ```bash
   kubectl create secret generic servry-s3 \
     --from-literal=ACCESS_KEY_ID=<key id> --from-literal=ACCESS_SECRET_KEY=<secret key>
   ```

   On a cloud with workload identity, leave `s3Credentials.secretName` empty: the pod's identity is then used.
2. Turn backups on in your values:

   ```yaml
   database:
     mode: simple
     simple:
       backup:
         enabled: true
         destinationPath: s3://servry-backups/production
         endpointURL: https://s3.example.org   # empty for AWS S3
         s3Credentials:
           secretName: servry-s3
         retentionPolicy: 30d                   # base backups and WAL older than this are removed
         schedule: "0 0 2 * * *"                # a base backup every night at 02:00 (seconds first)
   ```

   The chart creates an `ObjectStore` and a `ScheduledBackup`, and the first base backup starts right away. With
   a private CA for the object storage, put it in a Secret and set `backup.endpointCA.name`.
3. Check the backups: `kubectl get backup` lists them with their phase. `kubectl cnpg status <release>-servry-db`
   (the [cnpg plugin for kubectl](https://cloudnative-pg.io/documentation/current/kubectl-plugin/)) shows the
   WAL archiving. Alert on failed backups: CloudNativePG exports
   [Prometheus metrics](https://cloudnative-pg.io/documentation/current/monitoring/) for both.

A backup on request: create a `Backup` with `method: plugin` and `pluginConfiguration.name:
barman-cloud.cloudnative-pg.io` for the Cluster, as in the plugin's documentation.

### Restore

CloudNativePG restores by creating a **new** Cluster from the backup. The chart does this when
`database.simple.recovery` is on while the Cluster is created. The Cluster has `helm.sh/resource-policy: keep`, so
remove it yourself:

1. Note the moment to go back to, for example just before a mistake: `2026-12-06 10:00:00+00`. Leave it out to
   restore the latest state.
2. Remove Servry and its database. **This deletes the database's volumes**, so be sure the backup is complete:

   ```bash
   helm uninstall servry
   kubectl delete cluster servry-db          # <release>-servry-db, or servry-db for the release "servry"
   ```

3. Install again with the same values, plus:

   ```yaml
   database:
     simple:
       backup:
         serverName: servry-db-2      # new backups go to a new folder; the old one stays intact
       recovery:
         enabled: true
         serverName: ""               # the folder to restore from; empty = the Cluster's name (the first folder)
         targetTime: "2026-12-06 10:00:00+00"
   ```

   The chart refuses to write new backups to the folder it restores from. To restore from another bucket or
   path, set `recovery.destinationPath`; the endpoint and credentials of `backup` are used.
4. The operator restores the base backup, replays the WAL up to the target time and sets a new password for the
   `servry` user in the Secret `<cluster>-app`. Servry starts when the database is ready.
5. Remove the `recovery` block from your values afterwards. It only acts when the Cluster is created, but keeping
   it makes the next reinstall restore again. For the next restore, `recovery.serverName` is the folder in
   `backup.serverName` (`servry-db-2` here).

The procedure is carried out end to end by [`scripts/test-backup/cnpg.sh`](../scripts/test-backup/cnpg.sh) in a
throwaway cluster (for example kind), with SeaweedFS as S3-compatible storage. The GitHub Actions workflow
`restore-test` runs it in kind; a maintainer starts it by hand.

## Kubernetes without CloudNativePG

Without the operator, the chart runs one PostgreSQL StatefulSet (`<release>-servry-db`). Back it up with
`pg_dump` from inside the pod and keep the dump outside the cluster. Schedule it, for example with a CronJob of
your own, if you need regular backups:

```bash
kubectl exec servry-db-0 -- pg_dump -U servry -d servry -Fc > servry-$(date +%F).dump
```

Restore with Servry stopped:

```bash
kubectl scale deploy/servry --replicas=0
kubectl exec -i servry-db-0 -- pg_restore -U servry -d servry --clean --if-exists --no-owner --single-transaction < servry-2026-12-06.dump
kubectl scale deploy/servry --replicas=1
```

For point-in-time recovery, install CloudNativePG and use the procedure above.

## Compose

The [Compose file](../compose.yaml) keeps PostgreSQL's data in the `pgdata` volume. Back up with `pg_dump` in the
PostgreSQL container, and store the dump on another machine:

```bash
docker compose exec -T postgres pg_dump -U servry -d servry -Fc > servry-$(date +%F).dump
```

`-Fc` is PostgreSQL's compressed custom format, which `pg_restore` reads. Restore with Servry stopped and
PostgreSQL running:

```bash
docker compose stop servry
docker compose exec -T postgres pg_restore -U servry -d servry --clean --if-exists --no-owner --single-transaction < servry-2026-12-06.dump
docker compose start servry
```

`--clean --if-exists` first drops what the dump contains, so tables and data are exactly as they were at the
backup. `--single-transaction` rolls everything back if the restore fails halfway. A restore into a fresh
installation works the same way: start it with `docker compose up -d`, then follow the steps above.

Attached files are in the `servrydata` volume, unless they go to S3-compatible storage. Back them up next to the
dump, and restore them after the database:

```bash
docker compose exec -T servry tar -C /data -czf - . > servry-files-$(date +%F).tgz
docker compose run --rm --no-deps -T servry tar -C /data -xzf - < servry-files-2026-12-06.tgz
```

## Connector: an existing database

With a [connector](installation.md#helm-connector), the owner of the database is responsible for its backup and
restore, with the tools of that database or service (for example PostgreSQL's WAL archiving, or the snapshots
and point-in-time restore of a managed database). What Servry needs:

- **Everything in the database or schema of Servry**, including the tables whose names start with `_servry`
  (migrations, the event outbox) and `tmf_` (the TM Forum hub). A backup of only some tables is not consistent.
- **One consistent moment** for the whole database: a snapshot or a dump in one transaction (`pg_dump` and
  `mysqldump --single-transaction` both do this).
- **The same or a newer database version** on restore, with the same character set and collation for MySQL
  (`utf8mb4` with `utf8mb4_0900_bin`).
- **Servry stopped during a restore**, and a restore before going back to an older Servry version
  ([migrations](migrations.md)).

## SQLite (for trying Servry)

SQLite is not for production. For a quick copy, also while Servry runs:

```bash
node apps/server/src/cli.ts backup servry-2026-12-06.db
```

The command uses SQLite's `VACUUM INTO`, which writes a consistent, compact copy of the database to a new
file. It reads the database from `SERVRY_DB_URL` or `SERVRY_DB`, as the server does. To restore, stop Servry,
replace the database file with the copy, remove any `-wal` and `-shm` files next to it, and start Servry again.
In Kubernetes, run the command with `kubectl exec` and copy the file out with `kubectl cp`.

## Restore exercise with attachments

A restored database is only half of the service desk if the files are missing. Do this exercise before you rely on
Servry, and again after a change to the backups. Use a case and a file with fictional content.

**Agree first who restores what.** The two backups belong together, but they can have different owners:

| Part | Backup | Who restores it |
|---|---|---|
| Database | The procedure for your installation above | Whoever runs Servry, or the owner of the database with a [connector](#connector-an-existing-database) |
| Files on disk | A copy of the attachments folder (Compose: the `servrydata` volume) | Whoever runs Servry |
| Files in S3-compatible storage | A copy of the bucket, for example `aws s3 sync`, or bucket versioning | The owner of the bucket |

Back up the **database first and the files right after it**. A file that was added in between is then an unused copy.
The other way round, the database can name a file that the backup does not have. Do not remove attachments between the
two.

1. **Attach a file** to a case and note its digest. `$TOKEN` is the API token of someone who may change the case. The
   answer holds the `sha256` and the `url` of the file; the digest must equal your own:

   ```bash
   echo "Restore exercise $(date)" > exercise.txt
   sha256sum exercise.txt
   curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: text/plain' \
     --data-binary @exercise.txt "$SERVRY/api/t/case/$CASE/attachments?name=exercise.txt"
   ```

2. **Back up** the database, then the files.
3. **Restore into a fresh environment:** another database, and another folder or bucket. Start Servry there, of the
   same version, with the settings pointing to the restored copies. The original stays untouched. Leave the event sink,
   email and CRM settings out, so the copy does not send anything
   ([events after a restore](#events-after-a-restore)).
4. **Download the file** as someone who may read the case, and compare. `$FILE_URL` is the `url` from step 1. The
   digest must be the same as in step 1:

   ```bash
   curl -sSf -H "Authorization: Bearer $TOKEN" "$RESTORED$FILE_URL" | sha256sum
   ```

5. **Check the permissions** with the token of someone who may not read the case. This must print `404`:

   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $OTHER_TOKEN" "$RESTORED$FILE_URL"
   ```

If step 4 answers "The contents of this attachment are missing", the database was restored but the file was not: check
the folder, the bucket and `SERVRY_ATTACHMENTS_S3_PREFIX`. Remove the restored copy when you are done; it holds the
same data as the original.

The automated tests run the same exercise with a SQLite database, for files on disk and for a stand-in for S3
(`apps/server/test/restore-attachments.test.ts`).

## Events after a restore

Servry sends [CloudEvents](08-cloud-native-integrations.md) from an outbox in its database, and TM Forum notifications
from a queue in the same way. A restore puts the outbox back as it was at the backup, so:

- **Events can be sent again.** An event that was sent after the backup was made is pending again in the
  restored outbox and is delivered a second time, with the **same `id`**. Consumers must deduplicate on the
  CloudEvents `id` (together with `source`), as the CloudEvents specification intends. Most brokers and
  workflow tools can do this, or a consumer can store the ids it has handled.
- **Changes after the backup are gone, and so are their events.** Consumers that kept a copy of records may hold
  newer data than Servry. Systems that synchronise with Servry, such as a CRM or a search index, should
  reconcile after a restore: fetch the current state through the REST API, or rebuild their copy.
- **New events continue after the restored ones.** The ids are random (UUIDs), so a new event never reuses the
  id of an event that was lost.
