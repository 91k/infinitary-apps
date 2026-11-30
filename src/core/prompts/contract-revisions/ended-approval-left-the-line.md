# An ended approval does not carry on

INF-7706's answer, piece B, approved by the captain: a stop ended a kept merge approval while its change waited for a batch, and the first mate then told the crewmate the approval carried on, so the change sat out of line for hours.
A stop still ends the approval, as the captain chose on INF-1272; only what the first mate is told changes.

- A wake: when a revoked or invalidated approval ends while its change is in its batch, in line or left out, the first mate hears once, in the new `approval-left-line` wake, that the change left the line, that the ended approval does not carry on, never to tell the crewmate it does, and that only a new merge card the captain clicks puts it back. The crewmate hears its own version of the same wake.
- A tool answer: `interrupt_crewmate` in `interrupt` mode answers, when the stop ended a kept merge approval that stood before it, that it does not carry on and never to tell the crewmate it does (`STOP_ENDED_APPROVAL`).
- A crewmate-only wake, `batch-clash-merged`, wakes a left-out change whose clash merged while no approval stood; the first mate hears nothing new for it.

The fixed first mate context does not grow: no tool's name, description or parameters and no prompt sentence changed; the words arrive only in a wake or a tool answer when the case happens.
