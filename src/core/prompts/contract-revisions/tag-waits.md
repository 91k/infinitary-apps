# Work can wait for a tag that holds its merges

The captain approved a plan whose first part lets an Automation rule or a side-effect task wait until one of the project's tags holds every merged part of the work it names.
A release record says nothing about a project that ships by tags alone, such as a phone build tagged beside a desktop alpha, so the host now answers that with git: it lists the project's tags, fetches the commits it lacks and tests ancestry every 5 minutes, remembering no tag it has seen.

What the first mate is now told:

- `create_task`'s `moment` gains `tag`: the task stays unstarted until one of the project's tags, matching `moment_tag` when given, holds every merge its waits shipped. Home: that parameter's description.
- `create_task` and `update_task` gain `moment_tag`, a regular expression the tag's name must match, never a predicted tag name; one that does not compile is refused. Home: the new parameter.
- The Tasks events gain `task_tagged`, "Work reaches a tag", with a required `tasks` filter and an optional `tag` expression; it runs once and names the earliest such tag. Home: the event's description, served where the agents read events.
- A Start or `start_now` on a tag-moment task no matching tag holds yet, or one with nothing merged, is refused with a line saying it starts once such a tag holds its merged work. Home: that refusal, beside the existing start-wait refusal.

What a crewmate is now told: a tag-moment side-effect task's brief says Infinitary started it once a tag, matching the expression when one was given, held every merged wait or part, and to name that tag in its work and report. Home: the builder's brief.

The fixed context grows by about 90 tokens in the two tool schemas; the event description and the brief line are served only where they apply.

## Served sentences removed or altered

1. tool create_task · moment
   - Before: A side_effect task's moment, from how the project ships: release keeps it unstarted until each merge its blocked_by shipped, a parent's merged parts included, has a recorded first release; merge, the default, starts it once each closed done.
   - After: A side_effect task's moment, from how the project ships: release keeps it unstarted until each merge its blocked_by shipped, a parent's merged parts included, has a recorded first release; tag until one of the project's tags, matching moment_tag when given, holds every such merge; merge, the default, starts it once each closed done.
   - Mark: kept (says all it did)
