# T42 — Simulated provider for tests and demos

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T41

## Goal
Everyone can develop and test assurance without a real network or real customer data.

## Scope
- A simulator with fictional customers, modems, internet sessions, access lines and a network partner.
- Failures on command: a line fails, a partner area fails, a modem stops responding, a session hangs, a modem has a wrong setting.
- It exposes the same interfaces as the real sources, so the adapters of T44 cannot tell the difference.

## Acceptance criteria
- One command starts 1,000 fictional customers, and one command makes a line fail and recover.
- The run is repeatable: the same seed gives the same data.

## Not in scope
- Simulating radio, routing or real traffic.
