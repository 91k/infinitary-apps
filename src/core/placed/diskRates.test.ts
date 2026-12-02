import { expect, it } from "vitest";
import { DiskRates } from "./diskRates";

const GIB = 1024 ** 3;
const MINUTE = 60_000;

it("detects the approved incident's 3.5 GiB/min descent at five minutes, not before", () => {
  const rates = new DiskRates();
  // INF-7973 recorded about 220 GiB free and a 3.5 GiB/min writer.
  for (let at = 0; at < 5 * MINUTE; at += 2_000) {
    const freeBytes = Math.round((220 - (3.5 * at) / MINUTE) * GIB);
    expect(rates.observe({ at, freeBytes }).state).toBe("unknown");
  }
  expect(rates.observe({ at: 5 * MINUTE, freeBytes: 202.5 * GIB }).state).toBe("filling");
});

it("does not keep qualifying a download after its end leaves the one-minute window", () => {
  const rates = new DiskRates();
  // INF-7973 calls out a completed 10 GiB download as the burst case.
  for (let at = 0; at <= 4 * MINUTE + 50_000; at += 2_000)
    rates.observe({ at, freeBytes: 48 * GIB });
  for (let at = 4 * MINUTE + 52_000; at < 5 * MINUTE; at += 2_000)
    rates.observe({ at, freeBytes: 38 * GIB });
  expect(rates.observe({ at: 5 * MINUTE, freeBytes: 38 * GIB }).state).toBe("filling");
  for (let at = 5 * MINUTE + 2_000; at < 6 * MINUTE; at += 2_000)
    rates.observe({ at, freeBytes: 38 * GIB });
  expect(rates.observe({ at: 6 * MINUTE, freeBytes: 38 * GIB }).state).toBe("normal");
});

it("treats a steady 10 GiB disk as low without naming a falling rate", () => {
  const rates = new DiskRates();
  // INF-7973 explicitly names a computer that is always tight.
  rates.observe({ at: 0, freeBytes: 10 * GIB });
  expect(rates.observe({ at: 2_000, freeBytes: 10 * GIB })).toMatchObject({
    state: "low",
    fallBytesPerMinute: 0,
  });
});
