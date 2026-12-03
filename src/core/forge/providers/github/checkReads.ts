import { BATCH_BRANCH_PREFIX } from "@shared/batches";
import {
  allowanceResetOf,
  checkTimes,
  type ForgeChange,
  type ForgeCheck,
  type ForgeCheckState,
  ForgeError,
  isSignInForgeFailure,
  isTransientForgeFailure,
} from "../../forge";

type CheckRunJson = {
  id?: number;
  name: string;
  status: string;
  conclusion: string | null;
  check_suite?: { id: number } | null;
  app?: { slug?: string };
  pull_requests?: { number: number }[];
  /** For a GitHub Actions job, the page of its workflow run and job. */
  details_url?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
};

/** A commit status: posted at `created_at`, last changed at `updated_at`. */
type MacRecoveryJob = {
  id: number;
  name: string;
  run_id: number;
  run_attempt: number;
  status: string;
  conclusion: string | null;
  runner_id?: number | null;
  runner_name?: string | null;
  steps?: unknown[];
  labels?: string[];
};

type StatusJson = {
  id?: number;
  context: string;
  state: string;
  description?: string | null;
  target_url?: string | null;
  created_at?: string;
  updated_at?: string;
};

/** The workflow run a check suite belongs to, as far as superseding needs it. */
type SuiteRunJson = {
  id?: number;
  name?: string;
  check_suite_id: number;
  workflow_id: number;
  event: string;
  run_number: number;
  run_attempt?: number;
  conclusion?: string | null;
  path?: string;
  status: string;
  run_started_at?: string | null;
  head_branch?: string | null;
  head_repository?: RunRepository | null;
  pull_requests?: (Pick<BranchRequest, "number"> & Partial<Pick<BranchRequest, "head">>)[];
};

type RunRepository = { id?: number; full_name?: string };

type BranchRequest = {
  number: number;
  head: { ref: string; sha?: string; repo?: RunRepository | null };
};

/** Unlisted runs read at once by their ids. */
const AT_ONCE = 5;

function repositoryMatch(
  run: RunRepository | null | undefined,
  request: RunRepository | null | undefined,
) {
  if (run?.id !== undefined && request?.id !== undefined) return run.id === request.id;
  if (run?.full_name && request?.full_name)
    return run.full_name.toLowerCase() === request.full_name.toLowerCase();
  return undefined;
}

type CheckReads = {
  place: string;
  repoPath: string;
  source: string;
  read: (path: string) => Promise<unknown>;
  pages: <T>(
    path: string,
    itemsOf: (page: unknown) => T[],
  ) => Promise<{ items: T[]; complete: boolean }>;
};

export class GitHubChecks {
  constructor(private readonly options: CheckReads) {}

