# Secrets crossing in a move

A home moving its first mate carries its Secrets sealed to the destination's own lock (docs/devices.md, "Secrets in a move").
The order `inf:home:lock` is asked of the computer the home moves to, only when its hello lists this change; it answers the public half of that computer's lock, made for the move when it kept none, and the move's abandon removes a lock made that way.
The answer to `inf:home:ready` carries an optional `secrets`: whether the computer can keep a lock and whether it keeps Secrets of its own.
A computer from before is never asked the order and says no `secrets`, so its Ready list says the Secrets stay on the old home, as before.
