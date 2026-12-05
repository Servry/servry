# T27 — Documentation for Servry 1.0: install, operate, upgrade

status: open
door: —
oplevering: Servry 1.0 · last step
afhankelijk van: T05, T06, T07, T12, T16

## Goal
Someone who does not know Servry can install it, run it in production and upgrade it with only this documentation (the 1.0 "done when" in docs/09).

## Scope
- A new folder `handleiding/`: installation (simple and with a connector), setting up sign-in (OIDC, SCIM), integration (TMF, CloudEvents, MCP), operations (metrics, logs, backup), upgrading within 1.x.
- Every step has really been carried out on a clean environment; describe how in the pull request.

## Acceptance criteria
- A second agent or person follows the guide without help and reaches a working installation (report in the pull request).
