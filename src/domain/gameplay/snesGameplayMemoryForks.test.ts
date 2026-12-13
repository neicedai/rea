import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const point = (state: Pick<State, "index">) => `snes-state:${state.index}`;
const writeRef = (state: State, position = 0) =>
  `/discovery/ram_writes/${state.ram_writes[position]}`;
const defaultPrefix = [0xa9, 1, 0x8d, 0, 9, 0xad, 0x18, 0x42];
async function fixture(
  left: readonly number[],
  options: { prefix?: readonly number[]; right?: readonly number[] } = {},
) {
  const prefix = options.prefix ?? defaultPrefix,
    right = options.right ?? [0xad, 0, 9, 0xdb],
    rightAddress = 0x808000 + prefix.length + 2,
    leftAddress = rightAddress + right.length,
    { raw, source } = await snesStateChangeFixture([
      ...prefix,
      0xd0,
      right.length,
      ...right,
      ...left,
    ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    path = new SnesGameplayLocalPath(graph),
    memory = new SnesGameplayLocalMemory(
      graph,
      path,
      new SnesGameplayMemoryGraph(graph),
    ),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, `ev_${"d".repeat(64)}`),
    );
  for (const flow of report.memory_flows)
    for (const reference of flow.source_refs) {
      let value: unknown = raw;
      for (const part of reference.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, reference).not.toBeUndefined();
    }
  return {
    raw,
    graph,
    states,
    source,
    path,
    memory,
    report,
    leftAddress,
    rightAddress,
  };
}

