# Module: Servry CSM (customer service)

| | |
|---|---|
| **Status** | Case Management works on Servry Core. This card also describes future extensions. |
| **ServiceNow equivalent** | Customer Service Management (CSM) |
| **Depends on** | [Servry Core](core.md), from v0.5 |
| **Leads to** | Servry Field (field service), proactive service (through Servry Events) |
| **Team** | 1 product owner, 3 developers, 1 designer (part-time), plus the shared Core team |

## In one sentence

**Open-source customer service for organisations that work with contracts and cases.** An agent can see which account a case belongs to and which SLA applies.

## Why this project

- **The gap.** Open-source help desks such as Zammad, Chatwoot and Frappe Helpdesk are strong in tickets and conversations, but weak in the B2B work that ServiceNow CSM is good at:
  - **Contracts and entitlements:** what is this customer entitled to, through which channel, with which SLA?
  - **Installed base:** which products and services does the customer have, and what do they depend on?
  - **Proactive service:** an outage in monitoring automatically becomes a case plus a notification to the customer.
  - **Playbooks:** fixed steps per case type.

  ServiceNow provides these functions, with the Service-aware Install Base even in the base package. [1][2]
- **Shared foundation.** Cases use the data model, the SLA engine and the permission checks of Servry Core. That way the same rules apply in the agent workspace and in the customer portal.

## Audience

Examples of service departments that work with customer accounts, contracts and installed equipment:

- Machine building and manufacturing (installed base of machines, maintenance contracts)
- Software and SaaS providers (support contracts, tiers, escalation to engineering)
- Building services and technical services (later in combination with Servry Field)
- IT service providers and MSPs (the customer side)
- Medical equipment suppliers (installed base, compliance)

| Persona | Wants |
|---|---|
| Customer service agent | A complete customer view on one screen, the right answer quickly |
| Service manager / team lead | Monitor SLAs per contract, raise CSAT, spread the workload |
| Customer administrator (at the B2B customer) | See the cases of their own organisation, manage colleagues, view the contract |
| Contact / end customer | Report easily through their own channel, see the status |

## Functions: ServiceNow CSM → Servry CSM

| Function | Phase | Building block |
|---|---|---|
| Customer cases, B2B and B2C | MVP | Cases on Servry Core |
| Accounts with a hierarchy (parent and children, branches), contacts | MVP | Case Management |
| **Contracts, entitlements, SLA per contract** | MVP | Build |
| **Installed base** per account, linked to the CMDB | MVP (basic) → phase 2 (dependencies) | CMDB from Core |
| Channels: email, web form, customer portal | MVP | Servry channels |
| Channels: web chat, WhatsApp, social media | Phase 2 | Integrate Chatwoot (MIT core, to be checked) or own channels |
| Telephony (CTI): customer card on an incoming call | Phase 2 | Integration through SIP/WebRTC (for example Asterisk, GPLv2) |
| Customer portal: cases, knowledge base, management by the customer administrator | MVP | Servry portal |
| Knowledge base (internal and external) | MVP | Knowledge from Core |
| Agent workspace with a 360° customer view (contract, installed base, history, open cases) | MVP | Servry workspace |
| CSAT and NPS surveys | MVP | Build |
| AI: summarise, classify, suggest replies, translate, sentiment | MVP (basic) | AI layer from Core |
| Reports: SLA per contract, volumes, CSAT, first contact resolution | MVP | Insight from Core |
| Playbooks per case type | Phase 2 | Flow from Core |
| Escalation to the back office: problem/change (ITSM), work order (Field), issue in Jira/GitLab/Forgejo | Phase 2 | Task base from Core + integrations |
| AI agent for customers (self-service in the portal and chat) | Phase 2 | AI layer from Core |
| Proactive service: outage → case + customer notification | Phase 3 | Servry Events (ITOM project) |
| Partner portal (outsourced customer contact, dealers) | Phase 3 | Core portal |
| Order management, CPQ | — | Belongs to the Sales project |

## MVP scope (v1.0)

