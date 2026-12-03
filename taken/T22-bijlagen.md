# T22 — Bijlagen in objectopslag

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T01

## Doel
Bijlagen bij zaken en notities, opgeslagen in S3-compatibele objectopslag of lokaal op schijf.

## Scope
- Eigen S3-client met AWS Signature V4 (PUT, GET, DELETE), getest tegen de specificatie; lokale opslag op schijf voor één machine.
- Tabel `attachment` (bovenliggend record, bestandsnaam, type, grootte, sha256, opslagsleutel).
- **Rechten:** lezen en schrijven volgen het bovenliggende record.
- **Veilig downloaden:** `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, maximale grootte.

## Acceptatiecriteria
- Tests: handtekening met de testvectoren van AWS; geen toegang tot een bijlage zonder leesrecht op het bovenliggende record.
