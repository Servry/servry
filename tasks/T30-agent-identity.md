# T30 — Agents as their own kind of user

status: review
owner: Claude
release: Servry 1.0 · milestone workspace and channels
depends on: T24

## Goal
An AI agent works in Servry as its own kind of user, so people can always tell what an agent did and what a person did.

## Scope
- A user can be marked as an agent (for example a field `kind` with `person` or `agent`; settle the exact name and values in the pull request). Settable through the REST API, SCIM where the standard allows it, and configuration as code.
- The timeline, the web interface and the task index show changes by an agent user as made by an agent, next to the existing `via` (for example `via: mcp`).
- CloudEvents for record changes carry the kind of actor, as an addition that stays backwards compatible.
- An agent user follows the access-control model unchanged; there are no separate agent permissions.
- Update `docs/mcp.md` (step 1, "Give the agent its own user").

## Acceptance criteria
- Tests: an agent user's changes are marked as made by an agent in the timeline, in the REST API and in CloudEvents; an agent user without roles can read or change nothing.
- Existing users stay `person` after the migration.

## Not in scope
- Proposals that a person confirms (T31), A2A (T32), metrics and limits (T33).
