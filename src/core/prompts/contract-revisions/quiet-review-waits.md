# A quiet review names what it waits for and what is queued for it

A review went quiet after its builder's repairs: its model request sent nothing back for most of an hour, the first mate's status requests and the captain's Crewmate tab lines waited behind two interrupts, each next turn went quiet too, and the first mate cancelled it.
Its reproduction found that nothing named the wait, that a message queued for the review's next turn never counted as waiting, and that the third quiet wake read word for word as the first.
Guidance to a busy review still waits for its next turn (docs/delivery-rigor.md); the change makes that wait visible.

What the first mate is now told:

- The `quiet` wake says when a turn with no tool call open waits on the model's reply to a request, and since when; how many messages are queued for its next turn; how many turns before it in a row also went quiet and were interrupted, with cancelling and telling the captain beside another interrupt; and, for a turn a steer cannot reach (a review's, or a session's that takes guidance only between turns), that only an interrupt reaches it instead of offering a steer.
- A new `steer-queued` wake, once per message: a message kept for a crewmate's next turn is still queued while its running turn has been quiet past the twenty-minute check, with why it waits and that an interrupt lets it in.
- Crew status `waiting` names an open model request (`model request open 21m`) and messages queued for the next turn; a builder's review line names the version a findings or blocked verdict read when a newer one has none (`review: findings at 0123456; fedcba9 has no verdict`).

Homes: the `quiet` and `steer-queued` wakes, and the crew status rows.
The fixed context does not grow: every new word rides a wake or a crew status row.
