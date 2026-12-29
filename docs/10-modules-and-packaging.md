# 10 – Modules and packaging

**Status:** accepted for the 1.0 alpha series (alpha.2). The project owner chose the
[repository layout](#repository-layout--decided-a) on 6 December 2026 ([decision 12](06-risks-and-decisions.md#12-repository-layout-for-modules--decided-a-one-repository-separate-packages)).
Everything else follows from decisions already made ("split into modules on a shared core", 2 December 2026).

## Why

People come to Servry with a problem, not with a list of packages: "we answer customer questions and miss
our SLAs", "our OSS/BSS needs to open trouble tickets", "our CRM knows the SLA level, not the service desk".
They should be able to:

1. see on the start page which module solves their problem;
2. install and run **only** that module and what it needs; code they don't use doesn't run, isn't loaded and,
   once packages are published, isn't in their image or dependency tree;
3. find a short setup guide per module: what it needs, how to switch it on, how to check that it works.

## Building blocks

Servry is built from five kinds of blocks. Each block has one job.

```mermaid
flowchart TB
  subgraph Dist["Distributions: what you run"]
    Image[Container image] --- Helm[Helm chart] --- Select["Module selection (SERVRY_MODULES)"]
  end
  subgraph Apps["Apps"]
    Server[server: assembles the selected modules] --- Web[web: workspace]
  end
  subgraph Edge["Edge modules: open standards in and out"]
    TMF[tmf-api: TM Forum] --- CRM[crm-connectors: JSON/REST, CloudEvents] --- AL[alerts: Alertmanager, Zabbix] --- EM[email: SMTP, RFC 5322]
  end
  subgraph Domain["Domain modules: business processes"]
    CD[customer-data] --- CM[case-management] --- KB[knowledge] --- Later2["later: service assurance, ITSM, field, ..."]
  end
  subgraph Engine["Engine: @servry/core"]
    Core["tables as data, access-control model, records and timeline, SLA engine,
REST API, CloudEvents outbox, migrations, metrics, OpenTelemetry, SQL drivers"]
  end
  Dist --> Apps --> Edge --> Domain --> Engine
  Edge --> Engine
```

| Block | Packages | Has value on its own? |
|---|---|---|
| **Engine** | `@servry/core` | Yes. A headless, permission-aware record and SLA engine with a REST API and CloudEvents. An external workflow or automation tool (Temporal, Flowable, Operaton, n8n) can drive it through those public interfaces alone. |
| **Domain module** | `@servry/customer-data`, `@servry/case-management`, `@servry/knowledge`; later service assurance, ITSM, field service, ... | Yes, on top of the engine: one business process with its tables, rules and permissions. |
| **Edge module** | `@servry/tmf-api`, `@servry/crm-connectors`, `@servry/alerts`, `@servry/email` | Only together with the domain module whose records it translates. Each speaks one open standard. |
| **App** | `apps/server`, `apps/web`; later the requester portal (T19) | Assembles and presents the selected modules. Contains no business logic. |
| **Distribution** | `Containerfile`, `deploy/helm/servry` | What an operator runs: an image plus a module selection. |

Identity (OIDC and SCIM, T12 and T13), the task index (T17), attachments (T22) and configuration as code (T15)
are needed by every module, so they belong in the engine, not in a module.

## Assessment of 1.0.0-alpha.1

**What is already right:**

- Every module is a separate package with one contract, `ServryModule` (`packages/core/src/platform.ts`): tables,
  field extensions, policies, hooks, derived user attributes, routes, migrations, metrics and sample data.
- `@servry/core` contains no Case Management code. SLA policies, users and groups are core tables, so a later
  module such as ITSM reuses them.
- Dependencies are declared (`dependsOn`) and checked at start-up, including cycles.
- The migration registry already accepts a module that is no longer loaded (`module-not-loaded`): its data
  stays, and loading it again continues where it stopped.
- No npm dependencies and no build step: a package is a folder, so moving it costs little.

**Gaps:**

| # | Gap | Effect |
|---|---|---|
| G1 | `apps/server` always loads every module (`DEFAULT_MODULES` in `apps/server/src/app.ts`); there is no setting to choose | Everyone runs Case Management, CRM connectors and the TM Forum APIs, including their routes and background work |
| G2 | The server imports `@servry/tmf-api` directly to start the `/hub` dispatcher. Background work is not part of the module contract | The server cannot run without the TM Forum module |
| G3 | The web interface is written for cases (fixed navigation and case views). It already reads tables from `/api/meta`, but not which modules are loaded | Without Case Management the workspace breaks |
| G4 | The image and the server package contain every module | You cannot ship less code than everything |
| G5 | Packages are not published | Someone who wants only the engine has to take the whole repository |
| G6 | Case Management combines customer master data (accounts, contacts, contracts) with case handling | A future module that needs accounts but not cases would have to load cases. Closed by T40: customer data is the module `customer-data` |
| G7 | `@servry/tmf-api` holds APIs on cases (TMF621) and on customer data (TMF632, TMF629, TMF651) | Open: `tmf-api` still needs Case Management, also for the customer APIs |
| G8 | The README lists packages, not problems, and there is no setup guide per module | Visitors can't see quickly what to use for their problem |

## The module contract

These rules apply to every module, existing and new:

1. **One package, one module.** `@servry/<name>` exports one `ServryModule`. `dependsOn` names every module whose
   tables it uses. A module imports from `@servry/core` and from the modules it declares, nothing else.
2. **A module brings everything it needs:** tables, policies, hooks, routes, migrations, metrics, sample data,
   background services (G2) and its part of the workspace (G3, see [apps/web](../apps/web/README.md)).
3. **Modules talk through the engine:** records through `RecordService` with the access-control model, and
   events. Never through another module's internals.
4. **A module can be switched off.** Its tables and data stay; nothing is deleted. Switching it on again
   continues where it stopped.
5. **Open standards at the edge** ([requirement 6](../AGENTS.md#requirements)): an edge module speaks one open,
   vendor-neutral standard. A connector for a specific product sits behind such a standard and is optional.
6. **A setup guide per module:** each package has a README with the same sections: *Problem it solves*,
   *Needs*, *Switch it on*, *Configure*, *Check that it works*, *API and events*, *Switch it off*.
7. **Reserved table names.** `configuration_item`, `ci_class`, `ci_relation`, `ci_relation_type`, `ci_identifier`
   and `ci_data_source` belong to the CMDB module (`cmdb`, Servry 2.0) and `location` to `core`. The schema
   registry refuses them from any other module at start-up (`RESERVED_TABLES` in `packages/core/src/schema.ts`).
   See the [service model](11-service-model.md); add classes and relation types as data under a namespace instead.

## Problem → module

This is the map the README shows. "Planned" items link to the backlog.

| Problem | Module | Needs | Status |
|---|---|---|---|
| Know who your customers are: accounts, contacts, consumers and contracts, with the right permissions | `customer-data` | core | 2.0 |
| Handle customer questions and complaints, with SLAs per contract and a customer portal with the right permissions | `case-management` | customer-data | alpha |
| Let a workflow or automation tool drive the service desk (Temporal, Flowable, Operaton, n8n) | `core`: REST API with tokens, CloudEvents for changes | — | alpha |
| Keep accounts, contacts and SLA levels in sync with the CRM | `crm-connectors` | customer-data | alpha |
| Let OSS/BSS systems open and follow tickets through TM Forum Open APIs | `tmf-api` | case-management | alpha |
| Write answers down once for staff and requesters, linked to cases | `knowledge` | case-management | alpha |
| Turn monitoring alarms into cases | `alerts` | case-management | alpha |
| Handle cases by email | `email` ([docs](email.md)) | case-management | alpha |
| Let AI agents work on cases under the same permissions | `core`: MCP server ([docs](mcp.md)) | — | alpha |
| See what each customer has and whether it works, and go from an alarm to the affected customers | service assurance and CMDB | customer-data | 2.0 |
| Sell, deliver and bill telecom services | telecom products, in their own repository ([docs](12-telecom-architecture.md)) | customer-data | after assurance |
| Handle incidents, problems and changes | ITSM | core | 3.0 |

## Choosing modules when you run Servry

Built for alpha.2 (closes G1 and G2):

- `SERVRY_MODULES` lists the modules to load, for example `SERVRY_MODULES=case-management,tmf-api`. Core is
  always loaded. Without the variable, every module of the distribution loads, so existing installations keep
  working unchanged.
- A missing dependency stops the start with a clear message, for example "tmf-api needs case-management: add it
  to SERVRY_MODULES". Servry does not add modules on its own, so the running set is always the set you chose. There
  is one exception: a module that was split off from another one comes along with it (`splitOff` in
  `apps/server/src/modules.ts`), so `SERVRY_MODULES=case-management` from before T40 still loads accounts, contacts
  and contracts.
- Modules that are not selected are not imported, so their routes, hooks and background services don't exist.
- Background work becomes part of the contract (`services` on `ServryModule`), so the server starts and stops
  what the selected modules provide, and no longer imports `@servry/tmf-api` itself.
- **Help:** `node apps/server/src/main.ts modules` lists the available modules, the problem each solves, what
  it needs, whether it is switched on and where its setup guide is. `/api/meta` carries the same summary.
- The Helm chart gets a `modules` value that sets `SERVRY_MODULES`.
- **Slim images:** `docker build -f Containerfile --build-arg SERVRY_MODULES=case-management,tmf-api .` checks the
  selection and removes the package folders of every other module from the image, so their code is not shipped at
  all. The selection becomes the image's default `SERVRY_MODULES`; at run time you can load fewer of the included
  modules, not more. `modules` lists the missing ones as not installed, and selecting one stops the start with a
  clear message.

## Repository layout — decided: A

| | A. One repository, separate packages (now) | B. A repository per module | C. Mixed |
|---|---|---|---|
| **What** | Keep the monorepo. Modules are selectable at run time; later, publish each package and build images per selection | `servry-core`, `servry-case-management`, `servry-tmf-api`, ... each with its own CI and releases | Core and Case Management here; edge modules and future domain modules in their own repositories |
| **Source you don't need** | In the checkout, yes; in what you install and run, no (after G4 and G5) | Not in the checkout either | Partly |
| **Changing the module contract** | One pull request, tested against every module | Coordinated pull requests and releases in several repositories | Coordinated for the edge modules |
| **Release policy** (lockstep SemVer, decided 5 December) | Unchanged | Has to be replaced by a compatibility matrix | Partly replaced |
| **Cost now** | Low | High: CI, release pipeline, migration tests and rules checks per repository | Medium |

**Decision: A for the 1.0 series** (project owner, 6 December 2026). The module contract still changes almost every week in the alpha. Every
change to it would otherwise need coordinated pull requests and releases across repositories, while one
repository tests every module against every core change in one pull request. Because packages have no
dependencies and no build step, moving one to its own repository later is a `git subtree split` with its history.
Revisit when one of these is true: the module contract is stable (core 1.x), a module has its own maintainers,
or a module needs its own release rhythm. The "no code you don't need" goal is then met where it matters, in
what you install and run: run-time selection now, published packages and per-selection images later.

## Plan

| Step | What | Gaps | When |
|---|---|---|---|
| 1 | This document | — | alpha.2 |
| 2 | Module selection, background services in the contract, `modules` help command, Helm value | G1, G2 | alpha.2, done |
| 3 | README with the problem → module map; a setup guide per module | G8 | alpha.2, done |
| 4 | Workspace follows the loaded modules: modules bring their own pages, menu entries and buttons ([apps/web](../apps/web/README.md)) | G3 | alpha.2, done |
| 5 | Build images per module selection (done: `--build-arg SERVRY_MODULES=...` on the Containerfile removes the other modules' code; the help command lists them as not installed). Still to do: publish packages and ready-made slim images | G4, G5 | before 1.0 |
| 6 | Split customer data from case handling: the module `customer-data` ([T40](../tasks/T40-customer-module.md)), before service assurance needs it. Still to do: the customer APIs of `tmf-api` without cases | G6 (done), G7 | 2.0 |

The boundary of step 6: customer data says who the customer is, which contract applies and which customer may see
what. Case Management adds cases, their SLAs and the requester portal. Table names, field names, rule ids, REST paths
and event types did not change with the move; only the `module` that `/api/meta` and the permission rules name did.
