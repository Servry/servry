# Deelproject: Servry Core (gedeeld platform)

| | |
|---|---|
| **Status** | Werkende basis voor Case Management. De tabel hieronder beschrijft ook geplande uitbreidingen. |
| **ServiceNow-equivalent** | Now Platform (datamodel, rechten, Flow, portaal, CMDB-basis, AI-laag, AI Control Tower) |
| **Architectuur** | [Eigen metadata-gedreven kern](../docs/03-architectuur.md#platformkeuze-frappe-of-eigen-kern) |
| **Gebruikt door** | Alle andere deelprojecten |
| **Team** | 3–4 vaste kernontwikkelaars (blijvend) |
| **Doorlooptijd** | v0.5 na ~6 maanden, v1.0 samen met het eerste app-project (~12 maanden); daarna doorlopend |

## In één zin

**De gedeelde basis waar elk Servry-project op draait**, zodat ITSM, CSM, HR en de rest één datamodel, één CMDB, één rechtenmodel en één AI-laag delen.

## Belangrijkste regel

Core groeit mee met de modules die er gebruik van maken. De eerste is [Case Management](csm.md). Elke Core-functie moet een concrete werkstroom uit een module ondersteunen.

## Scope

| Onderdeel | Inhoud | Versie |
|---|---|---|
| **Taakbasis** | Gedeelde velden en gedrag voor elk werkitem: toewijzing, groepen, prioriteit, status, SLA, goedkeuringen, tijdlijn, notificaties | v0.5 |
| **Gedeelde stamgegevens** | Organisaties, personen, afdelingen, locaties, kantooruren | v0.5 |
| **CMDB-basis** | Configuratie-items, relaties, open dienstenmodel, import (CSV, NetBox, Intune) | v0.5 |
| **Kennis** | Artikelen, versies, zoeken (tekst + vectoren), intern en publiek | v0.5 |
| **Portaalbasis en ontwerpsysteem** | Portaalframework, gedeelde UI-componenten, NL/EN | v0.5 |
| **Rechten** | Rollen, regels op record- en veldniveau, delegatie | v0.5 |
| **Flow v1** | Statusmachines, goedkeuringen, eenvoudige automatisering; BPMN 2.0 later | v1.0 |
| **AI-laag** | AI-gateway (model naar keuze), RAG op kennis en CMDB, suggesties, evaluatie | v0.5 |
| **AI-governance** | Register van agents en hun rechten, audit van elke AI-actie, kostenlimieten | v1.0 |
| **Configuratie als code** | Volledige export en import van configuratie naar git; review via pull requests; deploy via CI | v1.0 |
| **Upgradeveilig maatwerk** | Scheiding tussen kern en maatwerk, automatische upgradetests | v1.0 |
| **Integratie** | REST API (OpenAPI), webhooks, OIDC/SAML, SCIM | v0.5 / v1.0 |
| **Inzicht v1** | Rapportages en dashboards over alle apps heen | v1.0 |
| **MCP-server** | Externe AI-agents veilig toegang geven, met rechten en audit | v1.x |

## Stabiliteitsafspraken met de app-projecten

- **Semantische versies**; een breaking change alleen in een major release, met minstens één release vooraf een deprecation-melding.
- **Release train:** twee Core-releases per jaar. Eén daarvan is een **LTS** met drie jaar ondersteuning.
- **Gedeelde CI:** elke Core-wijziging draait de tests van alle app-projecten mee.
- **Architectuurraad:** de Core-maintainers plus één vertegenwoordiger per app-project beslissen samen over wijzigingen in de taakbasis en het datamodel.

## Succescriteria

| Criterium | Doel |
|---|---|
| Een volgende module kan bouwen zonder Core-forks | Aantoonbaar met tests op dezelfde Core-versie |
| Bestaand maatwerk werkt na een Core-upgrade | Dezelfde werkstroom slaagt vóór en na de upgrade |
| Configuratie van een installatie volledig uit git te herstellen | Ja |
| Elke AI-actie te herleiden (wie, welk model, welke prompt, wat geaccepteerd) | 100% |
