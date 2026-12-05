# T11 — ODA-componentmanifest in de Helm-chart

status: review
door: Claude
oplevering: Servry 1.0 · mijlpaal TM Forum-rand
afhankelijk van: T08

## Doel
Servry is te installeren als ODA-component op de ODA Canvas, naast de gewone Helm-installatie.

## Scope
- Controleer eerst de licentie van de ODA Canvas en het componentformaat (open punt in docs/09). Neem geen code of manifesten over als de licentie dat niet toestaat; schrijf het manifest dan zelf op basis van de specificatie.
- Helm-template voor de `Component`-resource van de Canvas, alleen als `oda.enabled` en de CRD bestaat:
  - `coreFunction.exposedAPIs`: de TMF-API's die Servry aanbiedt (minstens TMF621);
  - `managementFunction`: de metrics op de beheerpoort (9464);
  - `securityFunction`: volgens de specificatie.
- Documentatie: installeren op de Canvas.

## Acceptatiecriteria
- `helm lint` en `helm template` groen met en zonder `oda.enabled`.
- In de pull request staat welke licentie de Canvas heeft en wat daaruit volgt.
