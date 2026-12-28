# T54 — First three recovery scenarios

status: open
owner: —
release: Servry 2.0 · service assurance, phase 2
depends on: T52

## Goal
Three common faults at an internet provider can be recovered from Servry after approval.

## Scope
- A session hangs: disconnect the session, so the modem signs in again.
- A modem does not respond while the line works: restart the modem.
- A modem has a wrong setting: restore the intended setting.
- For each scenario: the signal, the runbook, the check afterwards and what happens when it fails.

## Acceptance criteria
- All three work on the simulator after approval, including a failed attempt that ends with a task for a person.
- A scenario does not start when the measurements point to another cause, for example a partner outage.

## Not in scope
- Running without approval (T55), and changes to a provider's own core network.
