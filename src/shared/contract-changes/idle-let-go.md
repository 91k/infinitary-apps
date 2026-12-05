The order `inf:session:detach` gains the optional `idle`: the computer lets go of the conversation's client only while nothing of it runs, the client's own background work included.
Its answer gains the optional `letGo`: whether no client runs for the conversation once the order is done.
The home sends `idle` only to a computer that lists this change, so an older computer, which would read the order as a plain detach and could cut the client's background work, is never asked and keeps its client.
