# Claude’s idle renewal

Claude sessions renew the sign-in they run under.
Infinitary’s health tick reads the shared modification-date cache without running a status request or proactive renewal.
After Anthropic rejects an allowance request, `ClaudeAuthBackend.renew` asks the installed client to renew, only when no Claude session is live and the store slot is free.
There is no command ladder, fallback command, or wait for a busy store.

## The step

The step is the client’s own plan-usage read (`askClaudeUsage`, `src/core/claude/claudeUsageRead.ts`).
Infinitary starts the installed client idle in the account’s own folder, the way the model list read does (`src/core/claude/claudeIdleQuery.ts`): an input stream that never yields, so no model turn starts and no allowance is spent, the person’s own Claude settings and connectors left out, and no ambient key.
It sends the SDK’s `get_usage` control request once; the client refreshes its saved sign-in before it sends that read, and again once after a 401, through its own sign-in code.
A time limit (`USAGE_READ_TIMEOUT_MS`) bounds the step, and the session is closed on every path: an answer, a refusal, a failure and the time limit.
`claude auth status --json` is not the step: it reads the saved sign-in and renews nothing.

The SDK names the request experimental (`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`).
A client that does not know it answers with an error, and the renewal ends as failed; the account keeps its last reading.
An SDK that renames it fails the typecheck where `CLAUDE_USAGE_READ` names it.

## Judging it

The backend reads the store before and after the step, bypassing its value cache so a rewrite within the modification date’s resolution is visible.
The after read happens on every path, so only the saved sign-in decides: a changed access credential is an observed renewal even when the step then failed or ran out of time, and the allowance fetcher retries once with it.
An unchanged credential after an answered step is `unchanged`; after a refused, failed or timed-out step it is `failed`.
An unreadable store, a missing credential and a busy store or live session stay distinct non-terminal outcomes, never fabricated recovery or sign-out.
Infinitary never reads the step’s answer, never reads or spends a refresh token and never speaks Anthropic’s sign-in protocol.
Login, logout and catalog reads retain the same single store slot, and a live client retains its session count until it exits (`docs/claude-client.md`).
`src/core/claude/claudeRenewRules.test.ts` checks these outcomes, the gates and the closing over every case of their small space.

## The probe

`src/core/claude/claudeRenewProbe.test.ts` keeps ordinary runs off the installed client entirely.
Its default tests run the production step through the SDK’s real spawn against a recording stand-in that speaks the SDK’s stream-json control protocol.
They check the child environment, the selected store, that the idle session sends the usage read and no prompt, observed renewal, refusal to call a deleted credential renewed, a client without the usage read ending as refused, and a silent client stopped at the time limit.
They need no subscription and never read a real credential.

The installed-client legs are opt-in on disposable Linux only, where the client uses a file-backed store.
An explicit request on another platform fails before launching the client: a file assertion cannot prove what happened to a macOS Keychain credential.
An explicit request without an installed client also fails rather than reading as a pass.

Run the empty-store leg on disposable Linux with an installed client:

```sh
INFINITARY_CLAUDE_RENEW_PROBE=1 pnpm test src/core/claude/claudeRenewProbe.test.ts
```

The probe lays its own environment over the step’s: the child’s `HOME`, `CLAUDE_CONFIG_DIR`, temporary and XDG directories point at scratch locations, automatic updates are off and a no-op browser opener is supplied.
It checks that the usage read ends on its own (an answer or the client’s refusal, never the time limit) and that the empty store stays signed out, which it confirms with the client’s read-only status command.
These checks do not claim that the client writes no other files.

For the account leg, also set `INFINITARY_CLAUDE_RENEW_PROBE_DIR` to a throwaway account’s absolute config root with an expired session in `.credentials.json`.
The directory alone enables nothing.
The probe refuses the machine’s default config root, directory aliases and linked credential files.
It runs the step once and reports the step’s name, whether the client answered and whether the credential changed, never a token, marker or store contents.
A missing or unreadable credential after the step fails rather than counting as renewal.
One run sends at most a couple of usage requests to Anthropic and no model turn.

Never use or copy the captain’s login, even into a throwaway directory.
A refresh token is single use, so this leg needs a separate disposable subscription nobody depends on and its own consent.
A path check cannot establish ownership.
The client accepts only Anthropic’s own sign-in addresses, so no local stand-in can play a real renewal: an ordinary stand-in run proves isolation and scheduling, not that an installed client version will refresh a real account.
In use, a `renewal_succeeded` reading is that proof.
