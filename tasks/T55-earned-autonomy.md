# T55 — Earned autonomy per scenario

status: open
owner: —
release: Servry 2.0 · service assurance, phase 2
depends on: T54

## Goal
A scenario may recover without approval only after it has proven itself, and loses that right when results drop.

## Scope
- Record per scenario how often the proposal was approved and how often the service worked afterwards.
- An administrator raises the allowed step, only when a configured minimum of runs and success rate is met. Servry never raises it by itself.
- Servry lowers the step by itself when the results drop below the threshold.
- A report of what was recovered without approval.

## Acceptance criteria
- A hanging session on the simulator is found, recovered and checked without a person, within the limits of T52.
- When results drop, the next action asks for approval again and the administrators are told.
- Restoring a modem setting stays at most at execute after approval in this release.

## Not in scope
- Autonomy across several scenarios at once, and intent-based control (TMF921).
