import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { describe, expect, it } from "vitest";
import { stub } from "../../../../../tests/helpers/githubForgeStub";

describe("GitHub pull request check ownership (issue #89)", () => {
  it.each([true, false])(
    "keeps shared-head runs on their own PR (GitHub includes PR links: %s)",
    async (withLinks) => {
      const change = {
        number: 1906,
        url: null,
        branch: "renovate/major-i18n",
        headSha: "feedbeef",
      };
      const original = {
        id: 44058666404,
        name: "CI",
        head_branch: change.branch,
        head_repository: { full_name: "octo/meter" },
        event: "pull_request",
        run_number: 819,
        workflow_id: 386227718,
        check_suite_id: 107973566509,
        status: "completed",
        pull_requests: withLinks ? [{ number: 1906 }] : [],
      };
      const duplicate = {
        ...original,
        id: 44062516965,
        head_branch: "fm/task-alias",
        run_number: 820,
        check_suite_id: 107973566510,
        pull_requests: withLinks ? [{ number: 1948 }] : [],
      };
      const job = (suite: number, conclusion: string) => ({
        name: "Browser invariants",
        status: "completed",
        conclusion,
        check_suite: { id: suite },
      });
      let foreign = duplicate;
      const request = {
        number: change.number,
        head: { sha: change.headSha, ref: change.branch, repo: { full_name: "octo/meter" } },
      };
      let requests = [request];
      const { forge } = await stub({
        "GET /repos/octo/meter/pulls": () => ({ json: requests }),
        "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
          json: {
            check_runs: [
              job(original.check_suite_id, "success"),
              job(duplicate.check_suite_id, "failure"),
            ],
          },
        }),
        "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
        "GET /repos/octo/meter/actions/runs": () => ({
          json: { total_count: 2, workflow_runs: [foreign, original] },
        }),
      });
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        checks: read.items.map(({ state, run }) => [state, run]),
      }).toEqual({ complete: true, checks: [["success", 44058666404]] });
      if (withLinks) {
        // Once the duplicate closes, GitHub can link its run only to the surviving request.
        foreign = { ...duplicate, pull_requests: original.pull_requests };
        expect((await forge.checks(change)).items.map((job) => [job.state, job.run])).toEqual([
          ["success", original.id],
        ]);
      }
      // The same source branch in a different fork can also share this head.
      foreign = {
        ...duplicate,
        head_branch: change.branch,
        head_repository: { full_name: "someone/meter" },
        pull_requests: original.pull_requests,
        status: "queued",
      };
      const withForeignQueued = await forge.checks(change);
      expect(withForeignQueued.items.map((job) => job.run)).toEqual([original.id]);
      if (!withLinks) {
        requests = [...requests, { ...request, number: 1948 }];
        // The crew reads this reason, so it stays English whatever the app speaks (docs/i18n.md).
        setCurrentLanguage("de");
        try {
          expect(await forge.checks(change)).toMatchObject({
            complete: false,
            items: [],
            problem: "GitHub did not identify the pull request for some workflow runs.",
          });
        } finally {
          setCurrentLanguage(SOURCE_LANGUAGE);
        }
      }
    },
  );

  it.each([false, true])(
    "disambiguates shared-head PR links unless they name the same source (same source: %s)",
    async (sameSource) => {
      const change = { number: 1906, url: null, branch: "work/selected", headSha: "feedbeef" };
      const shared = [
        { number: 1906, head: { ref: change.branch, repo: { id: 17 } } },
        {
          number: 1948,
          head: { ref: sameSource ? change.branch : "work/alias", repo: { id: 17 } },
        },
      ];
      const first = {
        id: 1,
        check_suite_id: 11,
        workflow_id: 6,
        event: "pull_request",
        run_number: 1,
        status: "completed",
        head_branch: change.branch,
        head_repository: { id: 17, full_name: "octo/meter" },
        pull_requests: shared,
      };
      const second = {
        ...first,
        id: 2,
        check_suite_id: 12,
        run_number: 2,
        head_branch: shared[1]?.head.ref,
      };
      const job = (suite: number, conclusion: string) => ({
        name: "Build",
        status: "completed",
        conclusion,
        check_suite: { id: suite },
      });
      const { forge } = await stub({
        "GET /repos/octo/meter/commits/feedbeef/check-runs": () => ({
          json: { check_runs: [job(11, "success"), job(12, "failure")] },
        }),
        "GET /repos/octo/meter/commits/feedbeef/status": () => ({ json: { statuses: [] } }),
        "GET /repos/octo/meter/actions/runs": () => ({
          json: { total_count: 2, workflow_runs: [second, first] },
        }),
      });
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        jobs: read.items.map(({ state, run }) => [state, run]),
      }).toEqual(
        sameSource ? { complete: false, jobs: [] } : { complete: true, jobs: [["success", 1]] },
      );
    },
  );

  describe("an outside pull request's checks whose runs GitHub's list of runs leaves out", () => {
    // GitHub's own readings of a fork's three `pull_request_target` checks at one version, owners
    // renamed. Its list of that version's runs first answered none, later only the first run.
    const fork = { id: 1480988597, full_name: "contributor/meter" };
    const change = {
      number: 333,
      url: null,
      branch: "inf/docs-site-russian-f544",
      headSha: "c5d6082261f48647dd57c1f366355726c2e41068",
      headRepo: fork.full_name,
    };
    const run = (id: number, name: string, workflow: number, number: number, suite: number) => ({
      id,
      name,
      path: `.github/workflows/${name}.yml`,
      head_branch: change.branch,
      head_sha: change.headSha,
      event: "pull_request_target",
      status: "completed",
      conclusion: "success",
      workflow_id: workflow,
      run_number: number,
      run_attempt: 1,
      check_suite_id: suite,
      run_started_at: "2026-12-02T18:09:50Z",
      head_repository: fork,
      pull_requests: [],
    });
    const agreement = run(46936051978, "contributor-agreement", 426392450, 618, 126932887703);
    const careful = run(46936052128, "careful-review-check", 428245189, 313, 126932888166);
    const flag = run(46936051778, "check-file-flag", 426683445, 241, 126932886843);
    const job = (id: number, name: string, from: { id: number; check_suite_id: number }) => ({
      id,
      name,
      status: "completed",
      conclusion: "success",
      check_suite: { id: from.check_suite_id },
      app: { slug: "github-actions" },
      pull_requests: [],
      details_url: `https://github.com/octo/meter/actions/runs/${from.id}/job/${id}`,
    });
    const routes = (listed: unknown[], byId: unknown[]) => ({
      [`GET /repos/octo/meter/commits/${change.headSha}/check-runs`]: () => ({
        json: {
          total_count: 3,
          check_runs: [
            job(143657946868, "Pull request · Contributor agreement", agreement),
            job(143657945879, "Pull request · Careful review check", careful),
            job(143657943687, "Pull request · Check-file flag", flag),
          ],
        },
      }),
      [`GET /repos/octo/meter/commits/${change.headSha}/status`]: () => ({
        json: { statuses: [] },
      }),
      "GET /repos/octo/meter/actions/runs": () => ({
        json: { total_count: listed.length, workflow_runs: listed },
      }),
      "GET /repos/octo/meter/pulls": () => ({
        json: [{ number: 333, head: { sha: change.headSha, ref: change.branch, repo: fork } }],
      }),
      ...Object.fromEntries(
        byId.map((read) => [
          `GET /repos/octo/meter/actions/runs/${(read as { id: number }).id}`,
          () => ({ json: read }),
        ]),
      ),
    });

    it.each([
      ["none", []],
      ["only the first", [agreement]],
    ])("reads every check whole when the list names %s of its runs", async (_, listed) => {
      const { forge } = await stub(routes(listed, [agreement, careful, flag]));
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        problem: read.problem,
        checks: read.items.map(({ name, state, run }) => [name, state, run]),
      }).toEqual({
        complete: true,
        problem: undefined,
        checks: [
          ["Pull request · Contributor agreement", "success", 46936051978],
          ["Pull request · Careful review check", "success", 46936052128],
          ["Pull request · Check-file flag", "success", 46936051778],
        ],
      });
    });

    it("leaves out a run read by its id that another fork's same-named branch started", async () => {
      const elsewhere = { ...flag, head_repository: { id: 17, full_name: "someone/meter" } };
      const { forge } = await stub(routes([agreement], [careful, elsewhere]));
      const read = await forge.checks(change);
      expect({
        complete: read.complete,
        runs: read.items.map(({ run }) => run),
      }).toEqual({ complete: true, runs: [46936051978, 46936052128] });
    });
  });
});