1. Customer cases with states, priority, assignment, internal notes and a timeline
2. Accounts (with a hierarchy) and contacts
3. Contracts and entitlements with an SLA per contract; the entitlement is checked automatically for a new case
4. Installed base per account (products and services as CMDB items)
5. Email, web form and customer portal, including a role for the customer administrator
6. Knowledge base (internal and public)
7. Agent workspace with a 360° customer view
8. AI: summary, classification, reply suggestions and translation (NL, EN, DE, FR). Suggestions only, with an audit trail
9. CSAT after closing
10. Reports: SLA per contract, CSAT, volumes
11. **Migration:** import tools for Zendesk and Freshdesk (tickets, organisations, contacts, knowledge base)
12. **ERP integration** for accounts, contracts and installed base. Which integration is needed first follows from concrete data flows and available test environments.

## Not in this project

- Field service and scheduling (the **Servry Field** project)
- Sales pipeline, quotes, CPQ (the **Sales** project; Frappe CRM can run separately next to it)
- Marketing automation
- An own telephone exchange (integration only)

## Data model (in addition to Core)

```
Account (hierarchy)  ──< Contact
   │
   ├──< Contract ──< Entitlement (channel, tier, SLA policy)
   │
   ├──< InstalledBaseItem ──> ConfigurationItem (Core CMDB)
   │
   └──< Case  (inherits from the Core task base: assignment, SLA, timeline, approval)
          ├── entitlement check on creation
          ├──< Survey (CSAT/NPS)
          └──> escalation: Problem / Change / WorkOrder / external issue
```

## Architecture considerations

- The module lives in [packages/case-management](../packages/case-management) and extends the shared schema with accounts, contracts, contacts and cases.
- Changes to cases go through the record service, including checks of record and field permissions.
- Customer communication is multilingual, with AI translation as an aid that the agent can always check.
- GDPR: retention periods per account, export and deletion per contact.

## Related systems

Cases, organisations, contacts and knowledge articles from Zendesk or Freshdesk are examples for the planned import. Zammad and Frappe Helpdesk offer examples of ticket workflows. Chatwoot is a possible integration for extra conversation channels. The technical choices and licences for such integrations need a separate assessment. [3–6]

## Success criteria v1.0

| Criterion | Target |
|---|---|
| Handling a case with a contract | A contact can follow the case and the agent sees the SLA that applies |
| Migration from Zendesk or Freshdesk | ≤ 5 working days for ≤ 30 agents |
| Automatic entitlement check without manual work | ≥ 95% of new cases |
| AI summary used in escalations | ≥ 50% |
| CSAT measured | 100% of closed cases (in installations where it is turned on) |

## Questions for users and administrators

1. Where do contracts and entitlements live today? (Excel, ERP, CRM, nowhere?)
2. Which system holds the installed base? Which ERP integration matters most?
3. Which channels do customers really use? (WhatsApp is big in the Netherlands; is the phone still dominant?)
4. How often does a case need to go to the back office (engineering, field service), and how does that work today?
5. Can an administrator import existing cases and contracts and check who may see them after the migration?

## Open decisions

| Decision | Options | Proposal |
|---|---|---|
| Channels | Integrate Chatwoot · build own channels | Phase 2: evaluate Chatwoot (check the licence) |
| First ERP integration | Exact Online · AFAS · Odoo · SAP Business One | Discuss based on data flows from issues |

## Sources

1. [ServiceNow Docs – CSM considerations (Service-aware Install Base, entitlements)](https://www.servicenow.com/docs/r/washingtondc/customer-service-management/csm-use-case-faqs.html)
2. [ServiceNow Docs – Playbooks for CSM](https://www.servicenow.com/docs/r/HGWDpzjgkfvaJWTdMzNy2w/fqu6OQ91q7fd2LPGIL8RRg)
3. [Frappe – License and trademark](https://docs.frappe.io/legal/others/license-and-trademark)
4. [Geekflare – Best open source help desk software 2026](https://geekflare.com/open-source/help-desk/)
5. [OpenAlternative – Helpdesk](https://openalternative.co/tags/helpdesk)
6. [Geekflare – Chatwoot (licence and price)](https://geekflare.com/open-source/help-desk/)
