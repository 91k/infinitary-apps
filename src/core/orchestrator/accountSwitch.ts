import { type Said, said, saidLine } from "@shared/i18n/said";
import { offeringKey, type Slot } from "@shared/modelSlots";
import { parseAccountKey } from "../placed/placedAccounts";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import type { TaskMovesHost } from "./taskMoves";

export type AccountSwitchDeps = {
  options: Pick<CrewSupervisorOptions, "tasks" | "router" | "accounts" | "inbox" | "machines">;
  host: Pick<
    TaskMovesHost,
    | "machineOf"
    | "runtime"
    | "releaseSession"
    | "forgetRuntime"
    | "clearSignInCard"
    | "resumeTask"
    | "deliverPendingToTask"
    | "broadcastCrewCounts"
  >;
  /** Tasks moving now (`TaskMoves.isMoving`), shared with every other move. */
  moving: Set<string>;
  effortFor(
    record: TaskRecord,
    model: { provider: string; id: string },
    level: Slot,
  ): NonNullable<CrewmateSpec["thinkingLevel"]>;
  providerName(provider: string): string;
};

/** The task, the account it moves to, and the spent account it leaves when the host moves it by itself. */
export type SwitchMove = [taskId: string, accountId: string, ranOut?: { fromLabel: string }];

/**
 * Move an idle task to another account of the provider it runs on, on the
 * same model (docs/claude-client.md, "Moving work between Claude
 * accounts"). A task on a computer that runs work moves only to another of
 * that computer's own accounts, named by its key (`accountKey`), and its
 * record keeps no account of this Mac's. Nothing routes again; one timeline
 * row says so, and the same conversation reopens on the new account. A
 * crewmate mid-turn is never cut short, so a busy task is refused, and an
 * account whose Use on leaves out the task's project is refused.
 * `ranOut` names the spent account when the host moves the task by itself
 * because that account ran out (`ClaudeRunoutMoves`); otherwise the move is
 * the captain's click on the switch card.
 */
export async function switchTaskAccount(
  deps: AccountSwitchDeps,
  ...[taskId, accountId, ranOut]: SwitchMove
): Promise<{ ok: boolean; said: Said }> {
  const { options, host, moving } = deps;
  const record = options.tasks.get(taskId);
  if (!record || record.status !== "active")
    return { ok: false, said: said("crewmateSwitchNotRunning") };
  const task = `${record.key || record.id} "${record.title}"`;
  const machine = host.machineOf(taskId);
  const there = parseAccountKey(accountId);
  if (machine !== (there?.deviceId ?? LOCAL_MACHINE_ID))
    return { ok: false, said: said("crewmateSwitchElsewhere", { task }) };
  const current = there ? options.machines?.accountOf(machine, taskId) : record.accountId;
  if (current === accountId)
    return { ok: false, said: said("crewmateSwitchAlreadyThere", { task }) };
  // Use on holds for every move, the captain's click included.
  if (options.accounts?.allowsTask?.(accountId, taskId) === false)
    return { ok: false, said: said("crewmateSwitchNotForProject", { task }) };
  const routed = options.router?.servedChoice(taskId);
  if (!routed) return { ok: false, said: said("crewmateSwitchNoModel", { task }) };
  if (moving.has(taskId)) return { ok: false, said: said("crewmateSwitchMoving", { task }) };
  const runtime = host.runtime(taskId);
  if (runtime?.turn.busy) return { ok: false, said: said("crewmateSwitchBusy", { task }) };
  moving.add(taskId);
  try {
    const label = there
      ? ((await options.machines?.signInsOf(machine).catch(() => null))?.accounts.find(
          (row) => row.id === there.accountId,
        )?.label ?? there.accountId)
      : (options.accounts?.labelOf?.(accountId) ?? accountId);
    if (runtime) {
      host.releaseSession(runtime);
      host.forgetRuntime(taskId);
    }
    const line = saidLine(
      ranOut
        ? said("crewmateClaudeRanOutMoved", { from: ranOut.fromLabel, account: label })
        : said("crewmateClaudeSwitched", { account: label }),
    );
    options.tasks.placement.recordMove(taskId, {
      model: routed.model,
      accountId: there ? null : accountId,
      actor: ranOut ? "host" : "captain",
      text: line.text,
      data: {
        moved: { from: record.model, to: offeringKey(routed.model), accountId },
        said: line.said,
      },
    });
    host.clearSignInCard(taskId);
    // What waits was held to the account it left: its spent allowance's
    // reset, and the attempts it spent there. The new account takes it now.
    options.inbox.movedProvider(taskId);
    const resumed = await host.resumeTask(taskId, {
      model: routed.model,
      accountId: there?.accountId ?? accountId,
      thinkingLevel: deps.effortFor(record, routed.model, routed.slot),
      providerName: deps.providerName(routed.model.provider),
    });
    host.deliverPendingToTask(resumed);
    return { ok: true, said: said("crewmateSwitchDone", { task, account: label }) };
  } finally {
    moving.delete(taskId);
    host.broadcastCrewCounts();
  }
}
