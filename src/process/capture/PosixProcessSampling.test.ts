import { beforeEach, expect, it, vi } from "vitest";
import { readProcessTableOutput } from "../ProcessTableOutput.js";
import { systemProcessOwnershipHost } from "../ProcessOwnershipObservation.js";
import {
  readPosixProcessIdentity,
  samplePosixProcessTree,
} from "./PosixProcessSampling.js";

vi.mock("../ProcessTableOutput.js", () => ({
  readProcessTableOutput: vi.fn(),
}));
vi.mock("../ProcessOwnershipObservation.js", () => ({
  systemProcessOwnershipHost: {
    get platform() {
      return "linux";
    },
    listProcesses: vi.fn(),
  },
}));

const read = vi.mocked(readProcessTableOutput);
const nativeRead = vi.mocked(systemProcessOwnershipHost.listProcesses);
const root = 1_000_000_007;
const child = root + 1;
const grandchild = root + 2;
const foreign = root + 3;
const self = `${String(process.pid)} 1 ${String(process.pid)} 0\n`;
const rootRow = `${String(root)} 1 ${String(root)} ${String(root)}`;
const childRow = `${String(child)} ${String(root)} ${String(root)} ${String(root)}`;
const metadata = `${self}${String(foreign)} 1 1 1\n${String(grandchild)} ${String(child)} ${String(root)} ${String(root)}\n${childRow}\n${rootRow}\n`;
const output = (stdout: string) => ({ stdout, stderr: "" });

beforeEach(() => {
  vi.restoreAllMocks();
  read.mockReset();
  read.mockRejectedValue(new Error("Unexpected process query"));
  nativeRead.mockReset();
  nativeRead.mockRejectedValue(new Error("Unexpected native process query"));
});

const useNativeMetadata = () => {
  vi.spyOn(systemProcessOwnershipHost, "platform", "get").mockReturnValue(
    "darwin",
  );
  nativeRead.mockResolvedValue([
    {
      pid: child,
      parentPid: root,
      processGroupId: root,
      state: "bsd:3",
      command: null,
    },
    {
      pid: foreign,
      parentPid: 1,
      processGroupId: 1,
      state: "bsd:3",
      command: null,
    },
    {
      pid: root,
      parentPid: 1,
      processGroupId: root,
      state: "bsd:3",
      command: null,
    },
  ]);
};

it("selects Darwin samples from native metadata and reads only bounded scoped ps details", async () => {
  useNativeMetadata();
  const signal = new AbortController().signal;
  read
    .mockResolvedValueOnce(output(`${childRow}\n${rootRow}\n`))
    .mockResolvedValueOnce(output(`${childRow} child\n${rootRow} root\n`));
  expect(await samplePosixProcessTree(root, 2, signal)).toEqual([
    {
      pid: root,
      parent_pid: 1,
      process_group_id: root,
      session_id: root,
      command: "root",
    },
    {
      pid: child,
      parent_pid: root,
      process_group_id: root,
      session_id: root,
      command: "child",
    },
  ]);
  expect(nativeRead.mock.calls).toEqual([[signal]]);
  expect(read.mock.calls).toEqual([
    ["pid=,ppid=,pgid=,sess=", { signal, pids: [root, child] }],
    ["pid=,ppid=,pgid=,sess=,command=", { signal, pids: [root, child] }],
  ]);
});

it.each(["parent", "group"])(
  "discards a Darwin selection after its native %s relationship changed",
  async (field) => {
    useNativeMetadata();
    const changed =
      field === "parent"
        ? `${String(child)} 1 ${String(root)} ${String(root)}`
        : `${String(child)} ${String(root)} ${String(child)} ${String(root)}`;
    read
      .mockResolvedValueOnce(output(`${rootRow}\n${changed}\n`))
      .mockResolvedValueOnce(output(`${rootRow} root\n`));
    const samples = await samplePosixProcessTree(
      root,
      2,
      new AbortController().signal,
    );
    expect(samples.map(({ pid }) => pid)).toEqual([root]);
    expect(read.mock.calls[1]?.[1]?.pids).toEqual([root]);
  },
);

it("does not read commands when all Darwin selections disappeared", async () => {
  useNativeMetadata();
  read.mockResolvedValueOnce(output(""));
  expect(
    await samplePosixProcessTree(root, 2, new AbortController().signal),
  ).toEqual([]);
  expect(read).toHaveBeenCalledTimes(1);
});

it("retains a native metadata failure without falling back to global ps", async () => {
  useNativeMetadata();
  const failure = new Error("native snapshot unavailable");
  nativeRead.mockRejectedValueOnce(failure);
  await expect(
    samplePosixProcessTree(root, 2, new AbortController().signal),
  ).rejects.toBe(failure);
  expect(read).not.toHaveBeenCalled();
});

