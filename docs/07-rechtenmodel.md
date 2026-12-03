# 07 – Rechtenmodel

Rechtenbeheer is een speerpunt van Servry. Dit document beschrijft hoe het werkt, waarom het eenvoudiger en veiliger is dan het ACL-model van ServiceNow, en wat er nog moet gebeuren.

De code staat in [`packages/core/src/access/`](../packages/core/src/access/); het beleid van Case Management in [`packages/case-management/src/policies.ts`](../packages/case-management/src/policies.ts).

## In één alinea

Rechten zijn **regels als data** (policy-as-code). Standaard is alles geweigerd. Elke regel geeft een rol toegang tot een actie op een tabel, eventueel onder een voorwaarde op het record en met een beperking van velden. Regels tellen bij elkaar op; één passende weigerregel wint altijd. **Eén en dezelfde regel** wordt vertaald naar een SQL-filter (voor lijsten) én naar een controle per record (voor openen en wijzigen). Een willekeurig-gegenereerde test bewaakt dat die twee altijd hetzelfde antwoord geven.

## Een regel

```ts
{
  id: 'cm.case.customer-admin.read',
  description: 'Klantbeheerders zien alle zaken van hun account(s), inclusief onderliggende accounts.',
  table: 'case',
  actions: ['read'],
  roles: ['customer_admin'],
  when: { account: { $in: '$user.admin_account_ids' }, confidential: false },
  fields: { read: ['id', 'number', 'subject', 'status', /* ... */] },
}
```

| Onderdeel | Betekenis |
|---|---|
| `table`, `actions` | Waar de regel over gaat: `read`, `create`, `update`, `delete`. `table: '*'` alleen zonder voorwaarde (bijv. beheerders). |
| `roles` | Voor wie. Leeg = elke ingelogde gebruiker. |
| `effect` | `allow` (standaard) of `deny`. Een deny wint altijd; met `exceptRoles` kun je rollen uitzonderen. |
| `when` | Voorwaarde op het bestaande record. Operatoren: `$eq $ne $in $nin $gt $gte $lt $lte $null`, combineren met `$and $or $not`. |
| `$user.…` | Verwijst naar de ingelogde gebruiker: `$user.id`, `$user.groups`, `$user.roles` of een afgeleide eigenschap. |
| `$can` | Rechten erven via een verwijzing: `{ case: { $can: 'read' } }` betekent "je mag de zaak zien waar deze notitie bij hoort". Wordt een `EXISTS`-subquery; diepte begrensd. |
| `check` | Voorwaarde waaraan het record **na** aanmaken of wijzigen moet voldoen (zoals `WITH CHECK` in PostgreSQL). Standaard gelijk aan `when`, zodat niemand een record buiten zijn eigen bereik kan schuiven. |
| `fields` | `read`, `write` en `exclude`. Zonder `fields` alle velden. |

## Hoe een beslissing tot stand komt

1. **Rol.** Alleen regels voor de rollen van de gebruiker tellen mee. Rollen komen uit drie bronnen: opgeslagen (`agent`), de soort gebruiker (`staff`, `customer`) en **afgeleid** door modules (`customer_admin` als iemand beheerder is van een klantaccount).
2. **Record.** Minstens één `allow` moet passen, en geen enkele `deny`.
3. **Velden.** Zichtbare velden zijn de vereniging van de veldregels van alle regels die *dit* record toestaan. Een agent kan dus bij de ene zaak meer zien dan bij de andere.
4. **Filteren en sorteren** mag alleen op velden die in *elk* leesbaar record zichtbaar zijn. Anders kun je via een filter (`assignment_group = X`) afleiden wat je niet mag zien.
5. **Schrijven.** Alleen schrijfbare velden die écht veranderen worden gecontroleerd; daarna moet het nieuwe record aan `check` voldoen.
6. **Niet zichtbaar = bestaat niet.** Een record dat je niet mag lezen geeft 404, ook bij wijzigen, de tijdlijn of als verwijzing in een ander record.

