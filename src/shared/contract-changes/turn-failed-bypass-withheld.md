# A failed turn says a policy turned permission bypass off

A `turn_failed` event may carry `bypassWithheld: true`: a Claude Code policy turned the client's permission bypass off, so the crewmate's turn stopped before its work (docs/claude-client.md, "A policy that turns bypass off").
A side without the change reads the failure's `error` words alone, as it reads any other failure.
