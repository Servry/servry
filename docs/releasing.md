# Releasing Servry

This document describes how Servry is versioned, released and verified. The policy was decided on 2026-12-05
(see the [decision log](06-risks-and-decisions.md)) and is built in [T28](../tasks/T28-release-pipeline.md).
The upgrade test that every release must pass is [T29](../tasks/T29-migration-registry.md); how migrations
work and how to write one is in [docs/migrations.md](migrations.md).

## Versioning

Servry follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) with **one product version**
for everything (lockstep):

- the root `package.json` and every `@servry/*` package in `packages/` and `apps/`;
- the container image;
- `appVersion` in the Helm chart. The chart keeps its own `version`, because a chart can change without a new
  Servry version. `npm run release:prepare` bumps the chart's patch version by default.

Pre-releases are numbered `1.0.0-alpha.1`, `1.0.0-beta.1` and `1.0.0-rc.1`. The milestones of a large release
(see [09](09-target-architecture-and-releases.md)) ship as pre-releases.

| Change | Version |
|---|---|
| A break in a public contract | major (`2.0.0`) |
| New functionality that keeps every contract | minor (`1.1.0`) |
| Fixes only, including security fixes | patch (`1.0.1`) |

Before `1.0.0` and in pre-releases, contracts may still change, but every change is listed under
"Upgrade notes" in the changelog.

### What is a public contract

These are covered by SemVer. A break needs a new major version and a deprecation first:

- the REST API: paths, methods, request and response fields, status codes and the permissions it enforces;
- CloudEvents: event types, `source`, and the payload of each type (AGENTS.md requirement 6);
- the TM Forum Open APIs and, later, the MCP server;
- configuration: environment variables, the `create-admin` command and other CLI commands, and the values of the
  Helm chart;
- the database: an upgrade within a major version works without manual steps (T29);
- the image and chart locations `ghcr.io/servry/servry` and `oci://ghcr.io/servry/charts/servry`, from the first
  stable release.

Not a contract: the TypeScript packages' internal APIs (Servry is not published to npm), the web interface's
HTML, log messages, metric names that are marked experimental, and the `edge` image.

### Deprecation

