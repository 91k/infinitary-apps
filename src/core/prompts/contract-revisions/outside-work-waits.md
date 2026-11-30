# Outside work waits

INF-7344 builds the captain's approved plan for work only someone outside can move, with the captain's words "waits on a clock should count. my own put off should not".
The crewmate's report tool gains one optional field on `work_wait`, `outside`, and one sentence in its description: true says the owner is a person outside the captain and crew, or an event they cause, and the task then lists as waiting on others.
The host keeps the flag on the report's bounded work wait, so the first mate's report wake carries it inside `workWait` with no new words of its own.
While that report stands, the task's posture names the owner and the task rests at the end of Working, out of its count; nothing about wakes, the idle ladder or stall facts changes.
The new sentence costs about 30 tokens on the crewmate's tool surface.

Served sentences added (`node scripts/served-sentences.ts`): one, on the crewmate's report tool; none removed or altered.
