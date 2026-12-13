import { AnalysisOutputError } from "../../domain/analysisErrorCore.js";
import { systemProcessOwnershipHost } from "../ProcessOwnershipObservation.js";
import { readProcessTableOutput } from "../ProcessTableOutput.js";

/** Process relationships observed independently of command display text. */
export interface PosixProcessIdentity {
  readonly pid: number;
  readonly parent_pid: number;
  readonly process_group_id: number | null;
  readonly session_id: number | null;
}

interface ParsedProcess extends PosixProcessIdentity {
  readonly command: string | null;
}

interface PosixProcessSample extends PosixProcessIdentity {
  readonly command: string;
}

type ProcessQuery =
  | { readonly kind: "metadata"; readonly pids?: readonly number[] }
  | { readonly kind: "commands"; readonly pids: readonly number[] };

const readProcesses = async (
  query: ProcessQuery,
  signal: AbortSignal,
): Promise<readonly ParsedProcess[]> => {
  signal.throwIfAborted();
  const output = await readProcessTableOutput(
    query.kind === "metadata"
      ? "pid=,ppid=,pgid=,sess="
      : "pid=,ppid=,pgid=,sess=,command=",
    { signal, ...(query.pids === undefined ? {} : { pids: query.pids }) },
  );
  signal.throwIfAborted();
  const invalid = (reason: string) =>
    new AnalysisOutputError("capture_process_scenario", reason, {
      capturedOutput: { ...output, truncated: false },
    });
  const pattern =
    query.kind === "metadata"
      ? /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/u
      : /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u;
  const requested = query.pids === undefined ? undefined : new Set(query.pids);
  const seen = new Set<number>();
  const rows: ParsedProcess[] = [];
  for (const line of output.stdout.split("\n")) {
    if (line.trim() === "") continue;
    const match = pattern.exec(line);
    if (match === null)
      throw invalid(`ps returned a malformed process sample: ${line}`);
    const [pid, parentPid, groupId, sessionId] = match.slice(1, 5).map(Number);
    if (
      pid === undefined ||
      parentPid === undefined ||
      groupId === undefined ||
      sessionId === undefined ||
      ![pid, parentPid, groupId, sessionId].every(
        (value) => Number.isSafeInteger(value) && value >= 0,
      )
    )
      throw invalid(`ps returned invalid sample identifiers: ${line}`);
    if (seen.has(pid))
      throw invalid(`ps returned a duplicate sample PID: ${String(pid)}`);
    if (requested !== undefined && !requested.has(pid))
      throw invalid(`ps returned an unrequested sample PID: ${String(pid)}`);
    seen.add(pid);
    if (pid === 0) continue;
    rows.push({
      pid,
      parent_pid: parentPid,
      process_group_id: groupId,
      session_id: sessionId === 0 ? null : sessionId,
      command: query.kind === "commands" ? (match[5] ?? "") : null,
    });
  }
  if (requested === undefined && !seen.has(process.pid))
    throw invalid("ps process snapshot omitted REA's current process");
  return rows.sort((left, right) => left.pid - right.pid);
};

/** Read one PTY root's relationships without retrieving its command line. */
export const readPosixProcessIdentity = async (
  pid: number,
  signal: AbortSignal,
): Promise<PosixProcessIdentity | undefined> => {
  const row = (
    await readProcesses({ kind: "metadata", pids: [pid] }, signal)
  ).find((row) => row.pid === pid);
  return row === undefined
    ? undefined
    : {
        pid: row.pid,
        parent_pid: row.parent_pid,
        process_group_id: row.process_group_id,
        session_id: row.session_id,
      };
};

/** Read commands only for the bounded subtree selected from a metadata snapshot. */
export const samplePosixProcessTree = async (
  rootPid: number,
  limit: number,
  signal: AbortSignal,
): Promise<readonly PosixProcessSample[]> => {
  signal.throwIfAborted();
  if (limit <= 0) return [];
  // Darwin's global ps census can remain in an uninterruptible kernel read
  // after SIGKILL. Reuse the native metadata owner to select the subtree;
  // scoped ps queries below retain the session and command observations.
  const nativeMetadata = systemProcessOwnershipHost.platform === "darwin";
  const rows: readonly ParsedProcess[] = nativeMetadata
    ? (await systemProcessOwnershipHost.listProcesses(signal)).map((row) => ({
        pid: row.pid,
        parent_pid: row.parentPid,
        process_group_id: row.processGroupId,
        session_id: null,
        command: null,
      }))
    : await readProcesses({ kind: "metadata" }, signal);
  signal.throwIfAborted();
  const rowByPid = new Map(rows.map((row) => [row.pid, row]));
  const children = new Map<number, number[]>();
  for (const row of rows) {
    const siblings = children.get(row.parent_pid) ?? [];
    siblings.push(row.pid);
    children.set(row.parent_pid, siblings);
  }
  const selected: ParsedProcess[] = [];
  const visited = new Set<number>();
  const queue = [rootPid];
  for (
    let index = 0;
    index < queue.length && selected.length < limit;
    index++
  ) {
    const pid = queue[index];
    if (pid === undefined || visited.has(pid)) continue;
    visited.add(pid);
    const row = rowByPid.get(pid);
    if (row !== undefined) selected.push(row);
    queue.push(...(children.get(pid) ?? []));
  }
  if (selected.length === 0) return [];
  let stableSelection = selected;
  if (nativeMetadata) {
    const scoped = new Map(
      (
        await readProcesses(
          { kind: "metadata", pids: selected.map(({ pid }) => pid) },
          signal,
        )
      ).map((row) => [row.pid, row]),
    );
    stableSelection = selected.flatMap((previous) => {
      const row = scoped.get(previous.pid);
      return row !== undefined &&
        row.parent_pid === previous.parent_pid &&
        row.process_group_id === previous.process_group_id
        ? [row]
        : [];
    });
  }
  if (stableSelection.length === 0) return [];
  const details = new Map(
    (
      await readProcesses(
        { kind: "commands", pids: stableSelection.map(({ pid }) => pid) },
        signal,
      )
    ).map((row) => [row.pid, row]),
  );
  const samples: PosixProcessSample[] = [];
  for (const selectedRow of stableSelection) {
    const row = details.get(selectedRow.pid);
    if (
      row === undefined ||
      row.command === null ||
      row.parent_pid !== selectedRow.parent_pid ||
      row.process_group_id !== selectedRow.process_group_id ||
      row.session_id !== selectedRow.session_id
    )
      continue;
    samples.push({ ...row, command: row.command });
  }
  return samples;
};
