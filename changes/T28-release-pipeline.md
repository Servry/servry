---
type: added
pr: 26
---
Release pipeline: one SemVer version for all packages, `CHANGELOG.md` built from change files, a container
image for `linux/amd64` and `linux/arm64` at `ghcr.io/servry/servry` and a Helm chart at
`oci://ghcr.io/servry/charts/servry`, both signed with cosign and shipped with an SBOM and provenance. See
`docs/releasing.md` for how to verify them.
