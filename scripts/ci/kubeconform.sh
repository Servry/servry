#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Renders the Helm chart with the default values and with every optional resource switched on, and validates the
# manifests against the Kubernetes JSON schemas with kubeconform (T28). Needs helm and curl; installs a pinned,
# checksum-verified kubeconform when it is not on the PATH. The ODA Canvas Component (T11) has no schema in the CRD
# catalog, so that run checks every other resource and skips the Component itself.
#
#   scripts/ci/kubeconform.sh [chart-dir-or-package]
set -eu

chart=${1:-deploy/helm/servry}
KUBECONFORM_VERSION=v0.8.0
KUBECONFORM_SHA256=9bc2bffbf71f261128533edaf912153948b7ff238f9a531ae6d34466ec287883 # kubeconform-linux-amd64.tar.gz

if ! command -v kubeconform >/dev/null 2>&1; then
  dir=$(mktemp -d)
  curl -fsSL -o "$dir/kubeconform.tar.gz" \
    "https://github.com/yannh/kubeconform/releases/download/$KUBECONFORM_VERSION/kubeconform-linux-amd64.tar.gz"
  echo "$KUBECONFORM_SHA256  $dir/kubeconform.tar.gz" | sha256sum -c -
  tar -xzf "$dir/kubeconform.tar.gz" -C "$dir" kubeconform
  PATH="$dir:$PATH"
fi

validate() {
  echo "== helm template $*"
  helm template servry "$chart" "$@" |
    kubeconform -strict -summary ${KUBECONFORM_SKIP:+-skip "$KUBECONFORM_SKIP"} \
      -schema-location default \
      -schema-location 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
}

validate
validate \
  --set ingress.enabled=true \
  --set metrics.serviceMonitor.enabled=true \
  --set metrics.prometheusRule.enabled=true \
  --set events.enabled=true --set events.sink=http://broker.example.org \
  --set otel.endpoint=http://otel-collector.example.org:4318 \
  --set servry.crmSecretName=servry-crm \
  --set oidc.enabled=true --set oidc.issuer=https://sso.example.org/realms/servry \
  --set oidc.redirectUri=https://servry.example.org/api/auth/oidc/callback --set oidc.secret.name=servry-oidc \
  --set 'oidc.audience[0]=servry-api' --set 'oidc.defaultRoles[0]=agent' \
  --set 'oidc.roleMap.servry-admins[0]=admin' --set 'oidc.groupMap.helpdesk[0]=g-support'
# The database variants (T07): PostgreSQL in the chart, and an existing database through a connector. The
# CloudNativePG Cluster is validated against its schema in the CRD catalog.
validate --set database.mode=simple
# More replicas (T05): RollingUpdate and a PodDisruptionBudget.
validate --set database.mode=simple --set replicaCount=3
validate --set database.mode=simple --api-versions postgresql.cnpg.io/v1/Cluster
# Backups through the Barman Cloud Plugin (T16), and a Cluster restored from them, validated the same way.
validate --set database.mode=simple --api-versions postgresql.cnpg.io/v1/Cluster \
  --set database.simple.backup.enabled=true --set database.simple.backup.destinationPath=s3://backups/servry \
  --set database.simple.backup.endpointURL=https://s3.example.org --set database.simple.backup.s3Credentials.secretName=servry-s3 \
  --set database.simple.backup.endpointCA.name=s3-ca --set database.simple.backup.serverName=servry-db-2 \
  --set database.simple.recovery.enabled=true --set 'database.simple.recovery.targetTime=2026-12-06 10:00:00+00'
validate --set database.mode=connector \
  --set 'database.connector.url=postgres://servry@db.example.org:5432/servry?sslmode=verify-full' \
  --set database.connector.passwordSecret.name=servry-db --set database.connector.caSecret.name=servry-db-ca
KUBECONFORM_SKIP=Component validate \
  --set oda.enabled=true \
  --api-versions oda.tmforum.org/v1/Component