it("does not start scoped queries after native metadata completes under cancellation", async () => {
  useNativeMetadata();
  const controller = new AbortController();
  const reason = new Error("cancel native sample");
  nativeRead.mockImplementationOnce(async () => {
    controller.abort(reason);
    return [];
  });
  await expect(samplePosixProcessTree(root, 2, controller.signal)).rejects.toBe(
    reason,
  );
  expect(read).not.toHaveBeenCalled();
});

it("retains exact command text only for the bounded subtree and original PID order", async () => {
  const signal = new AbortController().signal;
  read
    .mockResolvedValueOnce(output(metadata))
    .mockResolvedValueOnce(
      output(
        `${childRow} child --literal=$value\n${rootRow} node --arg="a b"\n`,
      ),
    );
  expect(await samplePosixProcessTree(root, 2, signal)).toEqual([
    {
      pid: root,
      parent_pid: 1,
      process_group_id: root,
      session_id: root,
      command: 'node --arg="a b"',
    },
    {
      pid: child,
      parent_pid: root,
      process_group_id: root,
      session_id: root,
      command: "child --literal=$value",
    },
  ]);
  expect(read.mock.calls).toEqual([
    ["pid=,ppid=,pgid=,sess=", { signal }],
    ["pid=,ppid=,pgid=,sess=,command=", { signal, pids: [root, child] }],
  ]);
});

it.each([
  ["parent", `${String(child)} 1 ${String(root)} ${String(root)}`],
  [
    "group",
    `${String(child)} ${String(root)} ${String(child)} ${String(root)}`,
  ],
  [
    "session",
    `${String(child)} ${String(root)} ${String(root)} ${String(child)}`,
  ],
])(
  "does not attribute a command after the %s identity changed",
  async (_, changed) => {
    read
      .mockResolvedValueOnce(output(metadata))
      .mockResolvedValueOnce(
        output(`${rootRow} original\n${changed} replaced\n`),
      );
    expect(
      await samplePosixProcessTree(root, 2, new AbortController().signal),
    ).toEqual([
      {
        pid: root,
        parent_pid: 1,
        process_group_id: root,
        session_id: root,
        command: "original",
      },
    ]);
  },
);

it.each([
  ["malformed", `${self}invalid row\n`],
  ["duplicate", `${self}${rootRow}\n${rootRow}\n`],
  ["missing current process", `${rootRow}\n`],
])("preserves %s snapshot output as a named failure", async (_, stdout) => {
  read.mockResolvedValueOnce({ stdout, stderr: "producer diagnostic" });
  await expect(
    samplePosixProcessTree(root, 2, new AbortController().signal),
  ).rejects.toMatchObject({
    _tag: "AnalysisOutputError",
    capturedOutput: { stdout, stderr: "producer diagnostic", truncated: false },
  });
});

it("rejects a command observation for an unrequested process", async () => {
  read
    .mockResolvedValueOnce(output(metadata))
    .mockResolvedValueOnce(output(`${String(foreign)} 1 1 1 unrelated\n`));
  await expect(
    samplePosixProcessTree(root, 1, new AbortController().signal),
  ).rejects.toMatchObject({
    _tag: "AnalysisOutputError",
    reason: expect.stringContaining("unrequested sample PID"),
  });
});

it("does not fetch commands when the root and descendants are absent", async () => {
  read.mockResolvedValueOnce(output(self));
  expect(
    await samplePosixProcessTree(root, 2, new AbortController().signal),
  ).toEqual([]);
  expect(read).toHaveBeenCalledTimes(1);
});

it("reads a scoped root identity without requesting command text", async () => {
  const signal = new AbortController().signal;
  read.mockResolvedValueOnce(output(`${rootRow}\n`));
  expect(await readPosixProcessIdentity(root, signal)).toEqual({
    pid: root,
    parent_pid: 1,
    process_group_id: root,
    session_id: root,
  });
  expect(read.mock.calls).toEqual([
    ["pid=,ppid=,pgid=,sess=", { signal, pids: [root] }],
  ]);
});

it.each(["before", "completion"])(
  "preserves cancellation %s a query",
  async (phase) => {
    const controller = new AbortController();
    const reason = new Error("stop the sampler query");
    if (phase === "before") controller.abort(reason);
    read.mockImplementationOnce(async () => {
      controller.abort(reason);
      return output(metadata);
    });
    await expect(
      samplePosixProcessTree(root, 2, controller.signal),
    ).rejects.toBe(reason);
    expect(read).toHaveBeenCalledTimes(phase === "before" ? 0 : 1);
  },
);

it("retains a selected-query resource failure without falling back to a global command scan", async () => {
  const failure = Object.assign(new Error("argument capacity"), {
    code: "E2BIG",
  });
  read.mockResolvedValueOnce(output(metadata)).mockRejectedValueOnce(failure);
  await expect(
    samplePosixProcessTree(root, 2, new AbortController().signal),
  ).rejects.toBe(failure);
  expect(read).toHaveBeenCalledTimes(2);
});
