# 11 – Service model and CMDB: open specification

Status: **draft specification, version 1**. The CMDB itself is built for [Servry 2.0](09-target-architecture-and-releases.md#servry-20--assurance-and-automation). This page fixes its contract before 1.0, so that 1.x adds nothing that a later CMDB would have to rename or migrate. See [decision 13](06-risks-and-decisions.md#13-service-model--decided-own-open-specification-with-csdm-layers) and tasks [T38](../tasks/T38-service-model-contract.md) (1.0) and [T39](../tasks/T39-cmdb-core.md) (2.0).

The machine-readable form of version 1 is in [`spec/service-model/v1/`](../spec/service-model/v1/): `classes.json`, `relation-types.json`, `identifier-schemes.json`, and JSON Schemas (2020-12) for a configuration item and a relation as they are exchanged. A test (`scripts/service-model-spec.test.ts`) keeps those files and this page in step; change both together.

## Why an own specification

Service management tools describe the same things: what an organisation offers, which applications and platforms deliver it, and which resources those run on. The most widely used layering for this is the Common Service Data Model (CSDM) of ServiceNow. It is useful as a shared vocabulary, but it is a vendor publication and not an open standard. Servry therefore:

- defines its **own service model**, published here under the project licence, so any tool can read, write and implement it;
- follows the **same layering** (business services and offerings, applications, technical services, resources), so people who know CSDM recognise it and data can be mapped both ways;
- maps it to the open standards that do exist for exchanging inventory: **TM Forum TMF638 Service Inventory and TMF639 Resource Inventory** (Apache 2.0), and to **CloudEvents** for changes;
- copies no text, diagrams or table definitions from any vendor. Concept names such as "business service" are common industry terms.

## Principles

1. **One table for all configuration items.** Every CI, from a business service to a SIM card, is a row in `configuration_item`, typed by a class. References in Servry point to exactly one table, so a case, an alarm or a contract can point to "a CI" without knowing its class. Class-specific attributes live in a JSON field described by the class.
2. **Services are CIs too.** Business services, offerings and technical services are rows in the same table, in their own layer. Impact analysis walks one relation table from a failing resource to the offerings and customers it affects.
3. **Classes and relation types are data.** They are configuration tables (exported and imported as [configuration as code](../tasks/T15-configuration-as-code.md)), not code. A module or an installation adds classes without a schema change.
4. **The customer is a party, as everywhere in Servry.** A CI that belongs to a customer names an `account` (organisation), a `contact` (person, such as a consumer), or both, exactly like a case ([T35](../tasks/T35-consumer-customers.md)).
5. **Every access goes through the access-control model.** CI tables are ordinary Servry tables: `RecordService`, policies, field rules, the timeline and CloudEvents apply unchanged. Importers sign in as their own user, never as the system.
6. **The SQL database is the source of truth.** Discovery tools, NetBox, cloud APIs and external inventories are data sources. They deliver data; the identification and reconciliation engine decides what is stored.
7. **Only add within a major version.** New classes, attributes, relation types and identifier schemes may be added at any time. Names and meanings in this specification are never renamed or reused within a major version; something that is no longer wanted is deprecated.

## Layers

Each class belongs to exactly one layer. The layer says what kind of question a CI answers.

```mermaid
flowchart TB
  subgraph Consume["Business layer: what is offered and to whom"]
    BS[business_service] --- BO[business_offering] --- SI[service_instance]
  end
  subgraph Design["Design layer: what the organisation owns on paper"]
    CAP[business_capability] --- BA[business_application] --- IO[information_object]
  end
  subgraph Technical["Technical layer: how it is delivered"]
    AS[application_service] --- TS[technical_service] --- TO[technical_offering] --- G[ci_group]
  end
  subgraph Resource["Resource layer: what it runs on"]
    PR[physical resources] --- LR[logical resources]
  end
  Consume --> Technical --> Resource
  Design -.-> Technical
```

| Layer | Value | Answers | Examples |
|---|---|---|---|
| Business | `business` | What do we offer, in which variants, and who uses it? | "Mobile internet", the offering "Mobile internet unlimited", Jan's subscription |
| Design | `design` | Which applications and capabilities does the organisation have, regardless of where they run? | "Billing", the application "Invoicing platform" |
| Technical | `technical` | Which running applications and platform services deliver the business services? | "Invoicing platform – production", "PostgreSQL platform", "Kubernetes cluster service" |
| Resource | `resource` | Which hardware, software and network resources exist? | A server, a virtual machine, a database instance, a fibre access line |

The **foundation** that all layers use already exists or is planned in Core: `user`, `group`, `account`, `contact`, `sla_policy`, and `location` (2.0).

## Classes (version 1)

A class has an identifier, a label, a parent class, a layer, whether it is abstract, its attributes and its identification rules. Identifiers match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$`. Classes in this specification have no namespace. Classes from a module or an installation use one: `<module>.<name>` (for example `telecom.access_line`) or `local.<name>` for an installation's own classes.

### Business layer

| Class | Parent | Meaning |
|---|---|---|
| `business_service` | — | A service as the people who use it know it, such as "Email" or "Mobile internet". Not tied to one technology. |
| `business_offering` | — | A variant of a business service with its own commitments: availability, support hours, price level. Customers subscribe to an offering, never to a service directly. Carries an `sla_policy`. |
| `service_instance` | — | One customer's use of an offering: a subscription, a connection, a mailbox. Owned by an account, a contact or both. This is the CI a consumer's case points to, and what TMF638 calls a Service. |

`service_instance` has no counterpart in CSDM, where per-customer use is modelled outside the CMDB. Servry needs it because a telecom or managed-services organisation has one per customer and wants to go from an outage to the affected customers.

### Design layer

| Class | Parent | Meaning |
|---|---|---|
| `business_capability` | — | Something the organisation is able to do, such as "Invoicing" or "Customer onboarding". |
| `business_application` | — | An application as the organisation owns and plans it (product, owner, lifecycle), independent of its installations. |
| `information_object` | — | A kind of information an application processes, such as "customer data", with its classification. |

### Technical layer

| Class | Parent | Meaning |
|---|---|---|
| `application_service` | — | A deployed, running instance of a business application in one environment, with everything it needs to run. |
| `technical_service` | — | A platform or infrastructure service that other services build on, such as "Database hosting" or "Network". |
| `technical_offering` | — | A variant of a technical service with its own support group and commitments, such as "Database hosting – production, 24×7". |
| `ci_group` | — | A named set of CIs, either listed (relation `member_of`) or described by a filter on `configuration_item` in the same filter syntax as the REST API. |

### Resource layer

The resource layer has two abstract classes that decide the TMF639 type. Concrete classes inherit their attributes.

| Class | Parent | Abstract | Meaning |
|---|---|---|---|
| `resource` | — | yes | Root of the resource layer. |
| `physical_resource` | `resource` | yes | Something you can touch. TMF639 `PhysicalResource`. |
| `logical_resource` | `resource` | yes | Something that exists in software or configuration. TMF639 `LogicalResource`. |
| `server` | `physical_resource` | | A physical computer that runs workloads. |
| `network_device` | `physical_resource` | | A router, switch, firewall, access point or similar. |
| `storage_device` | `physical_resource` | | A storage array or appliance. |
| `end_user_device` | `physical_resource` | | A laptop, phone, tablet or customer-premises device such as a modem. |
| `virtual_machine` | `logical_resource` | | A virtual machine on a hypervisor or in a cloud. |
| `container_cluster` | `logical_resource` | | A container orchestration cluster, such as a Kubernetes cluster. |
| `container_workload` | `logical_resource` | | A workload in a cluster, such as a Kubernetes Deployment or StatefulSet. |
| `database_instance` | `logical_resource` | | A running database server or managed database. |
| `software_installation` | `logical_resource` | | A software product installed on a host, with version. |
| `cloud_resource` | `logical_resource` | | A resource at a cloud provider not covered by another class (a bucket, a queue, a load balancer). |
| `network_segment` | `logical_resource` | | A network, VLAN or IP prefix. |
| `certificate` | `logical_resource` | | An X.509 certificate, with its expiry. |

**Example of a module namespace** (not part of version 1): a telecom module could add `telecom.access_line` (logical: a fibre or DSL line), `telecom.sim` (physical) and `telecom.subscriber_number` (logical). Each `service_instance` of a consumer then `depends_on` its line and number.

### Attributes per class

Each class describes its own attributes with a subset of **JSON Schema (draft 2020-12)**: `type`, `enum`, `format` (`date`, `date-time`, `email`, `uri`, `ipv4`, `ipv6`), `minimum`, `maximum`, `maxLength`, `pattern`, `required` and `description`. A class inherits the attributes of its parents and may add, not change, them. Servry validates `configuration_item.attributes` against the class's combined schema on every write.

Version 1 fixes these attributes, so tools agree on their names:

| Class | Attributes |
|---|---|
| `business_application` | `vendor`, `product`, `business_owner` (text), `data_classification` (`public`, `internal`, `confidential`, `secret`) |
| `server`, `network_device`, `storage_device`, `end_user_device` | `manufacturer`, `model`, `serial_number`, `asset_tag` |
| `server`, `virtual_machine` | `hostname`, `fqdn`, `os_name`, `os_version`, `cpu_count`, `memory_mb` |
| `network_device` | `management_ip` |
| `container_cluster` | `distribution`, `kubernetes_version`, `api_endpoint` |
| `container_workload` | `namespace`, `kind`, `image` |
| `database_instance` | `engine`, `engine_version`, `port` |
| `software_installation` | `product`, `vendor`, `version`, `purl` (a [Package URL](https://github.com/package-url/purl-spec)) |
| `cloud_resource` | `provider`, `region`, `resource_type` |
| `network_segment` | `cidr`, `vlan_id` |
| `certificate` | `subject`, `issuer`, `not_after`, `fingerprint_sha256` |

An attribute that people filter, sort or secure separately does not belong in JSON: a module adds it as a real field with `schema.extend('configuration_item', …)`, so it gets an index and its own field rules.

## Tables

All tables are ordinary metadata tables ([`schema.ts`](../packages/core/src/schema.ts)) with the usual system fields (`id`, `created_at`, `updated_at`, `created_by`, `updated_by`). Field names below are part of the contract.

### `configuration_item`

| Field | Type | Meaning |
|---|---|---|
| `name` | string, required | Display name. |
| `class` | reference → `ci_class`, required | The class. Changing it later is allowed only to a class in the same layer. |
| `layer` | choice, system | Copied from the class: `business`, `design`, `technical`, `resource`. Lets policies and lists filter by layer without a join. |
| `description` | text | |
| `lifecycle` | choice, required, default `active` | `planned`, `in_build`, `active`, `suspended`, `retiring`, `retired`. |
| `operational_status` | choice, default `unknown` | `operational`, `degraded`, `down`, `maintenance`, `unknown`. Set by monitoring and by impact analysis. |
| `environment` | choice | `production`, `acceptance`, `test`, `development`, `disaster_recovery`. |
| `account` | reference → `account` | Customer organisation that owns or uses this CI. |
| `contact` | reference → `contact` | Customer person that owns or uses this CI, such as a consumer. |
| `support_group` | reference → `group` | The group that resolves problems with this CI. |
| `owner` | reference → `user` | The person accountable for it inside the organisation. |
| `location` | reference → `location` | Where it is. `location` is a Core table added in 2.0. |
| `sla_policy` | reference → `sla_policy` | Commitments, for `business_offering` and `technical_offering`. |
| `version` | string | Version of an application, firmware or software. |
| `start_date`, `end_date` | date | When it came into use and when it stopped. |
| `attributes` | json | Class-specific attributes, validated against the class. |
| `external_source`, `external_id` | string | The leading source and its identifier, the same pair as on accounts and contacts. |
| `last_seen_at` | datetime, system | The last time any data source reported this CI. |
| `attribute_sources` | json, system | For each field and attribute: the data source that last set it, and when. |

Rules: `account` and `contact` are both optional (internal CIs have neither). A `service_instance` must have at least one of them. Indexes on `class`, `layer`, `account`, `contact`, `support_group` and `external_id`.

### `ci_relation`

| Field | Type | Meaning |
|---|---|---|
| `from_ci` | reference → `configuration_item`, required | The dependent side. |
| `type` | reference → `ci_relation_type`, required | The relation type. |
| `to_ci` | reference → `configuration_item`, required | The side it relies on. |
| `source` | reference → `ci_data_source` | Which data source reported it; empty when a person made it. |
| `last_seen_at` | datetime, system | Last time its source reported it. |

One relation per (`from_ci`, `type`, `to_ci`). Indexes on (`from_ci`, `type`) and (`to_ci`, `type`).

### `ci_class` and `ci_relation_type` (configuration)

`ci_class`: `name` (the identifier; seeded classes also use it as their `id`, so `configuration_item.class` holds `server`, not a generated id), `label`, `parent` (→ `ci_class`), `layer`, `abstract` (boolean), `attribute_schema` (json), `identification` (json, see below), `tmf_type` (`Service`, `PhysicalResource`, `LogicalResource` or empty), `deprecated` (boolean).

`ci_relation_type`: `name`, `label`, `inverse_label`, `impact` (choice: `none`, `to_from`, `from_to`), `allowed` (json: a list of `{from, to}` class pairs; a class matches its subclasses), `max_per_from` (integer, empty for unlimited), `deprecated` (boolean).

Both are configuration tables. The classes and relation types of this specification are seeded by the CMDB module and cannot be deleted; an installation may add its own under a namespace.

### `ci_identifier` and `ci_data_source`

`ci_identifier`: `ci` (→ `configuration_item`), `scheme`, `value`, `source` (→ `ci_data_source`). One row per identifier, unique per (`scheme`, `value`). Kept out of JSON so identification is an indexed lookup on every database.

`ci_data_source` (configuration): `name`, `user` (→ `user`, the account the importer signs in with), `priority` (integer, higher wins), `priorities` (json: per class and per field or attribute, overriding `priority`), `stale_after_days`.

## Relation types (version 1)

Direction is always **from the dependent or the part to what it relies on or belongs to**, so every relation reads as a sentence: "A `depends_on` B", "node `part_of` cluster". The impact column says which way an outage travels: `to_from` (from `to_ci` to `from_ci`, the usual case), `from_to` (from the part to the whole), or `none`.

| Type | From → to | Reads as | Inverse | Impact | Limit |
|---|---|---|---|---|---|
| `offering_of` | `business_offering` → `business_service`; `technical_offering` → `technical_service` | is an offering of | has offering | `from_to` | one per from |
| `instance_of` | `service_instance` → `business_offering` | is an instance of | has instance | `to_from` | one per from |
| `depends_on` | any → any | depends on | is needed by | `to_from` | |
| `runs_on` | `application_service`, `software_installation`, `database_instance`, `container_workload`, `virtual_machine` → any resource | runs on | hosts | `to_from` | |
| `part_of` | any → any in the same layer | is part of | contains | `from_to` | |
| `connected_to` | resource → resource | is connected to | is connected to | `none` | |
| `implements` | `application_service` → `business_application` | implements | is implemented by | `none` | one per from |
| `supports` | `business_application` → `business_capability` | supports | is supported by | `none` | |
| `processes` | `business_application` → `information_object` | processes | is processed by | `none` | |
| `member_of` | any → `ci_group` | is a member of | has member | `none` | |

Notes:

- With `part_of` and `offering_of`, a failing part degrades the whole: a node takes its cluster down to `degraded`, a failing offering degrades its service. When the whole failing takes its parts down too (a rack losing power), model that with `depends_on` from the part.
- `instance_of` carries an offering's outage to every customer instance of it. This is how an outage reaches the affected customers.
- An offering usually `depends_on` an `application_service` or `technical_offering`, and a `service_instance` usually `depends_on` the resources dedicated to that customer (a line, a number, a mailbox).
- Modules add relation types under a namespace (`<module>.<type>`).

## Identifier schemes (version 1)

| Scheme | Value | Normalisation |
|---|---|---|
| `serial_number` | Manufacturer serial, prefixed by the manufacturer: `<manufacturer>:<serial>` | lower case, trimmed |
| `asset_tag` | The organisation's own asset number | trimmed |
| `mac_address` | A network interface's MAC | lower case, colon-separated |
| `fqdn` | Fully qualified domain name | lower case, no trailing dot |
| `cloud_resource_id` | The provider's resource identifier (for example an ARN-style or URI-style id) | as reported |
| `kubernetes_uid` | `metadata.uid` of a Kubernetes object | as reported |
| `purl` | Package URL of a software installation, with its host | as specified by purl |
| `imei`, `iccid`, `msisdn` | Mobile device, SIM and subscriber number identifiers | digits only; MSISDN in E.164 without `+` |
| `external` | `<source>:<id>` for a source that has its own ids, such as NetBox or an external inventory | as reported |

## Identification and reconciliation

Every write by a data source, whether through the import API, a connector or TMF638/639, goes through one engine:

1. **Identify.** The class's `identification` lists rules in order, each a list of identifier schemes that must all match, for example `server`: `[["serial_number"], ["cloud_resource_id"], ["fqdn"]]`. The first rule whose identifiers are present decides. One match: that CI. No match: a new CI. More than one match: nothing is written and the record goes to a reconciliation queue for a person; Servry never merges CIs on its own.
2. **Reconcile.** For each field and attribute, the incoming value is written only if the source's priority for that class and field is equal to or higher than that of the source in `attribute_sources`. A person's edit counts as the highest priority until a person clears it.
3. **Record.** `last_seen_at` is updated for the CI and for the relations the source reported. The change goes through `RecordService` as the data source's user, so it is in the timeline and emits a CloudEvent like any other change.
4. **Stale data.** A CI or relation that its leading source has not reported for `stale_after_days` is not deleted. It is listed for review, and an administrator or a flow sets its `lifecycle` to `retired`.

## Impact

When `operational_status` of a CI changes to `degraded`, `down` or `maintenance`, the engine follows `ci_relation` in each type's impact direction, up to the services, offerings and service instances that rely on it. All supported databases (SQLite, PostgreSQL 14+, MySQL 8.0+) support recursive common table expressions; the walk has a depth limit and stops at cycles. The `account` and `contact` of the affected service instances are the affected customers. Service problems and proactive cases that use this (TMF656) are 2.0 work, not part of this specification.

## Access control

- The CI tables follow the [access-control model](07-access-control-model.md) unchanged; there are no CMDB-specific permission paths.
- Customers see only CIs whose `account` is theirs (and, with the same rule as cases, their child accounts) or whose `contact` is themselves. Staff permissions per layer can be written as rules on `layer`.
- `attributes` is one field for field rules. An attribute that only some people may see becomes a real field (see above).
- Data sources sign in as their own user, with a role that may create and update CIs; they never use `SYSTEM_SUBJECT`. With [T30](../tasks/T30-agent-identity.md), such a user can be marked as non-human.

## Interfaces

### REST and CloudEvents

The tables are available through the REST API like every other table (`/api/t/configuration_item`, `/api/t/ci_relation`, …), with the same tokens and permissions. Changes emit the standard record events, so their types are fixed by the table names: `io.servry.configuration_item.created`, `.updated`, `.deleted`, and the same for `ci_relation`. A bulk import endpoint that runs the identification engine is part of T39.

### TMF638 Service Inventory and TMF639 Resource Inventory

Servry can **provide** both APIs (Servry is the inventory) and **consume** them (an external inventory is a data source). The mapping is by `ci_class.tmf_type`:

| Servry | TMF638 / TMF639 |
|---|---|
| CI with `tmf_type` `Service` (business and technical layer, `service_instance`) | TMF638 `Service`; `@type` is the Servry class |
| CI with `tmf_type` `PhysicalResource` or `LogicalResource` | TMF639 `PhysicalResource` or `LogicalResource`; `@type` is the Servry class |
| `name`, `description`, `start_date`, `end_date` | `name`, `description`, `startDate`, `endDate` (TMF639: `startOperatingDate`, `endOperatingDate`) |
| `class` | `category` |
| `attributes` | `serviceCharacteristic` / `resourceCharacteristic`, one per attribute |
| `instance_of` → offering | `serviceSpecification` (the offering as a specification reference) |
| `depends_on`, `runs_on` from a service to a service | `supportingService` |
| any relation from a service to a resource | `supportingResource` |
| other relations between services | `serviceRelationship` with `relationshipType` = the Servry type |
| relations between resources | `resourceRelationship` with `relationshipType` = the Servry type |
| `account` / `contact` | `relatedParty` with `@referredType` `Organization` / `Individual` and role `customer`, the same references as TMF632 |
| `location` | `place` |
| `ci_identifier` | characteristics named after the scheme |

**State mapping:**

| Servry `lifecycle` | TMF638 `state` | TMF639 `administrativeState` |
|---|---|---|
| `planned` | `feasibilityChecked` or `designed` | `locked` |
| `in_build` | `reserved` | `locked` |
| `active` | `active` | `unlocked` |
| `suspended` | `inactive` | `locked` |
| `retiring` | `active` | `shutdown` |
| `retired` | `terminated` | `locked` |

| Servry `operational_status` | TMF638 `operatingStatus` (v5) | TMF639 `operationalState` |
|---|---|---|
| `operational` | `running` | `enable` |
| `degraded` | `degraded` | `enable` |
| `down` | `failed` | `disable` |
| `maintenance` | `stopped` | `disable` |
| `unknown` | `unknown` | — |

The API version (v4 or v5) is chosen per API in T39, as for the other TM Forum APIs ([open points](09-target-architecture-and-releases.md#open-points)). Field names above are checked against the chosen OpenAPI file there.

### Mapping to CSDM

For organisations that move from or exchange data with a CSDM-based tool. The mapping is by concept; class and table names on the other side differ per product and version.

| CSDM concept | Servry |
|---|---|
| Business service | `business_service` |
| Business service offering | `business_offering` |
| Service portfolio | not a class; a choice or tag on `business_service` (open point) |
| Business capability | `business_capability` |
| Business application | `business_application` |
| Information object | `information_object` |
| Application service | `application_service` |
| Technical service | `technical_service` |
| Technical service offering | `technical_offering` |
| Dynamic CI group | `ci_group` with a filter |
| Infrastructure CIs | the resource layer |
| Foundation data (companies, users, groups, locations) | `account`, `contact`, `user`, `group`, `location` |
| Subscriptions to offerings | `service_instance` with `instance_of` |
| Not in CSDM | `service_instance` as a CI per customer |

Servry deliberately does not follow CSDM's development-lifecycle domain (SDLC components) in version 1: it belongs to a later module and can be added as classes without a schema change.

## What 1.0 fixes, and what 2.0 builds

Fixed before 1.0 ([T38](../tasks/T38-service-model-contract.md)):

- the reserved table names `configuration_item`, `ci_class`, `ci_relation`, `ci_relation_type`, `ci_identifier`, `ci_data_source` and `location`; no 1.x module may define them;
- the class identifiers, relation type names, identifier schemes, layer, lifecycle and status values, and field names on this page;
- this specification in machine-readable form, so other tools can use it before the CMDB exists.

Once released, the tables and fields also fall under the [schema contract](migrations.md#no-data-loss) that `npm test` checks, so they cannot be dropped or retyped without a migration.

Built in 2.0: the tables, validation, TMF638/639 and the link from cases to CIs ([T39](../tasks/T39-cmdb-core.md)), relations and impact analysis ([T41](../tasks/T41-service-relations-and-impact.md)), and the identification and reconciliation engine ([T43](../tasks/T43-service-import.md)). Adding these later needs no migration of 1.x data, because the declarative sync creates new tables and fields.

## Open points

- **Link from a case to a CI.** A case gets `service` (→ `configuration_item`, an offering or service instance) and `configuration_item` fields. Settle in T39 which module declares them, since `case-management` should not depend on the CMDB module.
- **Service portfolio.** A choice field on `business_service`, or a class. Decide when ITSM's catalogue (3.0) needs it.
- **Unique indexes.** `ci_identifier` and `ci_relation` need a unique index; the schema has no unique index option yet. Add it in T39.
- **Who subscribes internally.** In internal IT, departments rather than customers use an offering. Version 1 uses `service_instance` without a party; revisit if a subscription per group is needed.
