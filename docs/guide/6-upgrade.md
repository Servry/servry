# 6. Upgrade

At the end of this chapter Servry runs a newer 1.x version, and you know how to go back if something goes wrong.

## How upgrades work

- **Versions.** Servry follows [Semantic Versioning](https://semver.org). Within 1.x you can upgrade from any version
  directly to any later one; Servry runs every migration in between. The [changelog](../../CHANGELOG.md) lists
  what changed per version, and the [releases](https://github.com/Servry/servry/releases) page has each image and
  chart version.
- **Migrations run by themselves** when the new version starts, before it accepts requests. They only add: tables,
  columns and indexes are created, never renamed or removed.
- **There is no way down.** An older version refuses to start on a database that a newer minor version migrated.
  To go back, you restore the backup made before the upgrade. So **make a backup first** ([chapter 5](5-operate.md#backup)).

## Before you upgrade

1. Read the changelog entries between your version and the new one, especially **Upgrade notes**.
2. Make a backup and copy it off the host.
3. Note your current version: `docker compose exec servry node apps/server/src/main.ts migrate-status` shows the
   running version and the version that last migrated the database.

## Upgrade with Compose

Set the new version in `.env`, and pull and start it:

```bash
grep -v '^SERVRY_VERSION=' .env > .env.new && mv .env.new .env && chmod 600 .env
echo "SERVRY_VERSION=1.0.1" >> .env                            # the version you upgrade to
docker compose pull servry
docker compose up -d
```

Compose replaces the container; Servry is away for the few seconds it takes to start and migrate. Also compare your
`compose.yaml` with the one of the new version (`curl -fsSLO
https://raw.githubusercontent.com/Servry/servry/v1.0.1/compose.yaml`, after saving your own): the changelog says
when it changed.

## Upgrade with Helm

```bash
helm upgrade servry oci://ghcr.io/servry/charts/servry --version <chart version> -f servry-values.yaml
kubectl rollout status deploy/servry
```

The chart version belongs to one Servry version (the releases page lists both). With more than one replica on
PostgreSQL or MySQL, the pods are replaced one by one: one migrates under a database lock, the others wait, and
Servry stays reachable.

## Check

```bash
docker compose ps                                                    # servry ... (healthy)
docker compose exec servry node apps/server/src/main.ts migrate-status
```

`migrate-status` shows the new version for both Servry and the database's `schema_version`, and lists no pending
migrations. With Helm: `kubectl exec deploy/servry -- node apps/server/src/main.ts migrate-status`. Then sign in and
open a case you know.

## Going back

If the new version does not start, or does not work well enough, go back to the version before:

- **Compose:** stop Servry, restore the backup made before the upgrade, and start the old version:

  ```bash
  docker compose stop servry
  grep -v '^SERVRY_VERSION=' .env > .env.new && mv .env.new .env && chmod 600 .env
  echo "SERVRY_VERSION=1.0.0" >> .env                            # the version you came from
  docker compose exec -T postgres pg_restore -U servry -d servry --clean --if-exists --no-owner --single-transaction < servry-before-upgrade.dump
  docker compose up -d
  ```

- **Helm:** restore the database from the backup made before the upgrade ([operations: restore](../operations.md#restore)),
  then `helm rollback servry`.

Changes made in Servry after the upgrade are lost with the restore, so decide quickly. If the old version starts
without a restore (within the same minor version it may), you still need the restore when the new version
changed data.

If Servry refuses to start after an upgrade, its log says why and what to do. See
[troubleshooting](troubleshooting.md#servry-does-not-start-after-an-upgrade).
