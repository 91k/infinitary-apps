import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { projectAccounts, projectSideAnywhere } from "./projectSide";

/**
 * A task starting on a computer that runs work reads its project's plan side
 * twice, once to route and once to bind, each after a task write. An
 * alpha's freeze record showed that read listing every task of a long
 * record and holding the main thread 0.5 to 1.4 s each time; it reads only
 * the starting task's project's runs.
 */

function record() {
  const db = freshDatabase();
  let clock = 1_000;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  const site = tasks.projects.ensureForRepo({ id: "repo-site", name: "site" }).id;
  const docs = tasks.projects.ensureForRepo({ id: "repo-docs", name: "docs" }).id;
  const at = (time: number) => {
    clock = time;
  };
  // The site's older task ran on the personal plan, its newer one on the
  // work seat; the docs project's newest task ran on the personal plan.
  at(2_000);
  seedTask(tasks, {
    id: "site-older",
    title: "Older site work",
    repoId: "repo-site",
    accountId: "acct_max",
    status: "running",
  });
  at(3_000);
  seedTask(tasks, {
    id: "site-newer",
    title: "Newer site work",
    repoId: "repo-site",
    accountId: "acct_seat",
    status: "running",
  });
  at(4_000);
  seedTask(tasks, {
    id: "docs-work",
    title: "Docs work",
    repoId: "repo-docs",
    accountId: "acct_max",
    status: "running",
  });
  seedTask(tasks, {
    id: "site-filed",
    title: "Filed site work",
    repoId: "repo-site",
    status: "queued",
  });
  at(5_000);
  seedTask(tasks, {
    id: "site-new",
    title: "New site work",
    repoId: "repo-site",
    status: "queued",
  });
  return { db, tasks, site, docs };
}

const SIDES: Record<string, "work" | "personal"> = { acct_seat: "work", acct_max: "personal" };

describe("a project's plan side", () => {
  it("is read from its own project's runs alone, newest first, without listing every task", () => {
    const { db, tasks } = record();
    try {
      const list = vi.spyOn(tasks, "list");
      const side = projectSideAnywhere(tasks, (task) =>
        task.accountId ? SIDES[task.accountId] : undefined,
      );
      // The task write before each read, as a start makes, drops what was kept.
      tasks.refreshPresentation(["site-new"]);
      expect(side("site-new")).toBe("work");
      tasks.refreshPresentation(["site-new"]);
      expect(side("site-new")).toBe("work");
      expect(side("docs-work")).toBeUndefined();
      expect(list).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });

  it("names the project's newest account whose side is known, as routing reads it", () => {
    const { db, tasks } = record();
    try {
      const list = vi.spyOn(tasks, "list");
      const pool = {
        list: () => [{ id: "acct_seat" }, { id: "acct_max" }] as never,
        planSideSync: (accountId: string) => SIDES[accountId],
      };
      const account = projectAccounts(tasks, pool);
      expect(account("site-new", "anthropic-claude")).toBe("acct_seat");
      expect(account("site-newer", "anthropic-claude")).toBe("acct_max");
      expect(list).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });

  it("reads a project's tasks that ran on an account or a computer, oldest first, with the fields a side needs", () => {
    const { db, tasks, site } = record();
    try {
      tasks.placement.setDevice("site-filed", "mac-mini");
      expect(tasks.ranInProject(site)).toEqual([
        {
          id: "site-older",
          projectId: site,
          accountId: "acct_max",
          deviceId: null,
          createdAt: 2_000,
          startedAt: 2_000,
        },
        {
          id: "site-newer",
          projectId: site,
          accountId: "acct_seat",
          deviceId: null,
          createdAt: 3_000,
          startedAt: 3_000,
        },
        {
          id: "site-filed",
          projectId: site,
          accountId: null,
          deviceId: "mac-mini",
          createdAt: 4_000,
          startedAt: null,
        },
      ]);
    } finally {
      db.close();
    }
  });
});
