# T40 — Customer data as its own module

status: in-progress
owner: Claude
release: Servry 2.0 · service assurance, phase 0
depends on: —

## Goal
An installation can manage customers without the service desk, so assurance does not pull in Case Management. Today every other module depends on `case-management`, because accounts, contacts and contracts live there.

## Scope
- Move accounts, contacts and contracts, with their policies, hooks and web screens, to a module of their own. Table names, field names, event types and REST paths stay the same.
- `case-management` and the other modules that need customers depend on the new module; `SERVRY_MODULES` and the slim image build know it.
- An existing `SERVRY_MODULES` value that names only `case-management` keeps working after the upgrade.

## Acceptance criteria
- Accounts, contacts and contracts work through REST and the web interface with `case-management` switched off.
- The upgrade test passes from the last release, without data loss and without manual steps.
- The module table in [docs/10](../docs/10-modules-and-packaging.md) and the README is up to date.

## Not in scope
- Publishing packages, loading modules from outside the repository, and changes to the customer model itself.
