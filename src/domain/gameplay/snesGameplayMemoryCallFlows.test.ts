import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { SnesGameplayMemoryWriters } from "./snesGameplayMemoryWriters.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const point = (state: State) => `snes-state:${state.index}`;
const stateRef = (state: State) => `/discovery/states/${state.index}`;
const writeRef = (state: State, position = 0) =>
  `/discovery/ram_writes/${state.ram_writes[position]}`;
const inputPrefix = [0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 0, 9];
async function fixture(
  caller: readonly number[],
  pieces: readonly (readonly [number, readonly number[]])[],
) {
  const bytes = snesCartridgeFixture({ copierHeader: true });
  for (const [offset, program] of pieces) bytes.set(program, 512 + offset);
  const { raw, source } = await snesStateChangeFixture(caller, { bytes });
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    memory = new SnesGameplayMemoryGraph(graph),
    writers = new SnesGameplayMemoryWriters(graph, memory),
    local = new SnesGameplayLocalMemory(
      graph,
      new SnesGameplayLocalPath(graph),
      memory,
    ),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, `ev_${"c".repeat(64)}`),
    );
  for (const flow of report.memory_flows)
    for (const reference of flow.source_refs) {
      let value: unknown = raw;
      for (const part of reference.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, reference).not.toBeUndefined();
    }
  return { raw, source, graph, states, memory, writers, local, report };
}
function at(states: readonly State[], address: number): State {
  const result = states.find((state) => state.address === address);
  if (result === undefined) throw new Error(`Missing decoded ${address}`);
  return result;
}

it("carries input RAM through nested physical JSR/JSL calls and exact returns without reviving symbolic input history", async () => {
  const { graph, source, states, memory, writers, local, report } =
      await fixture(
        [
          ...inputPrefix,
          0x20,
          0x40,
          0x80,
          0xad,
          0,
          9,
          0xc9,
          0x81,
          0xd0,
          1,
          0xdb,
        ],
        [
          [0x40, [0x22, 0x60, 0x80, 0x81, 0x60]],
          [0x8060, [0xee, 0, 9, 0x6b]],
        ],
      ),
    update = at(states, 0x818060),
    reload = at(states, 0x80800b),
    first = source.input_state_links![0]!,
    incoming = report.memory_flows.find(
      (flow) => flow.read_point_id === point(update),
    )!,
    returning = report.memory_flows.find(
      (flow) => flow.read_point_id === point(reload),
    )!,
    calls = states.filter((state) =>
      ["JSR", "JSL"].includes(state.instruction.mnemonic),
    ),
    returns = states.filter((state) =>
      ["RTS", "RTL"].includes(state.instruction.mnemonic),
    );
  expect(graph.call_frames).toHaveLength(2);
  expect(incoming.write_ref).toBe(first.write_ref);
  expect(returning.write_ref).toBe(writeRef(update));
  expect(incoming.qualification).toBe("local-path-last-writer");
  expect(returning.qualification).toBe("local-path-last-writer");
  for (const call of calls)
    expect(incoming.source_refs).toContain(`${stateRef(call)}/instruction`);
  for (const returned of returns) {
    const edge = graph.edges.find(
      (item) => item.from_state === returned.index,
    )!;
    expect(edge.frame_index).not.toBeNull();
    expect(incoming.source_refs).toContain(`/discovery/edges/${edge.index}`);
    expect(returning.source_refs).toContain(`/discovery/edges/${edge.index}`);
    expect(returning.source_refs).toContain(
      `${stateRef(returned)}/instruction`,
    );
    expect(returning.source_refs).toContain(
      `/discovery/call_frames/${edge.frame_index}`,
    );
    for (const index of edge.stack_reads)
      expect(returning.source_refs).toContain(
        `/discovery/stack_bytes/${index}`,
      );
  }
  expect(incoming.source_refs).not.toContain(writeRef(update));
  expect(
    [...memory.states()].some(
      (state) => calls.includes(state) || returns.includes(state),
    ),
  ).toBe(false);
  expect([...memory.mutationStates()]).toEqual(
    expect.arrayContaining([...calls, ...returns]),
  );
  expect(
    report.memory_flows.some((flow) =>
      returns.some((state) => flow.read_point_id === point(state)),
    ),
  ).toBe(false);
  expect(writers.before(update.index, 0x900)?.write).toBe(
    graph.ram_writes[at(states, 0x808005).ram_writes[0]!],
  );
  expect(local.read(update, 0)).toBeUndefined();
  expect(local.read(reload, 0)).toBeUndefined();
  expect(
    source.local_paths!.some(
      (path) =>
        path.includes(first.write_point_id) && path.includes(point(update)),
    ),
  ).toBe(false);
  expect(
    source.state_change_facts!.find((fact) => fact.point_id === point(update))!
      .register_inputs,
  ).toEqual([]);
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (rule) =>
        rule.relation === "state-update-chain" &&
        rule.state_changes.some((part) =>
          part.source_refs.includes(first.write_ref),
        ),
    ),
  ).toBe(true);
});

