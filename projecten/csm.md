# Deelproject: Servry CSM (klantenservice)

| | |
|---|---|
| **Status** | Concept |
| **ServiceNow-equivalent** | Customer Service Management (CSM) |
| **Afhankelijk van** | [Servry Core](core.md), vanaf v0.5 |
| **Leidt naar** | Servry Field (buitendienst), Proactieve service (via Servry Events) |
| **Team** | 1 product owner, 3 ontwikkelaars, 1 ontwerper (parttime), plus het gedeelde Core-team |
| **Doorlooptijd tot v1.0** | ~10 maanden (6 weken discovery, 5–6 maanden MVP, 3 maanden pilots) |
| **Budget tot v1.0** | ~€400–550k (ruwe schatting) |

## In één zin

**Open-source B2B-klantenservice met contracten, installed base en koppelingen naar de backoffice.** Het open alternatief voor ServiceNow CSM, en in de middenmarkt voor Zendesk en Freshdesk.

## Waarom dit project

- **Het gat.** Open-source helpdesks als Zammad, Chatwoot en Frappe Helpdesk zijn sterk in tickets en gesprekken, maar zwak in het B2B-werk waar ServiceNow CSM juist goed in is:
  - **Contracten en entitlements:** wat mag deze klant, via welk kanaal, met welke SLA?
  - **Installed base:** welke producten en diensten heeft de klant, en waar hangen die van af?
  - **Proactieve service:** een storing in de monitoring wordt automatisch een zaak plus een melding aan de klant.
  - **Playbooks:** vaste stappen per zaaktype.

  ServiceNow levert deze functies, met de Service-aware Install Base zelfs in het basispakket. [1][2]
- **Snellere verkoop.** De doelgroep zit in de private sector: geen aanbestedingen, kortere beslistrajecten dan bij gemeenten of scholen.
- **Veel hergebruik.** Frappe Helpdesk (AGPLv3) en Frappe CRM (AGPLv3) dekken tickets, SLA's, portaal, kennisbank, accounts en contacten al. [3] Daardoor is de MVP sneller klaar.
- **Duidelijke prijsdruk.** Zendesk Suite kostte in 2025 $55 (Team) tot $115 (Professional) per agent per maand. [4] Voor B2B-diepte heb je vaak de duurdere pakketten of ServiceNow nodig.

## Doelgroep

B2B-bedrijven met een serviceafdeling van **10–200 medewerkers**, eerst in NL/BE:

- Machinebouw en industrie (installed base van machines, onderhoudscontracten)
- Software- en SaaS-leveranciers (supportcontracten, niveaus, escalatie naar engineering)
- Installatietechniek en technische dienstverlening (later in combinatie met Servry Field)
- ICT-dienstverleners en MSP's (de klantkant)
- Leveranciers van medische apparatuur (installed base, compliance)

| Persona | Wil |
|---|---|
| Klantenservicemedewerker | Volledig klantbeeld in één scherm, snel het juiste antwoord |
| Servicemanager / teamlead | SLA's per contract bewaken, CSAT verhogen, werkdruk verdelen |
| Klantbeheerder (bij de B2B-klant) | Zaken van de eigen organisatie zien, collega's beheren, contract inzien |
| Contactpersoon / eindklant | Makkelijk melden via het eigen kanaal, status zien |

## Functies: ServiceNow CSM → Servry CSM

| Functie | Fase | Bouwsteen |
|---|---|---|
| Klantzaken, B2B en B2C | MVP | Tickets van Frappe Helpdesk, uitgebreid met de taakbasis uit Core |
| Accounts met hiërarchie (moeder en dochters, vestigingen), contacten | MVP | Frappe CRM |
| **Contracten, entitlements, SLA per contract** | MVP | Bouwen |
| **Installed base** per account, gekoppeld aan de CMDB | MVP (basis) → fase 2 (afhankelijkheden) | CMDB uit Core |
| Kanalen: e-mail, webformulier, klantportaal | MVP | Frappe Helpdesk |
| Kanalen: webchat, WhatsApp, social media | Fase 2 | Chatwoot integreren (MIT-kern, controleren) of eigen kanalen |
| Telefonie (CTI): klantkaart bij een inkomend gesprek | Fase 2 | Integratie via SIP/WebRTC (bijv. Asterisk, GPLv2) |
| Klantportaal: zaken, kennisbank, beheer door de klantbeheerder | MVP | Portaal van Frappe Helpdesk + Core-portaal |
| Kennisbank (intern en extern) | MVP | Kennis uit Core |
| Agentwerkplek met 360°-klantbeeld (contract, installed base, historie, open zaken) | MVP | Bouwen (Frappe UI) |
| CSAT- en NPS-enquêtes | MVP | Bouwen |
| AI: samenvatten, classificeren, antwoordsuggestie, vertalen, sentiment | MVP (basis) | AI-laag uit Core |
| Rapportages: SLA per contract, volumes, CSAT, first contact resolution | MVP | Inzicht uit Core |
| Playbooks per zaaktype | Fase 2 | Flow uit Core |
| Escaleren naar de backoffice: probleem/change (ITSM), werkorder (Field), issue in Jira/GitLab/Forgejo | Fase 2 | Taakbasis uit Core + koppelingen |
| AI-agent voor klanten (selfservice in portaal en chat) | Fase 2 | AI-laag uit Core |
| Proactieve service: storing → zaak + klantmelding | Fase 3 | Servry Events (ITOM-project) |
| Partnerportaal (uitbesteed klantcontact, dealers) | Fase 3 | Core-portaal |
| Order management, CPQ | — | Hoort bij het project Sales |

## MVP-scope (v1.0)