Systeemvelden (`id`, `created_at`, deadlines die de SLA-motor zet) zijn nooit via de API te schrijven. Geheime velden (token-hashes) zijn nooit te lezen of te schrijven, ongeacht het beleid.

## Afgeleide eigenschappen: één keer per verzoek

Bij ServiceNow staat "zit deze klant in dit account of een dochter ervan?" vaak in een script dat per record draait. In Servry berekent een module dat **één keer per verzoek** (een *subject enricher*): Case Management zet `contact_ids`, `account_ids` en `admin_account_ids` (met een recursieve query door de accounthiërarchie) op de gebruiker. Daarna is elke regel een eenvoudige, indexeerbare `IN`-lijst in SQL.

## Uitleg: "Waarom mag ik dit (niet)?"

`GET /api/access/explain?table=case&id=…&action=read` geeft per regel terug of de rol past en welk deel van de voorwaarde waar of onwaar is, met de waarden. In de web-UI zit dit achter de knop **Waarom heb ik toegang?** Beheerders kunnen de uitleg opvragen *voor een andere gebruiker* ("waarom ziet Fatima deze vertrouwelijke zaak niet?"). Voor gewone gebruikers worden alleen hun eigen regels getoond en worden waarden van velden die ze niet mogen zien afgeschermd.

## Vergelijking met ServiceNow

| | ServiceNow | Servry |
|---|---|---|
| Vorm | ACL-records per tabel, veld en operatie, vaak met een script | Regels als data in de code van de module, in git, met review |
| Lijsten | Records worden ná de query per stuk gecontroleerd ("rows removed by security constraints"); efficiënt filteren vraagt aparte before-query-regels | Dezelfde regel wordt het SQL-filter; lijsten tonen precies wat je mag openen, en pagineren klopt |
| Velden | Aparte veld-ACL's naast tabel-ACL's | Veldregels zitten in dezelfde regel; vereniging per record |
| Afleiden via filters | Aparte maatregelen nodig | Ingebouwd: alleen filteren op velden die overal zichtbaar zijn |
| Erven via relaties | Script of extra ACL's | `$can` op een verwijzing |
| Na een wijziging | Niet standaard | `check`: het record moet daarna nog binnen je bereik vallen |
| Fouten in regels | Pas zichtbaar in gebruik | Bij het opstarten gevalideerd: onbekend veld of operator = fout |
| Uitleg | Debug-modus voor beheerders | Uitleg-API voor iedereen (eigen rechten) en beheerders (anderen) |
| Prestaties | Scripts per record | Eén query; velden uit regels krijgen automatisch een index |

## Wat de tests bewaken

- **SQL en JS geven hetzelfde antwoord**: 1.500 willekeurige voorwaarden × 7 gebruikers over willekeurige data met lege waarden, verkeerde typen, lijsten en `$can`.
- **Lijst = som van losse controles**: voor elke gebruiker bevat de lijst precies de records die je per stuk mag openen.
- Deny wint, veldrechten per record, `check`, 404 voor onzichtbare records, validatie bij het laden, afscherming in de uitleg.
- Per module: de rechten van Case Management voor elke rol (zie [`case.test.ts`](../packages/case-management/test/case.test.ts)).

## Nog te doen

1. **Beleidstests per installatie**: een klant legt vast "Fatima mag zaak X niet zien" en de test draait bij elke wijziging van beleid.
2. **Beheer-UI voor beleid** met export naar git (nu staan regels in de code van de module).
3. **PostgreSQL row-level security** als tweede verdedigingslinie, gegenereerd uit hetzelfde beleid.
4. **Meer voorwaarden**: tijd (alleen tijdens dienst), herkomst (IP, apparaat), tijdelijke delegatie en "break glass" met audit.
5. **Audit van beleid**: wie wijzigde welke regel wanneer, met de uitleg van het effect.
6. **Externe identiteit**: rollen en groepen uit Keycloak, Entra ID of een andere OIDC/SCIM-bron.
