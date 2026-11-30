import { randomUUID } from "node:crypto";

/** One secret an allowance covers, at the exact record the captain allowed. */
export type TaskUseSecret = { ref: string; version: number; revision: string };

/**
 * One task's allowance (docs/secrets.md, "Allow for this task"): the program
 * that runs - the binary, or the interpreter a script's `#!` line names - by
 * real path and content, and the exact secrets, for that one task.
 */
export type TaskUse = {
  id: string;
  task: string;
  program: { path: string; sha256: string };
  secrets: TaskUseSecret[];
  since: number;
};

/**
 * Volatile task allowances, owned by ProtectedSecrets as ReadAccess owns
 * bounded reads. Each one was granted by a fresh confirmation of the person on
 * this computer; nothing here survives a restart. The task is the app's own
 * channel's word for who asked, never the request's, and it organizes no
 * other authority: a same-user program holding that task's channel can use it
 * (docs/secrets.md, "Threat model and the accepted boundary").
 */
export class TaskUses {
  private readonly allowances = new Map<string, TaskUse>();

  constructor(private readonly now: () => number) {}

  grant(facts: Omit<TaskUse, "id" | "since">): string {
    // A second yes for the same task, program and secrets replaces the first.
    for (const kept of [...this.allowances.values()])
      if (
        kept.task === facts.task &&
        kept.program.path === facts.program.path &&
        sameSecretSet(kept.secrets, facts.secrets)
      )
        this.allowances.delete(kept.id);
    const id = randomUUID();
    this.allowances.set(id, { ...structuredClone(facts), id, since: this.now() });
    return id;
  }

  /** Whether the task holds any allowance for exactly these secrets, whatever program it names. */
  holds(task: string, refs: readonly string[]): boolean {
    return [...this.allowances.values()].some(
      (kept) =>
        kept.task === task &&
        kept.secrets.length === refs.length &&
        kept.secrets.every((secret) => refs.includes(secret.ref)),
    );
  }

  /**
   * The allowance that covers this run: the same task, program by path and
   * content, the same set of secrets at the same records. A secret's version
   * and revision change when it is replaced, so a replaced secret matches none.
   */
  find(
    task: string,
    program: { path: string; sha256: string },
    secrets: readonly TaskUseSecret[],
  ): TaskUse | undefined {
    const found = [...this.allowances.values()].find(
      (kept) =>
        kept.task === task &&
        kept.program.path === program.path &&
        kept.program.sha256 === program.sha256 &&
        kept.secrets.length === secrets.length &&
        kept.secrets.every((one) =>
          secrets.some(
            (other) =>
              other.ref === one.ref &&
              other.version === one.version &&
              other.revision === one.revision,
          ),
        ),
    );
    return found ? structuredClone(found) : undefined;
  }

  has(id: string): boolean {
    return this.allowances.has(id);
  }

  list(): TaskUse[] {
    return [...this.allowances.values()].map((kept) => structuredClone(kept));
  }

  /**
   * Ends one allowance, every allowance of one task, every one naming one
   * secret, or all; true when it ended at least one.
   */
  end(which?: { id: string } | { task: string } | { ref: string }): boolean {
    const before = this.allowances.size;
    if (!which) this.allowances.clear();
    else if ("id" in which) this.allowances.delete(which.id);
    else
      for (const kept of [...this.allowances.values()])
        if (
          "task" in which
            ? kept.task === which.task
            : kept.secrets.some((secret) => secret.ref === which.ref)
        )
          this.allowances.delete(kept.id);
    return this.allowances.size < before;
  }
}

function sameSecretSet(a: readonly TaskUseSecret[], b: readonly TaskUseSecret[]): boolean {
  return a.length === b.length && a.every((one) => b.some((other) => other.ref === one.ref));
}
