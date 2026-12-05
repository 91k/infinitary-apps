# A steer names every message it passes on, and carries all their pictures

The captain approved a plan for handing a whole set of pictures to a running task (INF-7874), and this is its third part (INF-8042).
A captain often sends a set of pictures over several messages, since one message takes only a few.
`steer_crewmate`'s `ask_id` took one message, so a steer carried that one message's pictures and the rest never reached the crewmate.

What the first mate is now told:

- `steer_crewmate`'s `ask_id` takes a list, as `spawn_crewmate`'s and `create_task`'s do, sharing their parameter description.
- That description now also says the work carries every named message's pictures, for all three tools.

What the host does with it, which the first mate is not told: a steer carries the pictures of every message it names, in order and each once by digest, through the steer's own split; past one turn's riding count, the rest go to the task's hand-over folder and are named by path under the guidance.
A start already briefed every attached message's pictures, since each named message attaches before the start reads the task's record; it is unchanged.
A steer to a task that has not been placed for its start leaves the pictures past the riding count to the brief, which delivers them on the computer it starts on.
A refused steer sends none of its messages' pictures, then or by the task's later brief; its messages still count as about the task, and only an accepted steer's record, written with its row, makes their pictures the task's.
An expected answer ties every named message to its response request.

Homes: the one shared `ask_id` parameter description; nothing is said in the core.
The first mate's fixed context grows by about thirty tokens: `steer_crewmate`'s `ask_id` description is now the longer shared one, and each of the three carries one more sentence.
