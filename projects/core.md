# Module: Servry Core (shared platform)

| | |
|---|---|
| **Status** | Working foundation for Case Management. The table below also describes planned extensions. |
| **ServiceNow equivalent** | Now Platform (data model, permissions, Flow, portal, CMDB foundation, AI layer, AI Control Tower) |
| **Architecture** | [Own metadata-driven core](../docs/03-architecture.md#platform-choice-frappe-or-own-core) |
| **Used by** | All other modules |
| **Team** | 3–4 permanent core developers |
| **Lead time** | v0.5 after ~6 months, v1.0 together with the first app project (~12 months); continuous after that |

## In one sentence

**The shared foundation every Servry project runs on**, so that ITSM, CSM, HR and the rest share one data model, one CMDB, one access-control model and one AI layer.

## Main rule

Core grows with the modules that use it. The first is [Case Management](csm.md). Every Core function must support a concrete workflow from a module.

## Scope

| Part | Contents | Version |
|---|---|---|
| **Task base** | Shared fields and behaviour for every work item: assignment, groups, priority, status, SLA, approvals, timeline, notifications | v0.5 |
| **Shared master data** | Organisations, people, departments, locations, business hours | v0.5 |
| **CMDB foundation** | Configuration items, relations, open service model, import (CSV, NetBox, Intune) | v0.5 |
| **Knowledge** | Articles, versions, search (text and vectors), internal and public | v0.5 |
| **Portal foundation and design system** | Portal framework, shared UI components, English and Dutch | v0.5 |
| **Permissions** | Roles, rules at record and field level, delegation | v0.5 |
| **Flow v1** | State machines, approvals, simple automation; BPMN 2.0 later | v1.0 |
| **AI layer** | AI gateway (model of choice), RAG over knowledge and CMDB, suggestions, evaluation | v0.5 |
| **AI governance** | Register of agents and their permissions, audit of every AI action, cost limits | v1.0 |
| **Configuration as code** | Full export and import of configuration to git; review through pull requests; deployment through CI | v1.0 |
| **Upgrade-safe customisation** | Separation between core and customisation, automatic upgrade tests | v1.0 |
| **Integration** | REST API (OpenAPI), webhooks, OIDC/SAML, SCIM | v0.5 / v1.0 |
| **Insight v1** | Reports and dashboards across all apps | v1.0 |
| **MCP server** | Give external AI agents safe access, with permissions and audit | v1.x |

## Stability agreements with the app projects

- **Semantic versioning**; a breaking change only in a major release, with a deprecation notice at least one release in advance.
- **Release train:** two Core releases per year. One of them is an **LTS** with three years of support.
- **Shared CI:** every Core change also runs the tests of all app projects.
- **Architecture board:** the Core maintainers plus one representative per app project decide together on changes to the task base and the data model.

## Success criteria

| Criterion | Target |
|---|---|
| A next module can be built without forking Core | Shown with tests on the same Core version |
| Existing customisation works after a Core upgrade | The same workflow succeeds before and after the upgrade |
| An installation's configuration can be fully restored from git | Yes |
| Every AI action can be traced (who, which model, which prompt, what was accepted) | 100% |
