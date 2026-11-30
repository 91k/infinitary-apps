import type { PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { splitPlanDeclaration } from "./planChain";
import type { TaskService } from "./taskService";

/**
 * A plan's steps for the captain and its parts (docs/required-actions.md,
 * "A plan's steps"; docs/task-graph.md, "An approved plan's chain"): what a
 * plan card declared, kept on the plan as a change's required actions are
 * kept on the change. A change's wait for its merge; a plan's start only on
 * the first mate's start_plan, since whether the captain's choice approved
 * the plan, and what words sent with it change, is the first mate's reading.
 */
export function keepPlanSteps(
  tasks: Pick<TaskService, "get" | "delivery">,
  planId: string,
  shown: { id: string; offerId?: string } | undefined,
  {
    requiredActions: actions,
    planParts: parts,
  }: {
    requiredActions?: RequiredAction[];
    planParts?: PlanPart[];
  },
): void {
  // Only an answer task's card keeps steps and parts, and never starts them here.
  if (!shown?.offerId || tasks.get(planId)?.shape?.deliverable !== "answer") return;
  if (actions !== undefined || parts !== undefined) {
    const declared = splitPlanDeclaration(parts ?? [], actions ?? []);
    tasks.delivery.declareRequiredActions(planId, {
      cardId: shown.id,
      offerId: shown.offerId,
      actions: declared.actions,
      chain: declared.chain,
    });
    return;
  }
  // A revision of the card that declared the chain, now declaring none, takes
  // it back, so start_plan files only what the approved card showed.
  if (tasks.get(planId)?.delivery?.requiredActionOffer?.cardId === shown.id)
    tasks.delivery.recordPermissionRecords(planId, { requiredActionOffer: undefined });
}