it("keeps the prefix writer separate from the sibling update and retains each arm's own rule chain", async () => {
  const {
      states,
      graph,
      source,
      path,
      memory,
      report,
      leftAddress,
      rightAddress,
    } = await fixture([0xee, 0, 9, 0xad, 0, 9, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb], {
      right: [0xad, 0, 9, 0xc9, 1, 0xf0, 1, 0xdb, 0xdb],
    }),
    prefix = states.find((state) => state.instruction.mnemonic === "STA")!,
    update = states.find((state) => state.address === leftAddress)!,
    leftRead = states.find((state) => state.address === leftAddress + 3)!,
    rightRead = states.find((state) => state.address === rightAddress)!,
    readFlow = (state: State) =>
      report.memory_flows.find((flow) => flow.read_point_id === point(state))!;
  expect(readFlow(update).write_ref).toBe(writeRef(prefix));
  expect(readFlow(leftRead).write_ref).toBe(writeRef(update));
  expect(readFlow(rightRead).write_ref).toBe(writeRef(prefix));
  expect(readFlow(rightRead).source_refs).not.toContain(writeRef(update));
  expect(memory.read(update, 0)).toBeUndefined();
  expect(memory.read(rightRead, 0)).toBeUndefined();
  expect(memory.read(leftRead, 0)?.state.index).toBe(update.index);
  expect(path.compare(prefix.index, rightRead.index)).toBeNull();
  expect(
    source.local_paths!.some(
      (chain) =>
        chain.includes(point(prefix)) && chain.includes(point(rightRead)),
    ),
  ).toBe(false);
  expect(
    graph.edges
      .filter(
        (edge) =>
          edge.from_state ===
          states.find((state) => state.instruction.mnemonic === "BNE")!.index,
      )
      .map((edge) => edge.admission),
  ).toEqual(["followed", "followed"]);
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (rule) =>
        rule.relation === "state-update-chain" &&
        rule.state_changes.some((part) =>
          part.source_refs.includes(writeRef(update)),
        ),
    ),
  ).toBe(true);
  const order = report.memory_flows.map((flow) =>
    graph.states.findIndex((state) => point(state) === flow.read_point_id),
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

it("keeps a same-value physical overwrite local to its arm despite the retained older numeric witness", async () => {
  const { states, graph, memory, report, leftAddress, rightAddress } =
      await fixture([0xa9, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xdb]),
    prefix = states.find(
      (state) =>
        state.instruction.mnemonic === "STA" && state.address < leftAddress,
    )!,
    overwrite = states.find((state) => state.address === leftAddress + 2)!,
    leftRead = states.find((state) => state.address === leftAddress + 5)!,
    rightRead = states.find((state) => state.address === rightAddress)!;
  expect(graph.ram_writes.map((write) => write.value)).toEqual([1, 1]);
  expect(leftRead.data_reads[0]).toMatchObject({
    source: "ram",
    write_index: prefix.ram_writes[0],
    value: 1,
  });
  expect(
    report.memory_flows.find((flow) => flow.read_point_id === point(leftRead))!
      .write_ref,
  ).toBe(writeRef(overwrite));
  expect(
    report.memory_flows.find((flow) => flow.read_point_id === point(rightRead))!
      .write_ref,
  ).toBe(writeRef(prefix));
  expect(memory.read(leftRead, 0)?.write.index).toBe(overwrite.ram_writes[0]);
});

it("confines an uncertain overlapping write to its own arm while preserving the sibling prefix", async () => {
  const { states, report, leftAddress, rightAddress } = await fixture([
      0xa9, 2, 0x9d, 0, 9, 0xad, 0, 9, 0xdb,
    ]),
    invalidating = states.find((state) => state.address === leftAddress + 2)!,
    leftRead = states.find((state) => state.address === leftAddress + 5)!,
    rightRead = states.find((state) => state.address === rightAddress)!,
    prefix = states.find(
      (state) =>
        state.instruction.mnemonic === "STA" && state.address < leftAddress,
    )!;
  expect(invalidating.ram_invalidations.length).toBeGreaterThan(0);
  expect(
    report.memory_flows.some((flow) => flow.read_point_id === point(leftRead)),
  ).toBe(false);
  expect(
    report.memory_flows.find((flow) => flow.read_point_id === point(rightRead))!
      .write_ref,
  ).toBe(writeRef(prefix));
});

it("keeps both high-first word result writes separate from the sibling prefix", async () => {
  const { states, report, memory, leftAddress, rightAddress } = await fixture(
      [0xee, 0, 9, 0xad, 0, 9, 0xdb],
      { prefix: [0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0, 9, 0xad, 0x18, 0x42] },
    ),
    prefix = states.find((state) => state.instruction.mnemonic === "STA")!,
    update = states.find((state) => state.address === leftAddress)!,
    leftRead = states.find((state) => state.address === leftAddress + 3)!,
    rightRead = states.find((state) => state.address === rightAddress)!,
    refs = (state: State) =>
      report.memory_flows
        .filter((flow) => flow.read_point_id === point(state))
        .map((flow) => flow.write_ref);
  expect(refs(update)).toEqual([writeRef(prefix), writeRef(prefix, 1)]);
  expect(refs(leftRead)).toEqual([writeRef(update, 1), writeRef(update)]);
  expect(refs(rightRead)).toEqual([writeRef(prefix), writeRef(prefix, 1)]);
  expect(memory.read(update, 0)).toBeUndefined();
  expect(memory.read(update, 1)).toBeUndefined();
  expect(memory.read(leftRead, 0)?.write.index).toBe(update.ram_writes[1]);
  expect(memory.read(leftRead, 1)?.write.index).toBe(update.ram_writes[0]);
});

it("keeps nested arm updates separate from the enclosing and outer sibling prefixes", async () => {
  const { states, memory, report, leftAddress, rightAddress } = await fixture([
      0xee, 0, 9, 0xad, 0x19, 0x42, 0xd0, 4, 0xad, 0, 9, 0xdb, 0xee, 0, 9, 0xad,
      0, 9, 0xdb,
    ]),
    at = (address: number) =>
      states.find((state) => state.address === address)!,
    prefix = states.find((state) => state.instruction.mnemonic === "STA")!,
    outerUpdate = at(leftAddress),
    innerUpdate = at(leftAddress + 12),
    innerLeftRead = at(leftAddress + 15),
    innerRightRead = at(leftAddress + 8),
    outerRightRead = at(rightAddress),
    ref = (state: State) =>
      report.memory_flows.find((flow) => flow.read_point_id === point(state))!
        .write_ref;
  expect(ref(outerUpdate)).toBe(writeRef(prefix));
  expect(ref(innerUpdate)).toBe(writeRef(outerUpdate));
  expect(ref(innerLeftRead)).toBe(writeRef(innerUpdate));
  expect(ref(innerRightRead)).toBe(writeRef(outerUpdate));
  expect(ref(outerRightRead)).toBe(writeRef(prefix));
  expect(memory.read(innerRightRead, 0)).toBeUndefined();
  expect(memory.read(innerLeftRead, 0)?.state.index).toBe(innerUpdate.index);
  expect(memory.read(outerRightRead, 0)).toBeUndefined();
});

it("admits sparse memo and proof work before growth without modifying source", async () => {
  const { graph, path } = await fixture([0xee, 0, 9, 0xad, 0, 9, 0xdb]),
    before = JSON.stringify(graph);
  for (const phase of [
    "snes-memory-writer-work",
    "snes-memory-writer-memo-entry",
    "snes-memory-writer-write-proof",
    "snes-memory-writer-proof-work",
  ]) {
    const failure = new Error(phase),
      reached: string[] = [];
    expect(
      () =>
        new SnesGameplayLocalMemory(
          graph,
          path,
          new SnesGameplayMemoryGraph(graph),
          {
            reserve(_bytes, actual) {
              reached.push(actual);
              if (actual === phase) throw failure;
            },
          },
        ),
    ).toThrow(failure);
    expect(reached.at(-1)).toBe(phase);
    expect(JSON.stringify(graph)).toBe(before);
  }
});
