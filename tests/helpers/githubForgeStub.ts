import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ForgeLocation } from "@core/forge";
import { GitHubForge } from "@core/forge/providers/github/githubForge";
import { afterEach } from "vitest";
import { BUNDLED_NAMING } from "./namingRunbook";

/**
 * GitHub's API as a local server a test scripts by route, for the REST forge
 * (`GitHubForge`): real HTTP and real headers, with every request kept as
 * the server saw it. One server per test, closed when the test ends.
 */

export type Seen = {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: unknown;
};
export type Route = (seen: Seen) => {
  status?: number;
  json?: unknown;
  headers?: Record<string, string>;
};

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/**
 * A forge of `octo/meter` asking the server that answers `routes`, keyed
 * `METHOD /path`; a route it lacks answers 404 as GitHub does. `sleeps`
 * records the waits between reads of a background merge's result instead of
 * sleeping them.
 */
export async function stub(
  routes: Record<string, Route>,
  sleeps?: number[],
  project?: Pick<ForgeLocation, "owner" | "name" | "source">,
) {
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const entry: Seen = {
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: raw ? JSON.parse(raw) : undefined,
      };
      seen.push(entry);
      const path = entry.url.split("?")[0];
      const route = routes[`${entry.method} ${path}`];
      const answer = route ? route(entry) : { status: 404, json: { message: "Not Found" } };
      res.writeHead(answer.status ?? 200, {
        "content-type": "application/json",
        ...(answer.headers ?? {}),
      });
      res.end(answer.json === undefined ? "" : JSON.stringify(answer.json));
    });
  });
  const listening = server;
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", () => resolve()));
  const { port } = listening.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const forge = new GitHubForge(
    {
      kind: "github",
      host: "github.com",
      dir: "/r",
      ...(project ?? { owner: "octo", name: "meter" }),
    },
    {
      token: async () => "gho_test",
      apiBaseUrl: base,
      namingRule: () => BUNDLED_NAMING,
      // The waits between reads of a background merge's result are recorded, not slept.
      ...(sleeps ? { sleep: async (ms: number) => void sleeps.push(ms) } : {}),
    },
  );
  return { seen, forge, base };
}

export const githubCheckRun = (name: string, conclusion: string, app: string, id: number) => ({
  id,
  name,
  status: "completed",
  conclusion,
  started_at: "2026-11-15T20:00:00Z",
  completed_at: "2026-11-15T20:10:00Z",
  app: { slug: app },
  check_suite: { id: 900 + id },
});

export const passingPrWorkflows = (count: number, number: number) => ({
  total_count: count,
  workflow_runs: Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    workflow_id: index + 1,
    check_suite_id: 901 + index,
    event: "pull_request",
    run_number: 1,
    status: "completed",
    pull_requests: [{ number }],
  })),
});

/**
 * GitHub's own readings of an outside pull request's three `pull_request_target` checks at one
 * version, owners renamed: the fork's runs and their checks named no pull request, and GitHub's
 * list of that version's runs first answered none of them, later only the first.
 */
export const forkPull = {
  number: 333,
  url: null,
  branch: "inf/docs-site-russian-f544",
  headSha: "c5d6082261f48647dd57c1f366355726c2e41068",
  headRepo: "contributor/meter",
};

const forkRepository = { id: 1480988597, full_name: forkPull.headRepo };

const forkRun = (id: number, name: string, workflow: number, number: number, suite: number) => ({
  id,
  name,
  path: `.github/workflows/${name}.yml`,
  head_branch: forkPull.branch,
  head_sha: forkPull.headSha,
  event: "pull_request_target",
  status: "completed",
  conclusion: "success" as string | null,
  workflow_id: workflow,
  run_number: number,
  run_attempt: 1,
  check_suite_id: suite,
  run_started_at: "2026-12-02T18:09:50Z",
  head_repository: forkRepository,
  pull_requests: [],
});
export type ForkRun = ReturnType<typeof forkRun>;

export const forkRuns = {
  agreement: forkRun(46936051978, "contributor-agreement", 426392450, 618, 126932887703),
  careful: forkRun(46936052128, "careful-review-check", 428245189, 313, 126932888166),
  flag: forkRun(46936051778, "check-file-flag", 426683445, 241, 126932886843),
};

const forkCheck = (id: number, name: string, run: ForkRun, started: string, completed: string) => ({
  id,
  name,
  status: "completed",
  conclusion: "success" as string | null,
  started_at: started,
  completed_at: completed as string | null,
  check_suite: { id: run.check_suite_id },
  app: { slug: "github-actions" },
  pull_requests: [],
  details_url: `https://github.com/octo/meter/actions/runs/${run.id}/job/${id}`,
});
export type ForkCheck = ReturnType<typeof forkCheck>;

/** Each run's one check, in the order GitHub listed them at the version. */
export const forkChecks = {
  agreement: forkCheck(
    143657946868,
    "Pull request · Contributor agreement",
    forkRuns.agreement,
    "2026-12-02T18:09:54Z",
    "2026-12-02T18:10:06Z",
  ),
  careful: forkCheck(
    143657945879,
    "Pull request · Careful review check",
    forkRuns.careful,
    "2026-12-02T18:09:53Z",
    "2026-12-02T18:10:03Z",
  ),
  flag: forkCheck(
    143657943687,
    "Pull request · Check-file flag",
    forkRuns.flag,
    "2026-12-02T18:09:55Z",
    "2026-12-02T18:10:14Z",
  ),
};

/**
 * GitHub's answers at the fork's version for `stub`: the `checks` it holds there, the runs its
 * list names (`listed`) and the runs it answers by id (`byId`); any other run answers 404.
 */
export function forkCheckRoutes(reading: {
  checks: () => ForkCheck[];
  listed: () => ForkRun[];
  byId: () => ForkRun[];
}): Record<string, Route> {
  const runById = (seen: Seen) => {
    const run = reading.byId().find(({ id }) => seen.url.split("?")[0]?.endsWith(`/runs/${id}`));
    return run ? { json: run } : { status: 404, json: { message: "Not Found" } };
  };
  return {
    [`GET /repos/octo/meter/commits/${forkPull.headSha}/check-runs`]: () => ({
      json: { total_count: reading.checks().length, check_runs: reading.checks() },
    }),
    [`GET /repos/octo/meter/commits/${forkPull.headSha}/status`]: () => ({
      json: { statuses: [] },
    }),
    "GET /repos/octo/meter/actions/runs": () => ({
      json: { total_count: reading.listed().length, workflow_runs: reading.listed() },
    }),
    "GET /repos/octo/meter/pulls": () => ({
      json: [
        {
          number: forkPull.number,
          head: { sha: forkPull.headSha, ref: forkPull.branch, repo: forkRepository },
        },
      ],
    }),
    ...Object.fromEntries(
      Object.values(forkRuns).map(({ id }) => [
        `GET /repos/octo/meter/actions/runs/${id}`,
        runById,
      ]),
    ),
  };
}
