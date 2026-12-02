# A crewmate's twice-full conversation is replaced

A user report: a crewmate's fresh conversation overflowed the model's context limit too, and the task stayed stuck, since every wake went into that full conversation and failed again, and `update_task unstick restart` refused a task that was not stuck at its provider.

The `turn-failed` wake for that second overflow now says the conversation has to be replaced: whatever wakes the crewmate next, such as steer_crewmate, starts it in a new conversation from its brief, and `update_task task <key> unstick restart` starts one now.
It no longer offers retry, steer or interrupt into the same conversation; other `turn-failed` wakes keep those words.
The wake is the rule's one home.
The `unstick` parameter's description says that `restart` also takes a task whose conversation is full, which adds about ten tokens to the first mate's fixed context.

Marked served sentences (`node scripts/served-sentences.ts`):

1. tool update_task · unstick
   - Before: Provider-stuck tasks only: restart continues in a fresh conversation; move takes the app's pick on another provider.
   - After: Provider-stuck tasks, or restart for one whose conversation is full: restart continues in a fresh conversation; move takes the app's pick on another provider.
   - Mark: kept (says all it did, and restart now also names a full conversation)