it("retires a same-value gameplay writer when an actual call push aliases its WRAM byte", async () => {
  const { graph, states, writers, local, report } = await fixture(
      [
        0xa9, 0x80, 0x8d, 0xf0, 0x1f, 0xa9, 1, 0x8d, 0, 9, 0x20, 0x40, 0x80,
        0xad, 0xf0, 0x1f, 0xad, 0, 9,
      ],
      [[0x40, [0xad, 0xf0, 0x1f, 0xad, 0, 9, 0x60]]],
    ),
    before = at(states, 0x808002),
    call = at(states, 0x80800a),
    pushed = graph.ram_writes[call.ram_writes[0]!]!,
    reads = states.filter(
      (state) =>
        state.instruction.mnemonic === "LDA" &&
        state.data_reads.some(
          (read) => read.source === "ram" && read.ram_offset === 0x1ff0,
        ),
    );
  expect(pushed).toMatchObject({
    ram_offset: 0x1ff0,
    value: 0x80,
    source: { kind: "stack" },
  });
  expect(graph.ram_writes[before.ram_writes[0]!]?.value).toBe(pushed.value);
  expect(reads).toHaveLength(2);
  for (const state of reads) {
    expect(state.data_reads[0]).toMatchObject({
      source: "ram",
      value: 0x80,
      write_index: before.ram_writes[0],
    });
    expect(writers.before(state.index, 0x1ff0)).toBeNull();
    expect(local.read(state, 0)).toBeUndefined();
  }
  expect(report.memory_flows.filter((flow) => flow.address === 0x1ff0)).toEqual(
    [],
  );
  expect(
    report.memory_flows.filter((flow) => flow.address === 0x900),
  ).toHaveLength(2);
  expect(
    graph.edges.find((edge) => edge.kind === "return")?.frame_index,
  ).not.toBeNull();
});

it("selects a callee's same-value overwrite as the fresh writer and resets the entering input proof", async () => {
  const { graph, source, states, local, report } = await fixture(
      [...inputPrefix, 0xa9, 1, 0x8d, 0, 9, 0x20, 0x40, 0x80, 0xad, 0, 9],
      [[0x40, [0xa9, 1, 0x8d, 0, 9, 0x60]]],
    ),
    before = at(states, 0x80800a),
    fresh = at(states, 0x808042),
    reload = at(states, 0x808010),
    flow = report.memory_flows.find(
      (item) => item.read_point_id === point(reload),
    )!;
  expect(reload.data_reads[0]).toMatchObject({
    source: "ram",
    value: 1,
    write_index: before.ram_writes[0],
  });
  expect(flow.write_ref).toBe(writeRef(fresh));
  expect(flow.source_refs).not.toContain(writeRef(before));
  expect(flow.source_refs).not.toContain(
    source.input_state_links![0]!.write_ref,
  );
  expect(local.read(reload, 0)).toBeUndefined();
  expect(graph.ram_writes[fresh.ram_writes[0]!]!.index).not.toBe(
    before.ram_writes[0],
  );
});

it("meets every original callee join history before carrying the common writer through its matched return", async () => {
  const { graph, source, states, memory, local, report } = await fixture(
      [...inputPrefix, 0x20, 0x40, 0x80, 0xad, 0, 9],
      [[0x40, [0xad, 0x19, 0x42, 0xf0, 0, 0xa9, 0, 0x60]]],
    ),
    returned = at(states, 0x808047),
    reload = at(states, 0x80800b),
    incoming = graph.edges.filter(
      (edge) =>
        edge.to_state === returned.index && edge.admission === "followed",
    ),
    flow = report.memory_flows.find(
      (item) => item.read_point_id === point(reload),
    )!;
  expect(incoming).toHaveLength(2);
  expect(memory.predecessors(returned.index).map((step) => step.edge)).toEqual(
    incoming,
  );
  expect(flow).toMatchObject({
    write_ref: source.input_state_links![0]!.write_ref,
    qualification: "local-join-last-writer",
  });
  for (const edge of incoming)
    expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
  expect(flow.source_refs).toContain(`${stateRef(returned)}/facts/ram_version`);
  expect(local.read(reload, 0)).toBeUndefined();
});

it("keeps an equal numeric RTS target with overwritten protected bytes outside physical continuity", async () => {
  const { graph, states, memory, writers, local, report } = await fixture(
      [...inputPrefix, 0x20, 0x40, 0x80, 0xad, 0, 9],
      [[0x40, [0xa9, 0x0a, 0x8d, 0xef, 0x1f, 0x60]]],
    ),
    returned = at(states, 0x808045),
    reload = at(states, 0x80800b),
    edge = graph.edges.find((item) => item.from_state === returned.index)!;
  expect(edge).toMatchObject({
    kind: "return",
    admission: "followed",
    target_address: reload.address,
    frame_index: null,
  });
  expect(
    graph.edges.some(
      (item) =>
        item.kind === "call-continuation" && item.admission === "unresolved",
    ),
  ).toBe(true);
  expect(memory.predecessors(reload.index)).toEqual([]);
  expect(writers.before(reload.index, 0x900)).toBeNull();
  expect(local.read(reload, 0)).toBeUndefined();
  expect(
    report.memory_flows.some((flow) => flow.read_point_id === point(reload)),
  ).toBe(false);
});

it("admits call mutation events before indexing and leaves the original graph intact on refusal", async () => {
  const { graph, memory } = await fixture(
      [...inputPrefix, 0x20, 0x40, 0x80, 0xad, 0, 9],
      [[0x40, [0x60]]],
    ),
    snapshot = JSON.stringify(graph),
    failure = new Error("call mutation admission"),
    eventCounts: number[] = [];
  expect(
    () =>
      new SnesGameplayMemoryWriters(graph, memory, {
        reserve(bytes, phase) {
          if (phase !== "snes-memory-writer-events") return;
          eventCounts.push(bytes);
          if (eventCounts.length === 2) throw failure;
        },
      }),
  ).toThrow(failure);
  expect(eventCounts).toEqual([512, 768]);
  expect(JSON.stringify(graph)).toBe(snapshot);
});
