# 04 – Modules and roadmap

## Approach: one shared core with separate modules

Servry's modules share [Servry Core](../projects/core.md). A customer case, an incident or a work order can therefore refer to the same contact or service. For every module a project card describes the workflows, dependencies and questions for contributors.

New project? Use the [template](../projects/_template.md).

## Module overview

| # | Project | ServiceNow equivalent | Feature map | Depends on | Project card |
|---|---|---|---|---|---|
| 0 | **Core** | Now Platform | A (foundation), B (CMDB foundation) | — | [core.md](../projects/core.md) |
| 1 | **ITSM** | ITSM | C (ITSM), D (Cbw) | Core | [itsm.md](../projects/itsm.md) |
| 2 | **CSM** | Customer Service Management | F (CSM) | Core v0.5 | [csm.md](../projects/csm.md) |
| 3 | **Studio & Connect** | App Engine, Integration Hub, MID Server, RPA | A | Core v1.0 | — |
| 4 | **CMDB & ITOM** | Discovery, Service Mapping, Event Mgmt, Orchestration | B, C | Core v1.0, Connect | — |
| 5 | **Assets** | HAM, SAM, EAM | B | Core, CMDB & ITOM | — |
| 6 | **HR & Employee Center** | HR Service Delivery, Employee Center | E | Core v1.0 | — |
| 7 | **Field** | Field Service Management | F (Field) | CSM | — |
| 8 | **Insight** | Performance Analytics, RaptorDB, Process Mining, Data Fabric | A | Core | — |
| 9 | **GRC** | IRM (policy, risk, audit, TPRM, BCM/DORA, privacy) | D | Core, Assets | — |
| 10 | **SecOps** | Security Incident/Vulnerability Response, Threat Intel | D | CMDB & ITOM | — |
| 11 | **Portfolio** | SPM/PPM | C | Core | — |
| 12 | **Workplace & Legal** | Workplace / Legal Service Delivery | E | Core, HR | — |
| 13 | **Later** | Identity (Veza), exposure (Armis), Sales/CPQ, procurement, ESG, industry packages | D, F, G | Various | — |

*"Feature map" refers to the sections in [02 – Product and feature map](02-product-and-feature-map.md#feature-map-servicenow--servry).*

## Dependencies

```mermaid
flowchart TD
  Core[0 Core] --> ITSM[1 ITSM]
  Core --> CSM[2 CSM]
  Core --> Studio[3 Studio & Connect]
  Core --> HR[6 HR & Employee Center]
  Core --> Insight[8 Insight]
  Core --> Portfolio[11 Portfolio]
  Studio --> ITOM[4 CMDB & ITOM]
  ITSM --> ITOM
  ITOM --> Assets[5 Assets]
  ITOM --> SecOps[10 SecOps]
  ITOM -. proactive service .-> CSM
  CSM --> Field[7 Field]
  Assets --> GRC[9 GRC]
  HR --> WL[12 Workplace & Legal]
  SecOps --> Later[13 Identity / Exposure / ...]
  GRC --> Later
```

## Releases

| Version | What someone can do with it |
|---|---|
| 1.0 – service desk | Install a service desk themselves and handle cases with contracts, SLAs and the same permissions in the workspace and the API. Case Management is the first module. |
| 2.0 – assurance and automation | See what each customer has and whether it works, go from an alarm to the affected customers, and recover known faults with tested runbooks. Administrators can set up an approval flow. |
| Telecom products | Sell, deliver and bill internet services, as optional products next to Servry. See [12 – Telecom architecture](12-telecom-architecture.md). |
| 3.0 – ITSM | Handle incidents, problems, changes and requests on the same platform. |

The [target architecture](09-target-architecture-and-releases.md#releases) contains the milestones and acceptance criteria. The [backlog](../tasks/README.md) shows which parts of 1.0 can be built now.

## Trying the first version

1. Start the demo with the [quickstart](quickstart.md). Create a case as a contact and look at which fields are visible. Open the same case as an agent and check the timeline and the SLA.
2. When something deviates, record the version, the role, the steps and the expected result in an issue. Use fictional data so others can reproduce the situation.
3. For a pre-release, also try the installation from the documentation. Note missing steps and link your findings to the milestone concerned.

## Contributing to a module

Use the [project card](../projects/_template.md) to describe a workflow, the Core functions it needs and a testable result. Someone with domain knowledge can, for example, write out an SLA scenario. Developers can turn the scenario into a test, and administrators can repeat it after an upgrade.

Coordinate changes to the shared data model and the task base with the modules involved. That way an extension for field service can also be tested with existing cases and permissions. Follow the [working agreements](../AGENTS.md) for implementation and review. The [decision log](06-risks-and-decisions.md) tracks the proposals for governance and organisation.

## Maintenance across modules

The [Core project card](../projects/core.md#stability-agreements-with-the-app-projects) describes the proposed release cycle, long-term support and coordination between module maintainers. Shared tests must show which combinations of Core and modules work together. For a release, contributors can also check the feature map, translations and installation instructions.
