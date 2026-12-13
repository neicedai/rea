import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { ProcessSample } from "../../domain/process/processCapture.js";
import { readProcessRunId } from "../ProcessOwnership.js";
import {
  readPosixProcessIdentity,
  samplePosixProcessTree,
} from "./PosixProcessSampling.js";
import { startProcessSampler } from "./ProcessSampling.js";

const filesystem = vi.hoisted(() => ({
  readFile:
    vi.fn<
      (
        path: unknown,
        options: { readonly signal: AbortSignal },
      ) => Promise<string>
    >(),
}));
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  readFile: filesystem.readFile,
}));
vi.mock("../ProcessOwnership.js", () => ({ readProcessRunId: vi.fn() }));
vi.mock("./PosixProcessSampling.js", () => ({
  readPosixProcessIdentity: vi.fn(),
  samplePosixProcessTree: vi.fn(),
}));

const readIdentity = vi.mocked(readPosixProcessIdentity);
const readRunId = vi.mocked(readProcessRunId);
const root = 1_000_000_007;
const identity = {
  pid: root,
  parent_pid: 1,
  process_group_id: root,
  session_id: root,
};
const fields = Array<string>(20).fill("0");
fields[0] = "S";
fields[1] = "1";
fields[2] = fields[3] = String(root);
fields[19] = "1";
const stat = `${String(root)} (fixture) ${fields.join(" ")}`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  filesystem.readFile.mockRejectedValue(new Error("Unexpected procfs query"));
  readIdentity.mockRejectedValue(new Error("Unexpected identity query"));
  readRunId.mockRejectedValue(new Error("Unexpected run-token query"));
});
afterEach(() => vi.useRealTimers());

const start = (signal?: AbortSignal) => {
  const samples: ProcessSample[] = [];
  const stop = startProcessSampler({
    rootPid: root,
    runId: "fixture-run",
    started: Date.now(),
    limit: 10,
    samples,
    ...(signal === undefined ? {} : { signal }),
  });
  return { samples, stop };
};

const deferIdentity = () => {
  let release = (): void => {
    throw new Error("Identity query was not initialized");
  };
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  filesystem.readFile.mockImplementationOnce(async () => {
    await pending;
    return stat;
  });
  readIdentity.mockImplementationOnce(async () => {
    await pending;
    return identity;
  });
  return {
    release,
    signal: (): AbortSignal => {
      const signal =
        process.platform === "linux"
          ? filesystem.readFile.mock.calls[0]?.[1].signal
          : readIdentity.mock.calls[0]?.[1];
      if (signal === undefined) throw new Error("Missing sampling signal");
      return signal;
    },
  };
};

const expectNoFurtherInspection = (samples: readonly ProcessSample[]) => {
  expect(readRunId).not.toHaveBeenCalled();
  expect(samplePosixProcessTree).not.toHaveBeenCalled();
  expect(
    filesystem.readFile.mock.calls.length + readIdentity.mock.calls.length,
  ).toBe(1);
  expect(samples).toEqual([]);
};

it("does not inspect a process when its caller already cancelled", async () => {
  const controller = new AbortController();
  controller.abort(new Error("caller stopped"));
  const { samples, stop } = start(controller.signal);
  onTestFinished(async () => {
    await stop();
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(filesystem.readFile).not.toHaveBeenCalled();
  expect(readIdentity).not.toHaveBeenCalled();
  expect(readRunId).not.toHaveBeenCalled();
  expect(samples).toEqual([]);
  expect((await stop()).coverage.sampling_failures).toBe(0);
});

it("immediately propagates caller cancellation and rejects late identity completion", async () => {
  const deferred = deferIdentity();
  const controller = new AbortController();
  const reason = new Error("caller stopped during inspection");
  const { samples, stop } = start(controller.signal);
  onTestFinished(async () => {
    deferred.release();
    await stop();
  });
  const samplingSignal = deferred.signal();
  expect(samplingSignal.aborted).toBe(false);
  controller.abort(reason);
  expect(samplingSignal.aborted).toBe(true);
  expect(samplingSignal.reason).toBe(reason);
  deferred.release();
  await vi.advanceTimersByTimeAsync(100);
  expectNoFurtherInspection(samples);
  expect(await stop()).toMatchObject({
    partial: false,
    coverage: { sampling_failures: 0, first_sampling_failure: null },
  });
});

it("awaits an owned stop without starting another query after a late completion", async () => {
  const deferred = deferIdentity();
  const { samples, stop } = start();
  onTestFinished(async () => {
    deferred.release();
    await stop();
  });
  const stopped = stop();
  expect(deferred.signal().aborted).toBe(true);
  deferred.release();
  const result = await stopped;
  await vi.advanceTimersByTimeAsync(100);
  expectNoFurtherInspection(samples);
  expect(result.coverage.sampling_failures).toBe(0);
});

it("retains an unexpected producer AbortError as a sampling failure", async () => {
  const failure = new Error("producer aborted independently");
  failure.name = "AbortError";
  filesystem.readFile.mockRejectedValueOnce(failure);
  readIdentity.mockRejectedValueOnce(failure);
  const { stop } = start();
  onTestFinished(async () => {
    await stop();
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(await stop()).toMatchObject({
    partial: true,
    coverage: {
      sampling_failures: 1,
      first_sampling_failure: "AbortError: producer aborted independently",
    },
  });
});
