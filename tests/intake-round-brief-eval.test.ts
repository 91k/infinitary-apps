import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { evaluation } from "../scripts/evals/intakeRoundBrief";
import { scratchDir } from "./helpers/scratchDirs";
import { readTaskQueryText } from "./helpers/taskQueryText";

// Real git for the disposable project's history (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

const SEARCH = "When the work ends";

/**
 * INF-9156: a round treated issues already under way as new because the first mate's task search
 * came back cut short and it read no further page. docs/outside-intake.md now has the first mate
 * page through every waiting task and end the round brief's list with a count line. These checks
 * prepare the account evaluation with no model: its records' one search stops short, and the production
 * tasks tool's pages reach every waiting task the count line counts. They are no evidence that a
 * live first mate follows the page.
 */
describe("intake round brief evaluation preparation", () => {
  const wake = evaluation.cases[0];
  if (!wake) throw new Error("intakeRoundBrief.ts has no case");

  it("serves the rule's wake over records whose one search stops short and whose pages reach every waiting task", async () => {
    const host = await evaluation.host(
      wake,
      join(scratchDir("intake-round-brief-"), wake.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(host.prompt).toContain("Outside intake round.");
      const read = host.spec.tools.find(({ name }) => name === "tasks");
      if (!read) throw new Error("the first mate has no tasks tool");
      const run = async (args: Record<string, unknown>) => {
        const out = (await read.run(args)) as unknown;
        return typeof out === "string" ? out : ((out as { text: string }).text ?? "");
      };

      const nextOf = (page: string) =>
        page.match(/More: read with next "([^"]*)" for the next page\.$/)?.[1];
      // Compact list rows (INF-9156) keep a search under the 8 KB, so one search of every waiting
      // task stops short of them only by filling the default page of 30 rows.
      const first = await run({ text: SEARCH });
      expect(nextOf(first)).toBeDefined();

      const seen = new Map<string, string>();
      let next: string | undefined;
      let pages = 0;
      do {
        const page = await run({ text: SEARCH, ...(next ? { next } : {}) });
        expect(Buffer.byteLength(page)).toBeLessThanOrEqual(evaluation.toolResultBytes);
        for (const row of readTaskQueryText(page)) seen.set(row.key, row.status);
        next = nextOf(page);
        pages++;
      } while (next && pages < 10);

      const waiting = [...seen].filter(([key]) =>
        host.tasks.list().some((task) => task.key === key && task.shape?.side_effect),
      );
      const open = waiting.filter(([, status]) => status !== "dropped" && status !== "done");
      // Six open and 26 closed waiting tasks, as the module seeds them: "6 open and 26 closed".
      expect([open.length, waiting.length - open.length]).toEqual([6, 26]);
    } finally {
      await host.close();
    }
  });
});
