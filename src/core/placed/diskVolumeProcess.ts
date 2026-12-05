import { Worker } from "node:worker_threads";
import { hostEnv } from "../hostEnv";
import { READ_VOLUME } from "./diskVolumeProbe";

const port = (
  process as typeof process & {
    parentPort?: {
      once: (event: "message", receive: (message: { data: unknown }) => void) => void;
      postMessage: (message: unknown) => void;
    };
  }
).parentPort;

port?.once("message", ({ data }) => {
  if (typeof data !== "string") return;
  const worker = new Worker(READ_VOLUME, { eval: true, workerData: data, env: hostEnv() });
  worker.once("message", (reading) => port.postMessage(reading));
  worker.once("error", () => port.postMessage(undefined));
});
