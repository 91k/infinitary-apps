/**
 * A disposable run that asks GitHub for a hosted Mac outside any batch and
 * records what the run's later jobs see when GitHub never places a leg
 * (docs/testing.md, "A probe of a job GitHub never placed";
 * .github/workflows/mac-placement-probe.yml).
 *
 * Its two legs ask for the same hosted Mac, one as a job of the probe and
 * one through a called workflow, as a batch's Mac lanes are called. Once
 * both ended, `read` judges each leg with unplaced-jobs.mjs's own
 * `neverPlaced`, and a retry asks for a hosted Mac again in the same attempt
 * when GitHub never placed one. The last job reads what every later job of
 * the attempt saw - each leg's `needs` result, which status-function jobs
 * ran, the retry - decides the verdict a batch's follow-on job would, and
 * lists the checks GitHub reports for the run at its version, as the app's
 * reading of a pull request's checks takes them: newest of each name, a
 * cancelled or failed one red (src/shared/checkSnapshot.ts).
 */

import { splitLevel } from "./ci-job-names.mjs";
import { NEVER_PLACED, neverPlaced } from "./unplaced-jobs.mjs";

/** Each probe job's purpose, its name after the trigger on its innermost level. */
export const PURPOSES = Object.freeze({
  direct: "Mac placement probe (Mac; leg in this workflow)",
  called: "Mac placement probe (Mac; leg in a called workflow)",
  retry: "Mac placement probe (Mac; retry in the same attempt)",
  unlessCancelled: "After the legs, unless the run was cancelled",
  whenCancelled: "After the legs, when the run was cancelled",
  onFailure: "After the legs, when a leg failed",
});

/** The check states the app reads as red (src/shared/checkSnapshot.ts, RED_STATES). */
export const RED = Object.freeze([
  "failure",
  "error",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "stale",
]);

// GitHub lists a job that skipped under its name's unrendered expression, so
// a skipped job's purpose is read after the separator, its trigger unread.
const purposeOf = (job) => {
  const level = String(job.name).split(" / ").at(-1) ?? "";
  if (!level.startsWith("${{")) return splitLevel(level)?.purpose;
  const at = level.indexOf(" · ");
  return at < 0 ? undefined : level.slice(at + " · ".length);
};

/** The probe's jobs of one attempt by their place in it, each `undefined` until GitHub lists it. */
export function probeJobs(jobs) {
  return Object.fromEntries(
    Object.entries(PURPOSES).map(([key, purpose]) => [
      key,
      jobs.find((job) => purposeOf(job) === purpose),
    ]),
  );
}

/** A leg as the probe reads it: how it ended, where, and whether GitHub never placed it. */
export function legFacts(job, messages) {
  if (!job) return { listed: false };
  return {
    listed: true,
    id: Number(job.id),
    status: job.status,
    conclusion: job.conclusion,
    runner: job.runner_name || null,
    steps: (job.steps ?? []).length,
    neverPlaced: neverPlaced(job, messages),
    annotation: messages.find((message) => String(message).startsWith(NEVER_PLACED)) ?? null,
  };
}

/** Whether a job GitHub lists ran (a status-function job's `if:` held) or skipped. */
const ran = (job) => (job ? (job.conclusion === "skipped" ? "skipped" : "ran") : "not listed");

/**
 * The verdict a batch's follow-on job would give the legs: `passed` when each
 * leg passed, or each that did not was never placed and the retry passed;
 * `failed` otherwise. `met` says whether GitHub refused a leg at all, so a
 * run that met no refusal says it learned nothing about one.
 */
export function verdict({ direct, called }, retry) {
  const legs = [direct, called];
  const unplaced = legs.filter((leg) => leg.neverPlaced);
  const others = legs.filter((leg) => !leg.neverPlaced && leg.conclusion !== "success");
  const met = unplaced.length > 0;
  if (others.length > 0) return { met, passed: false, why: "a leg ended another way than never placed" };
  if (!met) return { met, passed: true, why: "GitHub placed both legs" };
  return retry?.conclusion === "success"
    ? { met, passed: true, why: "GitHub never placed a leg, and the retry in the same attempt passed" }
    : {
        met,
        passed: false,
        why: `GitHub never placed a leg, and the retry ${retry ? `ended ${retry.conclusion ?? retry.status}` : "was not listed"}`,
      };
}

/**
 * The checks GitHub reports for this run's check suite at its version, as
 * the app reads them: the commit's newest check run of each name, the red
 * ones among them.
 */
