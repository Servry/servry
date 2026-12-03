# T02 — PostgreSQL-client (eigen implementatie van het protocol)

status: review
door: ChatGPT
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: — (kan parallel met T01)

## Doel
Een eigen client voor het PostgreSQL-protocol (versie 3), zonder npm-pakketten, die de interface uit T01 implementeert (`DbConnection`, `PooledConnection`, `DbDriver`). Deze client is de basis van de eenvoudige variant en van de PostgreSQL-connector (ook CloudNativePG, YugabyteDB en beheerde diensten).

## Scope
- Map: `packages/core/src/db/postgres/`. Raakt geen andere bestanden, zodat het parallel met T01 kan. Neem de typen uit T01 letterlijk over als T01 nog niet gemerged is.
- **Verbinding:** `node:net`; TLS via `SSLRequest` en `node:tls`, standaard met controle van certificaat en hostnaam (`sslmode` `disable`, `require`, `verify-full`; standaard `verify-full`, alleen `disable` voor lokaal).
- **Inloggen:** SCRAM-SHA-256 (RFC 5802/7677, met `node:crypto`), `trust`, en cleartext-wachtwoord alleen over TLS. MD5 wordt geweigerd met een duidelijke melding.
- **Queries:** het extended query protocol (Parse, Bind, Describe, Execute, Sync) met parameters; nooit waarden in de SQL plakken. Placeholders `$1..$n` (de vertaling van `?` doet het dialect in T04).
- **Resultaten** in tekstformaat, omgezet op type-OID: `int2`/`int4` → number, `int8` → number (of string als het niet veilig past), `float4`/`float8` → number, `bool` → boolean, `numeric` → string, tekst en JSON → string, `bytea` → Uint8Array, NULL → null. `affected` uit de CommandComplete-tag.
- **Fouten:** ErrorResponse wordt een `Error` met `code` (SQLSTATE), `severity` en `detail`; `retryable: true` bij `40001` en `40P01`. Gevoelige gegevens nooit in de melding.
- **Pool:** maximaal aantal verbindingen, wachtrij met time-out, verbindingen die in rust zijn `unref()` (zodat tests en het proces niet blijven hangen), verbroken verbindingen worden weggegooid en opnieuw opgebouwd (ook na een failover van CloudNativePG).
- **Opties** uit een URL (`postgres://user@host:5432/db?sslmode=verify-full&schema=...`); het wachtwoord komt uit een aparte optie of omgevingsvariabele, niet uit logs.
- `search_path` instellen als `schema` is opgegeven; `application_name=servry`.

## Acceptatiecriteria
- Unittests met een nep-server in `node:net` voor: opstarten, SCRAM (testvectoren uit RFC 7677), extended query, foutafhandeling en het omzetten van typen.
- **Fuzztests:** willekeurige en kapotte berichten van de server laten de client niet crashen of hangen; elke fout eindigt in een nette `Error`.
- Integratietests tegen een echte PostgreSQL als `SERVRY_TEST_POSTGRES_URL` is gezet (anders overgeslagen): verbinden met SCRAM, TLS met eigen CA, queries met parameters, transactie met savepoint, poolgedrag.
- Geen npm-afhankelijkheden.

## Niet doen
- Geen dialect, migraties of aansluiting op `Store` (dat is T04).
- Geen COPY, LISTEN/NOTIFY of binaire resultaten (later, als het nodig is).
