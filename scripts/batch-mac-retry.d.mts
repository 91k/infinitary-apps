export function planMacRetry(options: {
  github: unknown;
  context: { repo: { owner: string; repo: string }; runId: number };
  core: { notice(message: string): void; setOutput(name: string, value: string): void };
  attempt: number;
}): Promise<void>;
