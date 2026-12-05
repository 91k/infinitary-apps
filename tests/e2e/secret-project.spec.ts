import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { secretName } from "../../src/shared/secretNames";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { seedProject } from "./projectSeed";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

// Intent: INF-7339's approved plan, piece 5: Always allow on a run inside a
// task's working copy follows the project, so a later task of the same
// project runs the unchanged script and arguments with no card, while an
// edited script, other arguments or another project each raise a card.
// Data: two seeded projects and three tasks, each with a working copy in the
// app's own working copies folder holding the same real `/bin/sh` script and
// an invented key; the app, renderer, card, protected owner and sealed files
// are real over `launchSecrets`' disposable custody and confirmation stand-in.
// Completion: each run's state as Secrets reports it, the confirmations
// counted, and the lines the script wrote in each copy.

const ENTRY = { ref: "website-deploy", label: "Website deployment", environment: "Staging" };
/** The project's deploy script: the same bytes in every task's copy, writing where it runs. */
const DEPLOY = 'test -n "$DEPLOY_TOKEN" && echo "$*" >> "$PWD/ran"\n';
// A run names the real file behind its program: on Debian and Ubuntu /bin/sh is dash.
const SH = basename(realpathSync("/bin/sh"));
const TITLE = SECRET_APPROVAL_CARD_WORDS.titleProgram([secretName([ENTRY], ENTRY.ref)], SH);

test("Always allow in one task lets a later task of the same project run the same script with no card", async () => {
  const userDataDir = scratchDir("infinitary-secret-project-");
  const worktrees = join(userDataDir, "worktrees");
  const db = openDatabase(userDataDir);
  const now = Date.now();
  for (const [id, name, key] of [
    ["repo-website", "Website", "WEB"],
    ["repo-docs", "Docs", "DOC"],
  ] as const) {
    const path = join(userDataDir, id);
    execFileSync("git", ["init", "--initial-branch=main", path], { stdio: "pipe" });
    seedProject(db, { id, path, name, setupKind: "adopt", addedAt: now, key });
  }
  const tasks = new TaskService({ db, strict: true, now: () => now });
  const copies: Record<string, string> = {};
  for (const [id, repoId, title] of [
    ["deploy-monday", "repo-website", "Deploy Monday's fixes"],
    ["deploy-tuesday", "repo-website", "Deploy Tuesday's fixes"],
    ["docs-deploy", "repo-docs", "Deploy the docs"],
  ] as const) {
    const worktreeDir = join(worktrees, id);
    mkdirSync(worktreeDir, { recursive: true });
    writeFileSync(join(worktreeDir, "deploy.sh"), DEPLOY);
    seedTask(tasks, { id, repoId, title, status: "completed", worktreeDir });
    copies[id] = realpathSync(worktreeDir);
  }
  db.close();

  const { app, page, close } = await launchSecrets({ userDataDir });
  const run = (task: string, id: string, args: string[]) =>
    app.evaluate(
      async (_electron, use) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets
          .commandFor({ task: use.task })
          .inject(use.input),
      {
        task,
        input: {
          id,
          reason: "Deploy the website to staging",
          env: { DEPLOY_TOKEN: ENTRY.ref },
          argv: ["/bin/sh", join(copies[task] ?? "", "deploy.sh"), ...args],
          cwd: copies[task] ?? "",
        },
      },
    );
  const state = (request: string) =>
    app.evaluate(async (_electron, request) => {
      const f = (globalThis as SecretsJourneyGlobal).secretsJourney;
      const view = await f.core.services.secrets.view();
      return {
        state:
          view.uses.find((use) => use.request === request)?.state ??
          view.history.find((item) => item.request === request)?.state,
        confirmations: f.confirmations,
      };
    }, request);
  const saved = () =>
    app.evaluate(
      async () =>
        (await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.view())
          .rules.length,
    );
  const ran = (task: string) => {
    try {
      return readFileSync(join(copies[task] ?? "", "ran"), "utf8");
    } catch {
      return "";
    }
  };
  try {
    await app.evaluate(async (_electron, entry) => {
      await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
        ...entry,
        value: "invented-website-deploy-token",
        expectedVersion: 0,
        expectedRevision: null,
      });
    }, ENTRY);

    const first = await run("deploy-monday", "deploy-1", ["--staging"]);
    expect(first.state).toBe("waiting");
    await expect(cardBody(shownCard(page, TITLE), TITLE).locator("body")).toBeVisible();
    await runFromSearch(app, page, "focus.card-actions");
    await pressKey(
      shownCard(page, TITLE).getByRole("button", { name: SECRETS_WORDS.always, exact: true }),
      "Enter",
    );
    await expect.poll(() => state(first.request)).toEqual({ state: "completed", confirmations: 1 });
    await expect.poll(saved).toBe(1);

    // Tuesday's task is another copy of the same project: the same run needs no card.
    const later = await run("deploy-tuesday", "deploy-2", ["--staging"]);
    await expect.poll(() => state(later.request)).toEqual({ state: "completed", confirmations: 1 });
    await expect(shownCard(page, TITLE)).toHaveCount(0);
    expect(ran("deploy-tuesday")).toBe("--staging\n");

    // Other arguments, another project and an edited script are other runs.
    expect((await run("deploy-tuesday", "deploy-3", ["--production"])).state).toBe("waiting");
    expect((await run("docs-deploy", "deploy-4", ["--staging"])).state).toBe("waiting");
    writeFileSync(join(copies["deploy-tuesday"] ?? "", "deploy.sh"), `${DEPLOY}echo edited\n`);
    expect((await run("deploy-tuesday", "deploy-5", ["--staging"])).state).toBe("waiting");
    expect(ran("docs-deploy")).toBe("");
    expect(ran("deploy-tuesday")).toBe("--staging\n");
    expect(await saved()).toBe(1);
  } finally {
    await close();
  }
});
