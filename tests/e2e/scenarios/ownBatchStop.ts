import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * Hermetic replay for INF-7706's approved plan, piece B, not a claim that a
 * live model obeys: the captain asks the first mate to stop one crewmate,
 * and the first mate interrupts it with interrupt_crewmate, as the first
 * mate stopped INF-7453's crewmate to free a stuck check. The crewmates'
 * own moves are `ownBatch`'s.
 */
export const OWN_BATCH_STOP_MARKER = "stop the crewmate of task";

/** The captain's words asking the first mate to stop the crewmate of the task with this id. */
export const ownBatchStopPrompt = (taskId: string) => `${OWN_BATCH_STOP_MARKER} ${taskId}`;

export const ownBatchStop: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!wantsStream || !isFirstmate) return undefined;
    const { user, results } = sinceLastUser(body);
    if (!user.includes(OWN_BATCH_STOP_MARKER)) return undefined;
    if (results.length) return { text: "Stopped." };
    const taskId = new RegExp(`${OWN_BATCH_STOP_MARKER} ([\\w-]+)`).exec(user)?.[1] ?? "missing";
    return {
      calls: [{ name: "interrupt_crewmate", args: { task_id: taskId, mode: "interrupt" } }],
    };
  };
