# 01 – Haalbaarheid

*Peildatum: 2 december 2026*

## Oordeel

**De volledige breedte van ServiceNow als open source is haalbaar als meerjarige reeks deelprojecten, niet als één project.** Drie dingen maken het mogelijk:

1. Bouwen op een bestaand, metadata-gedreven platform (voorstel: het Frappe Framework)
2. Bestaande open-source motoren integreren in plaats van alles zelf te bouwen
3. Per deelproject valideren en financieren

Reken op 4–5 jaar voordat het overgrote deel van wat ServiceNow-klanten echt gebruiken beschikbaar is. Elk afzonderlijk deelproject (zoals ITSM of CSM) kan binnen ~10–12 maanden een bruikbare v1.0 hebben.

| Dimensie | Oordeel | Toelichting |
|---|---|---|
| Marktomvang | **Groot** | ServiceNow alleen al: ~$4 mld abonnementsomzet per kwartaal |
| Pijn bij doelgroep | **Hoog** | Prijs, ondoorzichtige modules, implementatiekosten, lock-in |
| Concurrentie | **Volledige breedte als open source = leeg veld** | Geen enkel open-source project dekt meer dan een paar domeinen; elk deelproject heeft wel eigen concurrenten |
| Technische haalbaarheid per deelproject | **Goed** | Bekende domeinen, veel herbruikbare open-source bouwstenen |
| Technische haalbaarheid volledige breedte | **Haalbaar, maar lang** | Alleen met platform-eerst, hergebruik en integratie; ServiceNow is een bewegend doel |
| Verkoopbaarheid | **Lastig, maar per project beter** | ITSM: risicomijdend en aanbestedingen; CSM: private B2B, sneller |
| Financiering | **Grootste uitdaging** | Orde van grootte €10–15 mln over 5 jaar, gespreid over deelprojecten |
| Verdienmodel | **Bewezen** | Frappe (hosting + ondersteuning), Teclib (~€7 mln); de schaal komt uit grote overstappers |

## 1. De markt

- ServiceNow had in **Q3 2026 $3.988 mln abonnementsomzet (+21% j-o-j)** en verhoogde opnieuw de jaarverwachting. Het doel voor de jaarlijkse contractwaarde van AI-producten ging naar **$1,7 mld**. [1]
- Eind 2025 had ServiceNow **603 klanten met meer dan $5 mln jaarlijkse contractwaarde**. [2] Het zwaartepunt ligt dus duidelijk bij grote ondernemingen.
- ServiceNow koopt fors bij rond AI-agents, identiteit en beveiliging: **Moveworks** ($2,85 mld, afgerond dec. 2025), **Veza** (maart 2026) en **Armis** ($7,75 mld, afgerond 20 april 2026). [3][4]

## 2. De pijn

*Let op: ServiceNow publiceert geen prijslijsten. De cijfers hieronder zijn schattingen van derden, vaak van concurrenten, en zijn dus indicatief.*

- ITSM-licenties worden geschat op **$70–200 per fulfiller per maand**, afhankelijk van niveau en modules. [5]
- ITOM, CMDB en AI (Now Assist) zijn aparte aankopen. Implementatie kost volgens één bron **3–5× de licentiekosten van het eerste jaar**. [5]
- Voor een middelgrote organisatie met 50 fulfillers en meerdere modules noemt een review **$150.000–400.000 per jaar**. [6]
- Tegelijk stelt een analist dat **geen enkele leverancier in 2026 dezelfde breedte biedt** over IT, HR en security. [5] De keuze is dus breedte tegenover prijs per stoel.

## 3. Wie er al zit

| Segment | Spelers | Licentie | Wat ontbreekt voor onze doelgroep |
|---|---|---|---|
| Enterprise | ServiceNow, BMC Helix | Closed | Prijs en complexiteit |
| Middenmarkt | Freshservice, Jira Service Management, ManageEngine, HaloITSM, **TOPdesk** (NL) | Closed | Geen zelf hosten of soevereine optie; AI is een betaalde extra |
| AI-native uitdagers | **Serval** (Series A $47 mln, okt 2025; Series B $75 mln onder leiding van Sequoia, ~$1 mld waardering) [7][8], Atomicwork | Closed, VS | Niet open, niet EU-gericht, mikken op enterprise |
| Open source ITSM | **GLPI** (Teclib), **iTop** (Combodo) | GPL/AGPL | Verouderde interface; AI hooguit als plug-in |
| Open source service desk | **Zammad**, **Znuny** (+ Znuny-LLM add-on), Frappe Helpdesk | AGPL/GPL | Geen volwaardige ITSM of CMDB (Zammad); AI als losse uitbreiding [9][10] |
| Open source GRC | CISO Assistant (intuitem) | AGPLv3 + enterprise | Geen ITSM; wel een interessante koppelpartner [11] |

Een paar relevante feiten:

