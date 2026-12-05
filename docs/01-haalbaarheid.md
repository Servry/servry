# 01 – Haalbaarheid

*Peildatum: 2 december 2026*

## Oordeel

**De volledige breedte van ServiceNow als open source is haalbaar als meerjarige reeks deelprojecten, niet als één project.** Drie dingen maken het mogelijk:

1. Modules bouwen op de eigen metadata-gedreven Servry-kern
2. Bestaande open-source motoren integreren in plaats van alles zelf te bouwen
3. Per deelproject een zelfstandig bruikbare versie testen en documenteren

De kern en de eerste module zijn beschikbaar om te proberen. De stap naar een volledige servicedesk vraagt ook migratiegereedschap, beveiligingstests, een beheerhandleiding en onderhoud van koppelingen. De [doelarchitectuur](09-doelarchitectuur-en-opleveringen.md) beschrijft per versie wat zelfstandig moet werken.

## Bestaande systemen

| Systeem | Relevant voor Servry |
|---|---|
| ServiceNow en BMC Helix | Voorbeelden van werkstromen die over IT, HR en beveiliging heen lopen. Een migratie moet relaties tussen records behouden. |
| TOPdesk, Freshservice en Jira Service Management | Referentie voor de dagelijkse werkplek van een servicedesk, waaronder toewijzing, SLA’s en de zichtbaarheid van een verzoek voor de melder. |
| GLPI en iTop | Zelf te hosten ITSM-systemen met configuratie- en assetgegevens. Bestaande installaties zijn relevante bronnen voor migratie. |
| Zammad, Znuny en Frappe Helpdesk | Open voorbeelden voor ticketafhandeling en gesprekken. Znuny heeft ook een uitbreiding voor lokale taalmodellen. [1][2] |
| CISO Assistant | Open bouwstenen voor risico- en compliancewerk. Een koppeling vraagt een vast gegevenscontract. [3] |

## Eisen aan het platform

Voor het beoogde platform zijn vijf eigenschappen van belang.

1. **Echt open source** (OSI-licentie, zelf te hosten)
2. **Moderne, snelle interface** die niet onderdoet voor Freshservice of TOPdesk
3. **AI vanaf het begin ingebouwd**, die ook met lokale of Europese modellen werkt
4. **EU-gericht**: soevereine hosting, AVG, Nederlandstalig
5. **Cbw/NIS2-incidentmelding** als onderdeel van het incidentproces

## Omstandigheden die het gebruik beïnvloeden

- **Cyberbeveiligingswet in werking sinds 15 augustus 2026.** [4] Meldplicht: vroege waarschuwing binnen 24 uur, melding binnen 72 uur, eindrapport binnen een maand. [5][6] Melden gaat via mijn.ncsc.nl. [7] Organisaties moeten zelf bepalen of de wet op hen van toepassing is. [4]
- **Soevereiniteit.** De EU werkt aan een Tech Sovereignty Package met risicobeoordelingen voor gevoelige overheidsopdrachten. [8] Volgens CNBC geldt dat niet direct voor bedrijven, dus de directe werking is vooral publiek. [9] Een Europese ranglijst telt **38 Europese ITSM-alternatieven** en geeft iTop en GLPI de hoogste scores. [10] De vraag naar Europese opties is er dus al.
- **Modelkeuze.** Een beheerder kan bij de keuze voor een lokaal of Europees taalmodel rekening houden met kosten en de verwerking van gevoelige gegevens.

## Wat onderhoud vraagt

- **Migratie.** Servicedesks hebben vaak jaren aan maatwerk en historische gegevens. Een overstap vraagt reproduceerbare import en controle van de rechten.
- **Modelkwaliteit.** Suggesties moeten per werkstroom te evalueren zijn. Een behandelaar moet kunnen zien welke tekst door een model is voorgesteld.
- **Compliance-last.** ISO 27001, BIO (voor de overheid), AVG/verwerkersovereenkomsten en de EU AI Act.
- **Onderhoud.** Elke koppeling vraagt compatibiliteitstests bij nieuwe versies van het externe systeem.

## De breedte van het platform

**ServiceNow is breed en beweegt snel.** Het platform omvat in 2026 meer dan 25 producten in negen workflowfamilies. [11] Alleen dit jaar kwamen er al bij:
- **Otto**, dat Now Assist en Moveworks samenvoegt [12]
- **Action Fabric**, dat het platform via een MCP-server openzet voor externe agents [13]
- **AI Control Tower**, nu in elk pakket [12]
- Een nieuwe datalaag met **RaptorDB Pro** en **Workflow Data Fabric** [14]

