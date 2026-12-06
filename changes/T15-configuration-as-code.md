---
type: added
pr: 66
breaking: false
---
Configuration as code: `node apps/server/src/cli.ts config export <folder>` writes SLA policies, groups and CRM connectors to one JSON file per table, without secret or system fields. `config import <folder>` shows what would be added, changed or removed (`--dry-run`) and applies it in one transaction, with the timeline and CloudEvents as for any change. Records that are not in the files are only removed with `--prune`. Module authors mark such tables with `config: true`. See docs/03-architecture.md.
