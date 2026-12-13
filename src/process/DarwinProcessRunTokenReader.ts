import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import { safeParseJson } from "../domain/safeJson.js";
import { AnalysisOutputError } from "../domain/analysisErrorCore.js";
import { execFileOutput } from "./ExecFileOutput.js";
import type {
  ProcessIdentityObservation,
  ProcessOwnershipBaseline,
  ProcessRunTokenObservation,
  ProcessTableEntry,
} from "./ProcessOwnership.js";

const responseSchema = z.strictObject({
  results: z.array(
    z.discriminatedUnion("state", [
      z.strictObject({
        pid: z.number().int().positive(),
        state: z.literal("readable"),
        run_id: z.string().optional(),
        reason: z.null().optional(),
      }),
      z.strictObject({
        pid: z.number().int().positive(),
        state: z.literal("unavailable"),
        run_id: z.union([z.string(), z.null()]).optional(),
        reason: z.string().min(1),
      }),
    ]),
  ),
});
const identityResponseSchema = z.strictObject({
  results: z.array(
    z.discriminatedUnion("state", [
      z.strictObject({
        pid: z.number().int().positive(),
        state: z.literal("readable"),
        identity: z.string().min(1),
        reason: z.null().optional(),
      }),
      z.strictObject({
        pid: z.number().int().positive(),
        state: z.literal("unavailable"),
        identity: z.null().optional(),
        reason: z.string().min(1),
      }),
    ]),
  ),
});
const baselineResponseSchema = identityResponseSchema.extend({
  failure: z.string().min(1).optional(),
});
const metadataResponseSchema = z.strictObject({
  results: z.array(
    z.strictObject({
      pid: z.number().int().positive().max(0x7fffffff),
      parent_pid: z.number().int().nonnegative().max(0x7fffffff),
      process_group_id: z.number().int().nonnegative().max(0x7fffffff),
      uid: z.number().int().nonnegative().max(0xffffffff),
      status: z.number().int().min(-128).max(127),
    }),
  ),
  failure: z.string().min(1).optional(),
});

const invalidResponse = (
  message: string,
  output: { readonly stdout: string; readonly stderr: string },
  cause?: unknown,
) =>
  new AnalysisOutputError("inspect_process_ownership", message, {
    capturedOutput: { ...output, truncated: false },
    ...(cause === undefined ? {} : { cause }),
  });

const sourceFiles = [
  fileURLToPath(
    new URL(
      "../../bridge/process/ProcessRunTokenReader.swift",
      import.meta.url,
    ),
  ),
  fileURLToPath(
    new URL(
      "../../bridge/process/ProcessRunTokenReaderMain.swift",
      import.meta.url,
    ),
  ),
];

/**
 * swift-driver runs each frontend job in its own process group. On SIGINT it
 * stops those jobs and deletes their objects before exiting; on SIGTERM it
 * exits while a job can still write objects under TMPDIR.
 */
export const SWIFTC_INTERRUPT = "SIGINT";

/** The native Darwin process-ownership reader could not be prepared. */
export class DarwinProcessOwnershipInspectionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DarwinProcessOwnershipInspectionError";
  }
}

interface ProcessReaderCompilation {
  readonly controller: AbortController;
  promise: Promise<string>;
  waiters: number;
  aborting: boolean;
  settled: boolean;
}

const abortReason = (signal: AbortSignal): unknown => {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
};

const isExpectedAbort = (cause: unknown, signal: AbortSignal): boolean =>
  signal.aborted &&
  (cause === signal.reason ||
    (cause instanceof Error && cause.name === "AbortError"));

const waitForCompilation = async (
  promise: Promise<string>,
  signal: AbortSignal | undefined,
): Promise<string> => {
  if (signal === undefined) return promise;
  if (signal.aborted) throw abortReason(signal);
  return new Promise((resolve, reject) => {
    let completed = false;
    const finish = (callback: () => void) => {
      if (completed) return;
      completed = true;
      signal.removeEventListener("abort", onAbort);
      callback();
    };
    const onAbort = () => finish(() => reject(abortReason(signal)));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (cause: unknown) => finish(() => reject(cause)),
    );
    if (signal.aborted) onAbort();
  });
};

