import type { RunJob } from "./unplaced-jobs.mjs";

/** A leg as the probe reads it; every field but `listed` is absent when GitHub does not list the job. */
export type LegFacts = {
  listed: boolean;
  id?: number;
  status?: string;
  conclusion?: string | null;
  runner?: string | null;
  steps?: number;
  neverPlaced?: boolean;
  annotation?: string | null;
};
/** The verdict a batch's follow-on job would give the legs, and whether GitHub refused one at all. */
export type ProbeVerdict = { met: boolean; passed: boolean; why: string };
/** A check run at the run's version as the app reads it. */
export type ProbeCheck = { name: string; status?: string; conclusion: string | null };
type ProbeCore = {
  setOutput(name: string, value: string): void;
  setFailed(why: string): void;
  info(text: string): void;
  summary: { addRaw(text: string): { write(): Promise<unknown> } };
};
type ProbeContext = { repo: { owner: string; repo: string }; runId: number };

/** Each probe job's purpose, its name after the trigger on its innermost level. */
export const PURPOSES: Readonly<{
  direct: string;
  called: string;
  retry: string;
  unlessCancelled: string;
  whenCancelled: string;
  onFailure: string;
}>;
/** The check states the app reads as red. */
export const RED: readonly string[];
/** The probe's jobs of one attempt by their place in it, each `undefined` until GitHub lists it. */
export function probeJobs(jobs: readonly RunJob[]): Record<keyof typeof PURPOSES, RunJob | undefined>;
/** A leg as the probe reads it: how it ended, where, and whether GitHub never placed it. */
export function legFacts(job: RunJob | undefined, messages: readonly string[]): LegFacts;
/** The verdict a batch's follow-on job would give the legs. */
export function verdict(
  legs: { direct: LegFacts; called: LegFacts },
  retry: { conclusion?: string | null; status?: string } | undefined,
): ProbeVerdict;
/** The checks GitHub reports for this run's check suite at its version, and the red ones among them. */
export function checksOfRun(read: {
  github: unknown;
  owner: string;
  repo: string;
  sha: string;
  suite: number;
}): Promise<{ all: ProbeCheck[]; red: ProbeCheck[] }>;
/** Every job of the attempt and the two legs' facts. */
export function readLegs(read: {
  github: unknown;
  owner: string;
  repo: string;
  runId: number;
  attempt: number;
}): Promise<{
  found: Record<keyof typeof PURPOSES, RunJob | undefined>;
  legs: { direct: LegFacts; called: LegFacts };
}>;
/** The job summary's words for one attempt. */
export function summary(read: {
  attempt: number;
  legs: { direct: LegFacts; called: LegFacts };
  results: { direct?: string; called?: string };
  found: Record<keyof typeof PURPOSES, RunJob | undefined>;
  decided: ProbeVerdict;
  checks: { red: ProbeCheck[] };
}): string;
/** The `read` job's step: judges both legs and says whether the retry runs. */
export function readStep(step: {
  github: unknown;
  context: ProbeContext;
  core: ProbeCore;
  attempt: number;
}): Promise<{ direct: LegFacts; called: LegFacts }>;
/** The last job's step: reads the attempt, writes its summary, and fails when the verdict does. */
export function verdictStep(step: {
  github: unknown;
  context: ProbeContext;
  core: ProbeCore;
  attempt: number;
  results: { direct?: string; called?: string };
}): Promise<{
  legs: { direct: LegFacts; called: LegFacts };
  decided: ProbeVerdict;
  checks: { all: ProbeCheck[]; red: ProbeCheck[] };
}>;