export async function checksOfRun({ github, owner, repo, sha, suite }) {
  const runs = await github.paginate(github.rest.checks.listForRef, {
    owner,
    repo,
    ref: sha,
    per_page: 100,
  });
  const own = runs.filter((run) => run.check_suite?.id === suite);
  return {
    all: own.map((run) => ({ name: run.name, status: run.status, conclusion: run.conclusion })),
    red: own
      .filter((run) => run.status === "completed" && RED.includes(run.conclusion))
      .map((run) => ({ name: run.name, conclusion: run.conclusion })),
  };
}

async function annotationsOf(github, owner, repo, job) {
  if (!job || job.status !== "completed" || job.runner_id || (job.steps ?? []).length > 0) return [];
  const annotations = await github.paginate(github.rest.checks.listAnnotations, {
    owner,
    repo,
    check_run_id: job.id,
    per_page: 100,
  });
  return annotations.map((annotation) => annotation.message);
}

/** Every job of the attempt and the two legs' facts. */
export async function readLegs({ github, owner, repo, runId, attempt }) {
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRunAttempt, {
    owner,
    repo,
    run_id: runId,
    attempt_number: attempt,
    per_page: 100,
  });
  const found = probeJobs(jobs);
  const legs = {};
  for (const key of ["direct", "called"])
    legs[key] = legFacts(found[key], await annotationsOf(github, owner, repo, found[key]));
  return { found, legs };
}

const cell = (value) => String(value ?? "").replaceAll("|", "\\|");

function legRow(label, leg, result) {
  if (!leg.listed) return `| ${label} | not listed | | | | ${cell(result)} |`;
  return `| ${label} | ${cell(leg.conclusion ?? leg.status)} | ${cell(leg.runner ?? "none")} | ${leg.steps} | ${leg.neverPlaced ? "yes" : "no"} | ${cell(result)} |`;
}

/** The job summary's words for one attempt. */
export function summary({ attempt, legs, results, found, decided, checks }) {
  const lines = [
    `### Mac placement probe, attempt ${attempt}`,
    "",
    decided.met
      ? "GitHub never placed at least one leg, so this attempt shows what a later job sees after a real refusal."
      : "GitHub placed both legs, so this attempt met no refusal and shows nothing about one; start the probe again.",
    "",
    "| Leg | Ended | Runner | Steps | GitHub never placed it | `needs` result a later job read |",
    "| --- | --- | --- | --- | --- | --- |",
    legRow("In this workflow", legs.direct, results.direct),
    legRow("In a called workflow", legs.called, results.called),
    "",
    "| Later job's `if:` | Job |",
    "| --- | --- |",
    `| \`always()\` (the read) | ran |`,
    `| \`!cancelled()\` | ${ran(found.unlessCancelled)} |`,
    `| \`cancelled()\` | ${ran(found.whenCancelled)} |`,
    `| \`failure()\` | ${ran(found.onFailure)} |`,
    `| retry on a hosted Mac | ${found.retry ? cell(found.retry.conclusion ?? found.retry.status) : "not listed"} |`,
    "",
    `Verdict a follow-on job gives the legs: **${decided.passed ? "passed" : "failed"}** (${decided.why}).`,
    "",
  ];
  if (legs.direct.annotation || legs.called.annotation)
    lines.push(`GitHub's annotation: \`${cell(legs.direct.annotation ?? legs.called.annotation)}\``, "");
  lines.push(
    checks.red.length
      ? `The app's reading of this run's checks holds on ${checks.red.length}, whatever the verdict:\n\n${checks.red.map((run) => `- ${run.name} (${run.conclusion})`).join("\n")}`
      : "The app's reading of this run's checks has no red check.",
    "",
  );
  return lines.join("\n");
}

/** The `read` job's step: judges both legs and says whether the retry runs. */
export async function readStep({ github, context, core, attempt }) {
  const { owner, repo } = context.repo;
  const { legs } = await readLegs({ github, owner, repo, runId: context.runId, attempt });
  const retry = legs.direct.neverPlaced || legs.called.neverPlaced;
  core.setOutput("retry", String(retry));
  core.info(JSON.stringify(legs));
  return legs;
}

/** The last job's step: reads the attempt, writes its summary, and fails when the verdict does. */
export async function verdictStep({ github, context, core, attempt, results }) {
  const { owner, repo } = context.repo;
  const { found, legs } = await readLegs({ github, owner, repo, runId: context.runId, attempt });
  const decided = verdict(legs, found.retry);
  const { data: run } = await github.rest.actions.getWorkflowRun({
    owner,
    repo,
    run_id: context.runId,
  });
  const checks = await checksOfRun({ github, owner, repo, sha: run.head_sha, suite: run.check_suite_id });
  await core.summary.addRaw(summary({ attempt, legs, results, found, decided, checks })).write();
  if (!decided.passed) core.setFailed(`The legs failed: ${decided.why}.`);
  return { legs, decided, checks };
}
