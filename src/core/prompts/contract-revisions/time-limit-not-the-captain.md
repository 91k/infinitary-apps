# A turn the app's time limit cut is told as the app's, not the captain's

A nightly review of the captain's sessions found the app's 20-minute limit cutting the first mate's turn while a call it made never returned.
The client answered the cut call with its fixed notice for a stopped request, `[Request interrupted by user]`, and the first mate told the captain five times that the captain had stopped it.
The captain chose to start this fix once the work that ends a stuck request had been approved.

What the first mate is now told:

- After one of the seat's own time limits (the whole turn's, or one model request's) cut its turn, the next turn it is served opens with a `turn-resumed` wake, `stopped: "time-limit"`, ahead of any other update. It says which limit cut the turn and that the captain did not stop it, that a stopped call's interrupted-by-user notice in that turn is the app's cut in the client's words, never to tell the captain they stopped it, and to check what already took effect before repeating a step.
- The wake is queued when that next turn is served, not at the cut, so it rides the turn the retry or the captain's next message brings rather than draining as a turn of its own.

Home: the `turn-resumed` wake, the same kind a crewmate reads after a cost-limit stop.
The fixed context does not grow; the wake is about ninety tokens on the one turn after a cut.