/** Compile and retain the narrow Darwin sysctl reader for this REA process. */
export const createDarwinProcessRunTokenReader = (
  options: { readonly xcrun?: string } = {},
) => {
  let root: string | undefined;
  let executable: string | undefined;
  let compilation: ProcessReaderCompilation | undefined;
  let closePromise: Promise<void> | undefined;
  let closed = false;
  let exitCleanupInstalled = false;

  const cleanupAtExit = () => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  };
  const cleanupRoot = async (target = root): Promise<void> => {
    if (target === undefined) return;
    await rm(target, { recursive: true, force: true });
    if (root !== target) return;
    root = undefined;
    executable = undefined;
    if (exitCleanupInstalled) process.removeListener("exit", cleanupAtExit);
    exitCleanupInstalled = false;
  };
  const runCompilation = async (signal: AbortSignal): Promise<string> => {
    let operationRoot: string | undefined;
    try {
      operationRoot = await mkdtemp(join(tmpdir(), "rea-process-token-"));
      root = operationRoot;
      process.once("exit", cleanupAtExit);
      exitCleanupInstalled = true;
      if (signal.aborted || closed) throw abortReason(signal);
      const output = join(operationRoot, "reader");
      // swiftc keeps intermediate objects under TMPDIR, so keep them inside
      // the root that cleanup removes.
      const compilerTemporary = join(operationRoot, "tmp");
      await mkdir(compilerTemporary);
      const compilerEnvironment: NodeJS.ProcessEnv = {
        ...process.env,
        TMPDIR: compilerTemporary,
      };
      // Use Swift's reusable default cache for REA's internal helper compilation.
      delete compilerEnvironment.CLANG_MODULE_CACHE_PATH;
      try {
        await execFileOutput(
          options.xcrun ?? "/usr/bin/xcrun",
          ["swiftc", ...sourceFiles, "-o", output],
          {
            timeout: 60_000,
            maxBuffer: 1024 * 1024,
            signal,
            stopSignal: SWIFTC_INTERRUPT,
            env: compilerEnvironment,
          },
        );
      } catch (cause: unknown) {
        if (isExpectedAbort(cause, signal)) throw cause;
        const code =
          cause instanceof Error && "code" in cause
            ? String(cause.code)
            : "unknown";
        throw new DarwinProcessOwnershipInspectionError(
          code === "ENOENT"
            ? `macOS process ownership inspection requires the Apple Swift compiler via xcrun (compiler result: ${code})`
            : `macOS process ownership helper compilation failed via xcrun (compiler result: ${code}): ${cause instanceof Error ? cause.message : String(cause)}`,
          { cause },
        );
      }
      if (signal.aborted || closed) throw abortReason(signal);
      executable = output;
      return output;
    } catch (cause: unknown) {
      const ownsRoot = operationRoot !== undefined && root === operationRoot;
      if (operationRoot !== undefined) {
        if (ownsRoot) await cleanupRoot(operationRoot);
        else await rm(operationRoot, { recursive: true, force: true });
      }
      throw cause;
    }
  };

  const beginCompilation = (): ProcessReaderCompilation => {
    const controller = new AbortController();
    const operation: ProcessReaderCompilation = {
      controller,
      promise: runCompilation(controller.signal).finally(() => {
        operation.settled = true;
        if (compilation === operation) compilation = undefined;
      }),
      waiters: 0,
      aborting: false,
      settled: false,
    };
    compilation = operation;
    return operation;
  };

  const compile = async (signal?: AbortSignal): Promise<string> => {
    if (closed) throw new Error("Darwin process token reader is closed");
    signal?.throwIfAborted();
    while (true) {
      if (closed) throw new Error("Darwin process token reader is closed");
      signal?.throwIfAborted();
      if (executable !== undefined) return executable;
      if (compilation === undefined && root !== undefined) {
        await cleanupRoot();
        continue;
      }
      let operation = compilation;
      if (operation?.aborting === true) {
        try {
          await waitForCompilation(operation.promise, signal);
        } catch (cause: unknown) {
          if (signal !== undefined && isExpectedAbort(cause, signal))
            throw cause;
        }
        continue;
      }
      operation ??= beginCompilation();
      operation.waiters += 1;
      try {
        return await waitForCompilation(operation.promise, signal);
      } finally {
        operation.waiters -= 1;
        if (
          operation.waiters === 0 &&
          !operation.settled &&
          !operation.aborting
        ) {
          operation.aborting = true;
          operation.controller.abort();
          await operation.promise.catch(() => undefined);
        }
      }
    }
  };

  const query = async <Value>(
    arguments_: readonly string[],
    schema: z.ZodType<Value>,
    description: string,
    signal?: AbortSignal,
  ) => {
    signal?.throwIfAborted();
    const binary = await compile(signal);
    const output = await execFileOutput(binary, arguments_, {
      timeout: 15_000,
      stopSignal: "SIGKILL",
      ...(signal === undefined ? {} : { signal }),
    });
    signal?.throwIfAborted();
    const decoded = safeParseJson(output.stdout);
    if (!decoded.ok)
      throw invalidResponse(
        `${description} returned invalid JSON: ${decoded.error}`,
        output,
        decoded.cause,
      );
    const parsed = schema.safeParse(decoded.value);
    if (!parsed.success)
      throw invalidResponse(
        `${description} returned an invalid response`,
        output,
        parsed.error,
      );
    return { data: parsed.data, output };
  };

  const read = async (
    processes: readonly ProcessTableEntry[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<number, ProcessRunTokenObservation>> => {
    signal?.throwIfAborted();
    if (processes.length === 0) return new Map();
    const pids = processes.map(({ pid }) => String(pid));
    const { data, output } = await query(
      pids,
      responseSchema,
      "macOS process token helper",
      signal,
    );
    const requested = new Set(processes.map(({ pid }) => pid));
    const observations = new Map<number, ProcessRunTokenObservation>();
    for (const result of data.results) {
      if (!requested.has(result.pid) || observations.has(result.pid))
        throw invalidResponse(
          "macOS process token helper returned an unexpected PID set",
          output,
        );
      observations.set(
        result.pid,
        result.state === "readable"
          ? { state: "readable", runId: result.run_id }
          : {
              state: "unavailable",
              reason:
                result.reason ?? "process token observation is unavailable",
            },
      );
    }
    if (observations.size !== requested.size)
      throw invalidResponse(
        "macOS process token helper returned an incomplete PID set",
        output,
      );
    return observations;
  };

  const identities = async (
    processes: readonly ProcessTableEntry[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<number, ProcessIdentityObservation>> => {
    signal?.throwIfAborted();
    if (processes.length === 0) return new Map();
    const pids = processes.map(({ pid }) => String(pid));
    const { data, output } = await query(
      ["--identities", ...pids],
      identityResponseSchema,
      "macOS process identity helper",
      signal,
    );
    const requested = new Set(processes.map(({ pid }) => pid));
    const observations = new Map<number, ProcessIdentityObservation>();
    for (const result of data.results) {
      if (!requested.has(result.pid) || observations.has(result.pid))
        throw invalidResponse(
          "macOS process identity helper returned an unexpected PID set",
          output,
        );
      observations.set(
        result.pid,
        result.state === "readable"
          ? { state: "readable", identity: result.identity }
          : { state: "unavailable", reason: result.reason },
      );
    }
    if (observations.size !== requested.size)
      throw invalidResponse(
        "macOS process identity helper returned an incomplete PID set",
        output,
      );
    return observations;
  };

  const baseline = async (
    signal?: AbortSignal,
  ): Promise<ProcessOwnershipBaseline> => {
    signal?.throwIfAborted();
    const { data, output } = await query(
      ["--baseline"],
      baselineResponseSchema,
      "macOS process identity baseline",
      signal,
    );
    if (data.failure !== undefined)
      throw invalidResponse(
        `macOS process identity snapshot failed: ${data.failure}`,
        output,
      );
    const identities = new Map<number, string>();
    for (const result of data.results) {
      if (identities.has(result.pid))
        throw invalidResponse(
          "macOS process identity baseline returned a duplicate PID",
          output,
        );
      if (result.state !== "readable")
        throw invalidResponse(
          `process identity snapshot is unavailable for PID ${String(result.pid)}: ${result.reason}`,
          output,
        );
      identities.set(result.pid, result.identity);
    }
    if (!identities.has(process.pid))
      throw invalidResponse(
        "macOS process identity baseline omitted REA's current process",
        output,
      );
    return [...identities].map(([pid, identity]) => ({ pid, identity }));
  };

  const processes = async (
    signal?: AbortSignal,
  ): Promise<readonly ProcessTableEntry[]> => {
    const { data, output } = await query(
      ["--metadata"],
      metadataResponseSchema,
      "macOS process metadata snapshot",
      signal,
    );
    if (data.failure !== undefined)
      throw invalidResponse(
        `macOS process metadata snapshot failed: ${data.failure}`,
        output,
      );
    const seen = new Set<number>();
    const entries: ProcessTableEntry[] = [];
    for (const result of data.results) {
      if (seen.has(result.pid))
        throw invalidResponse(
          "macOS process metadata snapshot returned a duplicate PID",
          output,
        );
      seen.add(result.pid);
      entries.push({
        pid: result.pid,
        parentPid: result.parent_pid,
        processGroupId: result.process_group_id,
        uid: result.uid,
        // BSD SZOMB is 5; other p_stat values remain source values, not ps flags.
        state: result.status === 5 ? "Z" : `bsd:${String(result.status)}`,
        command: null,
      });
    }
    if (!seen.has(process.pid))
      throw invalidResponse(
        "macOS process metadata snapshot omitted REA's current process",
        output,
      );
    return entries;
  };

  const close = (): Promise<void> => {
    if (closePromise !== undefined) return closePromise;
    closed = true;
    const pendingClose = (async () => {
      const operation = compilation;
      if (operation !== undefined && !operation.settled) {
        operation.aborting = true;
        operation.controller.abort();
        await operation.promise.catch(() => undefined);
      }
      await cleanupRoot();
    })().catch((cause: unknown) => {
      if (closePromise === pendingClose) closePromise = undefined;
      throw cause;
    });
    closePromise = pendingClose;
    return closePromise;
  };

  return { read, identities, baseline, processes, prepare: compile, close };
};
