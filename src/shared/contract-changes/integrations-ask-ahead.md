A crewmate on a computer that runs work may ask ahead for the integration calls its job needs (docs/integrations.md, "Asking ahead").
The computer sends the rows through the new `inf:work:ask-integrations-ahead` request, and the home checks each and keeps the rest on its approval card; nothing runs.
A kept integration ask may carry `ahead`, the action's signature for a row asked ahead, and the ask's outcome may be `allowed`.
A computer sends the request only to a home that lists this change, and otherwise answers its crewmate that asking ahead waits for the home's update.
An older home never receives the request, and an older build that reads a kept ask with `ahead` refuses it as a changed action, since it carries no top-level signature.