1. Klantzaken met statussen, prioriteit, toewijzing, interne notities en een tijdlijn
2. Accounts (met hiërarchie) en contacten
3. Contracten en entitlements met SLA per contract; de entitlement wordt automatisch gecontroleerd bij een nieuwe zaak
4. Installed base per account (producten en diensten als CMDB-items)
5. E-mail, webformulier en klantportaal, inclusief rol voor de klantbeheerder
6. Kennisbank (intern en publiek)
7. Agentwerkplek met 360°-klantbeeld
8. AI: samenvatting, classificatie, antwoordsuggestie en vertaling (NL, EN, DE, FR). Alleen voorstellen, met audit
9. CSAT na afsluiten
10. Rapportages: SLA per contract, CSAT, volumes
11. **Migratie:** importtools voor Zendesk en Freshdesk (tickets, organisaties, contacten, kennisbank)
12. **ERP-koppeling** voor accounts, contracten en installed base: eerst één, gekozen op basis van de pilotklanten (bijv. Exact Online, AFAS of Odoo)

## Niet in dit project

- Buitendienst en planning (project **Servry Field**)
- Sales-pijplijn, offertes, CPQ (project **Sales**; Frappe CRM kan er los naast draaien)
- Marketingautomatisering
- Een eigen telefooncentrale (alleen koppelen)

## Datamodel (aanvulling op Core)

```
Account (hiërarchie)  ──< Contact
   │
   ├──< Contract ──< Entitlement (kanaal, niveau, SLA-beleid)
   │
   ├──< InstalledBaseItem ──> ConfigurationItem (Core-CMDB)
   │
   └──< Case  (erft van de Core-taakbasis: toewijzing, SLA, tijdlijn, goedkeuring)
          ├── entitlement-check bij aanmaken
          ├──< Survey (CSAT/NPS)
          └──> escalatie: Problem / Change / WorkOrder / extern issue
```

## Architectuur-aandachtspunten

- Gebouwd als app `servry_csm` op `servry_core` (bij de keuze voor Frappe: een Frappe-app).
- **Voorkeur: uitbreiden in plaats van forken.** Bouw op upstream Frappe Helpdesk en Frappe CRM. Lever generieke verbeteringen terug aan die projecten; zet alleen B2B-specifieke onderdelen in `servry_csm`. Een fork kost op termijn veel onderhoud.
- Klantcommunicatie is meertalig, met AI-vertaling als hulpmiddel en altijd te controleren door de agent.
- AVG: bewaartermijnen per account, export en verwijdering per contactpersoon.

## Concurrentie

| Product | Type | Licentie | Prijs (indicatief) | Waar Servry CSM anders is |
|---|---|---|---|---|
| ServiceNow CSM | Enterprise | Closed | Op aanvraag | Open, betaalbaar, EU, zelf te hosten |
| Zendesk | Middenmarkt | Closed | $55–115 per agent per maand (2025) [4] | B2B-diepte (contracten, installed base), open, EU |
| Freshdesk | Middenmarkt | Closed | — | Idem |
| Zammad | Open source | AGPLv3 [5] | — | B2B-diepte, koppeling met backoffice, één platform met ITSM/Field |
| Chatwoot | Open source (open core) | MIT-kern (controleren) [6] | Cloud ~$19 per agent per maand [6] | Idem; mogelijk integreren voor kanalen |
| Frappe Helpdesk | Open source | AGPLv3 [3] | — | Bouwsteen, geen concurrent |

## Succescriteria v1.0

| Criterium | Doel |
|---|---|
| B2B-pilotklanten in productie | ≥ 3 |
| Migratie vanaf Zendesk of Freshdesk | ≤ 5 werkdagen voor ≤ 30 agents |
| Automatische entitlement-check zonder handwerk | ≥ 95% van de nieuwe zaken |
| AI-samenvatting gebruikt bij escalaties | ≥ 50% |
| CSAT gemeten | 100% van de afgesloten zaken (bij klanten die het aanzetten) |

## Validatievragen voor de discovery (6 weken)

1. Waar staan contracten en entitlements nu? (Excel, ERP, CRM, nergens?)
2. In welk systeem staat de installed base? Welke ERP-koppeling is het belangrijkst?
3. Welke kanalen gebruiken klanten echt? (In NL is WhatsApp groot; is telefonie nog dominant?)
4. Hoe vaak moet een zaak naar de backoffice (engineering, buitendienst), en hoe gaat dat nu?
5. Wat betalen ze nu per agent, en wat zouden ze betalen voor een open, EU-gehoste variant?

## Open beslissingen

| Beslissing | Opties | Voorstel |
|---|---|---|
| Frappe Helpdesk | Uitbreiden (upstream) · forken | Uitbreiden |
| Kanalen | Chatwoot integreren · eigen kanalen bouwen | Fase 2: Chatwoot evalueren (licentie controleren) |
| Eerste ERP-koppeling | Exact Online · AFAS · Odoo · SAP Business One | Kiezen op basis van de pilotklanten |

## Bronnen

1. [ServiceNow Docs – CSM considerations (Service-aware Install Base, entitlements)](https://www.servicenow.com/docs/r/washingtondc/customer-service-management/csm-use-case-faqs.html)
2. [ServiceNow Docs – Playbooks for CSM](https://www.servicenow.com/docs/r/HGWDpzjgkfvaJWTdMzNy2w/fqu6OQ91q7fd2LPGIL8RRg)
3. [Frappe – License and trademark](https://docs.frappe.io/legal/others/license-and-trademark)
4. [Geekflare – Best open source help desk software 2026](https://geekflare.com/open-source/help-desk/)
5. [OpenAlternative – Helpdesk](https://openalternative.co/tags/helpdesk)
6. [Geekflare – Chatwoot (licentie en prijs)](https://geekflare.com/open-source/help-desk/)
