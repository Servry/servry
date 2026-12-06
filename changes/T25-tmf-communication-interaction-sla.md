---
type: added
pr: 80
breaking: false
---
Three more TM Forum Open APIs, read-only and under the same permissions as the REST API: TMF681 Communication v4 (`/tmf-api/communicationManagement/v4/communicationMessage`: replies on cases and, with the email module, email in and out; internal notes are never included and email stays staff-only), TMF683 Party Interaction v5 (`/tmf-api/partyInteraction/v5/partyInteraction`: every case as an inbound interaction through its channel, linked to the TMF621 ticket) and TMF623 SLA Management v2 (`/tmf-api/slaManagement/v2/sla` for SLA policies with a rule per priority, and `/slaViolation` for passed deadlines of open cases). The ODA Component now also exposes TMF681 and TMF683. See `packages/tmf-api/README.md`.
