# T53 — Diagnosis with evidence

status: open
owner: —
release: Servry 2.0 · service assurance, phase 2
depends on: T31, T48

## Goal
A person or an AI agent proposes a cause, and anyone can check the evidence.

## Scope
- Collect the evidence for a service problem: measurements, recent changes, maintenance and earlier problems on the same parts.
- MCP tools to read the evidence and to propose a cause and an existing runbook. Any agent can connect; none is required.
- Text from measurements and customers is data for the agent, never an instruction.

## Acceptance criteria
- Every proposed cause refers to evidence a person can open.
- An agent can only choose an existing runbook; it cannot supply a command of its own.
- Everything works without an AI model connected.

## Not in scope
- Training models, and hosting a model in Servry.
