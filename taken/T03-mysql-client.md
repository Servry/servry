# T03 — MySQL-client (eigen implementatie van het protocol)

status: review
door: ChatGPT
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: — (kan parallel met T01 en T02)

## Doel
Een eigen client voor het MySQL-protocol, zonder npm-pakketten, die de interface uit T01 implementeert. Voor de MySQL-familie: MySQL 8 en nieuwer, MariaDB, Vitess en TiDB.

## Scope
- Map: `packages/core/src/db/mysql/`. Raakt geen andere bestanden.
- **Handshake v10** met capability-vlaggen, waaronder `CLIENT_SSL`, `CLIENT_PROTOCOL_41`, `CLIENT_SECURE_CONNECTION`, `CLIENT_PLUGIN_AUTH`, `CLIENT_FOUND_ROWS` (zodat `affected` het aantal gevonden rijen is) en `CLIENT_DEPRECATE_EOF`.
- **TLS** via `node:tls`, standaard met controle van certificaat en hostnaam (`ssl-mode` `disabled`, `required`, `verify-identity`; standaard `verify-identity`).
- **Inloggen:**
  - `caching_sha2_password` (standaard in MySQL 8 en nieuwer): snelle aanmelding, en volledige aanmelding met het wachtwoord over TLS. Zonder TLS alleen via de publieke RSA-sleutel van de server (RSA-OAEP met `node:crypto`) als dat expliciet is aangezet;
  - `mysql_native_password` (MariaDB en oudere installaties);
  - het verzoek om van inlogmethode te wisselen (auth switch);
  - MariaDB `client_ed25519` valt buiten de scope: geef een duidelijke melding.
- **Queries via prepared statements** (COM_STMT_PREPARE, COM_STMT_EXECUTE) met het binaire protocol: integers als LONGLONG, overige getallen als DOUBLE, tekst als VAR_STRING, bytes als BLOB, NULL via de bitmap. Per verbinding een begrensde cache (LRU, bijv. 256) met COM_STMT_CLOSE bij verwijderen.
- **Resultaten** binair omgezet: gehele getallen → number (of string als het niet veilig past), FLOAT/DOUBLE → number, DECIMAL → string, tekst → string (utf8mb4), binaire kolommen → Uint8Array, NULL → null. `affected` en `insertId` uit het OK-pakket.
- **Sessie:** `SET NAMES utf8mb4 COLLATE utf8mb4_bin` en een strikte `sql_mode`.
- **Fouten:** ERR-pakket wordt een `Error` met `code` (getal) en `sqlState`; `retryable: true` bij deadlock (1213) en lock-time-out (1205).
- **Pool:** zoals bij T02 (maximum, wachtrij, `unref()` in rust, verbroken verbindingen vervangen).
- Pakketten groter dan 16 MB splitsen en samenvoegen volgens het protocol.

## Acceptatiecriteria
- Unittests met een nep-server voor handshake, beide inlogmethoden, prepared statements, typeconversie en fouten.
- **Fuzztests** op het lezen van pakketten: geen crash, geen hang.
- Integratietests tegen een echte MySQL als `SERVRY_TEST_MYSQL_URL` is gezet: `caching_sha2_password` over TLS, queries met parameters, transactie met savepoint, `affected` en `insertId`.
- Geen npm-afhankelijkheden.

## Niet doen
- Geen dialect of aansluiting op `Store` (T04).
- Geen ondersteuning voor `LOAD DATA`, meerdere resultaatsets of compressie.
