## Task

<!-- For example T02, with a link to the task file in taken/ -->

## What and why

## How tested

- [ ] `npm test` is green
- [ ] `npm run regels` is green
- [ ] New code has its own tests
- [ ] Change file in `changes/` (see `changes/README.md`), or the `no-changelog` label for a change nobody running Servry would notice
- [ ] Integration tests run (which database and version?):

## AGENTS.md checks

- [ ] No npm dependencies
- [ ] All record access goes through `RecordService` and the access-control model
- [ ] SQL with bound parameters only
- [ ] No secrets in code, configuration or logs
- [ ] Only open, vendor-neutral standards at integration points; integration contracts preserved: changes reachable via the REST API and emitted as CloudEvents, no breaking change to event types or payloads (or noted below)
- [ ] Documentation updated where the task requires it
- [ ] Task file set to `status: review`

## Open questions
