import { englishOf, type SaidPart, said } from "@shared/i18n/said";
import type { CrewStatusEntry } from "../pi/crewTools";
import { RESTART_RESUMED_WORDS } from "../tasks/recordActivity";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/** What the restart watch reaches of the supervisor beyond its options. */
export type RestartWatchHost = {
  now(): number;
};

/**
 * The crew a restart or an update cut, watched until each carries on or
 * stops (INF-1272): when it was cut, and the last outcome its timeline
 * says. Observing boot recovery never sends guidance or wakes an agent;
 * writing or reading these facts only records what was seen.
 */
export class RestartWatch {
  /** Each watched task, by id: when it was cut, and the last outcome its timeline said. */
  private readonly restartObservations = new Map<string, { at: number; last?: string }>();

  constructor(
    private readonly options: Pick<CrewSupervisorOptions, "tasks">,
    private readonly host: RestartWatchHost,
  ) {}

  observe(taskId: string): void {
    this.restartObservations.set(taskId, { at: this.host.now() });
  }

  observing(taskId: string): boolean {
    return this.restartObservations.has(taskId);
  }

  /** The task's current watch, compared by identity: each `observe` starts a new one. */
  watchOf(taskId: string): object | undefined {
    return this.restartObservations.get(taskId);
  }

  /** Stops watching the task; with `watch`, only while that watch is still its current one. */
  forget(taskId: string, watch?: object): void {
    if (watch !== undefined && this.restartObservations.get(taskId) !== watch) return;
    this.restartObservations.delete(taskId);
  }

  observed(): IterableIterator<string> {
    return this.restartObservations.keys();
  }

  /** The latest durable observation, not an inference from the running flag. */
  restartFact(taskId: string): CrewStatusEntry["restart"] {
    const event = this.options.tasks.restartObservation(taskId);
    if (!event) return undefined;
    return { at: new Date(event.at).toISOString(), text: event.text };
  }

  recordRestartOutcome(
    taskId: string,
    outcome: "pending" | "waiting" | "resumed" | "stopped",
    reason?: string,
    /** The reason's saved fact, when it has one: the note is then worded where it is shown. */
    reasonSaid?: SaidPart,
  ): void {
    const observation = this.restartObservations.get(taskId);
    if (!observation) return;
    const fact =
      reasonSaid && (outcome === "waiting" || outcome === "pending")
        ? said("restartNotCarriedOn", { reason: reasonSaid })
        : undefined;
    const text = fact
      ? englishOf(fact)
      : outcome === "resumed"
        ? RESTART_RESUMED_WORDS
        : outcome === "waiting" || outcome === "pending"
          ? `Has not carried on after the app reopened: ${reason}.`
          : `Stopped after the app reopened: ${reason}.`;
    if (observation.last === text) return;
    observation.last = text;
    this.options.tasks.note(taskId, text, {
      news: outcome !== "pending",
      feed: outcome !== "pending",
      data: {
        journal: true,
        restartOutcome: { reopenedAt: observation.at, outcome, ...(reason ? { reason } : {}) },
        ...(fact ? { said: fact } : {}),
      },
    });
    if (outcome === "resumed") this.restartObservations.delete(taskId);
  }
}
