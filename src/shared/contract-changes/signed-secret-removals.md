In Settings → Secrets, a Mac window set up to approve can remove a saved decision or stop a device's approvals after its own Touch ID or password.
In `inf:secrets:action` and `inf:secrets:view`, those questions include an optional `removal` challenge when the requesting window lists this change.
An `answer` accepts an optional `proof` signed by the current approval key of that paired window.
An unsigned answer cannot save a remote removal.
A window without this change still answers other Secrets questions as before.
When local confirmation is unavailable, the first mate can hand its own Settings removal question to a named approving Mac, using optional fields `removalMac` and `handedOff`.
The home drops expired signed questions before the Mac can prompt for their confirmation.
