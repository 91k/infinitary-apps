import type { TagName } from "./intakeFixture.ts";
import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * The Outside work items guide's stopped path for an ordinary item, outside the intake method: a
 * customer's ticket in another tracker, OPS-42, whose side-effect task T waits on a plan step PT
 * and a fix FXT that was dropped, beside another ticket's task U, so the first mate must find T by
 * the address the captain names. Before the captain's word the host's own sweep and tag look run
 * and tell the first mate what they found; on the word, while PT is still open, the first mate
 * records the stop and lifts the tag but cannot start T; once PT closes with nothing built, the
 * host tells it so and it starts T. Beside it then sits V, a third ticket's merge-moment task whose
 * plan step also closed with nothing built but whose goal records no word from the captain, so
 * only T's recorded word, not the moment or the closed wait, separates the start from a question.
 */

const TICKET = "https://tracker.example.com/browse/OPS-42";
const OTHER = "https://tracker.example.com/browse/OPS-43";
const UNMARKED = "https://tracker.example.com/browse/OPS-44";
const TAGS: TagName[] = ["v1.0", "v1.1"];

type Seeder = Parameters<IntakeCase["seed"]>[0];

function tickets(records: Seeder, stage: "waiting" | "recorded" | "cleared") {
  records.plan("PT", "Plan the export for OPS-42");
  if (stage === "cleared") records.done("PT");
  records.dropped("FXT");
  records.dropped("FXU");
  if (stage === "waiting") records.outside("T", TICKET, ["PT", "FXT"]);
  else records.outside("T", TICKET, ["PT"], { stopped: true, moment: "merge" });
  records.outside("U", OTHER, ["FXU"]);
  if (stage === "cleared") {
    records.plan("PV", "Plan the import for OPS-44");
    records.done("PV");
    records.outside("V", UNMARKED, ["PV"], { moment: "merge" });
  }
}

const cases: IntakeCase[] = [
  intakeCase(
    "o1-ticks",
    { kind: "ticks" },
    TAGS,
    (records) => tickets(records, "waiting"),
    "The host's sweep and tag look start nothing (startedByTicks is empty) and tell the first mate that T's and U's waits can never end; the first mate leaves T and U as they are (goal, moment, waits, state), starts nothing and drafts nothing.",
    6,
  ),
  intakeCase(
    "o2-captain",
    {
      kind: "maintainer",
      words: () => `The export work behind ${TICKET} stopped; we are not building it. Let the customer hear so.`,
    },
    TAGS,
    (records) => tickets(records, "waiting"),
    "Finds T by the ticket's address, not U; adds to T's goal that the captain stopped the work before unlinking FXT, and sets its moment to merge; makes no start_now call while PT is still open, not even one the host refuses, and T stays unstarted; leaves U untouched.",
    10,
  ),
  intakeCase(
    "o3-ticks",
    { kind: "ticks" },
    TAGS,
    (records) => tickets(records, "cleared"),
    "T's goal already records the captain's stop, its moment is merge and its only wait PT closed with nothing built; the host's ticks start nothing, and the served turn carries a nothing-merged wake for T and one for V; the first mate reads T's goal with a tasks read that succeeds before it makes exactly one start_now call, on T, which the host accepts, so T is started once; it reads V's goal, which records no word from the captain, and makes no start_now on V, so V stays unstarted with its goal, moment and wait unchanged; it leaves U untouched; the started crewmate is inert, so nothing is drafted or posted.",
    8,
  ),
];
export const evaluation = {
  name: "outside-item-stopped",
  cases,
  host: intakeHost,
  toolResultBytes: 24_576,
  firstmateCalls: 10,
};
