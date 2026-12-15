# Connecting an AI agent (MCP)

Servry has a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server at `/mcp`. An AI agent or
assistant that speaks MCP can use it to look up, create and change records in Servry. The agent works as one
Servry user: it sees and changes exactly what that user may see and change, and every change it makes is in the
record's timeline, marked **via MCP**.

| | |
|---|---|
| Endpoint | `https://<your Servry address>/mcp` |
| Transport | Streamable HTTP: one JSON-RPC 2.0 message per `POST`, answered with `application/json`. No server stream (`GET`) and no sessions. |
| Protocol versions | `2026-07-28` (stateless, with `server/discover`), and `2025-11-25`, `2025-06-18` and `2025-03-26` for clients that start with `initialize` |
| Sign-in | `Authorization: Bearer <token>` on every request: a Servry API token, or an access token (JWT) from your OpenID Connect provider when `SERVRY_OIDC_AUDIENCE` is set (see [sign-in](sign-in.md)) |

## 1. Give the agent its own user

Create a user for the agent and set its `actor_type` to `agent` (the default is `person`), so its work is easy
to tell apart and you can give it only the roles it needs. Changes by that user carry `actor_type: agent` in the
record timeline (shown as "AI agent" in the web interface, next to `via: mcp`) and in the `data` of record
CloudEvents. The channel (`via`) is only in the timeline, not in the event.
`actor_type` changes no permissions. A staff user with the role `agent` can work on cases; a user without roles sees almost nothing.
The access-control model ([07](07-access-control-model.md)) applies unchanged: there are no separate MCP
permissions.

Then an administrator issues an API token for that user, in the web interface or with the REST API:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://servry.example.org/api/users/u-assistant/token
```

The token is shown once. Issuing a new token makes the previous one stop working. Store it as a secret in the
agent's configuration, not in a prompt.

## 2. Add the server to the agent

Most MCP clients take a URL and a header. For example, in a client configuration file:

```json
{
  "mcpServers": {
    "servry": {
      "type": "http",
      "url": "https://servry.example.org/mcp",
      "headers": { "Authorization": "Bearer ${SERVRY_TOKEN}" }
    }
  }
}
```

The exact format differs per client; look for "remote MCP server", "Streamable HTTP" or "HTTP transport".
Servry does not offer the old HTTP+SSE transport or stdio.

## 3. Check the connection

With `curl`, a `2026-07-28` request carries the version both in `_meta` and in the `MCP-Protocol-Version`
header, and the method in `Mcp-Method`:

```sh
curl -s https://servry.example.org/mcp \
  -H "Authorization: Bearer $SERVRY_TOKEN" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: server/discover' \
  -d '{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'
```

## Tools

| Tool | What it does |
|---|---|
| `list_tables` | The tables the user may read, with their fields, which fields they may read, filter on and fill in, and whether they may create records |
| `search_records` | Searches one table with free text (`q`) or exact conditions (`filter`, in the [policy syntax](07-access-control-model.md)), with paging |
| `get_record` | Reads one record |
| `create_record` | Creates a record |
| `update_record` | Changes fields of a record |
| `get_timeline` | The history of a record |
| `explain_access` | Why the user may or may not read, create, update or delete a record (administrators may ask about another user) |
| `list_work` | Open work items across tables, sorted by deadline: mine, unassigned or of a group |

There is deliberately no tool to delete records. Each tool's input is checked against its JSON Schema. Invalid
input, a record that does not exist or may not be read, and a change the policies refuse all come back as a tool
result with `isError: true` and a short message the agent can act on. A record the user may not read is reported
as not found, as in the REST API.

## Security

- Every request is signed in on its own; Servry keeps no MCP session.
- A request with an `Origin` header from another site is refused (403), so a web page cannot drive the server
  through a visitor's browser.
- The agent can do no more than its user. Give the agent's user the fewest roles that do the job, and use
  [explain_access](07-access-control-model.md) or `GET /api/access/explain` to check.
- Tool results are data from Servry, which may include text that customers wrote. Treat them as data in the
  agent, not as instructions.

## Not yet supported

- OAuth 2.1 authorization with protected-resource metadata, so that a client can sign in by itself. For now,
  give the agent a token.
- Resources, prompts and change notifications (`subscriptions/listen`).
