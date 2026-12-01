# The home's limit on a crewmate request

INF-7527's approved plan, part B, which carries INF-7515.
A `check_change` and a `show_merge_card` from crewmates on another computer each waited over eleven hours on a read at the first mate's computer that never finished; nothing on the way had a limit that could end it.
The host now answers each request of the app's own crewmate tools within five minutes without progress, and names the step the request is at.

What the first mate is now told:

- A new wake, `request-limit`, when one crewmate's request of the same tool reached that limit twice in a row: it names the tool and the step it stopped at, says the crewmate's repeats will meet the same stuck step, and says to look at what that step reads before steering it to try again.
- The quiet watchdog's wakes (`quiet`, `long-turn`, `steer-unread`) name, beside each open call of the app's own tools, the step the home's request for it is at (`(the home is at: <step>)`).
- The crew status's waiting line names that step beside the call (`inside <tool> since <time> at <step>`).

Homes: the step is a fact of the wake and of the context block's crew row; the advice on a repeated limit is the `request-limit` wake's alone.
No served sentence is removed or altered: each addition appears only when the home holds a step for that call, and the prompt and tool descriptions are unchanged.
The new words add nothing to the first mate's fixed context.
