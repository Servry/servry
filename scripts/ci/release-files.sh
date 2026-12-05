#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Builds the GitHub Release files and text for the release workflow (T28), in dist/ and release-body.md:
# the source archive, the chart package, SHA256SUMS, and the release text (the CHANGELOG section plus install
# and verify commands). Used by the dry-run preview and by the publishing job, so both produce the same files.
#
# Environment: VERSION, TAG, CHART_VERSION, IMAGE, CHART_REPO, IMAGE_TAGS, NOTES (CHANGELOG section file),
# CHART_PACKAGE (the packaged chart), optional IMAGE_DIGEST and CHART_DIGEST.
set -eu

rm -rf dist
mkdir dist
git archive --format=tar.gz --prefix="servry-$VERSION/" -o "dist/servry-$VERSION.tar.gz" HEAD
cp "$CHART_PACKAGE" "dist/servry-$CHART_VERSION.tgz"
(cd dist && sha256sum "servry-$VERSION.tar.gz" "servry-$CHART_VERSION.tgz" > SHA256SUMS)

identity="https://github.com/${GITHUB_REPOSITORY}/.github/workflows/release.yml@refs/tags/${TAG}"
issuer=https://token.actions.githubusercontent.com
{
  cat "$NOTES"
  echo
  echo "## Install"
  echo
  echo '```sh'
  echo "helm install servry oci://${CHART_REPO}/servry --version ${CHART_VERSION}"
  echo "docker pull ${IMAGE}:${VERSION}"
  echo '```'
  echo
  echo "| Artifact | Reference |"
  echo "|---|---|"
  echo "| Container image (linux/amd64, linux/arm64) | \`${IMAGE}:${VERSION}\` |"
  echo "| Image digest | \`${IMAGE_DIGEST:-not published}\` |"
  echo "| Image tags | \`$(printf '%s' "$IMAGE_TAGS" | sed 's/,/`, `/g')\` |"
  echo "| Helm chart | \`oci://${CHART_REPO}/servry\` version \`${CHART_VERSION}\` |"
  echo "| Chart digest | \`${CHART_DIGEST:-not published}\` |"
  echo
  echo "## Verify"
  echo
  echo "Image, chart and checksums are signed keyless with [cosign](https://docs.sigstore.dev/) by the release workflow. See [docs/releasing.md](${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/blob/${TAG}/docs/releasing.md#verify-a-release)."
  echo
  echo '```sh'
  echo "cosign verify ${IMAGE}:${VERSION} \\"
  echo "  --certificate-identity ${identity} \\"
  echo "  --certificate-oidc-issuer ${issuer}"
  echo "cosign verify ${CHART_REPO}/servry:${CHART_VERSION} \\"
  echo "  --certificate-identity ${identity} \\"
  echo "  --certificate-oidc-issuer ${issuer}"
  echo "cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json \\"
  echo "  --certificate-identity ${identity} \\"
  echo "  --certificate-oidc-issuer ${issuer}"
  echo "sha256sum -c SHA256SUMS"
  echo '```'
} > release-body.md
cat dist/SHA256SUMS
