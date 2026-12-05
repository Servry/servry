# T28 — Release pipeline: versioning, changelog and signed artifacts

status: klaar
door: Claude (Opus 5.5)
oplevering: Servry 1.0 · before milestone TM Forum edge (alpha 1)
afhankelijk van: — (build and dry-run work can start in parallel with T29)

## Goal
A release is one tag `vX.Y.Z` on `main`. The tag starts a workflow that checks the release, builds and signs the container image and the Helm chart, and publishes a GitHub Release with the changelog. Anyone can verify what they install.

The release policy behind this task is in [docs/releasing.md](../docs/releasing.md) (written in this task) and was decided on 2026-12-05 (see [docs/06](../docs/06-risicos-en-beslissingen.md#decision-log)).

## Scope

### Versioning
- One product version following [SemVer 2.0](https://semver.org/). Pre-releases: `1.0.0-alpha.1`, `-beta.1`, `-rc.1`.
- All `@servry/*` packages and the root `package.json` carry the product version (lockstep). The Helm chart keeps its own `version`; `appVersion` is the product version.
- `scripts/release-prepare.ts`, run as `npm run release:prepare -- <version> [--chart <chart-version>]`:
  - validates the version (SemVer, higher than the current one);
  - sets the version in the root `package.json`, every `packages/*/package.json` and `apps/*/package.json`, and in `package-lock.json`;
  - sets `appVersion` in `deploy/helm/servry/Chart.yaml` and bumps the chart `version` (patch by default, or the given `--chart`);
  - bundles the files in `changes/` into a new section of `CHANGELOG.md` (version and date, grouped by type, "Upgrade notes" first) and deletes those files;
  - changes nothing when a check fails, and prints what it would change with `--dry-run`.
- `scripts/release-check.ts`: fails when the tag (from `GITHUB_REF_NAME`) does not match every version above.

### Changelog
- `CHANGELOG.md` in [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format, starting with an "Unreleased" note and the existing `0.1.0` state.
- `changes/README.md` explains the format. One file per pull request, for example `changes/T08-tmf621.md`:

  ```markdown
  ---
  type: added        # added | changed | deprecated | removed | fixed | security
  pr: 14
  breaking: false    # true adds the text below to "Upgrade notes"
  ---
  TMF621 Trouble Ticket: create, search and follow cases through the TM Forum API.
  ```
- New CI check `changelog` (`scripts/changelog-check.ts`): on a pull request that changes `packages/`, `apps/`, `deploy/` or `Containerfile`, there must be at least one new valid file in `changes/`. The label `no-changelog` skips the check. The check also validates the front matter of every file in `changes/`.
- Add a checkbox for the change file to `.github/pull_request_template.md`.

### Artifacts
| Artifact | Location | Tags |
|---|---|---|
| Container image | `ghcr.io/${{ github.repository_owner }}/servry` | Stable: `X.Y.Z`, `X.Y`, `X`, and `latest` only for the highest stable version. Pre-release: only the full version. Every push to `main`: `edge` and `sha-<short sha>` |
| Helm chart | `oci://ghcr.io/${{ github.repository_owner }}/charts/servry` | Chart version |
| Source and checksums | GitHub Release | `servry-X.Y.Z.tar.gz`, `SHA256SUMS`, `SHA256SUMS.sig`/`.pem` |

- Image for `linux/amd64` and `linux/arm64`, with SBOM (SPDX) and provenance attestation from `docker/build-push-action`.
- Sign image, chart and `SHA256SUMS` keyless with cosign (GitHub OIDC). Document the `cosign verify` command in `docs/releasing.md`.
- Pin the base image in the `Containerfile` to a version and digest (`node:24.x.y-alpine@sha256:...`).
- `values.yaml`: default `image.repository` points to the published image; remove the "no public image yet" comment.
- The GitHub Release body is the new `CHANGELOG.md` section, plus the image digest, the `helm install` command and the verify commands. Pre-releases are marked as pre-release.

### Workflows
- `.github/workflows/release.yml`, triggered by tags `v*` and by `workflow_dispatch` with an input `dry_run` (default `true`) that builds everything but pushes and publishes nothing. Gates before publishing, all on the tagged commit:
  1. `release-check`;
  2. `npm test`, `npm run regels`, `helm lint`;
  3. build the image, start it, `/healthz` and `/readyz` return 200;
  4. image scan with Trivy: fail on critical vulnerabilities that have a fix;
  5. `helm template` validated with kubeconform;
  6. install the chart in a kind cluster with the built image, smoke test through the API;
  7. require the [T29 SQLite upgrade check](T29-migration-registry.md) to pass on this exact release commit before publishing any release artifacts.
  After publishing: pull the image and chart again and run `cosign verify` on both.
- Extend `.github/workflows/test.yml` (per pull request): `changelog`, `image` (build and start, health endpoints) and kubeconform in the `helm` job.
- `.github/workflows/codeql.yml` for JavaScript/TypeScript on pull requests and on `main`.
- A workflow on push to `main` that publishes the `edge` image.
- `.github/dependabot.yml` for `github-actions` and `docker` (weekly).
- Pin every third-party action to a full commit SHA with the version as a comment. Give each job only the `permissions` it needs (`packages: write` and `id-token: write` only in publishing jobs).

### Documentation
- `docs/releasing.md`: versioning and what counts as a public contract, release flow and roles, changelog files, artifacts and how to verify them, support policy (see the table in the decision), deprecation rule.
- `SECURITY.md`: report through GitHub Private Vulnerability Reporting, first response within 5 working days, fixes published as a patch release with a GitHub Security Advisory, supported versions as in `docs/releasing.md`.
- `AGENTS.md`: add the change file to "Starting a task" step 5 and `npm run release:prepare` to the command table.

## Acceptance criteria
- `npm test` covers `release-prepare`, `release-check` and `changelog-check` with tests on a temporary copy of the files (valid and invalid versions, a failing check changes nothing, bundling and deleting change files, `--dry-run`).
- `npm test`, `npm run regels` and `helm lint` are green; no npm dependencies.
- Run the release workflow with `workflow_dispatch` and `dry_run: true` on the branch and link the run in the pull request. If the SQLite upgrade check is unavailable, skipped or failing for that commit, the run summary must show **Non-publishable** and the release-candidate check must not pass, even if the build succeeds.
- The `changelog` check fails on a test pull request without a change file and passes with the `no-changelog` label.
- This pull request itself has a file in `changes/`.

## Not in scope
- Pushing a release tag, creating `release/*` branches and setting rulesets for tags and `release/*`: the reviewer does that after merge.
- Database migrations and the upgrade test: T29.
- Publishing to npm.
- Integration tests against PostgreSQL and MySQL in the release workflow: they follow T04.

## Decided
- Decided: images at `ghcr.io/servry/servry`, chart at `oci://ghcr.io/servry/charts/servry`. The repository moved to the `Servry` GitHub organization on 2026-12-05, before `1.0.0-alpha.1`. The image path becomes a contract with the first stable release. ghcr.io names are lowercase. The workflow may keep using `github.repository_owner` (lowercased) instead of hard-coding the owner.
