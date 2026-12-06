# Installing Servry on the ODA Canvas

The [ODA Canvas](https://github.com/tmforum-oda/oda-canvas) is TM Forum's open-source Kubernetes runtime for
Open Digital Architecture (ODA) components. A component describes itself with a `Component` resource
(`components.oda.tmforum.org`, version `v1`): which TM Forum Open APIs it exposes, which events it publishes, where its
metrics are, and which roles it knows. Canvas operators then expose the APIs through an API gateway, register the
roles with an identity service and wire up observability.

The Servry Helm chart can add that `Component` resource. The Canvas is optional: the ordinary Helm installation stays
the default and is unchanged, and the Component is only an extra description of the same Deployment and Service.

## Licence

The ODA Canvas reference implementation is licensed under Apache-2.0
([LICENSE](https://github.com/tmforum-oda/oda-canvas/blob/main/LICENSE)). Servry copies no code or manifests from it:
the template in `deploy/helm/servry/templates/oda-component.yaml` is written from the v1 component specification (the
CRD schema) and only describes Servry. Apache-2.0 is compatible with AGPL-3.0-or-later, so using the Canvas next to
Servry, or validating against its CRD, raises no licence issue.

## Requirements

- A Kubernetes cluster with the ODA Canvas installed, including the `components.oda.tmforum.org` CRD with version
  `v1`. Check with `kubectl get crd components.oda.tmforum.org -o jsonpath='{.spec.versions[*].name}'`.
- The usual Servry prerequisites from the chart: a database secret when you do not use SQLite, and an administrator
  with a Servry API token, created with the `create-admin` command (see
  [Kubernetes in cloud-native integrations](08-cloud-native-integrations.md#kubernetes); run it in the namespace where
  you installed the chart, `components` in this guide). Sign-in through OIDC is
  still planned. The development login is for a local demo only; never enable it on a shared Canvas.

## Install

```sh
helm install servry oci://ghcr.io/servry/charts/servry \
  --namespace components --create-namespace \
  --set oda.enabled=true
```

The template is rendered only when `oda.enabled` is `true` **and** the cluster serves `oda.tmforum.org/v1/Component`.
Without the Canvas, the installation succeeds without a Component and the release notes say so. With `helm template`
there is no cluster to ask, so pass the API version yourself:

```sh
helm template servry deploy/helm/servry --set oda.enabled=true --api-versions oda.tmforum.org/v1/Component
```

Check that the Canvas has picked the component up:

```sh
kubectl -n components get components
kubectl -n components get exposedapis
```

## What the Component describes

| Section | Content |
|---|---|
| `componentMetadata` | `id` (value `oda.id`, default `servry`), name, chart `appVersion`, description, optional `functionalBlock` and `status` |
| `coreFunction.exposedAPIs` | TMF621 Trouble Ticket v5, TMF632 Party Management v5, TMF629 Customer Management v5, TMF651 Agreement Management v4, TMF669 Party Role Management v5, TMF672 User Roles and Permissions v5, TMF681 Communication Management v4 and TMF683 Party Interaction Management v5, each with its specification URL, its path under `/tmf-api/` and the service port |
| `eventNotification.publishedEvents` | TMF621 trouble ticket events, delivered through the hub at `/tmf-api/troubleTicket/v5/hub` (see [cloud-native integrations](08-cloud-native-integrations.md)) |
| `managementFunction.exposedAPIs` | Prometheus metrics at `/metrics` on the ops port (`service.opsPort`, default 9464) |
| `securityFunction.componentRole` | Servry's roles (admin, case_manager, agent, customer); what each role may do is defined by the [access-control model](07-access-control-model.md) |

All APIs keep Servry's own authentication and access control: the Canvas gateway routes requests, but every request is
still checked against the same permissions as the REST API.

## Values

| Value | Default | Meaning |
|---|---|---|
| `oda.enabled` | `false` | Add the Component when the Canvas CRD exists |
| `oda.id` | `servry` | `componentMetadata.id`, for example a TM Forum component id when you map Servry onto one |
| `oda.functionalBlock` | empty | ODA functional block, for example `Production` |
| `oda.status` | empty | `componentMetadata.status` |
| `oda.canvasSystemRole` | empty | Role the Canvas uses to call the component, for example `admin`. Give the Canvas user that role in Servry |
| `oda.componentRoles` | four roles | Roles announced to the Canvas identity service |
| `oda.exposedAPIs` | six TMF APIs | Name, TMF id, path, version and specification URL per API |
| `oda.publishedEvents` | TMF621 events | Event name, specification and hub path |

## Limits

- `dependentAPIs` and `subscribedEvents` are empty: Servry 1.0 does not call other components through the Canvas.
- Servry serves TMF669 Party Role Management and TMF672 User Roles and Permissions read-only, as core APIs. It
  does not register TMF669 as the `securityFunction` party role API: the Canvas identity service expects to create
  roles and subscribe to role events there, and Servry has no `/hub` for TMF669 and keeps roles in its own
  access-control model. Roles are announced, not synchronised.
- Servry also serves TMF623 SLA Management v2 (`/tmf-api/slaManagement/v2`), but it is not in `exposedAPIs`: TM
  Forum publishes TMF623 only as a specification document, without the OpenAPI file the Canvas expects per API.
- The CRD catalog that `scripts/ci/kubeconform.sh` uses has no schema for the Component, so CI renders the Component
  but skips schema validation for it. The template was checked against the CRD schema by hand when it was written.
- The manifest has not yet been tested on a live Canvas: admission by the Canvas operators and routing through its
  API gateway are still to be verified.
