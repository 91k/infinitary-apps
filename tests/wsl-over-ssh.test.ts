import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

// scripts/wsl-over-ssh.sh drives a WSL computer on a PC through the PC's own
// SSH server, which may start Windows PowerShell: it neither passes standard
// input to the program it starts nor keeps that program's exit code. The
// stand-in `ssh` and `scp` here record each command line and copy files into
// a folder standing in for the PC user's own.
const LINK = "infinitary://pair?token=link-that-must-stay-off-command-lines";

function standIns(root: string) {
  const bin = join(root, "bin");
  const pc = join(root, "pc");
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(pc, "infinitary-wsl"), { recursive: true });
  const log = join(root, "commands.log");
  // ssh: the PC's answer to `sample` is SAMPLE_WORDS; `join` records the
  // link file the worker would read, as the PC holds it then.
  writeFileSync(
    join(bin, "ssh"),
    `#!/bin/bash
printf 'ssh %s\\n' "$*" >> "${log}"
case "$*" in
  *" sample") printf '%s\\n' "$SAMPLE_WORDS"; exit "\${SAMPLE_EXIT:-0}" ;;
  *" join") cat "${pc}/infinitary-wsl/link" > "${root}/link-at-join" ;;
  *"del /q infinitary-wsl\\\\link") rm -f "${pc}/infinitary-wsl/link" ;;
esac
`,
  );
  writeFileSync(
    join(bin, "scp"),
    `#!/bin/bash
printf 'scp %s\\n' "$*" >> "${log}"
target="\${@: -1}"
cp "\${@: -2:1}" "${pc}/\${target#pc:}"
`,
  );
  chmodSync(join(bin, "ssh"), 0o755);
  chmodSync(join(bin, "scp"), 0o755);
  return { bin, pc, log };
}

function run(root: string, args: string[], input: string, env: Record<string, string> = {}) {
  const { bin } = standIns(root);
  return spawnSync("bash", ["scripts/wsl-over-ssh.sh", "pc", ...args], {
    encoding: "utf8",
    input,
    env: { ...hostEnv(), ...env, PATH: `${bin}:${hostEnv().PATH ?? ""}` },
  });
}

it("hands the worker the link as a file and deletes it after the join", () => {
  const root = scratchDir("inf-wsl-over-ssh-");
  const joined = run(root, ["join"], `${LINK}\n`);
  expect(joined.status, joined.stderr).toBe(0);
  const commands = readFileSync(join(root, "commands.log"), "utf8");
  expect(commands).not.toContain("link-that-must-stay-off-command-lines");
  // From root's session, which WSLg's mount over the worker's runtime
  // directory never reaches.
  expect(commands).toContain(
    "wsl.exe -d infinitary-wsl -u root -- runuser -u worker -- env INF_WSL_LINK_FILE=infinitary-wsl/link bash /usr/local/lib/infinitary-wsl/wsl-computer.sh join",
  );
  expect(readFileSync(join(root, "link-at-join"), "utf8")).toBe(`${LINK}\n`);
  expect(existsSync(join(root, "pc", "infinitary-wsl", "link"))).toBe(false);
});

it("joins nothing without a link", () => {
  const root = scratchDir("inf-wsl-over-ssh-");
  const joined = run(root, ["join"], "");
  expect(joined.status).toBe(1);
  expect(joined.stderr).toContain("No link on standard input.");
  expect(existsSync(join(root, "commands.log"))).toBe(false);
});

it("exits 3 once the computer's look says the home removed it", () => {
  const root = scratchDir("inf-wsl-over-ssh-");
  const running = run(root, ["sample"], "", {
    SAMPLE_WORDS: "2026-01-01T00:00:00Z · service active · runs package",
  });
  expect(running.status).toBe(0);
  expect(running.stdout).toContain("service active");

  // Windows PowerShell turns the phase's exit 3 into 1; its words still say it.
  const gone = run(root, ["sample"], "", {
    SAMPLE_WORDS: "The work is gone from this computer: its home removed it.",
    SAMPLE_EXIT: "1",
  });
  expect(gone.status).toBe(3);
});
