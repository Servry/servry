# Voorstel: autonome ontwikkeling met Codex

GitHub Actions bestuurt de voortgang; GitHub Agentic Workflows (gh-aw) koppelt daarvoor afzonderlijke Codex-runs. De initiatiefnemer is eindverantwoordelijk. Routinewerk, inclusief mergen, verloopt zonder handmatige uitvoering. Er is geen draaiende laptop nodig.

| Stap | Uitvoerder | Uitkomst |
| --- | --- | --- |
| Verkennen | Codex | Gebundelde featurevoorstellen, ontdubbeld tegen issues, roadmap en taken |
| Plannen en claimen | Codex + vaste workflow | Afgebakende taak; vast proces controleert afhankelijkheden, claimt één vrije taak en opent een concept-PR |
| Bouwen en herstellen | Codex | Wijzigingen en tests op de taakbranch, inclusief beperkte herstelpogingen |
| Reviewen | Afzonderlijke Codex-runs | Onafhankelijke code- en securityreview op de exacte commit |
| Afronden en mergen | Vaste workflow | Verifieert identiteit, scope en checks; merget zonder menselijke handeling als alle voorwaarden gelden |

## Publieke bijdragen blijven welkom

Iedereen kan een PR aanleveren. Een externe PR krijgt geen schrijfbevoegdheid, secrets of toegang tot een vertrouwde agentrunner. De gewone CI voor forks draait onbetrouwbare code zonder secrets en met een read-only token. Onze reviewers lezen diffs als data, voeren geen code uit en draaien vanuit een vertrouwde workflow op de standaardbranch. Vermijd het uitchecken of draaien van forkcode in een geprivilegieerde `pull_request_target`-workflow.

De eigen workflows mogen zowel interne als externe PR's reviewen. De auteur van een PR hoeft dus niet onze bot te zijn. Voor een externe PR registreert de vertrouwde intake de exacte PR, head-repository en SHA. Labels, tekst, statuscommentaren of claims van bijdragers bewijzen die toelating niet. Een nieuwe push maakt die toelating en eerdere beoordelingen ongeldig. Onze agents pushen geen wijzigingen naar een fork; ze vragen de indiener om correcties. Een review van derden, applaus op een issue of een geslaagde zelfgedefinieerde check telt niet als mergegoedkeuring.

## Alleen de eigen mergeworkflow kan automatisch mergen

Gebruik een eigen, alleen voor Servry geïnstalleerde GitHub App voor de merge-identiteit. Alleen de vaste mergejob krijgt diens kortlevende token. De Codex-runs krijgen geen merge-token. Borg op `main` dat alleen bevoegde identiteiten kunnen updaten en houd de verplichte bescherming actief; stel de App niet in als algemene bypass. Valideer vóór activering de precieze ruleset en de toegepaste rechten. Schakel geen ongeclausuleerde GitHub-automerge in die deze extra controle omzeilt: de vaste workflow doet zelf de merge-aanroep met de verwachte SHA.

Blokkeer tenzij de PR open en niet-draft is, naar `main` wijst, actueel en mergeable is, de huidige SHA is toegelaten, en zowel code- als securityreview afkomstig zijn van de geregistreerde workflow-runs voor diezelfde SHA. Ook `test`, `helm` en `regels` moeten voor deze SHA geslaagd zijn, afkomstig van de juiste workflow en integratie. Vlak voor de merge wordt de PR opnieuw gecontroleerd. De securityreview kijkt defensief naar onder andere het rechtenmodel, tenantisolatie, SQL, persoonsgegevens, geheimen en agentbevoegdheden. Ze voert geen aanvallen uit en heeft geen schrijfrechten buiten haar review.

## Wanneer de initiatiefnemer beslist

Bij nieuwe productrichting, wijzigingen aan doelarchitectuur, rechtenmodel, gegevensverwerking, CI of agentbevoegdheden, deployment of extra kosten: zet alleen het betrokken werk stil en leg één besluit voor, inclusief voorstel en impact. Routinewerk mag doorlopen. Nieuwe regels vervangen pas na invoering de bestaande afspraken rond Claude en handmatig mergen in AGENTS.md.

## Invoering en bewijs

1. Voeg de vier Codex-workflows toe in proefmodus en voer ze handmatig uit. Richt Codex-modeltoegang in via een GitHub Actions-secret; geen sleutels in Git of chat.
2. Sluit de vaste taakclaim, overdracht en mergejob aan. Richt de GitHub App en branchregels zonder bypass in.
3. Beproef eigen en externe PR’s. Laat een gewijzigde SHA, rode check, ontbrekende securityreview en onbevoegde afzender aantoonbaar stoppen. Controleer ook dat een kleine toegelaten wijziging wel doorloopt.
4. Zet pas daarna automatische triggers en merge aan. Start met één taak tegelijk. Bestaande PR’s worden niet ongevraagd meegenomen in de proef.

Dit document is het ontwerp, niet de activering. De concept-PR verandert geen workflows of instellingen op de hoofdbranch.
