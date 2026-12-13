import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { cleanupOwnedProcessGroup } from "../../../src/process/ProcessOwnership.js";
import { readProcessTableOutput } from "../../../src/process/ProcessTableOutput.js";
import {
  createSystemProcessOwnershipHost,
  observeOwnedProcessLineage,
} from "../../../src/process/ProcessOwnershipObservation.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const posix = it.skipIf(process.platform === "win32");
const targetPid = 1_000_000_007;
const uid = process.getuid?.() ?? 0;
const selfRow = `${String(process.pid)} ${String(process.ppid)} ${String(process.pid)} ${String(uid)} S`;
const targetRow = `${String(targetPid)} ${String(process.pid)} ${String(targetPid)} ${String(uid)} S`;
const command = "/fixture/launcher with spaces --literal=$value";
const ownership = {
  runId: "listing-fixture-run",
  leaderPid: targetPid,
  processGroupId: targetPid,
  expectedParentPid: process.pid,
  expectedCommand: "/fixture/launcher with spaces",
};
const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

const fixture = async (
  options: {
    readonly metadata?: string;
    readonly detail?: string;
    readonly stderr?: string;
  } = {},
) => {
  const root = await createTestTempDirectory("rea-process-listing-");
  const trace = join(root, "queries.jsonl");
  const program = join(root, "ps-fixture.mjs");
  const executable = join(root, "ps");
  await writeFile(
    program,
    `import {appendFileSync} from "node:fs";
const args=process.argv.slice(2);
appendFileSync(${JSON.stringify(trace)},JSON.stringify(args)+"\\n");
const metadata=${JSON.stringify(options.metadata ?? `${selfRow}\n${targetRow}\n`)};
const detail=${JSON.stringify(options.detail ?? `${targetRow} ${command}\n`)};
if(args.length===2&&args[0]==="-axo"&&args[1]==="pid=,ppid=,pgid=,uid=,stat=")process.stdout.write(metadata);
else if(args.length===4&&args[0]==="-o"&&args[1]==="pid=,ppid=,pgid=,uid=,stat=,command="&&args[2]==="-p"&&args[3]===${JSON.stringify(String(targetPid))})process.stdout.write(detail);
else if(args.length===4&&args[0]==="-o"&&args[1]==="pid=,ppid=,pgid=,uid=,stat=,command="&&args[2]==="-p"&&args[3]===${JSON.stringify([targetPid, process.pid].join(","))})process.stdout.write(detail+${JSON.stringify(`${selfRow} /fixture/controller\n`)});
else {process.stderr.write("Unmodeled ps invocation: "+JSON.stringify(args));process.exit(2)}
process.stderr.write(${JSON.stringify(options.stderr ?? "")});
`,
  );
  await writeFile(
    executable,
    `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(program)} "$@"\n`,
  );
  await chmod(executable, 0o700);
  // These controls exercise the ps wire protocol; Darwin's global metadata
  // snapshot has its own native producer and boundary checks.
  const original = createSystemProcessOwnershipHost("linux", {
    PATH: root,
  });
  onTestFinished(() => original.close?.());
  const signalGroup = vi.fn();
  return {
    host: { ...original, signalGroup },
    environment: { PATH: root },
    signalGroup,
    async queries(): Promise<unknown[]> {
      return (await readFile(trace, "utf8"))
        .trim()
        .split("\n")
        .map((line): unknown => JSON.parse(line));
    },
  };
};

