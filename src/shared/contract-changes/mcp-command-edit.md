Settings can edit what an existing local MCP connection runs.
`inf:integrations:configure` also accepts a command patch holding `runs` and, for Settings drafts, the `expected` revision. Rows in integration replies and pushes carry an opaque `runsRevision` if their command can be edited. A configure response can carry a `refreshPending` receipt naming only the saved row and its revision when the command saved but the full integrations list could not refresh. In that response the list is empty and does not replace the caller’s current view.
A newer home omits the revision for views that do not list this change; a newer view draws no command editor with an older home.

`inf:integrations:rule` accepts the displayed `runsRevision` as its fourth argument. As a narrow compatibility exception, a new Always allow grant for an editable local MCP connection requires that revision.
An older view that cannot send the revision gets an update instruction; it can still revoke grants and set rules for other integrations.