- **TOPdesk** staat in het Gartner Magic Quadrant ITSM 2026 en richt zich op organisaties met **500–5.000 medewerkers**. [12] Dat is precies onze doelgroep, maar dan closed source.
- **Teclib**, de uitgever van GLPI, had in 2025 **~60 medewerkers en ~€7 mln omzet** en bouwt op hosting, licenties en een partnerkanaal. [13] Dat bewijst het model, maar laat ook zien dat de bestaande open-source spelers klein zijn.
- Volgens één (secundaire) bron haalde Serval in oktober 2026 nog eens $150 mln op bij een waardering van $3 mld. [8] Dat is niet onafhankelijk bevestigd. De lijn is wel duidelijk: **investeerders geloven dat ServiceNow te verslaan is**.
- ServiceNow lanceerde **Flow**, een AI-servicedesk in Slack en Teams, en zette daarvoor een "startup in het bedrijf" op. [14] Het merkt de druk dus zelf ook.

## 4. Het gat

Geen enkel bestaand product combineert alle vijf:

1. **Echt open source** (OSI-licentie, zelf te hosten)
2. **Moderne, snelle interface** die niet onderdoet voor Freshservice of TOPdesk
3. **AI vanaf het begin ingebouwd**, die ook met lokale of Europese modellen werkt
4. **EU-gericht**: soevereine hosting, AVG, Nederlandstalig
5. **Cbw/NIS2-incidentmelding** als onderdeel van het incidentproces

## 5. Meewind

- **Cyberbeveiligingswet in werking sinds 15 augustus 2026.** [15] Meldplicht: vroege waarschuwing binnen 24 uur, melding binnen 72 uur, eindrapport binnen een maand. [16][17] Melden gaat via mijn.ncsc.nl. [18] Organisaties moeten zelf bepalen of de wet op hen van toepassing is. [15]
- **Soevereiniteit.** De EU werkt aan een Tech Sovereignty Package met risicobeoordelingen voor gevoelige overheidsopdrachten. [19] Volgens CNBC geldt dat niet direct voor bedrijven, dus de directe werking is vooral publiek. [20] Een Europese ranglijst telt **38 Europese ITSM-alternatieven** en geeft iTop en GLPI de hoogste scores. [21] De vraag naar Europese opties is er dus al.
- **Prijsdruk door AI.** Nieuwe AI-functies worden bij gevestigde spelers vaak als dure extra verkocht. Een open product met "breng je eigen model" is een sterk tegenverhaal.

## 6. Tegenwind

