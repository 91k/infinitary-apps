# The first mate knows which computers its own computer reaches over SSH

INF-7554, the plan for restarting a connected computer and for SSH awareness; the captain chose "Approve and build", and this is its piece 1.
Asked whether it could restart Infinitary on the Mac mini, the first mate answered that it could not, though its own computer reached the Mac mini with the captain's SSH key at the address the captain added it at; a crewmate the captain then asked for did it over SSH.
Its per-turn facts said nothing of SSH, and `device-update`'s current value says only `byAddress`.

What the first mate is now told:

- Each `computer_versions` line for a computer added by its address carries `ssh`: `address`, the address the captain added it at, `state`, this computer's connection to it as Devices reads it (connected, connecting, reconnecting, at-login, not-started or stopped), a stopped connection's `reason`, and `key: "infinitary"` where the captain's key was refused at setup and Infinitary let only its own key in. A computer joined by a link or a command carries none, and no address is guessed.
- While any line carries `ssh`, the context block's `computers` rule adds one rule: such a computer is reached over SSH at that address, with the captain's own key unless `ssh.key` says only Infinitary's own key does, which no task can use; for Infinitary there the first mate uses the app's own actions first; on one the captain's key reaches, a one-off step no action covers, such as reading a log or quitting a stuck program, goes to a task on its own computer (`runs_on_ask this-mac`) whose brief names the computer, its SSH address, the one effect and what stays untouched; it never tells the captain it cannot reach a computer whose `ssh.state` is connected and that has no `ssh.key`.

The captain chose the `key` mark on the review: a computer only Infinitary's own key reaches keeps its address and state but gets no task's SSH step, since the app never hands its own key to a task.

Homes: the facts are `computer_versions`'s, and the rule is the context block's `computers`, served only while a line carries `ssh`, so a captain with no computer added by its address pays nothing for it and the fixed context does not grow.
The address rides only the per-turn facts and the brief the first mate writes, never a stamped prompt, and `app_state` keeps only `byAddress`.
The crewmate's side - its computers note on the first mate's computer naming which computers that computer reaches with the captain's own SSH key, with no address or state, that a brief naming the address and the step lets it act there, and that it never loosens the host key check - is the crewmate's prompt, not this contract.
The host adds no matcher or verdict: whether a step needs SSH, and what to start, stays the first mate's judgment.
A recorded replay cannot show a changed decision, so the replay gate here proves only that the host change moves no recorded decision.
