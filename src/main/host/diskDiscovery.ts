import { hostEnv } from "@core/hostEnv";
import type { DiskDiscovery, PathReading } from "@core/placed/diskVolumes";
import { utilityProcess } from "electron";

const DISCOVERY_TIME_LIMIT_MS = 2_000;

export function diskDiscovery(entry: string): DiskDiscovery {
  return (path) =>
    new Promise((resolve) => {
      const probe = utilityProcess.fork(entry, [], {
        // i18n-exempt: System process name, not app interface text.
        serviceName: "Infinitary Disk Discovery",
        stdio: "ignore",
        env: hostEnv(),
      });
      let reading: PathReading;
      let expired = false;
      const timer = setTimeout(() => {
        expired = true;
        probe.kill();
      }, DISCOVERY_TIME_LIMIT_MS);
      timer.unref();
      probe.once("message", (result: PathReading) => {
        reading = result;
        probe.kill();
      });
      // A slot is not reusable until the old process has actually exited.
      probe.once("exit", () => {
        clearTimeout(timer);
        resolve(expired ? undefined : reading);
      });
      probe.once("spawn", () => probe.postMessage(path));
    });
}
