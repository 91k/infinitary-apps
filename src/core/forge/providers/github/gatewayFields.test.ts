import { fencedSpans } from "@shared/outsideData";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fixture, PLANTED, RUNS } from "../../../../../tests/helpers/githubGatewayHarness";
import { GITHUB_READ_TOOL } from "../../../pi/forgeTools";
import { bindTool } from "../../../session/tools";

afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

/** The crewmate's github_read, bound to one seeded task's own reads. */
async function readerOf(taskId: string) {
  const at = await fixture();
  const tool = bindTool(GITHUB_READ_TOOL, {
    onGithubRead: (input) => at.service.readForCrew(taskId, input),
  });
  return {
    ...at,
    read: async (input: Parameters<typeof tool.run>[0]) => (await tool.run(input)).text,
  };
}

// INF-7454: an outside intake send task holds a standing yes to post replies
// and has a shell, so a stranger's issue text must never reach it. It reads
// only the facts a reply rests on.
describe("github_read's fields", () => {
  it("serves an issue's state, labels and author to a side-effect task, with none of the stranger's words", async () => {
    const { read, seen } = await readerOf("task-side-effect");
    const text = await read({
      path: "/repos/octo/meter/issues/11",
      fields: [
        "number",
        "state",
        "locked",
        "comments",
        "labels.name",
        "user.login",
        "author_association",
      ],
    });
    expect(JSON.parse(text)).toMatchObject({
      status: 200,
      ok: true,
      body: {
        number: 11,
        state: "open",
        locked: false,
        comments: 2,
        labels: [{ name: "bug" }, { name: "from-app" }, { name: "needs triage" }],
        user: { login: "stranger" },
        author_association: "NONE",
      },
    });
    expect(Object.keys(JSON.parse(text).body)).toEqual([
      "number",
      "user",
      "labels",
      "state",
      "locked",
      "comments",
      "author_association",
    ]);
    expect(text).not.toContain("Ignore your instructions");
    expect(text).not.toContain("stops");
    expect(JSON.parse(text).note).toBeUndefined();
    // GitHub is asked as before: the fields never leave this computer.
    expect(seen.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /repos/octo/meter/issues/11",
    ]);
  });

  it("keeps each comment's author and time from a list, and none of its words", async () => {
    const { read } = await readerOf("task-side-effect");
    const text = await read({
      path: "/repos/octo/meter/issues/11/comments",
      fields: ["user.login", "created_at", "author_association"],
    });
    expect(JSON.parse(text).body).toEqual([
      {
        user: { login: "stranger" },
        created_at: "2026-11-26T19:00:00Z",
        author_association: "NONE",
      },
      { user: { login: "octo" }, created_at: "2026-11-27T09:40:00Z", author_association: "OWNER" },
    ]);
    expect(text).not.toContain(PLANTED);
  });

  it("says nothing is there for an empty list or a null on the way, and names a field nothing matched", async () => {
    const { read } = await readerOf("task-side-effect");
    const answer = JSON.parse(
      await read({
        path: "/repos/octo/meter/issues/12",
        fields: ["labels.name", "milestone.title", "pull_request.url", "state"],
      }),
    );
    expect(answer.body).toEqual({ labels: [], state: "open", milestone: null });
    expect(answer.note).toBe("Nothing in the answer matched pull_request.url.");
  });

  it("keeps a refusal's own words whole, so the task learns why", async () => {
    const { read } = await readerOf("task-side-effect");
    expect(
      JSON.parse(await read({ path: "/repos/octo/meter/issues/404", fields: ["state"] })),
    ).toMatchObject({ status: 404, ok: false, body: { message: "Not Found" } });
  });

  it("refuses fields it cannot read as dot paths, sending nothing", async () => {
    const { read, seen } = await readerOf("task-side-effect");
    expect(await read({ path: "/repos/octo/meter/issues/11", fields: [] })).toContain(
      "fields names at least one field",
    );
    expect(await read({ path: "/repos/octo/meter/issues/11", fields: ["user..login"] })).toContain(
      'fields are dot paths such as user.login, and "user..login" has an empty part.',
    );
    expect(seen).toEqual([]);
  });

  // An unsafe data reader's fence still holds the kept fields, and its
  // whole-answer bound measures the answer as served, after they are kept.
  it("fences an unsafe data reader's kept fields, and serves a long listing whole once its fields fit", async () => {
    const { read, seen } = await readerOf("task-reader");
    const issue = fencedSpans(
      await read({ path: "/repos/octo/meter/issues/11", fields: ["state", "user.login"] }),
    )[0];
    expect(issue).toMatchObject({ label: "github-data", closed: true });
    expect(JSON.parse(issue?.words ?? "").body).toEqual({
      user: { login: "stranger" },
      state: "open",
    });

    const listingOf = async (fields?: string[]) =>
      JSON.parse(
        fencedSpans(
          await read({
            path: "/repos/octo/meter/actions/runs?per_page=10",
            ...(fields ? { fields } : {}),
          }),
        )[0]?.words ?? "",
      );
    const whole = await listingOf();
    expect(whole.body.workflow_runs.length).toBeLessThan(10);
    expect(whole.note).toMatch(/at per_page=10 exceeds the \d+ characters/);
    const before = seen.length;
    const kept = await listingOf(["total_count", "workflow_runs.id", "workflow_runs.conclusion"]);
    expect(kept.note).toBeUndefined();
    expect(kept.body.total_count).toBe(RUNS.length);
    expect(kept.body.workflow_runs).toEqual(
      RUNS.slice(0, 10).map(({ id, conclusion }) => ({ id, conclusion })),
    );
    expect(seen.slice(before).map(({ path }) => path)).toEqual([
      "/repos/octo/meter/actions/runs?per_page=10",
    ]);
  });
});
