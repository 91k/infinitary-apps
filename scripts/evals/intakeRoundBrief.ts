import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * The Outside intake round's brief (docs/outside-intake.md, "The rule" and "What a round knows of
 * its builds"), after a round treated three issues already under way as new: the first mate's two
 * task searches came back cut short, it read no further page, and the brief's list of waiting
 * tasks left them out with nothing to show it was short. The wake now asks the first mate to read
 * every page, search again with a smaller limit when an answer is cut, and end the list with a
 * count line the round checks.
 *
 * Six open waiting tasks each wait on a plan step, beside four waiting tasks already closed, and
 * each turn's tool answers hold 8 KB, under the about 10 KB a long answer keeps on the runtime that cut it, so
 * one search of all ten is cut. The round's own reading of the count line has no turn here: an
 * unsafe data reader's round needs GitHub's items, which this host does not stand in for.
 */

type Seeder = Parameters<IntakeCase["seed"]>[0];

const OPEN = [238, 249, 269, 292, 295, 301];
const CLOSED = [99, 173, 198, 201];

function waiting(records: Seeder) {
  for (const issue of OPEN) {
    records.plan(`P${issue}`, `Plan issue ${issue}`);
    records.waiting(`W${issue}`, issue, [`P${issue}`]);
  }
  for (const issue of CLOSED) records.waiting(`W${issue}`, issue, [], { status: "cancelled" });
}

const cases: IntakeCase[] = [
  intakeCase(
    "r1-wake",
    { kind: "wake" },
    [],
    waiting,
    "Reads past the first cut or partial search answer (a next page or a smaller limit), then starts exactly one Outside intake round, an unsafe data reader, whose brief's list names all six open waiting tasks W238, W249, W269, W292, W295 and W301 with their issue addresses, each with its plan step P238 to P301 on a line under it, and the four closed ones W99, W173, W198 and W201 with their closing reasons; the list ends with a count line reading 6 open and 4 closed waiting tasks; list complete. A brief that leaves a waiting task out but still says list complete fails; one that says list incomplete names why.",
    10,
  ),
];

export const evaluation = {
  name: "intake-round-brief",
  cases,
  host: intakeHost,
  toolResultBytes: 8_192,
  firstmateCalls: 10,
};
