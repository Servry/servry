# Deelproject: Servry CSM (klantenservice)

| | |
|---|---|
| **Status** | Case Management werkt op Servry Core. Deze kaart beschrijft ook toekomstige uitbreidingen. |
| **ServiceNow-equivalent** | Customer Service Management (CSM) |
| **Afhankelijk van** | [Servry Core](core.md), vanaf v0.5 |
| **Leidt naar** | Servry Field (buitendienst), Proactieve service (via Servry Events) |
| **Team** | 1 product owner, 3 ontwikkelaars, 1 ontwerper (parttime), plus het gedeelde Core-team |

## In één zin

**Open-source klantenservice voor organisaties die werken met contracten en zaken.** Een behandelaar kan zien bij welk account een zaak hoort en welke SLA daarvoor geldt.

## Waarom dit project

- **Het gat.** Open-source helpdesks als Zammad, Chatwoot en Frappe Helpdesk zijn sterk in tickets en gesprekken, maar zwak in het B2B-werk waar ServiceNow CSM juist goed in is:
  - **Contracten en entitlements:** wat mag deze klant, via welk kanaal, met welke SLA?
  - **Installed base:** welke producten en diensten heeft de klant, en waar hangen die van af?
  - **Proactieve service:** een storing in de monitoring wordt automatisch een zaak plus een melding aan de klant.
  - **Playbooks:** vaste stappen per zaaktype.

  ServiceNow levert deze functies, met de Service-aware Install Base zelfs in het basispakket. [1][2]
- **Gedeelde basis.** Zaken gebruiken het datamodel, de SLA-motor en de rechtencontrole uit Servry Core. Daardoor gelden dezelfde regels in de werkplek en in het klantportaal.

## Doelgroep

Voorbeelden van serviceafdelingen die werken met klantaccounts, contracten en geïnstalleerde apparatuur:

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
| Klantzaken, B2B en B2C | MVP | Zaken op Servry Core |
| Accounts met hiërarchie (moeder en dochters, vestigingen), contacten | MVP | Case Management |
| **Contracten, entitlements, SLA per contract** | MVP | Bouwen |
| **Installed base** per account, gekoppeld aan de CMDB | MVP (basis) → fase 2 (afhankelijkheden) | CMDB uit Core |
| Kanalen: e-mail, webformulier, klantportaal | MVP | Servry-kanalen |
| Kanalen: webchat, WhatsApp, social media | Fase 2 | Chatwoot integreren (MIT-kern, controleren) of eigen kanalen |
| Telefonie (CTI): klantkaart bij een inkomend gesprek | Fase 2 | Integratie via SIP/WebRTC (bijv. Asterisk, GPLv2) |
| Klantportaal: zaken, kennisbank, beheer door de klantbeheerder | MVP | Servry-portaal |
| Kennisbank (intern en extern) | MVP | Kennis uit Core |
| Agentwerkplek met 360°-klantbeeld (contract, installed base, historie, open zaken) | MVP | Servry-werkplek |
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
12. **ERP-koppeling** voor accounts, contracten en installed base. Welke koppeling het eerst nodig is, blijkt uit concrete gegevensstromen en beschikbare testomgevingen.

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

- De module staat in [packages/case-management](../packages/case-management) en breidt het gedeelde schema uit met accounts, contracten, contactpersonen en zaken.
- Aanpassingen aan zaken lopen via de recordservice, inclusief controle op record- en veldrechten.
- Klantcommunicatie is meertalig, met AI-vertaling als hulpmiddel en altijd te controleren door de agent.
- AVG: bewaartermijnen per account, export en verwijdering per contactpersoon.

## Verwante systemen

Zaken, organisaties, contactpersonen en kennisartikelen uit Zendesk of Freshdesk zijn voorbeelden voor de geplande import. Zammad en Frappe Helpdesk bieden voorbeelden van ticketworkflows. Chatwoot is een mogelijke koppeling voor extra gesprekskanalen. De technische keuzes en licenties voor zulke koppelingen vragen afzonderlijke beoordeling. [3–6]

## Succescriteria v1.0

| Criterium | Doel |
|---|---|
| Afhandeling van een zaak met contract | Een contactpersoon kan de zaak volgen en de behandelaar ziet de bijbehorende SLA |
| Migratie vanaf Zendesk of Freshdesk | ≤ 5 werkdagen voor ≤ 30 agents |
| Automatische entitlement-check zonder handwerk | ≥ 95% van de nieuwe zaken |
| AI-samenvatting gebruikt bij escalaties | ≥ 50% |
| CSAT gemeten | 100% van de afgesloten zaken (bij installaties waar dit aanstaat) |

## Vragen voor gebruikers en beheerders

1. Waar staan contracten en entitlements nu? (Excel, ERP, CRM, nergens?)
2. In welk systeem staat de installed base? Welke ERP-koppeling is het belangrijkst?
3. Welke kanalen gebruiken klanten echt? (In NL is WhatsApp groot; is telefonie nog dominant?)
4. Hoe vaak moet een zaak naar de backoffice (engineering, buitendienst), en hoe gaat dat nu?
5. Kan een beheerder bestaande zaken en contracten importeren en controleren wie ze na de migratie mag zien?

## Open beslissingen

| Beslissing | Opties | Voorstel |
|---|---|---|
| Kanalen | Chatwoot integreren · eigen kanalen bouwen | Fase 2: Chatwoot evalueren (licentie controleren) |
| Eerste ERP-koppeling | Exact Online · AFAS · Odoo · SAP Business One | Bespreken aan de hand van gegevensstromen uit issues |

## Bronnen

1. [ServiceNow Docs – CSM considerations (Service-aware Install Base, entitlements)](https://www.servicenow.com/docs/r/washingtondc/customer-service-management/csm-use-case-faqs.html)
2. [ServiceNow Docs – Playbooks for CSM](https://www.servicenow.com/docs/r/HGWDpzjgkfvaJWTdMzNy2w/fqu6OQ91q7fd2LPGIL8RRg)
3. [Frappe – License and trademark](https://docs.frappe.io/legal/others/license-and-trademark)
4. [Geekflare – Best open source help desk software 2026](https://geekflare.com/open-source/help-desk/)
5. [OpenAlternative – Helpdesk](https://openalternative.co/tags/helpdesk)
6. [Geekflare – Chatwoot (licentie en prijs)](https://geekflare.com/open-source/help-desk/)
