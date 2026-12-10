---
type: added
pr: 101
breaking: false
---
Service model contract (T38): the open service model of docs/11 is published in machine-readable form under `spec/service-model/v1/` (classes, relation types, identifier schemes and JSON Schemas for a configuration item and a relation). The schema registry now reserves the table names `configuration_item`, `ci_class`, `ci_relation`, `ci_relation_type`, `ci_identifier` and `ci_data_source` for the CMDB module and `location` for core; another module that defines one fails at start-up with a clear message. No tables are added.
