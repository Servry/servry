# T15 — Configuration as code: export and import

status: review
owner: Claude
release: Servry 1.0 · milestone production-ready
depends on: T01

## Goal
Configuration (SLA policies, groups, connectors, later fields and rules) can be exported to files in git and restored, with a preview of the changes first.

## Scope
- Tables mark themselves as configuration with `config: true` in their definition.
- `servry config export <folder>`: one JSON file per table, sorted stably, without secret fields.
- `servry config import <folder> --dry-run`: shows what is added, changed and removed; without `--dry-run` it applies that in one transaction, through `RecordService` with the timeline.
- Records missing from the export are not deleted by default (only with `--prune`).

## Acceptance criteria
- Tests: export → import on an empty database gives the same configuration; `--dry-run` changes nothing; secret fields never end up in the export.
- Documentation in docs/03 (configuration as code).