Something is removed only in a major release, after it was marked deprecated in at least one minor release
before. The deprecation is a change file with `type: deprecated` that says what replaces it. Where possible the
API signals it too, for example with a `Deprecation` header ([RFC 9745](https://www.rfc-editor.org/rfc/rfc9745)).

## Change files

Every pull request that changes `packages/`, `apps/`, `deploy/` or the `Containerfile` adds a file to
[`changes/`](../changes/README.md), which explains the format. The `changelog` check enforces this; a maintainer
can waive it with the `no-changelog` label for changes nobody running Servry would notice. When a release is
prepared, the files are bundled into [`CHANGELOG.md`](../CHANGELOG.md) in
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format, with "Upgrade notes" first.

## Release flow

1. **Release pull request.** On a branch `release/vX.Y.Z`, run

   ```sh
   npm run release:prepare -- X.Y.Z            # add --chart A.B.C to choose the chart version, --dry-run to preview
   ```

   This sets the version everywhere, sets `appVersion` and bumps the chart version, bundles `changes/` into a
   new `CHANGELOG.md` section and deletes the change files. It checks everything before it writes, so a failing
   check changes nothing. Open a pull request "Release X.Y.Z" and check the changelog text; it becomes the
   release notes.

   Then move the versions that people install to the new release by hand: `install.sh` (`VERSION=` and the
   download line), the `SERVRY_VERSION` defaults in `compose.yaml`, `compose.connector.yaml` and `.env.example`,
   and the Servry and chart versions in `docs/guide/` (`1-install.md`, `2-configure.md`, `agent.md`).
   `scripts/pinned-versions.test.ts` fails until they all match.
2. **Decision.** The reviewer decides when a release ships, without a separate go-ahead per release (project
   owner, 2026-12-05). The reviewer reports each release to the project owner straight away, and the project owner
   can always stop or schedule one.
3. **Merge and tag.** After the release pull request is merged, start the release with the **release button**:
   Actions › `release-tag` › **Run workflow** on `main`, with the version (for example `1.0.0-alpha.2`). From the
   command line: `gh workflow run release-tag.yml --ref main -f version=X.Y.Z`.

   The button ([`.github/workflows/release-tag.yml`](../.github/workflows/release-tag.yml)) checks that the
   version matches `main` and that the tag is new, runs every gate below on the current `main` as a dry run, and
   only then creates the annotated tag `vX.Y.Z` on that exact commit. If a gate fails, no tag is created and the
   version is not used up. The tag push starts the release workflow. A maintainer can also tag by hand:

   ```sh
   git tag -a vX.Y.Z -m "Servry X.Y.Z" <merge-commit> && git push origin vX.Y.Z
   ```

4. **Release workflow.** The tag starts [`.github/workflows/release.yml`](../.github/workflows/release.yml).
   It runs these gates on the tagged commit before it publishes anything:
   1. `release-check`: the tag matches every version, `CHANGELOG.md` has the section, no change files are left,
      and the commit is on `main`;
   2. `npm test`, `npm run rules`, `helm lint` and kubeconform on the rendered chart;
   3. the image builds and starts, and `/healthz`, `/readyz` and a smoke test through the REST API pass;
   4. a Trivy scan finds no critical vulnerability that has a fix;
   5. the chart installs in a kind cluster with that image and the smoke test passes there;
   6. the SQLite upgrade check from T29 passes from the previous release (or, before the first release, from
      commit `cb0c014`) on this exact commit;
   7. the Helm chart is packaged, and kubeconform passes on that package, which is the one that gets published.

   The `release-candidate` job passes only when every gate passed; the run summary says **Publishable** or
   **Non-publishable**. Only then does the workflow build the image for `linux/amd64` and `linux/arm64`, push and
   sign it and the chart, create the GitHub Release, and finally pull everything again to verify the signatures.
5. **If a gate fails**, nothing is published. Fix the problem in a new patch version; never move or reuse a tag.

To try the whole workflow without publishing, run it from the Actions tab with `workflow_dispatch` on any
branch. `dry_run` is on by default: everything is built and checked in read-only jobs, and the release text is
shown in the run summary. The publishing jobs, which are the only jobs with `packages: write`, `contents: write`
or `id-token: write`, do not run at all, so nothing is pushed, signed or published. A pull request that changes the
release pipeline gets the same dry run.

## Artifacts

| Artifact | Location | Tags |
|---|---|---|
| Container image | `ghcr.io/servry/servry` | Stable: `X.Y.Z`, plus `X.Y`, `X` and `latest` when it is the highest stable release in that line. Pre-release: only the full version. Every push to `main`: `edge` and `sha-<short sha>` |
| Helm chart | `oci://ghcr.io/servry/charts/servry` | The chart version |
| Source and checksums | [GitHub Releases](https://github.com/Servry/servry/releases) | `servry-X.Y.Z.tar.gz`, the chart package, `SHA256SUMS` and `SHA256SUMS.sigstore.json` |

The image comes with an SPDX SBOM and a SLSA provenance attestation, both attached to the image in the
registry. The base image in the `Containerfile` is pinned to a version and digest; Dependabot proposes updates
for it and for the pinned GitHub Actions.

Install a release:

```sh
helm install servry oci://ghcr.io/servry/charts/servry --version <chart-version>
```

## Verify a release

Image, chart and `SHA256SUMS` are signed keyless with [cosign](https://docs.sigstore.dev/) through GitHub's
OpenID Connect identity of the release workflow. Nobody holds a signing key; the signature proves that the
artifact was built by `release.yml` from a tag in `Servry/servry`, and it is recorded in the public Rekor
transparency log.

```sh
IDENTITY=https://github.com/Servry/servry/.github/workflows/release.yml@refs/tags/vX.Y.Z
ISSUER=https://token.actions.githubusercontent.com

# Container image
cosign verify ghcr.io/servry/servry:X.Y.Z --certificate-identity "$IDENTITY" --certificate-oidc-issuer "$ISSUER"

# Helm chart
cosign verify ghcr.io/servry/charts/servry:<chart-version> --certificate-identity "$IDENTITY" --certificate-oidc-issuer "$ISSUER"

# Source archive and chart package from the GitHub Release
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json --certificate-identity "$IDENTITY" --certificate-oidc-issuer "$ISSUER"
sha256sum -c SHA256SUMS
```

Inspect the SBOM and provenance:

```sh
docker buildx imagetools inspect ghcr.io/servry/servry:X.Y.Z --format '{{ json .SBOM }}'
docker buildx imagetools inspect ghcr.io/servry/servry:X.Y.Z --format '{{ json .Provenance }}'
```

`edge` images are signed by `.github/workflows/edge.yml@refs/heads/main` instead; use that as the identity.

In Kubernetes, a policy engine such as [Kyverno](https://kyverno.io/) or the
[Sigstore policy controller](https://docs.sigstore.dev/policy-controller/overview/) can require these
signatures before a pod starts.

## Support policy

| Version | Security fixes |
|---|---|
| The latest release | Yes |
| The previous minor release | For 3 months after its successor ships |
| The previous major release | For 6 months after the next major ships |
| Pre-releases and `edge` | No; upgrade to the next pre-release or release |

Fixes are released as patch versions of the supported lines. Upgrade paths follow T29: within a major version,
from any version directly to any later one; to a new major only from the last minor of the previous major.
How to report a vulnerability is in [SECURITY.md](../SECURITY.md).

## Repository settings

These settings are outside the repository files and are set by a maintainer:

- for the release button: an SSH deploy key with write access (Settings › Deploy keys), its private key as the
  secret `RELEASE_TAG_KEY` in the environment `release` (Settings › Environments, deployment branches limited to
  `main`), and **Deploy keys** on the bypass list of the `v*` tag ruleset. A tag pushed with the workflow's own
  `GITHUB_TOKEN` would not start the release workflow, which is why the button uses a deploy key;
- the GitHub packages `servry` and `charts/servry` are public, and the repository has write access to them;
- a ruleset protects `v*` tags (only maintainers create them, nobody updates or deletes them) and `release/*`
  branches;
- the checks `changelog` and `image` are required on `main`, next to `test`, `helm` and `regels`;
- GitHub Private Vulnerability Reporting is enabled.
