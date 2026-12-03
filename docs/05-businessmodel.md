# 05 – Businessmodel

## Uitgangspunt: 100% open source

**Alle functies zijn open source. Er komt geen gesloten enterprise-editie.** Het geld zit in hosting, ondersteuning, zekerheid en het partnernetwerk, niet in afgeschermde functies.

| Onderdeel | Keuze |
|---|---|
| **Licentie eigen code** | **AGPLv3** voor alle Servry-apps. Wie Servry aangepast als dienst aanbiedt, moet de wijzigingen delen. Combineerbaar met de GPLv3/AGPLv3-apps uit het Frappe-ecosysteem. |
| **Afhankelijkheden** | Alleen door de OSI goedgekeurde licenties. Geen source-available componenten (zoals de Sustainable Use License van n8n of de BSL). |
| **Bijdragen** | **DCO** (Developer Certificate of Origin) in plaats van een CLA. Daarmee kan niemand, ook wij niet, later eenzijdig van licentie wisselen. |
| **Merk** | Ligt bij de **Stichting Servry**. De stichting garandeert de licentie en bepaalt wie zich "Servry-partner" of "Servry Certified" mag noemen. |
| **Commerciële partij** | **Servry bv**: cloud, ondersteuning, ontwikkeling, partnerprogramma. |

**Voorbeelden dat dit model werkt:**
- Het Frappe-ecosysteem: alle apps zijn open source, en Frappe verdient aan hosting (Frappe Cloud) en ondersteuning.
- Teclib (GLPI): ~€7 mln omzet en ~60 medewerkers in 2025, met hosting, licenties en partners.
- Nextcloud: volledig AGPL, met enterprise-abonnementen voor ondersteuning.

## Inkomstenbronnen

| # | Bron | Toelichting |
|---|---|---|
| 1 | **Servry Cloud** (EU-gehost) | Prijs per agent per maand, **alle apps inbegrepen**; aanvragers (eindgebruikers) gratis. Dit wordt de hoofdbron. |
| 2 | **Ondersteuning voor zelf hosten** | SLA, vroege beveiligingsmeldingen, **LTS-releases** (drie jaar), hulp bij upgrades |
| 3 | **Partnerprogramma en certificering** | Training en examens voor implementatiepartners. Het ecosysteem van ServiceNow laat zien hoe groot de vraag naar gecertificeerde consultants is. |
| 4 | **"Exit ServiceNow"-trajecten** | Migraties met vaste prijs per module, direct of via partners |
| 5 | **Financiering per deelproject** | Een groep startklanten financiert samen de ontwikkeling van een project, bijvoorbeeld CSM. In ruil krijgen ze invloed op de roadmap, vroege toegang en gratis ondersteuning in het eerste jaar. De code blijft open. |

## Prijshypotheses (te valideren in fase 0)

| Pakket | Prijs (hypothese) | Inhoud |
|---|---|---|
| **Community** | Gratis | Alles, zelf hosten, ondersteuning via de community |
| **Cloud Standaard** | €35 per agent per maand | Alle apps, EU-hosting, ondersteuning op kantooruren, 99,5% beschikbaarheid |
| **Cloud Premium** | €55 per agent per maand | + 24/7-ondersteuning, 99,9% beschikbaarheid, eigen instantie op dedicated hardware, LTS |
| **Ondersteuning zelf hosten** | €15–25 per agent per maand | SLA, LTS, beveiligingsmeldingen, hulp bij upgrades |
| **Overheid / enterprise** | Op maat | Raamovereenkomst, BIO, on-premise, eigen SLA |

**Ter vergelijking** (schattingen van derden, indicatief):

| Product | Prijs per agent per maand |
|---|---|
| ServiceNow ITSM | ~$70–200, modules en AI apart |
| Zendesk Suite | ~$55–115 |
| Jira Service Management | ~$20–51 |
| Zammad (gehost) | vanaf €7 |

## Rekenvoorbeeld

| Klanttype | Aantal | Agents | Prijs | Omzet per jaar |
|---|---|---|---|---|
| Middenmarkt (ITSM of CSM) | 300 | 20 | €35 | ~€2,5 mln |
| Grote organisatie ("exit ServiceNow", meerdere apps) | 20 | 300 | €45 (gemiddeld) | ~€3,2 mln |
| Ondersteuning zelf hosten | 100 | 30 | €20 | ~€0,7 mln |
| **Totaal** | | | | **~€6,4 mln** |

**Conclusie:** de middenmarkt geeft volume en bekendheid. Het geld voor de breedte komt uit grote overstappers die meerdere apps gebruiken. Daarom moet vanaf jaar 2 het "exit ServiceNow"-verhaal staan.

## Go-to-market

**Per deelproject een eigen doelgroep:**

| Project | Eerste doelgroep | Kanaal |
|---|---|---|
| ITSM | Middenmarkt NL/BE (gemeenten, onderwijs, zorg, bedrijven), MSP's | MSP's, integrators, SURF, VNG / Common Ground (verkennen) |
| CSM | B2B-serviceafdelingen (machinebouw, software, installatietechniek) | ERP-partners (Exact, AFAS, Odoo), brancheverenigingen |
| HR | HR-afdelingen die al Servry ITSM gebruiken | Bestaande klanten (één portaal voor alle medewerkersvragen) |
| Field | CSM-klanten met monteurs | Bestaande klanten, installatiebranche |
| GRC / SecOps | Organisaties onder Cbw/NIS2 en DORA | Securitypartners, auditors |

**"Exit ServiceNow" (vanaf jaar 2):** voor grotere organisaties en de Europese publieke sector, zodra ITSM, ITOM en HR er zijn. Samen met systeemintegratoren die nu ServiceNow implementeren en een open alternatief willen toevoegen.

**Community en zichtbaarheid:** in het openbaar bouwen op GitHub, een publieke roadmap en functiekaart, migratiegidsen, en de Cbw-meldgids als open content.

**Internationaal (jaar 2+):** DACH en Frankrijk, waar de soevereiniteitsdiscussie het sterkst is. Het Duitse openDesk-programma laat zien dat overheden open alternatieven actief financieren.

## Financiering

| Optie | Waarvoor | Opmerking |
|---|---|---|
| **Seed-ronde** | Core + ITSM (jaar 1) | Er is aantoonbare interesse van investeerders in ServiceNow-uitdagers (Serval); kies een investeerder die open source begrijpt |
| **Startklanten per deelproject** | CSM, HR, Field, ... | Ontwikkeling samen gefinancierd; past bij de projectaanpak |
| **Publieke medefinanciering / consortium** | Projecten met publiek belang (ITSM voor overheid, GRC voor Cbw/BIO) | Verkennen: Rijksoverheid (open-source-beleid), EU-programma's, een openDesk-achtig model |
| **WBSO / Innovatiekrediet** (RVO) | Loonkosten R&D / risicovolle ontwikkeling | Voorwaarden checken |
| **NLnet / NGI** | Losse open-source-onderdelen (bijv. de Cbw-module, het open dienstenmodel) | NGI Zero Commons Fund sloot op 1 juni 2026; opvolger in voorbereiding, status checken |

*Advies: fase 0 zelf financieren. Daarna een seed-ronde voor Core + ITSM, en voor elk volgend project startklanten of een consortium zoeken. Zo blijft de verwatering beperkt en bewijst elk project zijn eigen markt.*