  async read(change: ForgeChange, movedPast?: string) {
    const head = movedPast ?? change.headSha;
    const sha = encodeURIComponent(head);
    const runs = await this.options.pages<CheckRunJson>(
      `${this.options.repoPath}/commits/${sha}/check-runs`,
      (page) => (page as { check_runs?: CheckRunJson[] }).check_runs ?? [],
    );
    const statuses = await this.options.pages<StatusJson>(
      `${this.options.repoPath}/commits/${sha}/status`,
      (page) => (page as { statuses?: StatusJson[] }).statuses ?? [],
    );
    // Waiting jobs can have no check yet. Read the workflow runs once for
    // both that gap and the checks a later run decides. Preserve a refused side list's
    // reason with the partial facts; existing sign-in/transient boundaries stay intact.
    let workflowRuns: { total_count?: number; workflow_runs?: SuiteRunJson[] } | null = null;
    let unlisted: SuiteRunJson[] = [];
    let problem: string | undefined;
    // i18n-exempt: served to the crew in a check reading, as the reasons below are
    const unattributed = `${this.options.place} did not identify the pull request for some workflow runs.`;
    let scoped: SuiteRunJson[] = [];
    try {
      workflowRuns = (await this.options.read(
        `${this.options.repoPath}/actions/runs?head_sha=${sha}&per_page=100`,
      )) as { total_count?: number; workflow_runs?: SuiteRunJson[] };
      const listed = workflowRuns.workflow_runs ?? [];
      if (change.number !== undefined)
        ({ runs: unlisted, problem } = await this.readUnlistedRuns(runs.items, listed));
      const ownership = await this.scopeWorkflows(change, head, [...listed, ...unlisted]);
      scoped = ownership.runs;
      if (ownership.ambiguous) problem ??= ownership.problem ?? unattributed;
    } catch (caught) {
      problem = this.refusal(caught);
    }
    const listed = workflowRuns?.workflow_runs ?? [];
    const knownSuites = new Set([...listed, ...unlisted].map((run) => run.check_suite_id));
    const scopedSuites = new Set(scoped.map((run) => run.check_suite_id));
    const jobs =
      change.number === undefined
        ? runs.items
        : runs.items.filter((job) => {
            if (job.check_suite && knownSuites.has(job.check_suite.id))
              return scopedSuites.has(job.check_suite.id);
            if (job.pull_requests?.length)
              return job.pull_requests.some((pull) => pull.number === change.number);
            if (job.app?.slug !== "github-actions") return true;
            problem ??= unattributed;
            return false;
          });
    const recovered =
      change.branch.startsWith(BATCH_BRANCH_PREFIX) && change.number !== undefined
        ? await this.readMacRecovery(jobs, scoped)
        : new Map<number, ForgeCheckState>();
    const read: ForgeCheck[] = [
      ...this.withoutSupersededRuns(jobs, scoped, recovered),
      ...statuses.items.map((status) => {
        const state = STATUS_STATES[status.state] ?? ("pending" as const);
        // A status starts when it was first posted; a settled one finished at its last change.
        return {
          name: status.context,
          state,
          ...checkTimes(status.created_at, state === "pending" ? null : status.updated_at),
          ...(status.description ? { detail: status.description } : {}),
          ...(status.target_url ? { link: status.target_url } : {}),
        };
      }),
    ];
    for (const run of scoped) {
      if (run.status !== "completed") {
        read.push({
          name: `${run.name ?? "workflow"} (run ${run.run_number})`,
          state: "pending",
          summary: true,
          run: run.id,
          workflow: run.workflow_id,
          event: run.event,
          ...checkTimes(run.run_started_at, null),
        });
      }
    }
    return {
      items: read,
      ...(problem ? { problem } : {}),
      complete:
        !problem &&
        runs.complete &&
        statuses.complete &&
        workflowRuns !== null &&
        (workflowRuns.total_count ?? listed.length) <= listed.length,
    };
  }

  /**
   * Why a side read was refused, kept with the partial facts. A missing
   * sign-in, a passing network error (F25, with or without cancellations) or
   * a spent allowance is not a lasting refusal, so it still throws.
   */
  private refusal(caught: unknown): string {
    if (
      isSignInForgeFailure(caught) ||
      isTransientForgeFailure(caught) ||
      allowanceResetOf(caught) !== undefined
    )
      throw caught;
    const why = caught instanceof Error ? caught.message : String(caught);
    // i18n-exempt: the forge gateway diagnostic retained verbatim for tool reads
    return caught instanceof ForgeError && caught.failure === "permission"
      ? `${this.options.place} refused access to the remaining checks. ${why}`
      : `${this.options.place} could not provide all check runs: ${why}`;
  }

