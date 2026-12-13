import { beforeAll, expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
let graph: SnesCodeDiscovery,
  addresses: { write: number; outer: number; inner: number; leaves: number[] };
const decoded = (source: SnesCodeDiscovery) =>
  source.states.filter((state): state is State => state.status === "decoded");
function stateAt(source: SnesCodeDiscovery, address: number) {
  return decoded(source).find((state) => state.address === address)!;
}
function selected(source: SnesCodeDiscovery, from: number, to: number) {
  return source.edges.find(
    (edge) =>
      edge.from_state === from &&
      edge.to_state === to &&
      edge.admission === "followed",
  )!;
}
beforeAll(async () => {
  const program: number[] = [],
    base = 0x808000,
    emit = (...bytes: number[]) => {
      const address = base + program.length;
      program.push(...bytes);
      return address;
    },
    patch = (branch: number, target: number) => {
      program[branch - base + 1] = target - branch - 2;
    };
  emit(0xa9, 1);
  const write = emit(0x8d, 0, 9);
  emit(0xad, 0x18, 0x42);
  const outer = emit(0xd0, 0);
  emit(0xad, 0x19, 0x42);
  const inner = emit(0xd0, 0),
    first = emit(0xad, 0, 9);
  emit(0xdb);
  const second = emit(0xad, 0, 9);
  emit(0xdb);
  const third = emit(0xad, 0, 9);
  emit(0xdb);
  patch(inner, second);
  patch(outer, third);
  const { raw } = await snesStateChangeFixture(program);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  graph = raw.discovery;
  addresses = { write, outer, inner, leaves: [first, second, third] };
});

it("retains each real nested fork's exact original incoming alternatives without assigning one branch to its sibling", () => {
  const memory = new SnesGameplayMemoryGraph(graph),
    outer = stateAt(graph, addresses.outer),
    inner = stateAt(graph, addresses.inner),
    leaves = addresses.leaves.map((address) => stateAt(graph, address));
  expect([...memory.states()]).toEqual(decoded(graph));
  expect(memory.predecessors(outer.index)).toHaveLength(1);
  for (const leaf of leaves)
    expect(memory.predecessors(leaf.index)).toHaveLength(1);
  const left = memory.predecessors(leaves[0]!.index)[0]!,
    right = memory.predecessors(leaves[1]!.index)[0]!,
    cousin = memory.predecessors(leaves[2]!.index)[0]!;
  expect(left.source).toBe(inner);
  expect(right.source).toBe(inner);
  expect(cousin.source).toBe(outer);
  expect(left.sibling).toBe(right.edge);
  expect(right.sibling).toBe(left.edge);
  expect(cousin.sibling?.admission).toBe("followed");
  expect([...memory.stepReferences(left)].slice(0, 2)).toEqual([
    `/discovery/edges/${left.edge.index}`,
    `/discovery/edges/${right.edge.index}`,
  ]);
  expect([...memory.stepReferences(right)].slice(0, 2)).toEqual([
    `/discovery/edges/${right.edge.index}`,
    `/discovery/edges/${left.edge.index}`,
  ]);
  expect([...memory.stepReferences(cousin)]).not.toContain(
    `/discovery/states/${inner.index}/instruction`,
  );
  expect(left.edge).toBe(selected(graph, inner.index, leaves[0]!.index));
  expect([...memory.joinReferences(leaves[0]!.index)]).toEqual([]);
  expect(() => [...memory.stepReferences({ ...left })]).toThrow(
    "Memory proof requires its original admitted graph step",
  );
  const foreign = new SnesGameplayMemoryGraph(graph).predecessors(
    leaves[0]!.index,
  )[0]!;
  expect(() => [...memory.stepReferences(foreign)]).toThrow(TypeError);
});

it("admits every original input at a real canonical join and proves the complete incoming inventory", async () => {
  const { raw } = await snesStateChangeFixture([
    0xad, 0x18, 0x42, 0x8d, 0, 9, 0xad, 0x19, 0x42, 0xf0, 0, 0xa9, 0, 0xee, 0,
    9,
  ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const source = raw.discovery,
    join = decoded(source).find(
      (state) => state.instruction.mnemonic === "INC",
    )!,
    original = source.edges.filter(
      (edge) => edge.to_state === join.index && edge.admission === "followed",
    ),
    memory = new SnesGameplayMemoryGraph(source),
    incoming = memory.predecessors(join.index);
  expect(original).toHaveLength(2);
  expect(incoming.map((step) => step.edge)).toEqual(original);
  expect(incoming.every((step) => step.edge.kind === "fallthrough")).toBe(true);
  expect(new Set(incoming.map((step) => step.source.index)).size).toBe(2);
  expect(memory.resolutionIndex(join.index)).toBe(join.index);
  const refs = [...memory.joinReferences(join.index)];
  for (const edge of original)
    expect(refs).toContain(`/discovery/edges/${edge.index}`);
  expect(refs).toContain(`/discovery/states/${join.index}/facts/ram_version`);
  const failure = new Error("join proof admission");
  const bounded = new SnesGameplayMemoryGraph(source, {
    reserve(_bytes, phase) {
      if (phase === "snes-memory-graph-join-proof") throw failure;
    },
  });
  expect(() => [...bounded.joinReferences(join.index)]).toThrow(failure);
  for (const kind of [
    "root",
    "stack",
    "version",
    "frontier",
    "unresolved",
  ] as const) {
    const altered = structuredClone(source),
      target = altered.states[join.index]!,
      sourceIndex = original[0]!.from_state,
      predecessor = altered.states[sourceIndex]!;
    if (kind === "root")
      altered.roots.push({
        ...altered.roots[0]!,
        input_index: 1,
        state_index: target.index,
      });
    else if (kind === "frontier")
      altered.frontiers.push({
        state_index: sourceIndex,
        address: predecessor.address,
        reason: "dma-context",
        message: "Unresolved source boundary",
        source_bytes: [],
      });
    else if (kind === "version") {
      if (predecessor.status !== "decoded")
        throw new Error("Expected decoded predecessor");
      predecessor.facts_after.ram_version = null;
    } else if (kind === "stack") {
      if (predecessor.status !== "decoded")
        throw new Error("Expected decoded predecessor");
      predecessor.instruction.mnemonic = "RTI";
    } else
      altered.edges.push({
        ...original[0]!,
        index: altered.edges.length,
        kind: "jump",
      });
    expect(
      new SnesGameplayMemoryGraph(altered).predecessors(join.index),
      kind,
    ).toEqual([]);
  }
});

it("keeps an independently admitted decoded child when its original followed sibling is pending or blocked", () => {
  for (const status of ["pending", "frontier"] as const) {
    const source = structuredClone(graph),
      left = stateAt(source, addresses.leaves[0]!),
      right = stateAt(source, addresses.leaves[2]!);
    source.states[right.index] =
      status === "pending"
        ? {
            index: right.index,
            address: right.address,
            context: right.context,
            facts: right.facts,
            status,
          }
        : {
            index: right.index,
            address: right.address,
            context: right.context,
            facts: right.facts,
            status,
            reason: "unmapped-source",
            message: "Retained blocked sibling",
            source_bytes: [],
          };
    const memory = new SnesGameplayMemoryGraph(source);
    expect(memory.predecessors(left.index)).toHaveLength(1);
    expect(
      [...memory.states()].some((state) => state.index === right.index),
    ).toBe(false);
    expect(memory.predecessors(right.index)).toEqual([]);
  }
});

it("cuts all incoming edges of a general multi-parent SCC while preserving its outward acyclic descendants", async () => {
  const { raw } = await snesStateChangeFixture([
    0xad, 0x18, 0x42, 0xd0, 1, 0xea, 0xad, 0x19, 0x42, 0xd0, 1, 0xea, 0xea,
    0xdb,
  ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const source = raw.discovery,
    a = stateAt(source, 0x808003),
    b = stateAt(source, 0x808005),
    c = stateAt(source, 0x808006),
    d = stateAt(source, 0x808009),
    e = stateAt(source, 0x80800b),
    f = stateAt(source, 0x80800c),
    original = source.edges.find((edge) => edge.kind === "fallthrough")!,
    edge = (
      index: number,
      from: State,
      to: State,
      kind: "fallthrough" | "branch-taken" | "branch-not-taken",
    ) => ({
      ...original,
      index,
      from_state: from.index,
      to_state: to.index,
      target_address: to.address,
      kind,
    });
  source.roots = [];
  a.instruction.flow.targets = [b.address, c.address];
  d.instruction.flow.targets = [a.address, e.address];
  source.edges = [
    edge(0, a, b, "branch-taken"),
    edge(1, a, c, "branch-not-taken"),
    edge(2, b, d, "fallthrough"),
    edge(3, c, d, "fallthrough"),
    edge(4, d, a, "branch-taken"),
    edge(5, d, e, "branch-not-taken"),
    edge(6, e, f, "fallthrough"),
  ];
  const memory = new SnesGameplayMemoryGraph(source);
  for (const member of [a, b, c, d]) {
    expect(memory.predecessors(member.index)).toEqual([]);
    expect(memory.resolutionIndex(member.index)).toBe(member.index);
  }
  expect(memory.predecessors(e.index).map((step) => step.source.index)).toEqual(
    [d.index],
  );
  expect(memory.predecessors(f.index).map((step) => step.source.index)).toEqual(
    [e.index],
  );
  const outward = memory.predecessors(e.index)[0]!;
  expect([...memory.stepReferences(outward)].slice(0, 2)).toEqual([
    "/discovery/edges/5",
    "/discovery/edges/4",
  ]);
  expect(() => [
    ...memory.stepReferences({
      source: a,
      destination: b,
      edge: source.edges[0]!,
      sibling: source.edges[1]!,
    }),
  ]).toThrow(TypeError);
});

it("retains original direct BRA, BRL, JMP and JML continuation proofs without extending symbolic local paths", async () => {
  for (const transfer of [
    [0x80, 1],
    [0x82, 1, 0],
    [0x4c, 9, 0x80],
    [0x5c, 10, 0x80, 0x80],
  ]) {
    const { raw } = await snesStateChangeFixture([
      0xa9,
      1,
      0x8d,
      0,
      9,
      ...transfer,
      0xea,
      0xad,
      0,
      9,
    ]);
    if (raw.discovery.status !== "derived")
      throw new Error(raw.discovery.reason);
    const source = raw.discovery,
      control = stateAt(source, 0x808005),
      read = stateAt(source, 0x808006 + transfer.length),
      memory = new SnesGameplayMemoryGraph(source),
      step = memory.predecessors(read.index)[0]!;
    expect(step.source).toBe(control);
    expect(step.sibling).toBeNull();
    expect(step.edge).toBe(selected(source, control.index, read.index));
    expect(control.instruction.flow.indirect).toBe(false);
    expect(control.instruction.flow.targets).toEqual([read.address]);
    expect(
      source.edges.filter((edge) => edge.from_state === control.index),
    ).toEqual([step.edge]);
    expect(memory.resolutionIndex(control.index)).toBe(control.index);
    expect(memory.resolutionIndex(read.index)).toBe(read.index);
    expect([...memory.stepReferences(step)]).toEqual([
      `/discovery/edges/${step.edge.index}`,
      `/discovery/states/${control.index}/instruction`,
      `/discovery/states/${control.index}/facts_after`,
      `/discovery/states/${control.index}/facts_after/ram_version`,
      `/discovery/states/${read.index}/facts`,
      `/discovery/states/${read.index}/facts/ram_version`,
    ]);
  }
});

it("requires the exact complete direct opcode outcome and rejects borrowed pointer, frame or stack authority", async () => {
  const { raw } = await snesStateChangeFixture([
    0xa9, 1, 0x8d, 0, 9, 0x4c, 9, 0x80, 0xea, 0xad, 0, 9,
  ]);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  for (const kind of [
    "indirect",
    "mode",
    "call",
    "target",
    "extra-target",
    "extra-edge",
    "pointer",
    "frame",
    "stack",
  ] as const) {
    const source = structuredClone(raw.discovery),
      control = stateAt(source, 0x808005),
      read = stateAt(source, 0x808009),
      edge = selected(source, control.index, read.index);
    if (kind === "indirect") control.instruction.flow.indirect = true;
    else if (kind === "mode")
      control.instruction.addressing_mode = "absolute-indirect";
    else if (kind === "call") control.instruction.flow.kind = "call";
    else if (kind === "target") control.instruction.flow.targets[0]!++;
    else if (kind === "extra-target")
      control.instruction.flow.targets.push(read.address);
    else if (kind === "extra-edge")
      source.edges.push({ ...edge, index: source.edges.length });
    else if (kind === "pointer") edge.pointer_index = 0;
    else if (kind === "frame") edge.frame_index = 0;
    else edge.stack_reads.push(0);
    expect(
      new SnesGameplayMemoryGraph(source).predecessors(read.index),
      kind,
    ).toEqual([]);
  }
});

it("keeps actually resolved indirect JMP and JML instructions outside physical continuity", async () => {
  for (const opcode of [0x6c, 0x7c, 0xdc]) {
    const program = Array<number>(0x34).fill(0xea),
      jump = opcode === 0x7c ? 7 : 5;
    program.splice(0, 5, 0xa9, 1, 0x8d, 0, 9);
    if (opcode === 0x7c) program.splice(5, 2, 0xa2, 0);
    program.splice(jump, 3, opcode, 0x20, 0x80);
    program.splice(0x20, 3, 0x30, 0x80, 0x80);
    program.splice(0x30, 4, 0xad, 0, 9, 0xdb);
    const { raw } = await snesStateChangeFixture(program);
    if (raw.discovery.status !== "derived")
      throw new Error(raw.discovery.reason);
    const source = raw.discovery,
      control = stateAt(source, 0x808000 + jump),
      edge = source.edges.find((item) => item.from_state === control.index)!;
    expect(control.instruction.flow.indirect).toBe(true);
    expect(edge).toMatchObject({
      kind: "jump",
      admission: "followed",
      target_address: 0x808030,
    });
    expect(edge.pointer_index).not.toBeNull();
    expect(source.indirect_pointers[edge.pointer_index!]!.target_address).toBe(
      edge.target_address,
    );
    expect(
      new SnesGameplayMemoryGraph(source).predecessors(edge.to_state!),
    ).toEqual([]);
  }
});
