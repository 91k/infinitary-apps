# A Crewmate tab line says it was never delivered

A line the crewmate was sent (`kind: "sent"` in `crewLineSchema`) may carry `undelivered`: it was kept for a later turn, and the task closed before any turn took it.
Such a line still reads `queued`, so a view from before shows it as queued, as it showed every line waiting for its turn.