  /**
   * GitHub's list of a version's runs can lag behind the checks those runs
   * already posted there, for many minutes after they finish, and GitHub can
   * leave the pull request links of a run and its checks empty, such as a
   * fork's: such a check could not be attributed, and the reading stayed
   * incomplete. A run read by its id counts only when it holds the check's
   * suite. A refused read leaves its check unattributed and the reading
   * incomplete, and keeps every other run.
   */
  private async readUnlistedRuns(
    checks: CheckRunJson[],
    listed: SuiteRunJson[],
  ): Promise<{ runs: SuiteRunJson[]; problem?: string }> {
    const listedSuites = new Set(listed.map((run) => run.check_suite_id));
    const runOfSuite = new Map<number, number>();
    for (const check of checks) {
      const suite = check.check_suite?.id;
      if (suite === undefined || listedSuites.has(suite) || runOfSuite.has(suite)) continue;
      if (check.pull_requests?.length || check.app?.slug !== "github-actions") continue;
      const id = /\/actions\/runs\/([0-9]+)(?:[/?#]|$)/.exec(check.details_url ?? "")?.[1];
      if (id) runOfSuite.set(suite, Number(id));
    }
    const lookups = [...runOfSuite];
    const runs: SuiteRunJson[] = [];
    let problem: string | undefined;
    for (let start = 0; start < lookups.length; start += AT_ONCE) {
      const group = await Promise.all(
        lookups.slice(start, start + AT_ONCE).map(async ([suite, id]) => {
          try {
            const run = (await this.options.read(
              `${this.options.repoPath}/actions/runs/${id}`,
            )) as SuiteRunJson;
            return run.check_suite_id === suite ? [run] : [];
          } catch (caught) {
            // Classified before the first refusal is kept: a later failure that throws must still throw.
            const refused = this.refusal(caught);
            problem ??= refused;
            return [];
          }
        }),
      );
      runs.push(...group.flat());
    }
    return { runs, ...(problem ? { problem } : {}) };
  }

  /**
   * A pull request's checks are the runs GitHub started for it (INF-1891, the
   * captain: "for merge we only care about the PR checks"): a `pull_request`
   * or `pull_request_target` run of this request, never a run a person or a
   * tool started on the branch by hand, or a schedule. A batch's branch is one
   * the app itself pushed, so the run its push started counts as much as its
   * request's (docs/forge.md, "Batches of your own"). A branch's own checks,
   * read with no number, keep every run at its version. GitHub can omit the PR
   * links even for same-repository Actions runs. A refused read of the
   * requests an unlinked run needs leaves those runs unattributed and keeps
   * the runs already matched by their links.
   */
  private async scopeWorkflows(
    change: ForgeChange,
    head: string,
    runs: SuiteRunJson[],
  ): Promise<{ runs: SuiteRunJson[]; ambiguous: boolean; problem?: string }> {
    if (change.number === undefined) return { runs, ambiguous: false };
    const { source } = this.options;
    const sameSource = (repo: string | undefined) => repo?.toLowerCase() === source.toLowerCase();
    const [owner] = source.split("/");
    const batch = change.branch.startsWith(BATCH_BRANCH_PREFIX);
    const matched: SuiteRunJson[] = [];
    const unlinked: SuiteRunJson[] = [];
    let ambiguous = false;
    for (const run of runs) {
      if (run.event === "push" && batch) {
        if (
          run.head_branch === change.branch &&
          (!run.head_repository || sameSource(run.head_repository.full_name))
        )
          matched.push(run);
        continue;
      }
      if (run.event !== "pull_request" && run.event !== "pull_request_target") continue;
      const linked = run.pull_requests ?? [];
      if (linked.length && !linked.some((pull) => pull.number === change.number)) continue;
      const runSource = run.head_repository?.full_name;
      if (
        (run.head_branch && run.head_branch !== change.branch) ||
        (runSource && !sameSource(runSource))
      )
        continue;
      if (linked.length === 1) {
        matched.push(run);
        continue;
      }
      if (run.head_branch !== change.branch || !sameSource(runSource)) {
        ambiguous = true;
        continue;
      }
      if (!linked.length) {
        unlinked.push(run);
        continue;
      }
      // GitHub links requests by SHA or branch, so some links name a different source.
      const candidates = linked.filter(
        ({ head }) =>
          (!head?.ref || head.ref === change.branch) &&
          repositoryMatch(run.head_repository, head?.repo) !== false,
      );
      if (
        candidates.length === 1 &&
        candidates[0]?.number === change.number &&
        candidates[0].head?.ref === change.branch &&
        repositoryMatch(run.head_repository, candidates[0].head.repo) === true
      )
        matched.push(run);
      else ambiguous = true;
    }
    if (unlinked.length) {
      const branch = encodeURIComponent(`${owner}:${change.branch}`);
      let requests: BranchRequest[];
      try {
        requests = (await this.options.read(
          `${this.options.repoPath}/pulls?head=${branch}&state=all&per_page=100`,
        )) as BranchRequest[];
      } catch (caught) {
        return { runs: matched, ambiguous: true, problem: this.refusal(caught) };
      }
      // Include closed requests at this commit: a source branch can target two bases.
      const candidates = requests.filter(
        (pull) =>
          (pull.head.sha === undefined || pull.head.sha === head) &&
          pull.head.ref === change.branch &&
          (!pull.head.repo?.full_name || sameSource(pull.head.repo.full_name)),
      );
      if (
        requests.length < 100 &&
        candidates.length === 1 &&
        candidates[0]?.number === change.number &&
        candidates[0].head.sha === head &&
        sameSource(candidates[0].head.repo?.full_name)
      )
        matched.push(...unlinked);
      else ambiguous = true;
    }
    return { runs: matched, ambiguous };
  }

  private async readMacRecovery(jobs: CheckRunJson[], workflows: SuiteRunJson[]) {
    const states = new Map<number, ForgeCheckState>();
    // i18n-exempt: exact GitHub Actions job-name protocol
    const batch = "Merge batch · Batch checks / Merge batch · ";
    // i18n-exempt: exact GitHub Actions job-name protocol
    const sweep = `${batch}Desktop checks / Merge batch · `;
    // i18n-exempt: exact GitHub Actions job-name protocol
    const retry = `${batch}Hosted Mac allocation retry / Merge batch · `;
    for (const run of workflows) {
      if (
        run.path !== ".github/workflows/batch-pull-request.yml" ||
        run.event !== "pull_request" ||
        !run.id ||
        !run.run_attempt ||
        run.head_repository?.full_name?.toLowerCase() !==
          this.options.repoPath.slice("/repos/".length).toLowerCase()
      )
        continue;
      const suite = jobs.filter(
        (job) => job.check_suite?.id === run.check_suite_id && job.app?.slug === "github-actions",
      );
      const cancelled = suite.filter(
        (job) =>
          job.id &&
          job.conclusion === "cancelled" &&
          job.name.startsWith(sweep) &&
          /^(?:Native tests, replay and package \(Mac\)|Parallel journeys \(Mac; group [1-4]\/4\))$/.test(
            job.name.slice(sweep.length),
          ),
      );
      if (
        !cancelled.length ||
        !suite.some(
          (job) =>
            // i18n-exempt: exact GitHub Actions job name
            job.name === `${batch}Read the batch for Mac allocation recovery` &&
            job.conclusion === "success",
        )
      )
        continue;
      const attempt = await this.options.pages<MacRecoveryJob>(
        `${this.options.repoPath}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,
        (page) => (page as { jobs?: MacRecoveryJob[] }).jobs ?? [],
      );
      if (!attempt.complete) continue;
      const current = attempt.items.filter(
        (job) => job.run_id === run.id && job.run_attempt === run.run_attempt,
      );
      const verdict = current.find(
        (job) =>
          job.conclusion === "success" &&
          job.status === "completed" &&
          // i18n-exempt: exact GitHub Actions job-name protocol
          job.name.startsWith(`${batch}Batch passed (`),
      );
      const proof = current.find(
        (job) =>
          job.status === "completed" &&
          job.conclusion === "success" &&
          // i18n-exempt: exact GitHub Actions job-name protocol
          job.name.startsWith(`${batch}Hosted Mac allocation recovered `),
      );
      const ids =
        / recovered \[([0-9]+(?:,[0-9]+)*)\]$/.exec(proof?.name ?? "")?.[1]?.split(",") ?? [];
      for (const candidate of cancelled) {
        const original = current.find(
          (job) => job.id === candidate.id && job.name === candidate.name,
        );
        if (
          original?.status !== "completed" ||
          original.conclusion !== "cancelled" ||
          original.runner_id ||
          original.runner_name ||
          original.steps?.length !== 0 ||
          !original.labels?.some((label) => label.startsWith("macos-"))
        )
          continue;
        const replacement = current.find(
          (job) => job.name === `${retry}${original.name.slice(sweep.length)}`,
        );
        const passed =
          run.status === "completed" &&
          (run.conclusion === "success" || run.conclusion === "failure") &&
          verdict !== undefined &&
          ids.includes(String(original.id)) &&
          replacement?.status === "completed" &&
          replacement.conclusion === "success";
        if (!passed && run.status === "completed") continue;
        const annotations = await this.options.pages<{ message?: string }>(
          `${this.options.repoPath}/check-runs/${original.id}/annotations`,
          (page) => (Array.isArray(page) ? page : []),
        );
        if (
          annotations.complete &&
          annotations.items.some(({ message }) =>
            // i18n-exempt: matches the provider’s annotation, never drawn
            message?.startsWith("The job was not acquired by Runner of type hosted"),
          )
        )
          states.set(original.id, passed ? "success" : "pending");
      }
    }
    return states;
  }

  /**
   * A later run of the same workflow, started by the same event at this
   * version, decides each check of the same name an earlier run left,
   * whatever that earlier check read: a duplicate the later run cancelled
   * (captain F26), or a failed request retried by a new one (INF-4584), as a
   * rerun's newest attempt decides inside one run. While the later run has
   * not created that check it reads pending; finished without one, the
   * earlier check counts as it reads. A check the app cannot place in a
   * workflow run counts as it reads, facts preserved.
   */
  private withoutSupersededRuns(
    runs: CheckRunJson[],
    workflowRuns: SuiteRunJson[],
    recovered: Map<number, ForgeCheckState>,
  ): ForgeCheck[] {
    const read = runs.map((run) => {
      const workflow = workflowRuns.find((item) => item.check_suite_id === run.check_suite?.id);
      return {
        run,
        check: {
          name: run.name,
          state: (run.id === undefined ? undefined : recovered.get(run.id)) ?? runState(run),
          status: run.status,
          conclusion: run.conclusion,
          ...checkTimes(run.started_at, run.completed_at),
          ...(workflow
            ? { run: workflow.id, workflow: workflow.workflow_id, event: workflow.event }
            : {}),
        },
      };
    });
    const bySuite = new Map(workflowRuns.map((run) => [run.check_suite_id, run]));
    const origin = (run: CheckRunJson) =>
      run.check_suite ? bySuite.get(run.check_suite.id) : undefined;
    return read.flatMap(({ run, check }): ForgeCheck[] => {
      const from = origin(run);
      if (!from) return [check];
      const later = workflowRuns.filter(
        (next) =>
          next.workflow_id === from.workflow_id &&
          next.event === from.event &&
          next.run_number > from.run_number,
      );
      if (later.length === 0) return [check];
      const decided = runs.some((other) => {
        const next = origin(other);
        return other.name === run.name && next !== undefined && later.includes(next);
      });
      if (decided) return [];
      // The later run holds no check of this name yet: pending until it
      // does, and as it read if the later run finished without one.
      return later.some((next) => next.status !== "completed")
        ? [{ name: check.name, state: "pending" }]
        : [check];
    });
  }
}

function runState(run: { status: string; conclusion: string | null }): ForgeCheckState {
  if (run.status !== "completed") return "pending";
  return RUN_CONCLUSIONS[run.conclusion ?? ""] ?? "pending";
}

const RUN_CONCLUSIONS: Record<string, ForgeCheckState> = {
  success: "success",
  failure: "failure",
  cancelled: "cancelled",
  timed_out: "timed_out",
  action_required: "action_required",
  startup_failure: "startup_failure",
  stale: "stale",
  skipped: "skipped",
  neutral: "neutral",
};

const STATUS_STATES: Record<string, ForgeCheckState> = {
  success: "success",
  failure: "failure",
  error: "error",
  pending: "pending",
};
