# T18 — E-mail in en uit

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T01

## Doel
Zaken aanmaken en bijwerken via e-mail, en berichten en meldingen versturen. Zonder npm-pakketten.

## Scope
- **Uit:** eigen SMTP-client (STARTTLS en directe TLS, AUTH PLAIN/LOGIN, dot-stuffing, headers volgens RFC 2047, `Message-ID`). Sjablonen per gebeurtenis (zaak aangemaakt, reactie, opgelost).
- **In:** een webhook die een ruw bericht (RFC 5322) ontvangt van een mailrelay, met een eigen token. Een kleine MIME-parser (multipart, quoted-printable, base64, utf-8 en iso-8859-1).
- **Koppelen aan zaken:** via het zaaknummer in het onderwerp (`[CS0000123]`) of `In-Reply-To`/`References`. Een nieuw bericht maakt alleen een zaak als de afzender een bekende contactpersoon is (instelbaar).
- Bijlagen bewaren valt onder T22; tot die tijd worden ze genoemd maar niet opgeslagen.
- **Beveiliging:** maximale grootte, geen HTML uitvoeren (alleen veilige tekst tonen), afzender niet blind vertrouwen (SPF/DKIM is de taak van de relay; documenteer dat).

## Acceptatiecriteria
- Tests met een nep-SMTP-server en met echte voorbeeldberichten (meerdere tekensets, multipart, doorgestuurde mail).
- Fuzztests op de MIME-parser.
- Documentatie: een relay instellen (bijv. Postfix).
