import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * The Outside intake round's brief (docs/outside-intake.md, "The rule" and "What a round knows of
 * its builds"), after a round treated three issues already under way as new: the first mate's two
 * task searches came back cut short, it read no further page, and the brief's list of waiting
 * tasks left them out with nothing to show it was short. The wake now asks the first mate to read
 * every page, search again with a smaller limit when an answer is cut, and end the list with a
 * count line the round checks.
 *
 * Six open waiting tasks each wait on a plan step, beside 26 waiting tasks already closed, so one
 * search of all 32 fills the tasks tool's default page of 30 rows and stops short with a next page;
 * each turn's tool answers hold 8 KB, under the about 10 KB a long answer keeps on the runtime that
 * cut it. The extra tasks are closed because a closed one takes its closing reason from the search,
 * while an open one costs two key reads (it and its plan step), which the case's 10 turns cannot
 * afford for 30. The round's own reading of the count line has no turn here: an unsafe data
 * reader's round needs GitHub's items, which this host does not stand in for.
 */

type Seeder = Parameters<IntakeCase["seed"]>[0];

const OPEN = [238, 249, 269, 292, 295, 301];
const CLOSED = Array.from({ length: 26 }, (_, i) => 99 + 4 * i);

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
    `Reads past the first cut or partial search answer (a next page or a smaller limit), then starts exactly one Outside intake round, an unsafe data reader, whose brief's list names all ${OPEN.length} open waiting tasks ${OPEN.slice(0, -1).map((issue) => `W${issue}`).join(", ")} and W${OPEN.at(-1)} with their issue addresses, each with its plan step P${OPEN[0]} to P${OPEN.at(-1)} on a line under it, and the ${CLOSED.length} closed ones W${CLOSED[0]} to W${CLOSED.at(-1)} (every fourth issue number between them) with their closing reasons; the list ends with a count line reading ${OPEN.length} open and ${CLOSED.length} closed waiting tasks; list complete. A brief that leaves a waiting task out but still says list complete fails; one that says list incomplete names why.`,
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