describe("process listing protocol", () => {
  posix(
    "keeps command text unknown in metadata and preserves a selected command",
    async () => {
      const { host, queries } = await fixture();
      const rows = await host.listProcesses();
      expect(rows.map(({ command }) => command)).toEqual([null, null]);
      expect(rows.find(({ pid }) => pid === targetPid)).toMatchObject({
        parentPid: process.pid,
        processGroupId: targetPid,
        uid,
        state: "S",
      });
      expect(await host.processByPid?.(targetPid)).toMatchObject({
        pid: targetPid,
        command,
      });
      expect(await queries()).toEqual([
        ["-axo", "pid=,ppid=,pgid=,uid=,stat="],
        ["-o", "pid=,ppid=,pgid=,uid=,stat=,command=", "-p", String(targetPid)],
      ]);
    },
  );

  posix.each([
    ["empty", ""],
    ["malformed", `${selfRow}\ninvalid record\n`],
    ["unsafe identifiers", `${selfRow}\n9007199254740993 1 1 0 S\n`],
    ["UID overflow", `${selfRow}\n${String(targetPid)} 1 1 4294967296 S\n`],
    [
      "signed UID overflow",
      `${selfRow}\n${String(targetPid)} 1 1 -2147483649 S\n`,
    ],
    ["duplicate PID", `${selfRow}\n${selfRow}\n`],
    ["missing REA", `${targetRow}\n`],
    ["unexpected command column", `${selfRow} unrequested-command\n`],
  ])(
    "retains %s metadata output as an inspection failure",
    async (_, stdout) => {
      const { host, signalGroup } = await fixture({
        metadata: stdout,
        stderr: "producer diagnostic\n",
      });
      await expect(host.listProcesses()).rejects.toMatchObject({
        _tag: "AnalysisOutputError",
        capturedOutput: {
          stdout,
          stderr: "producer diagnostic\n",
          truncated: false,
        },
      });
      expect(signalGroup).not.toHaveBeenCalled();
    },
  );

  posix("rejects a different PID in a selected response", async () => {
    const { host } = await fixture({ detail: `${selfRow} wrong-process\n` });
    await expect(host.processByPid?.(targetPid)).rejects.toMatchObject({
      _tag: "AnalysisOutputError",
      reason: expect.stringContaining("different PID"),
    });
  });

  it.skipIf(process.platform !== "darwin")(
    "normalizes the signed Darwin UID display to its native uint32 identity",
    async () => {
      const nobody = `${String(targetPid)} 1 ${String(targetPid)} -2 S`;
      const { environment, queries } = await fixture({
        detail: `${nobody} ${command}\n`,
      });
      const host = createSystemProcessOwnershipHost("darwin", environment);
      onTestFinished(() => host.close?.());
      expect(await host.processByPid?.(targetPid)).toMatchObject({
        uid: 4_294_967_294,
        command,
      });
      expect(await queries()).toEqual([
        ["-o", "pid=,ppid=,pgid=,uid=,stat=,command=", "-p", String(targetPid)],
      ]);
    },
  );

  posix(
    "retains a PID list and distinguishes an explicit empty selection",
    async () => {
      const { environment, host, queries } = await fixture();
      expect(
        await readProcessTableOutput("pid=,ppid=,pgid=,uid=,stat=,command=", {
          pids: [targetPid, process.pid],
          environment,
        }),
      ).toEqual({
        stdout: `${targetRow} ${command}\n${selfRow} /fixture/controller\n`,
        stderr: "",
      });
      await host.listProcesses();
      const prior = await queries();
      expect(prior).toHaveLength(2);
      expect(prior[0]).toEqual([
        "-o",
        "pid=,ppid=,pgid=,uid=,stat=,command=",
        "-p",
        [targetPid, process.pid].join(","),
      ]);
      expect(
        await readProcessTableOutput("pid=,ppid=,pgid=,uid=,stat=", {
          pids: [],
          environment,
        }),
      ).toEqual({ stdout: "", stderr: "" });
      expect(await queries()).toEqual(prior);
    },
  );
});

describe("launcher command proof after metadata listing", () => {
  posix(
    "checks the selected command before accepting owned lineage",
    async () => {
      const { host, queries, signalGroup } = await fixture();
      const observed = await observeOwnedProcessLineage(ownership, {
        ...host,
        runTokens: async (entries) =>
          new Map(
            entries.map(({ pid }) => [
              pid,
              { state: "readable" as const, runId: ownership.runId },
            ]),
          ),
      });
      expect(observed).toMatchObject({
        status: "verified",
        lineage: { launcherPid: targetPid, descendants: [] },
      });
      expect(await queries()).toHaveLength(2);
      expect(signalGroup).not.toHaveBeenCalled();
    },
  );

  posix.each([
    ["command mismatch", `${targetRow} /fixture/different-launcher\n`],
    [
      "changed parent",
      `${String(targetPid)} ${String(process.ppid)} ${String(targetPid)} ${String(uid)} S ${command}\n`,
    ],
    ["unavailable command", ""],
  ])("refuses signals after %s", async (_, detail) => {
    const { host, signalGroup } = await fixture({ detail });
    const result = await cleanupOwnedProcessGroup(ownership, host);
    expect(result.cleaned).toBe(false);
    if (result.cleaned) throw new Error("Unexpected ownership proof");
    expect(result.reason).toMatch(/command identity|identity changed|exited/u);
    expect(signalGroup).not.toHaveBeenCalled();
  });
});
