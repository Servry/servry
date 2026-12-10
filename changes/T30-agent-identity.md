---
type: added
pr: 100
breaking: false
---
AI agents as their own kind of user (T30): a user has `actor_type` `person` (the default; existing users are set to it by core migration 0001) or `agent`. Changes by an agent's user are marked `actor_type: agent` in the record timeline, shown as "AI agent" in the web interface, and record CloudEvents carry `actor_type` (`person` or `agent`) next to `actor` as a backwards-compatible addition. It grants or removes no permissions.
