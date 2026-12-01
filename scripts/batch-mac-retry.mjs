import { BATCH_PULL_CHECKS } from "./batch-pull.mjs";
import { CODE_CHECKS, failedConfirms } from "./batch-stop.mjs";
import { neverPlaced } from "./unplaced-jobs.mjs";

const SWEEP = `${BATCH_PULL_CHECKS}Merge batch · Desktop checks / Merge batch · `;

function laneOf(name) {
  if (!name.startsWith(SWEEP)) return undefined;
  const label = name.slice(SWEEP.length);
  if (label === "Native tests, replay and package (Mac)") return "mac";
  const parallel = /^Parallel journeys \(Mac; group ([1-4])\/4\)$/.exec(label);
  return parallel ? `parallel-${parallel[1]}` : undefined;
}

export async function planMacRetry({ github, context, core, attempt }) {
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRunAttempt, {
    ...context.repo,
    run_id: context.runId,
    attempt_number: attempt,
    per_page: 100,
  });
  const retry = [];
  const replaced = [];
  // The sweep has ended, including the code checks and its own confirms.
  // The later confirm waits for this retry, so neither stop can race its start.
  if (
    jobs.some((job) => job.name === `${SWEEP}Code checks and build (Linux)` && job.conclusion === "success") &&
    !jobs.some((job) => job.name.endsWith(CODE_CHECKS) && job.conclusion !== "success") &&
    failedConfirms(jobs).length === 0
  ) {
    for (const job of jobs) {
      const lane = laneOf(job.name);
      if (!lane || !job.labels?.some((label) => label.startsWith("macos-"))) continue;
      if (job.status !== "completed" || job.conclusion !== "cancelled" || job.runner_id || job.runner_name || job.steps?.length !== 0) continue;
      const annotations = await github.paginate(github.rest.checks.listAnnotations, {
        ...context.repo,
        check_run_id: job.id,
        per_page: 100,
      });
      if (neverPlaced(job, annotations.map(({ message }) => message))) {
        retry.push(lane);
        replaced.push(job.id);
        core.notice(`GitHub never placed Mac lane ${lane} (job ${job.id}); retrying in attempt ${attempt}.`);
      }
    }
  }
  core.setOutput("lanes", JSON.stringify(retry));
  core.setOutput("replaced", JSON.stringify(replaced));
}
