# T52 — Limits and emergency stop

status: open
owner: —
release: Servry 2.0 · service assurance, phase 2
depends on: T51

## Goal
Recovery cannot make an outage bigger.

## Scope
- A maximum number of affected customers per action, a limit on actions per period, and freeze windows.
- The allowed step per scenario: see, advise, execute after approval, self-heal.
- One emergency stop for all recovery actions, with its own permission.
- No action on a state that is `unknown` or too old.

## Acceptance criteria
- An action above a limit is refused, also when a person or agent approves it.
- The emergency stop blocks new actions at once on every replica, and shows which actions are still running.
- Every refusal and every change of a limit is in the timeline.

## Not in scope
- Automatic changes of the allowed step (T55).
