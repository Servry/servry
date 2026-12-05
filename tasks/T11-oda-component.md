# T11 — ODA component manifest in the Helm chart

status: done
owner: Claude
release: Servry 1.0 · milestone TM Forum edge
depends on: T08

## Goal
Servry can be installed as an ODA component on the ODA Canvas, next to the ordinary Helm installation.

## Scope
- First check the licence of the ODA Canvas and the component format (open point in docs/09). Do not copy code or manifests if the licence does not allow it; in that case write the manifest yourself based on the specification.
- A Helm template for the Canvas `Component` resource, only when `oda.enabled` is set and the CRD exists:
  - `coreFunction.exposedAPIs`: the TMF APIs that Servry offers (at least TMF621);
  - `managementFunction`: the metrics on the operations port (9464);
  - `securityFunction`: according to the specification.
- Documentation: installing on the Canvas.

## Acceptance criteria
- `helm lint` and `helm template` green with and without `oda.enabled`.
- The pull request states which licence the Canvas has and what follows from it.
