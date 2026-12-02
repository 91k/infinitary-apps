import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { renderWake } from "../../src/core/orchestrator/wakes";
import { STOP_ENDED_APPROVAL } from "../../src/core/pi/crewTools";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { scratchDir } from "../helpers/scratchDirs";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { providerMessages } from "./providerRequest";
import { readSavedData } from "./savedData";
import {
  ownBatch,
  ownBatchGoal,
  ownBatchPrompt,
  ownBatchTask,
  ownBatchTitle,
} from "./scenarios/ownBatch";
import { ownBatchStop, ownBatchStopPrompt } from "./scenarios/ownBatchStop";
import { completionAction, showCard } from "./stack";
import { pressKey } from "./windowKeys";

const PASSED = [{ name: "unit-tests", status: "completed", conclusion: "success" }];
const RUNNING = [{ name: "unit-tests", status: "in_progress", conclusion: null }];

/**
 * INF-7706's approved plan, piece B: "When an approval ends while its change
 * is in line, left out or in a batch, the crewmate and the first mate get
 * one typed notice: the change left the line, and a new merge card puts it
 * back", and the first mate's own words stop it telling a crewmate an ended
 * approval carries on. As INF-7453's crewmate was, an approved change waits
 * in its batch while that batch's checks run, and the first mate stops its
 * crewmate.
 *
 * Real git supplies the crewmate's commit and the app's own combine and
 * push; a disposable GitHub serves a project on batched pull requests and
 * the batch pull request's running checks. The first mate's stop and the
 * crewmate's moves are scripted (`scenarios/ownBatchStop.ts`,
 * `scenarios/ownBatch.ts`). Completion signals are the saved approval's
 * end, the project's batch record and the requests the provider received.
 * Requires desktop Electron and local git; no real sign-in or shared pull
 * request.
 */
test("a stop that ends a batched change's approval tells its crewmate and the first mate that it left the line", async () => {
  test.setTimeout(4 * 60_000);
  const userDataDir = scratchDir("infinitary-own-batch-stop-");
  const { repoDir } = seedRepo(userDataDir);
  const github = await startGitHubStub();
  github.headOf((branch) =>
    execFileSync("git", ["-C", repoDir, "rev-parse", `refs/heads/${branch}`], { stdio: "pipe" })
      .toString()
      .trim(),
  );
  github.setChecks(PASSED);
  github.setOpenedChecks(RUNNING);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();

  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [ownBatchStop, ownBatch],
    userDataDir,
    env: { ...github.env, ...SHORT_TICK },
  });
  try {
    const { page } = launched;
    const title = ownBatchTitle("dates");
    const cardTitles = async () =>
      (await page.evaluate(() => window.infinitary.cards.list())).map((card) => card.title);
    const meterlab = async () =>
      (await page.evaluate(() => window.infinitary.repos.list())).find(
        (repo) => repo.id === "repo-meterlab",
      );

    // The crewmate commits its change and puts up its merge card; the captain approves it.
    const input = promptInput(page);
    await input.fill(ownBatchPrompt("meterlab", ["dates"]));
    await input.press("Enter");
    await expect.poll(cardTitles, { timeout: 120_000 }).toContain(title);
    const board = (await page.evaluate(() => window.infinitary.tasks.board())).tasks;
    const taskId = board.find((task) => task.title === ownBatchTask("meterlab", "dates"))?.id;
    if (!taskId) throw new Error("The first mate started the crewmate of the change");
    const saved = () => readSavedData(userDataDir, (savedDb) => new TaskStore(savedDb).get(taskId));
    await showCard(page, title);
    await pressKey(await completionAction(page, title), "Enter");

    // Its batch opens and its checks run: the change waits in that batch.
    await expect.poll(() => github.pulls().length, { timeout: 30_000 }).toBe(1);
    await expect
      .poll(async () => (await meterlab())?.batch?.open?.members.map((member) => member.taskId), {
        timeout: 30_000,
      })
      .toEqual([taskId]);

    // The captain asks the first mate to stop the crewmate, and the stop ends the approval.
    await input.fill(ownBatchStopPrompt(taskId));
    await input.press("Enter");
    await expect
      .poll(() => saved()?.delivery?.mergeAuthorization?.status, { timeout: 30_000 })
      .toBe("revoked");
    const ended = saved()?.delivery?.mergeAuthorization;
    const record = saved();
    if (!ended || !record) throw new Error("The task keeps its ended approval");

    // The change left its batch and the line, and nothing merged.
    await expect
      .poll(
        async () => {
          const batch = (await meterlab())?.batch;
          return [...(batch?.line ?? []), ...(batch?.open?.members ?? [])].map(
            (change) => change.taskId,
          );
        },
        { timeout: 30_000 },
      )
      .toEqual([]);
    expect(github.merges()).toEqual([]);

    // Each hears it, as the product words it, read from the requests the provider received.
    const facts = {
      kind: "approval-left-line" as const,
      task: { id: taskId, key: record.key, title: record.title },
      head: ended.approvedHead,
      place: "batch" as const,
      why: ended.reason ?? "",
      ended: `${ended.id}:${ended.generation}`,
    };
    const crewmateWords = renderWake({ facts: { ...facts, lane: "crewmate" } });
    const firstmateWords = renderWake({ facts: { ...facts, lane: "firstmate" } });
    const bodies = () => launched.mockProvider?.requestBodies() ?? [];
    const heard = (words: string, of: (body: string) => boolean) =>
      bodies()
        .filter(of)
        .flatMap((body) => providerMessages(body))
        .some((message) => message.text.includes(words));
    // The crewmate's requests open with its brief, which names the task's goal on its own line.
    const goal = `Goal: ${ownBatchGoal("dates")}`;
    const crewmate = (body: string) =>
      providerMessages(body)[0]?.text.split("\n").includes(goal) ?? false;
    const firstmate = (body: string) => !crewmate(body);
    await expect.poll(() => heard(crewmateWords, crewmate), { timeout: 60_000 }).toBe(true);
    await expect.poll(() => heard(firstmateWords, firstmate), { timeout: 60_000 }).toBe(true);
    // The first mate's own stop answers that it ended the approval.
    expect(heard(STOP_ENDED_APPROVAL, firstmate)).toBe(true);
    for (const [name, words] of [
      ["crewmate's approval-left-line message", crewmateWords],
      ["first mate's approval-left-line message", firstmateWords],
    ] as const)
      await test.info().attach(name, { body: words, contentType: "text/plain" });
  } finally {
    await launched.close();
    await github.close();
  }
});
