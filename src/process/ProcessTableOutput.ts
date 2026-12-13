import { execFileOutput, execFileOutputFailure } from "./ExecFileOutput.js";

/** Preserve ps streams; only missing selected PIDs are a successful empty lookup. */
export const readProcessTableOutput = async (
  fields: string,
  options: {
    readonly pids?: readonly number[];
    readonly signal?: AbortSignal;
    readonly environment?: NodeJS.ProcessEnv;
  } = {},
): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  if (options.pids?.length === 0) return { stdout: "", stderr: "" };
  try {
    return await execFileOutput(
      "ps",
      options.pids === undefined
        ? ["-axo", fields]
        : ["-o", fields, "-p", options.pids.join(",")],
      {
        stopSignal: "SIGKILL",
        ...(options.environment === undefined
          ? {}
          : { env: options.environment }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
    );
  } catch (cause: unknown) {
    const failure = execFileOutputFailure(cause);
    if (
      options.pids !== undefined &&
      failure?.code === 1 &&
      failure.stdout === "" &&
      failure.stderr === ""
    )
      return { stdout: failure.stdout, stderr: failure.stderr };
    throw cause;
  }
};
