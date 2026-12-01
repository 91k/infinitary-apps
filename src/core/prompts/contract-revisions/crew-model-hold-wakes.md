# The cut-off wakes name a model held for usage credits

A Claude refusal that asks for usage credits while the plan's account-wide windows have room holds only the refused model, and the captain chose that crewmates on that model wait the same way the first mate does, going on when the hold ends.
The `provider-cut-off` wake gains an optional `model`: it then says the provider needs usage credits for that model, that they are used up, that the crewmates on that model are paused while the provider's other models serve, and that nothing is sent to that model until a reading shows usage credits again or it resets.
The `provider-back` wake gains the same `model`, and then says the provider serves that model again.
Each goes out once per held model, under the account's own once-names with the model beside the account.
steer_crewmate's answer for a message a held lane keeps names the held model the same way, rather than saying the task's account is not answering.
Both wakes keep their single home; no rule moves, and the fixed context does not change.
