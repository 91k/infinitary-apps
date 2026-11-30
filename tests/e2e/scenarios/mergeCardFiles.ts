import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { mockStory } from "./changeStory";
import { mergeShellCall, mergeShellTurn } from "./mergeShell";

/**
 * INF-7850: a merge card offers the change's own files. A scripted
 * crewmate on a local project commits a meter guide, keeps a chart it
 * rendered from that first version, edits the guide in a second commit and
 * renders a second chart from it. Its story names the guide by its project
 * path and both charts with the version each was made from, and its merge
 * card shows the three as Save rows. It is a hermetic replay of the host's
 * part, not a claim that a live model names the right files.
 */
export const MERGE_CARD_FILES_MARKER = "offer the meter guide on its merge card";
export const MERGE_CARD_FILES_TITLE = "docs: the meter guide says when it reads";

/** The guide as each commit holds it; the merge card offers the second. */
export const METER_GUIDE = {
  first: "The meter reads once a minute.\n",
  second: "The meter reads once a minute, on the minute.\n",
} as const;

/** The charts the crewmate rendered, outside the working copy, beside it. */
export const METER_CHARTS = {
  earlier: { name: "chart-first.csv", text: "minute,reading\n09:00,412\n" },
  current: { name: "chart.csv", text: "minute,reading\n09:00,412\n09:01,413\n" },
} as const;

const RENDERS = "../meter-renders";

export const mergeCardFiles: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(MERGE_CARD_FILES_MARKER)) return undefined;
    const { results, pending } = mergeShellTurn(body, MERGE_CARD_FILES_MARKER);
    if (pending) return { text: "" };
    // The reading lists the first commit, the base, then the head: the story takes the last two.
    const reading = results[0];
    const versions = reading?.match(/\b[0-9a-f]{40}\b/g) ?? [];
    const steps: ScriptedCall[] = [
      mergeShellCall(
        body,
        [
          `mkdir -p docs ${RENDERS}`,
          `printf '${METER_GUIDE.first.replace("\n", "\\n")}' > docs/meter-guide.md`,
          "git add docs/meter-guide.md",
          "git commit -q -m 'docs: add the meter guide'",
          `printf '${METER_CHARTS.earlier.text.replaceAll("\n", "\\n")}' > ${RENDERS}/${METER_CHARTS.earlier.name}`,
          `printf '${METER_GUIDE.second.replace("\n", "\\n")}' > docs/meter-guide.md`,
          `git commit -q -am '${MERGE_CARD_FILES_TITLE}'`,
          `printf '${METER_CHARTS.current.text.replaceAll("\n", "\\n")}' > ${RENDERS}/${METER_CHARTS.current.name}`,
          "git rev-parse HEAD~1 main HEAD",
        ].join(" && "),
      ),
      {
        name: "show_merge_card",
        args: {
          id: "merge-meter-guide",
          story: {
            ...mockStory(MERGE_CARD_FILES_TITLE, reading),
            files: [
              { path: "docs/meter-guide.md" },
              { path: `${RENDERS}/${METER_CHARTS.current.name}`, madeFrom: versions.at(-1) },
              { path: `${RENDERS}/${METER_CHARTS.earlier.name}`, madeFrom: versions.at(0) },
            ],
          },
        },
      },
      { name: "report", args: { text: "The meter guide's merge card is up with its files." } },
    ];
    const next = steps[results.length];
    return next ? { calls: [next] } : { text: "Waiting for the captain." };
  };
