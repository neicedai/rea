import { expect, it } from "vitest";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "../snesCodeDiscovery.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { err, ok } from "../result.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { snesGameplayCallContextSchema } from "./gameplayCallContext.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const at = (graph: SnesCodeDiscovery, address: number) =>
  graph.states.find(
    (state): state is State =>
      state.status === "decoded" && state.address === address,
  )!;
async function fixture(long = false) {
  const { raw } = await snesStateChangeFixture(
    long
      ? [
          0xa9, 1, 0x8d, 0, 9, 0x22, 13, 0x80, 0x80, 0xad, 0, 9, 0xdb, 0xee, 0,
          9, 0x6b,
        ]
      : [
          0xa9, 1, 0x8d, 0, 9, 0x20, 12, 0x80, 0xad, 0, 9, 0xdb, 0xee, 0, 9,
          0x60,
        ],
  );
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  return raw.discovery;
}
function transfers(graph: SnesCodeDiscovery) {
  return {
    call: graph.edges.find((edge) => edge.kind === "call")!,
    returns: graph.edges.filter((edge) => edge.kind === "return"),
  };
}
async function run(
  program: readonly number[],
  extra: Partial<SnesDiscoveryRoot> = {},
  budget = 64,
) {
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = program[address - 0x808000];
        return value === undefined
          ? err("Outside authored source")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: null },
          direct_page: 0,
          data_bank: 0,
          hdma_events: [],
          interrupt_events: [],
          ...extra,
        },
      ],
      { maxWorkItems: budget },
    ),
  );
}

it("retains exact decoded physical JSR/RTS and JSL/RTL pushes, pulls and nominal frame identity", async () => {
  for (const long of [false, true]) {
    const graph = await fixture(long),
      before = structuredClone(graph),
      memory = new SnesGameplayMemoryGraph(graph),
      { call, returns } = transfers(graph),
      returned = returns[0]!,
      frame = graph.call_frames[call.frame_index!]!,
      entryStep = memory.predecessors(call.to_state!)[0]!,
      returnStep = memory.predecessors(returned.to_state!)[0]!,
      entryRefs = [...memory.stepReferences(entryStep)],
      returnRefs = [...memory.stepReferences(returnStep)];
    const [context] = memory.callContexts();
    expect(context).toMatchObject({
      qualification: "local-discovery-call-return",
      call_kind: long ? "JSL" : "JSR",
      call_point_id: `snes-state:${call.from_state}`,
      entry_point_id: `snes-state:${call.to_state}`,
      call_ref: `/discovery/states/${call.from_state}/instruction`,
      call_edge_ref: `/discovery/edges/${call.index}`,
      frame_ref: `/discovery/call_frames/${frame.index}`,
    });
    expect(snesGameplayCallContextSchema.safeParse(context).success).toBe(true);
    expect(memory.callContexts()).toBe(memory.callContexts());
    expect(
      context!.returns[0]!.stack_pairs.map((pair) => pair.byte_position),
    ).toEqual(long ? [0, 1, 2] : [0, 1]);
    expect(returnRefs).toEqual(
      expect.arrayContaining(context!.returns[0]!.source_refs),
    );
    expect(frame.model).toBe("physical-wram");
    expect(frame.kind).toBe(long ? "rtl" : "rts");
    expect(frame.stack_indices).toHaveLength(long ? 3 : 2);
    expect(returned).toMatchObject({
      frame_index: frame.index,
      target_address: frame.return_address,
    });
    expect(returned.stack_reads).toEqual(frame.stack_indices.toReversed());
    expect(entryStep.edge).toBe(call);
    expect(returnStep.edge).toBe(returned);
    expect(
      [...memory.states()].some((state) => state.index === call.from_state),
    ).toBe(false);
    expect(
      [...memory.states()].some((state) => state.index === returned.from_state),
    ).toBe(false);
    expect([...memory.mutationStates()].map((state) => state.index)).toEqual(
      graph.states.map((state) => state.index),
    );
    for (const refs of [entryRefs, returnRefs]) {
      expect(refs).toContain(`/discovery/call_frames/${frame.index}`);
      expect(refs).toContain(`/discovery/edges/${call.index}`);
      expect(refs).toContain(`/discovery/edges/${returned.index}`);
      for (const index of frame.stack_indices)
        expect(refs).toContain(`/discovery/stack_bytes/${index}`);
      const state = graph.states[call.from_state];
      if (state?.status !== "decoded") throw new Error("Missing call");
      for (const index of state.ram_writes)
        expect(refs).toContain(`/discovery/ram_writes/${index}`);
      for (let position = 0; position < frame.stack_indices.length; position++)
        expect(refs).toContain(
          `/discovery/states/${returned.from_state}/data_reads/${position}`,
        );
      for (const reference of refs) {
        let value: unknown = { discovery: graph };
        for (const part of reference.slice(1).split("/"))
          value = (value as Record<string, unknown>)[part];
        expect(value, reference).not.toBeUndefined();
      }
    }
    expect(graph).toEqual(before);
  }
});

