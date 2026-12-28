#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Carries out the CloudNativePG backup and point-in-time restore of docs/operations.md in a throwaway Kubernetes
# cluster (for example kind), end to end (T16):
#
#   1. installs cert-manager, the CloudNativePG operator, the Barman Cloud Plugin and SeaweedFS as S3 storage;
#   2. installs Servry with database.mode=simple and database.simple.backup, waits for the first base backup;
#   3. creates user A, notes the time, creates user B and waits until that WAL is archived;
#   4. removes Servry and its database, installs it again with database.simple.recovery at the noted time;
#   5. checks that Servry runs on the restored database, with user A and without user B.
#
# Needs kubectl (pointed at an empty, disposable cluster), helm and curl. Only fictional data is used.
#
#   scripts/test-backup/cnpg.sh
#
# SERVRY_HELM_ARGS holds extra arguments for `helm install`, for example to test an image of your own. In GitHub
# Actions, start the workflow `restore-test` by hand.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
chart="$root/deploy/helm/servry"

CERT_MANAGER_VERSION=v1.19.2
CNPG_VERSION=1.30.2
BARMAN_PLUGIN_VERSION=v0.16.0
SEAWEEDFS_IMAGE=docker.io/chrislusf/seaweedfs:4.56

step() { printf '\n== %s\n' "$*"; }
psql_db() { kubectl exec servry-db-1 -c postgres -- psql -U postgres -d servry -Atc "$1"; }

step "cert-manager $CERT_MANAGER_VERSION"
kubectl apply -f "https://github.com/cert-manager/cert-manager/releases/download/$CERT_MANAGER_VERSION/cert-manager.yaml" >/dev/null
kubectl -n cert-manager rollout status deploy --timeout=300s

step "CloudNativePG $CNPG_VERSION"
kubectl apply --server-side -f "https://raw.githubusercontent.com/cloudnative-pg/cloudnative-pg/release-${CNPG_VERSION%.*}/releases/cnpg-$CNPG_VERSION.yaml" >/dev/null
kubectl -n cnpg-system rollout status deploy/cnpg-controller-manager --timeout=300s

step "Barman Cloud Plugin $BARMAN_PLUGIN_VERSION"
kubectl apply -f "https://github.com/cloudnative-pg/plugin-barman-cloud/releases/download/$BARMAN_PLUGIN_VERSION/manifest.yaml" >/dev/null
kubectl -n cnpg-system rollout status deploy/barman-cloud --timeout=300s

step "SeaweedFS as S3-compatible storage"
access=$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')
secret=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
kubectl create secret generic s3-config --from-literal=s3.json="{\"identities\":[{\"name\":\"servry\",\"credentials\":[{\"accessKey\":\"$access\",\"secretKey\":\"$secret\"}],\"actions\":[\"Admin\",\"Read\",\"Write\",\"List\",\"Tagging\"]}]}" >/dev/null
kubectl create secret generic servry-s3 --from-literal=ACCESS_KEY_ID="$access" --from-literal=ACCESS_SECRET_KEY="$secret" >/dev/null
kubectl apply -f - >/dev/null <<YAML
apiVersion: apps/v1
kind: Deployment
metadata: { name: s3 }
spec:
  selector: { matchLabels: { app: s3 } }
  template:
    metadata: { labels: { app: s3 } }
    spec:
      containers:
        - name: weed
          image: $SEAWEEDFS_IMAGE
          args: ["server", "-dir=/data", "-s3", "-s3.port=8333", "-s3.config=/etc/s3/s3.json"]
          ports: [{ containerPort: 8333 }]
          readinessProbe: { tcpSocket: { port: 8333 }, periodSeconds: 3 }
          volumeMounts: [{ name: config, mountPath: /etc/s3 }, { name: data, mountPath: /data }]
      volumes: [{ name: config, secret: { secretName: s3-config } }, { name: data, emptyDir: {} }]
---
apiVersion: v1
kind: Service
metadata: { name: s3 }
spec: { selector: { app: s3 }, ports: [{ port: 8333 }] }
YAML
kubectl rollout status deploy/s3 --timeout=300s
for _ in $(seq 30); do
  echo "s3.bucket.create -name backups" | kubectl exec -i deploy/s3 -- weed shell -master=localhost:9333 >/dev/null 2>&1 && break
  sleep 3
done

backup=(--set database.mode=simple --set database.simple.cloudNativePG=true
  --set database.simple.backup.enabled=true --set database.simple.backup.destinationPath=s3://backups/servry
  --set database.simple.backup.endpointURL=http://s3.default.svc:8333
  --set database.simple.backup.s3Credentials.secretName=servry-s3)
read -ra extra <<<"${SERVRY_HELM_ARGS:-}"

step "Servry with continuous backup"
helm install servry "$chart" "${backup[@]}" "${extra[@]}" --wait --timeout 10m >/dev/null
kubectl wait cluster/servry-db --for=condition=Ready --timeout=600s
for _ in $(seq 120); do
  phase=$(kubectl get backup -o jsonpath='{.items[0].status.phase}' 2>/dev/null || true)
  [ "$phase" = completed ] && break
  [ "$phase" = failed ] && { kubectl get backup -o yaml; exit 1; }
  sleep 5
done
[ "$phase" = completed ] || { echo "The first base backup did not complete" >&2; kubectl get backup -o yaml; exit 1; }
echo "First base backup completed"

step "User A, the restore point, user B"
kubectl exec deploy/servry -- node apps/server/src/cli.ts create-admin --name "Fictional Before" --email before@example.org | sed -n 1p
sleep 2
target=$(psql_db 'SELECT now()::text')
sleep 2
kubectl exec deploy/servry -- node apps/server/src/cli.ts create-admin --name "Fictional After" --email after@example.org | sed -n 1p
wal=$(psql_db 'SELECT pg_walfile_name(pg_switch_wal())')
for _ in $(seq 60); do
  archived=$(psql_db 'SELECT coalesce(last_archived_wal, $$$$) FROM pg_stat_archiver')
  [[ "$archived" > "$wal" || "$archived" == "$wal" ]] && break
  sleep 3
done
[[ "$archived" > "$wal" || "$archived" == "$wal" ]] || { echo "WAL $wal was not archived (last: $archived)" >&2; exit 1; }
echo "Restore point $target; WAL archived up to $archived"

step "Remove Servry and its database"
helm uninstall servry --wait >/dev/null
kubectl delete cluster servry-db --wait=true
kubectl wait --for=delete pod/servry-db-1 --timeout=300s 2>/dev/null || true

step "Install again, restored to the restore point"
helm install servry "$chart" "${backup[@]}" "${extra[@]}" --set database.simple.backup.serverName=servry-db-2 \
  --set database.simple.recovery.enabled=true --set "database.simple.recovery.targetTime=$target" --wait --timeout 15m >/dev/null
kubectl wait cluster/servry-db --for=condition=Ready --timeout=900s
kubectl rollout status deploy/servry --timeout=300s
users=$(psql_db 'SELECT name FROM "user" ORDER BY name')
echo "$users"
grep -qx "Fictional Before" <<<"$users" || { echo "User A is missing after the restore" >&2; exit 1; }
if grep -qx "Fictional After" <<<"$users"; then echo "User B exists, so the restore did not stop at the restore point" >&2; exit 1; fi
kubectl exec deploy/servry -- node -e "fetch('http://127.0.0.1:9464/readyz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
echo
echo "Backup and point-in-time restore with CloudNativePG: OK"
