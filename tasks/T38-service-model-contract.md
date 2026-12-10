# T38 — Fix the service model contract before 1.0

status: done
owner: Claude
release: Servry 1.0 · milestone workspace and channels
depends on: —

## Goal
The CMDB comes in Servry 2.0, but its names must be fixed before 1.0, so that nothing in 1.x takes a name the CMDB needs and no 1.x data has to be migrated when it arrives. Other tools can use the open service model before Servry implements it.

## Scope
- Publish the [service model specification](../docs/11-service-model.md) in machine-readable form under `spec/service-model/v1/`: `classes.json` (classes with layer, parent, abstract flag, TMF type, attribute schema in JSON Schema 2020-12 and identification rules), `relation-types.json`, `identifier-schemes.json`, and JSON Schemas for a configuration item and a relation as they are exchanged. Each file starts with its specification version.
- A test that checks the JSON files against each other and against `docs/11-service-model.md`: every class, relation type and scheme named in the document exists in the files and the other way round, every parent exists, and every attribute schema uses only the allowed JSON Schema keywords.
- Reserved table names: the schema registry refuses to define `configuration_item`, `ci_class`, `ci_relation`, `ci_relation_type`, `ci_identifier`, `ci_data_source` and `location` unless the defining module is the CMDB module (or `core` for `location`). A test covers this. Consider recording the reserved names next to the [schema contract](../scripts/schema-contract.ts), which already guards released tables and fields.
- Mention the reserved names in `docs/10-modules-and-packaging.md` for module authors.

## Acceptance criteria
- `npm test` and `npm run rules` pass; the files are valid JSON and the consistency test fails when a class is removed from either side.
- Defining a reserved table from another module fails at start-up with a clear message.
- No CMDB tables are created in 1.0.

## Not in scope
- The CMDB tables, engine and APIs ([T39](T39-cmdb-core.md)).
