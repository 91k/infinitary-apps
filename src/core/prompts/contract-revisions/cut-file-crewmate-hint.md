# A cut file tells the first mate to start a crewmate for the rest

INF-7549 planned it and the captain chose to build it: when a pasted or attached text file is cut, the first mate's copy should hint that a crewmate reads the whole file.
The first mate has no file reads, so a cut file left it with a 2,000-character preview and a pointer it cannot open, and it could ask the captain to send the text again.

What the first mate is now told:

- Under a cut file's pointer, in its own copy only, one line: "[First mate: only the part above reached you. If the ask needs the rest, start a crewmate from this message; it gets the whole file. Do not ask for the text again.]"
- The line comes only when characters were cut, so a short paste of many lines, which is written to a file whole, gets none.
- Its copy is a message from the main box, a reply on a card it answers, and the files any choice carries to it, including a choice on a crewmate's card that the app carries out or that closes an answer task. A crewmate's copy gets no line, since a crewmate can open the file; the vocative keeps the line harmless when the first mate passes its words on into a builder's brief.

Home: the line under the pointer (`CUT_FILE_FIRSTMATE_HINT`, `src/core/overflow.ts`), a context block the host adds to the captain's message. No other home says this rule.
The first mate's fixed context does not grow; each cut file costs about 41 tokens in the turn that carries it.
