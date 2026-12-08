# T37 — Demo data scenarios for an installation

status: review
owner: Claude
release: Servry 1.0 · milestone workspace and channels
depends on: T35

## Goal
Someone who installed Servry, for example with the installer, can fill it with realistic fictional data to try it out, and choose a scenario that matches their field, such as a telecom operator with consumers or with business customers. The sample data of development mode does not help here: it only loads into an empty database with `SERVRY_DEV=1` or `SERVRY_SEED=1`, and an installation already has an administrator.

## Scope
- Scenarios as data in `packages/case-management/src/scenarios/`: `telecom-b2c` (consumers without an account, personal contracts, T35), `telecom-b2b` (business accounts with sites, contracts per SLA level, customer administrators, a confidential case) and `managed-it` (an IT service provider for small organisations).
- `node apps/server/src/cli.ts seed --list | <scenario> ...`, also through `docker compose exec` and `kubectl exec`, and `install.sh --demo <names>`.
- Records go through `RecordService` as the system, so numbering, entitlement and SLA deadlines are the normal ones; no CloudEvents, like the development sample data.
- Documentation in `docs/demo-data.md`, linked from the guide and the README.

## Acceptance criteria
- A scenario loads into an installation in use without touching its own records, and never sets a default SLA policy.
- Loading a scenario again creates nothing and keeps changes made to the demo data since.
- Consumer cases have no account and get their SLA from the personal contract; a demo customer sees only what the access-control model allows.
- Records for a module that is not loaded (knowledge articles) are skipped.
- `npm test` and `npm run rules` pass.

## Not in scope
- Removing a scenario again (delete records or use a separate installation).
- Large data volumes for performance tests.