it("retains all real admission witnesses at entry and only each return's own original proof at exit", async () => {
  const { raw } = await snesStateChangeFixture([
    0xa9, 1, 0x8d, 0, 9, 0x20, 12, 0x80, 0xad, 0, 9, 0xdb, 0xad, 0x18, 0x42,
    0xd0, 1, 0x60, 0x60,
  ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    memory = new SnesGameplayMemoryGraph(graph),
    { call, returns } = transfers(graph),
    entry = memory.predecessors(call.to_state!)[0]!,
    refs = [...memory.stepReferences(entry)];
  expect(returns).toHaveLength(2);
  expect(memory.callContexts()).toHaveLength(1);
  expect(
    memory.callContexts()[0]!.returns.map((exit) => exit.return_edge_ref),
  ).toEqual(returns.map((returned) => `/discovery/edges/${returned.index}`));
  for (const returned of returns) {
    expect(refs).toContain(`/discovery/edges/${returned.index}`);
    const target = memory
        .predecessors(returned.to_state!)
        .find((step) => step.edge === returned)!,
      own = [...memory.stepReferences(target)],
      other = returns.find((edge) => edge !== returned)!;
    expect(own).toContain(`/discovery/edges/${returned.index}`);
    expect(own).toContain(`/discovery/edges/${call.index}`);
    expect(own).not.toContain(`/discovery/edges/${other.index}`);
    expect(own).not.toContain(
      `/discovery/states/${other.from_state}/instruction`,
    );
  }
  const altered = structuredClone(graph),
    bad = altered.edges[returns[1]!.index]!;
  bad.frame_index = null;
  const narrowed = new SnesGameplayMemoryGraph(altered),
    selected = narrowed.predecessors(call.to_state!)[0]!;
  expect([...narrowed.stepReferences(selected)]).not.toContain(
    `/discovery/edges/${bad.index}`,
  );
  expect(
    narrowed
      .predecessors(bad.to_state!)
      .some((step) => step.edge.index === bad.index),
  ).toBe(false);
});

it("rejects a same-value return-slot overwrite even when numeric target, RAM version and read witness remain unchanged", async () => {
  const { raw } = await snesStateChangeFixture([
    0xa9, 1, 0x8d, 0, 9, 0x20, 12, 0x80, 0xad, 0, 9, 0xdb, 0xa9, 7, 0x8d, 0xef,
    0x1f, 0x60,
  ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    memory = new SnesGameplayMemoryGraph(graph),
    { call, returns } = transfers(graph),
    returned = returns[0]!,
    overwrite = at(graph, 0x80800e),
    rts = at(graph, 0x808011),
    original = graph.ram_writes[at(graph, 0x808005).ram_writes[1]!]!,
    replacement = graph.ram_writes[overwrite.ram_writes[0]!]!;
  expect(replacement.value).toBe(original.value);
  expect(replacement.ram_offset).toBe(original.ram_offset);
  expect(overwrite.facts_after.ram_version).toBe(overwrite.facts.ram_version);
  expect(rts.data_reads[0]).toMatchObject({
    source: "ram",
    write_index: original.index,
  });
  expect(returned.target_address).toBe(
    graph.call_frames[call.frame_index!]!.return_address,
  );
  expect(returned.frame_index).toBeNull();
  expect(returned.stack_reads).toEqual([]);
  expect(memory.predecessors(call.to_state!)).toEqual([]);
  expect(memory.predecessors(returned.to_state!)).toEqual([]);
});

it("keeps opaque, staged and resolved indirect calls outside the finite physical closure", async () => {
  const opaque = await run([0x20, 4, 0x80, 0xdb, 0x60], {
    context: { e: true, m: true, x: true, c: null },
  });
  expect(opaque.call_frames[0]?.model).toBe("opaque-emulation");
  const staged = await run([0x22, 0, 0xa0, 0x80], { stack_pointer: 0x420b }, 1);
  expect(staged.states[0]?.status).toBe("stack-step");
  const program = Array<number>(0x31).fill(0xea);
  program.splice(0, 6, 0xa2, 0, 0xfc, 0x20, 0x80, 0xdb);
  program.splice(0x20, 2, 0x30, 0x80);
  program[0x30] = 0x60;
  const indirect = await run(program, { stack_pointer: 0x1ff0 });
  expect(indirect.indirect_pointers[0]?.target_address).toBe(0x808030);
  expect(indirect.call_frames[0]?.model).toBe("physical-wram");
  for (const source of [opaque, staged, indirect]) {
    const memory = new SnesGameplayMemoryGraph(source);
    expect(
      [...memory.mutationStates()].some(
        (state) =>
          state.instruction.flow.kind === "call" ||
          state.instruction.flow.kind === "return",
      ),
    ).toBe(false);
    for (const edge of source.edges.filter(
      (edge) => edge.kind === "call" || edge.kind === "return",
    ))
      if (edge.to_state !== null)
        expect(memory.predecessors(edge.to_state)).toEqual([]);
  }
});

it("retains root, source frontier, RAM version and complete original successor boundaries for calls", async () => {
  const graph = await fixture();
  for (const kind of [
    "root",
    "frontier",
    "version",
    "call-extra",
    "return-extra",
    "push",
  ] as const) {
    const source = structuredClone(graph),
      { call, returns } = transfers(source),
      returned = returns[0]!;
    if (kind === "root")
      source.roots.push({
        ...source.roots[0]!,
        input_index: 1,
        state_index: call.to_state!,
      });
    else if (kind === "frontier")
      source.frontiers.push({
        state_index: call.from_state,
        address: source.states[call.from_state]!.address,
        reason: "call-return-context",
        message: "Unproved source",
        source_bytes: [],
      });
    else if (kind === "version")
      source.states[call.to_state!]!.facts.ram_version = null;
    else if (kind === "push")
      source.ram_writes[at(source, 0x808005).ram_writes[0]!]!.source = {
        kind: "zero",
      };
    else {
      const edge = kind === "call-extra" ? call : returned;
      source.edges.push({ ...edge, index: source.edges.length });
    }
    expect(
      new SnesGameplayMemoryGraph(source).predecessors(call.to_state!),
      kind,
    ).toEqual([]);
  }
});

it("admits call indices, each return closure row and complete expanded proof before allocation", async () => {
  const graph = await fixture(),
    { call } = transfers(graph);
  for (const rejected of [
    "snes-gameplay-call-index",
    "snes-gameplay-call-scan",
    "snes-gameplay-call-return-index",
    "snes-gameplay-call-context-list",
    "snes-gameplay-call-context",
    "snes-gameplay-call-exit",
    "snes-gameplay-call-exit-proof",
    "snes-gameplay-call-context-proof",
    "snes-gameplay-call-proof",
  ]) {
    const failure = new Error(rejected),
      reached: string[] = [];
    expect(() => {
      const memory = new SnesGameplayMemoryGraph(graph, {
        reserve(_bytes, phase) {
          reached.push(phase);
          if (phase === rejected) throw failure;
        },
      });
      Array.from(
        memory.stepReferences(memory.predecessors(call.to_state!)[0]!),
      );
    }).toThrow(failure);
    expect(reached.at(-1)).toBe(rejected);
  }
});

it("projects one original call owner through a complete decoded helper prologue and its physical transit", async () => {
  const { raw } = await snesStateChangeFixture([
    0xa9, 1, 0x8d, 0, 9, 0x20, 12, 0x80, 0xad, 0, 9, 0xdb, 0x48, 0xad, 0, 9,
    0xee, 0, 9, 0x68, 0x60,
  ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    memory = new SnesGameplayMemoryGraph(graph),
    phases: string[] = [],
    source = adaptSnesGameplaySource(raw, {
      reserve(_bytes, phase) {
        phases.push(phase);
      },
    }),
    { call, returns } = transfers(graph);
  expect(
    phases.filter((phase) => phase === "snes-memory-graph-index"),
  ).toHaveLength(1);
  expect(
    phases.filter((phase) => phase === "snes-gameplay-call-index"),
  ).toHaveLength(1);
  expect(source.call_contexts).toHaveLength(1);
  expect(source.call_contexts).toEqual(memory.callContexts());
  expect(memory.predecessors(call.to_state!).map((step) => step.edge)).toEqual([
    call,
  ]);
  expect(returns[0]!.frame_index).toBe(call.frame_index);
  for (const address of [0x80800c, 0x808013]) {
    const state = at(graph, address);
    expect(state.instruction.mnemonic).toMatch(/^(PHA|PLA)$/u);
    expect(source.control_boundary_point_ids ?? []).not.toContain(
      `snes-state:${state.index}`,
    );
  }
});

it("projects decoded source frontiers as control boundaries without inventing a call context", async () => {
  const { raw } = await snesStateChangeFixture([
    0x20, 4, 0x80, 0xdb, 0xa9, 2, 0x8d, 0xef, 0x1f, 0x60,
  ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const source = adaptSnesGameplaySource(raw),
    { call } = transfers(raw.discovery);
  expect(source.call_contexts).toBeUndefined();
  expect(source.control_boundary_point_ids).toContain(
    `snes-state:${call.from_state}`,
  );
  for (const id of source.control_boundary_point_ids ?? [])
    expect(source.nodes.some((node) => node.point.id === id)).toBe(true);
});
