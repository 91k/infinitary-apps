A crewmate's `open_change` gains the optional `record: true`, which asks the home to end the saved story with the review record on GitHub where a failed check asks for it (docs/forge.md, "No-mistakes' attestation").
The home keeps that ask on the story as `pipelineRecord` and writes the record only while the review and live validation records cover the version.
A home without this change drops the unknown field, so the story carries the record only where the project's checks name it, or as that home wrote it before.
A computer without this change never sends it.