- **Kopers mijden risico.** ITSM is kritieke infrastructuur; overstappen kost jaren aan maatwerk.
- **Gratis concurrentie.** GLPI en iTop zijn al gratis. Prijs alleen is dus geen onderscheid.
- **Goed gefinancierde closed-source uitdagers** en gevestigde spelers die zelf AI toevoegen.
- **Compliance-last.** ISO 27001, BIO (voor de overheid), AVG/verwerkersovereenkomsten en de EU AI Act.
- **Volume nodig.** De middenmarkt levert kleine contracten op (zie [businessmodel](05-businessmodel.md#rekenvoorbeeld)), dus partners en de cloud zijn essentieel.

## 7. Volledige breedte: wat dat vraagt

**ServiceNow is breed en beweegt snel.** Het verkoopt in 2026 meer dan 25 producten in negen workflowfamilies. [22] Alleen dit jaar kwamen er al bij:
- **Otto**, dat Now Assist en Moveworks samenvoegt [23]
- **Action Fabric**, dat het platform via een MCP-server openzet voor externe agents [24]
- **AI Control Tower**, nu in elk pakket [23]
- Een nieuwe datalaag met **RaptorDB Pro** en **Workflow Data Fabric** [25]

Elke SKU één op één nabouwen is niet het doel. Het doel is **de functies die klanten echt gebruiken**, in de volgorde van het meeste gebruik.

**Wat het haalbaar maakt:**

1. **Platform eerst, met hergebruik.** Het Frappe Framework (MIT) lijkt sterk op het Now Platform: metadata-gedreven tabellen, automatische API, rechten, workflows, apps en een instantie per klant. Er zijn al apps voor helpdesk, CRM, HR, assets, projecten en inkoop (AGPLv3/GPLv3). [26] Zie de [architectuur](03-architectuur.md#platformkeuze-frappe-of-eigen-kern).
2. **Integreren in plaats van herbouwen** voor monitoring, kwetsbaarheden, threat intelligence, identiteit en netwerkdocumentatie (Zabbix, Prometheus, DefectDojo, OpenCTI, Keycloak, NetBox, ...). Zie de [functiekaart](02-product-en-functiekaart.md).
3. **Deelprojecten met een eigen go/no-go**, zodat de breedte meegroeit met validatie en financiering. Zie [deelprojecten en roadmap](04-deelprojecten-en-roadmap.md).
4. **Partners en community** die op termijn zelf deelprojecten trekken.

## 8. Voorwaarden voor haalbaarheid

1. **Geslaagde platformspike** in fase 0 (of een bewuste keuze voor een eigen kern, met langere doorlooptijd).
2. **Per deelproject 3+ design partners of pilotklanten** vóór er veel code is.
3. **Migratiepaden** vanaf ServiceNow, TOPdesk, GLPI, Zendesk en Freshdesk. Overstapkosten zijn de grootste drempel.
4. **Financiering per stap:** een seed-ronde voor Core + ITSM, en daarna startklanten of een consortium per deelproject.
5. **Vroeg investeren in vertrouwen:** een stichting die licentie en merk bewaakt, ISO 27001, beveiligingsaudits en transparant bestuur.

## Bronnen

1. [ServiceNow – Q3 2026 Financial Results](https://investor.servicenow.com/news/news-details/2026/ServiceNow-Reports-Third-Quarter-2026-Financial-Results/default.aspx)
2. [ServiceNow – Q4 & FY2025 Financial Results](https://investor.servicenow.com/news/news-details/2026/ServiceNow-Reports-Fourth-Quarter-and-Full-Year-2025-Financial-Results-Board-of-Directors-Authorizes-Additional-5B-for-Share-Repurchase-Program/default.aspx)
3. [ServiceNow – Armis-overname afgerond](https://newsroom.servicenow.com/press-releases/details/2026/ServiceNow-completes-Armis-acquisition-closing-the-gap-between-asset-visibility-and-cyber-risk/default.aspx)
4. [TechTarget – Agentic AI security focus of ServiceNow acquisitions](https://www.techtarget.com/searchCustomerExperience/news/366636659/Agentic-AI-security-focus-of-ServiceNow-acquisition-targets)
5. [Redress Compliance – ServiceNow Competitive Landscape 2026](https://redresscompliance.com/servicenow-competitive-landscape-2026)
6. [Servicely – What ServiceNow costs mid-market IT teams](https://www.servicely.ai/uk/blogs/servicenow-pricing-for-mid-market)
7. [Forbes – Serval wants to replace ServiceNow](https://www.forbes.com/sites/victordey/2026/08/20/serval-wants-to-replace-servicenow-with-ai-that-builds-enterprise-automation/)
8. [ITSM Loop – Serval wants to replace ServiceNow](https://itsmloop.com/learn/serval-wants-to-replace-servicenow-is-itsm-ready-for-everyone-to-become-a-builder-mvw6omje)
9. [Open Source ITSM: 13 free service-desk tools (2026)](https://www.openmsp.ai/blog/open-source-itsm)
10. [Znuny – Self-hosted AI for your service desk](https://www.znuny.com/blog/znuny-llm)
11. [Help Net Security – CISO Assistant](https://www.helpnetsecurity.com/2026/01/14/ciso-assistant-open-source-cybersecurity-management-grc/)
12. [TOPdesk – Gartner Magic Quadrant ITSM 2026](https://www.topdesk.com/en/e-books/gartner-magic-quadrant-itsm/)
13. [Teclib – presentatie Zabbix Conference France 2026](https://assets.zabbix.com/files/events/2026/conference_france_2026/Teclib_LE_FUR.pdf)
14. [Fast Company – Why ServiceNow built a startup inside itself](https://www.fastcompany.com/91615966/servicenow-just-built-the-ai-startup-that-was-supposed-to-kill-it)
15. [Rijksoverheid – Cbw en Wwke vanaf vandaag van kracht](https://www.rijksoverheid.nl/actueel/nieuws/2026/08/15/cyberbeveiligingswet-en-wet-weerbaarheid-kritieke-entiteiten-vanaf-vandaag-van-kracht)
16. [CMS – Meldplicht onder de Cyberbeveiligingswet](https://cms.law/en/nld/publication/meldplicht-onder-de-cyberbeveiligingswet)
17. [ICTRecht – Factsheet NIS2/Cbw](https://www.ictrecht.nl/hubfs/Kennisdocumenten/Factsheets/Factsheet%20NIS2Cyberbeveiligingswet%20(Cbw)%201.pdf)
18. [NCSC – Infosheet meldplicht](https://www.ncsc.nl/api/media/sites/default/files/Infosheet%2Bmeldplicht.pdf)
19. [EU Perspectives – Brussels is moving to act](https://euperspectives.eu/2026/05/europe-remains-too-dependent-on-technologies-controlled-elsewhere/)
20. [CNBC – EU weighs restricting US cloud for sensitive government data](https://www.cnbc.com/2026/05/07/eu-commission-cloud-sensitive-data.html)
21. [EU Sovereignty Score – ITSM: 38 European alternatives](https://eusovereigntyscore.eu/en/categories/itsm)
22. [Redress Compliance – ServiceNow Products List 2026](https://redresscompliance.com/servicenow-products-list-2026)
23. [Techzine – ServiceNow makes its entire portfolio AI-native](https://www.techzine.eu/news/applications/140342/servicenow-makes-its-entire-portfolio-ai-native-for-every-customer/)
24. [The Register – ServiceNow clears agents for landing](https://theregister.com/2026/05/05/servicenow_clears_agents_for_landing/)
25. [ServiceNow – Real-time data foundation (RaptorDB Pro, Workflow Data Fabric)](https://newsroom.servicenow.com/press-releases/details/2026/ServiceNow-launches-the-real-time-data-foundation-that-puts-autonomous-AI-to-work-across-the-enterprise/default.aspx)
26. [Frappe – License and trademark](https://docs.frappe.io/legal/others/license-and-trademark)
