{{/* SPDX-License-Identifier: AGPL-3.0-or-later */}}

{{- define "servry.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "servry.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "servry.selectorLabels" -}}
app.kubernetes.io/name: {{ include "servry.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "servry.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "servry.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: servry
{{- end }}

{{- define "servry.image" -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) }}
{{- end }}

{{- define "servry.claimName" -}}
{{- default (include "servry.fullname" .) .Values.persistence.existingClaim }}
{{- end }}

{{/* The name of the PostgreSQL that the chart runs itself (database.mode: simple). */}}
{{- define "servry.dbName" -}}
{{- printf "%s-db" (include "servry.fullname" . | trunc 60 | trimSuffix "-") }}
{{- end }}

{{/* true when database.mode is simple and the CloudNativePG operator should run the database. */}}
{{- define "servry.useCnpg" -}}
{{- $want := toString .Values.database.simple.cloudNativePG -}}
{{- if and (eq .Values.database.mode "simple") (or (eq $want "true") (and (eq $want "auto") (.Capabilities.APIVersions.Has "postgresql.cnpg.io/v1/Cluster"))) -}}
true
{{- end -}}
{{- end }}

{{/* Fails on database settings that cannot work. */}}
{{- define "servry.checkDatabase" -}}
{{- $mode := .Values.database.mode -}}
{{- if not (has $mode (list "sqlite" "simple" "connector")) }}
{{- fail "database.mode must be sqlite, simple or connector." }}
{{- end }}
{{- if eq $mode "connector" }}
{{- if or (not .Values.database.connector.url) (not .Values.database.connector.passwordSecret.name) }}
{{- fail "database.mode connector requires database.connector.url and database.connector.passwordSecret.name (see docs/installation.md)." }}
{{- end }}
{{- if regexMatch "://[^/@]*:[^/@]*@" .Values.database.connector.url }}
{{- fail "database.connector.url must not contain a password; put it in the Secret of database.connector.passwordSecret." }}
{{- end }}
{{- end }}
{{- $b := .Values.database.simple.backup -}}
{{- $r := .Values.database.simple.recovery -}}
{{- if and (or $b.enabled $r.enabled) (not (include "servry.useCnpg" .)) }}
{{- fail "database.simple.backup and database.simple.recovery need database.mode simple with CloudNativePG; without it, back up with pg_dump (docs/operations.md)." }}
{{- end }}
{{- if and $b.enabled (not $b.destinationPath) }}
{{- fail "database.simple.backup.enabled requires database.simple.backup.destinationPath, for example s3://bucket/servry." }}
{{- end }}
{{- if and $r.enabled (not (or $r.destinationPath $b.destinationPath)) }}
{{- fail "database.simple.recovery.enabled requires database.simple.recovery.destinationPath or database.simple.backup.destinationPath." }}
{{- end }}
{{- if and $b.enabled $r.enabled (eq ($r.destinationPath | default $b.destinationPath) $b.destinationPath) (eq ($b.serverName | default "") ($r.serverName | default "")) }}
{{- fail "After a restore, write new backups to another folder: set database.simple.backup.serverName to a new name (for example servry-db-2), different from database.simple.recovery.serverName." }}
{{- end }}
{{- if and $b.retentionPolicy (not (regexMatch "^[1-9][0-9]*[dwm]$" $b.retentionPolicy)) }}
{{- fail "database.simple.backup.retentionPolicy must look like 30d, 4w or 6m." }}
{{- end }}
{{- end }}

{{/* The configuration of a Barman Cloud Plugin ObjectStore, for the destination given as the argument "path". */}}
{{- define "servry.barmanConfiguration" -}}
{{- $b := .root.Values.database.simple.backup -}}
destinationPath: {{ .path | quote }}
{{- with $b.endpointURL }}
endpointURL: {{ . | quote }}
{{- end }}
{{- if $b.endpointCA.name }}
endpointCA:
  name: {{ $b.endpointCA.name | quote }}
  key: {{ $b.endpointCA.key | quote }}
{{- end }}
s3Credentials:
{{- if $b.s3Credentials.secretName }}
  accessKeyId:
    name: {{ $b.s3Credentials.secretName | quote }}
    key: {{ $b.s3Credentials.accessKeyIdKey | quote }}
  secretAccessKey:
    name: {{ $b.s3Credentials.secretName | quote }}
    key: {{ $b.s3Credentials.secretAccessKeyKey | quote }}
  {{- with $b.s3Credentials.regionKey }}
  region:
    name: {{ $b.s3Credentials.secretName | quote }}
    key: {{ . | quote }}
  {{- end }}
{{- else }}
  inheritFromIAMRole: true
{{- end }}
wal:
  compression: {{ $b.compression | quote }}
data:
  compression: {{ $b.compression | quote }}
{{- end }}

{{/* "<secret>|<key>" of the database CA that Servry checks the server certificate with, or empty. */}}
{{- define "servry.dbCa" -}}
{{- if include "servry.useCnpg" . -}}
{{ include "servry.dbName" . }}-ca|ca.crt
{{- else if eq .Values.database.mode "simple" -}}
{{ include "servry.dbName" . }}-tls|ca.crt
{{- else if and (eq .Values.database.mode "connector") .Values.database.connector.caSecret.name -}}
{{ .Values.database.connector.caSecret.name }}|{{ .Values.database.connector.caSecret.key }}
{{- end -}}
{{- end }}