Voor de volgorde telt welke functies mensen dagelijks gebruiken bij het melden, behandelen en volgen van werk.

**Wat het haalbaar maakt:**

1. **Een gedeelde kern.** Case Management gebruikt dezelfde metadata, rechten en tijdlijn als volgende modules. De vergelijking met Frappe en de keuze voor een eigen kern staan in de [architectuur](03-architectuur.md#platformkeuze-frappe-of-eigen-kern).
2. **Integreren in plaats van herbouwen** voor monitoring, kwetsbaarheden, threat intelligence, identiteit en netwerkdocumentatie (Zabbix, Prometheus, DefectDojo, OpenCTI, Keycloak, NetBox, ...). Zie de [functiekaart](02-product-en-functiekaart.md).
3. **Afgebakende opleveringen.** Een pre-release maakt het mogelijk de werking en de installatie zelfstandig te beproeven. Zie de [roadmap](04-deelprojecten-en-roadmap.md).
4. **Partners en community** die op termijn zelf deelprojecten trekken.

## Voorwaarden voor haalbaarheid

1. Test de kern en het rechtenmodel met de scenario’s uit Case Management.
2. Beschrijf per module welke werkstroom iemand van begin tot eind kan uitvoeren. Neem bevindingen uit issues en discussies mee in de volgende versie.
3. **Migratiepaden** vanaf ServiceNow, TOPdesk, GLPI, Zendesk en Freshdesk. Overstapkosten zijn de grootste drempel.
4. Maak installatie, upgrades en herstel reproduceerbaar en houd de bijbehorende instructies bij.
5. Leg beveiligingsbevindingen en onderhoudsafspraken vast. De [beslislog](06-risicos-en-beslissingen.md) beschrijft de open vragen over bestuur en merk.

## Bronnen

1. [Open Source ITSM: 13 free service-desk tools (2026)](https://www.openmsp.ai/blog/open-source-itsm)
2. [Znuny – Self-hosted AI for your service desk](https://www.znuny.com/blog/znuny-llm)
3. [Help Net Security – CISO Assistant](https://www.helpnetsecurity.com/2026/01/14/ciso-assistant-open-source-cybersecurity-management-grc/)
4. [Rijksoverheid – Cbw en Wwke vanaf vandaag van kracht](https://www.rijksoverheid.nl/actueel/nieuws/2026/08/15/cyberbeveiligingswet-en-wet-weerbaarheid-kritieke-entiteiten-vanaf-vandaag-van-kracht)
5. [CMS – Meldplicht onder de Cyberbeveiligingswet](https://cms.law/en/nld/publication/meldplicht-onder-de-cyberbeveiligingswet)
6. [ICTRecht – Factsheet NIS2/Cbw](https://www.ictrecht.nl/hubfs/Kennisdocumenten/Factsheets/Factsheet%20NIS2Cyberbeveiligingswet%20(Cbw)%201.pdf)
7. [NCSC – Infosheet meldplicht](https://www.ncsc.nl/api/media/sites/default/files/Infosheet%2Bmeldplicht.pdf)
8. [EU Perspectives – Brussels is moving to act](https://euperspectives.eu/2026/05/europe-remains-too-dependent-on-technologies-controlled-elsewhere/)
9. [CNBC – EU weighs restricting US cloud for sensitive government data](https://www.cnbc.com/2026/05/07/eu-commission-cloud-sensitive-data.html)
10. [EU Sovereignty Score – ITSM: 38 European alternatives](https://eusovereigntyscore.eu/en/categories/itsm)
11. [Redress Compliance – ServiceNow Products List 2026](https://redresscompliance.com/servicenow-products-list-2026)
12. [Techzine – ServiceNow makes its entire portfolio AI-native](https://www.techzine.eu/news/applications/140342/servicenow-makes-its-entire-portfolio-ai-native-for-every-customer/)
13. [The Register – ServiceNow clears agents for landing](https://theregister.com/2026/05/05/servicenow_clears_agents_for_landing/)
14. [ServiceNow – Real-time data foundation (RaptorDB Pro, Workflow Data Fabric)](https://newsroom.servicenow.com/press-releases/details/2026/ServiceNow-launches-the-real-time-data-foundation-that-puts-autonomous-AI-to-work-across-the-enterprise/default.aspx)
