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
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const entry = 0x808000;
async function run(
  program: readonly number[],
  extra: Partial<SnesDiscoveryRoot> = {},
) {
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = program[address - entry];
        return value === undefined
          ? err("Outside authored ordinary-stack source")
          : ok({ value, file_offset: address - entry });
      },
      [
        {
          address: entry,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: null },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          hdma_events: [],
          interrupt_events: [],
          ...extra,
        },
      ],
      { maxWorkItems: 128 },
    ),
  );
}
const decoded = (graph: SnesCodeDiscovery) =>
  graph.states.filter((state): state is State => state.status === "decoded");
const at = (graph: SnesCodeDiscovery, address: number) =>
  decoded(graph).find((state) => state.address === address)!;
const prefix = [0xad, 0x18, 0x42, 0x8d, 0, 9];
function checkReferences(graph: SnesCodeDiscovery, refs: readonly string[]) {
  for (const ref of refs) {
    let value: unknown = { discovery: graph };
    for (const part of ref.slice(1).split("/"))
      value = (value as Record<string, unknown>)[part];
    expect(value, ref).not.toBeUndefined();
  }
}

it("admits original complete ordinary saves and pulls as mutation transit while keeping their reads outside gameplay data states", async () => {
  for (const operation of [
    [0x48],
    [0x68],
    [0xda],
    [0xfa],
    [0x5a],
    [0x7a],
    [0x0b],
    [0x2b],
    [0x8b],
    [0xab],
    [0x4b],
    [0x08],
    [0x28],
    [0xf4, 0x34, 0x12],
    [0xd4, 0x20],
    [0x62, 0, 0],
  ]) {
    const graph = await run([...prefix, ...operation, 0xea, 0xdb]),
      memory = new SnesGameplayMemoryGraph(graph),
      stack = at(graph, entry + prefix.length),
      next = at(graph, stack.instruction.next_address),
      incoming = memory.predecessors(stack.index),
      outgoing = memory.predecessors(next.index)[0]!;
    expect(graph.frontiers, stack.instruction.mnemonic).toEqual([]);
    expect(stack.instruction.flow.kind).toBe("fallthrough");
    expect(incoming).toHaveLength(1);
    expect(outgoing.source).toBe(stack);
    expect(memory.needsProof(outgoing)).toBe(true);
    expect([...memory.mutationStates()]).toContain(stack);
    expect([...memory.states()]).not.toContain(stack);
    expect(memory.resolutionIndex(stack.index)).toBe(stack.index);
    expect(memory.resolutionIndex(next.index)).toBe(next.index);
    expect(
      new SnesGameplayLocalPath(graph).previous(next.index),
    ).toBeUndefined();
    const refs = [...memory.stepReferences(outgoing)],
      source = `/discovery/states/${stack.index}`;
    expect(refs).toEqual(
      expect.arrayContaining([
        `${source}/instruction`,
        `${source}/context`,
        `${source}/facts/sp_value`,
        `${source}/facts_after/sp_value`,
        `${source}/ram_writes`,
        `${source}/ram_invalidations`,
        `${source}/data_reads`,
        `${source}/data_pointer`,
        `${source}/io_writes`,
        `${source}/other_writes`,
        `${source}/dma_register_writes`,
        `${source}/dma_triggers`,
        `${source}/dma_invalidation`,
        `${source}/hdma_writes`,
      ]),
    );
    checkReferences(graph, refs);
  }
});

it("retains a zero-write PLA checkpoint and its first arrival before aliasing a later NOP corridor", async () => {
  const graph = await run([
      ...prefix,
      0x48,
      0x68,
      0xea,
      0xea,
      0xad,
      0,
      9,
      0xdb,
    ]),
    memory = new SnesGameplayMemoryGraph(graph),
    pla = at(graph, entry + 7),
    first = at(graph, entry + 8),
    second = at(graph, entry + 9),
    arrival = memory.predecessors(first.index)[0]!,
    ordinary = memory.predecessors(second.index)[0]!;
  expect(pla.ram_writes).toEqual([]);
  expect(pla.data_reads).toHaveLength(1);
  expect(memory.resolutionIndex(pla.index)).toBe(pla.index);
  expect(memory.resolutionIndex(first.index)).toBe(first.index);
  expect(memory.resolutionIndex(second.index)).toBe(first.index);
  expect(memory.needsProof(arrival)).toBe(true);
  expect(memory.needsProof(ordinary)).toBe(false);
  expect([...memory.stepReferences(arrival)]).toContain(
    `/discovery/states/${pla.index}/data_reads/0`,
  );
  expect([...memory.stepReferences(ordinary)]).toEqual([
    `/discovery/edges/${ordinary.edge.index}`,
  ]);
  expect(() => memory.needsProof({ ...arrival })).toThrow(TypeError);
  const failure = new Error("ordinary stack proof capacity"),
    bounded = new SnesGameplayMemoryGraph(graph, {
      reserve(_bytes, phase) {
        if (phase === "snes-memory-graph-stack-proof") throw failure;
      },
    });
  expect(() => [
    ...bounded.stepReferences(bounded.predecessors(first.index)[0]!),
  ]).toThrow(failure);
});

it("uses complete unknown-SP footprints as ordinary transit without inventing a physical stack byte", async () => {
  for (const emulation of [true, false]) {
    const graph = await run([...prefix, 0x48, 0x68, 0xad, 0, 9, 0xdb], {
        context: { e: emulation, m: true, x: true, c: null },
        stack_pointer: undefined,
      }),
      memory = new SnesGameplayMemoryGraph(graph),
      pha = at(graph, entry + 6),
      pla = at(graph, entry + 7),
      step = memory.predecessors(pla.index)[0]!,
      refs = [...memory.stepReferences(step)];
    expect(graph.frontiers).toEqual([]);
    expect(pha.facts.sp_value).toBeNull();
    expect(pha.ram_writes).toEqual([]);
    expect(pha.ram_invalidations[0]).toMatchObject({
      write_position: 0,
      start: emulation ? 0x100 : 0,
      end: emulation ? 0x200 : 0x20000,
    });
    expect(step.source).toBe(pha);
    expect(memory.predecessors(at(graph, entry + 8).index)[0]!.source).toBe(
      pla,
    );
    expect(refs).toContain(
      `/discovery/states/${pha.index}/ram_invalidations/0`,
    );
    expect(refs.some((ref) => ref.startsWith("/discovery/stack_bytes/"))).toBe(
      false,
    );
    checkReferences(graph, refs);
  }
});

it("keeps an original complete WRAM-port PLA read and bus footprint without emitting that stack read as a gameplay operand", async () => {
  const graph = await run(
      [
        ...prefix,
        0xa9,
        0,
        0x8d,
        0x81,
        0x21,
        0xa9,
        9,
        0x8d,
        0x82,
        0x21,
        0xa9,
        0,
        0x8d,
        0x83,
        0x21,
        0x68,
        0xad,
        0,
        9,
        0xdb,
      ],
      { stack_pointer: 0x217f },
    ),
    memory = new SnesGameplayMemoryGraph(graph),
    pla = decoded(graph).find((state) => state.instruction.mnemonic === "PLA")!,
    read = at(graph, pla.instruction.next_address),
    step = memory.predecessors(read.index)[0]!,
    refs = [...memory.stepReferences(step)];
  expect(graph.frontiers).toEqual([]);
  expect(pla.data_reads[0]).toMatchObject({
    source: "wram-port",
    cpu_address: 0x2180,
    ram_offset: 0x900,
  });
  expect(step.source).toBe(pla);
  expect([...memory.states()]).not.toContain(pla);
  expect([...memory.mutationStates()]).toContain(pla);
  expect(refs).toContain(`/discovery/states/${pla.index}/data_reads/0`);
  expect(refs).toContain(`/discovery/states/${pla.index}/io_writes`);
  checkReferences(graph, refs);
});

it("keeps native staged stack DMA, independent roots and original frontier/version gaps outside ordinary transit", async () => {
  const staged = await run([...prefix, 0x48, 0x68, 0xad, 0, 9, 0xdb], {
      stack_pointer: 0x420b,
    }),
    stagedMemory = new SnesGameplayMemoryGraph(staged);
  expect(staged.states.some((state) => state.status === "stack-step")).toBe(
    true,
  );
  expect(staged.frontiers.length).toBeGreaterThan(0);
  for (const state of staged.states.filter(
    (state) => state.status === "stack-step",
  )) {
    expect(stagedMemory.predecessors(state.index)).toEqual([]);
    expect(
      [...stagedMemory.mutationStates()].some(
        (item) => item.index === state.index,
      ),
    ).toBe(false);
  }
  const split = await run([0x48, 0x68, 0xea, 0xdb], {
      context: { e: false, m: null, x: true, c: null },
    }),
    splitMemory = new SnesGameplayMemoryGraph(split),
    mode = split.states.find((state) => state.status === "mode-condition")!;
  expect(mode).toBeDefined();
  expect(splitMemory.predecessors(mode.index)).toEqual([]);
  expect(
    [...splitMemory.mutationStates()].some(
      (state) => state.index === mode.index,
    ),
  ).toBe(false);
  const original = await run([...prefix, 0x48, 0x68, 0xea, 0xdb]);
  for (const kind of ["root", "frontier", "version"] as const) {
    const graph = structuredClone(original),
      pha = at(graph, entry + 6),
      pla = at(graph, entry + 7);
    if (kind === "root")
      graph.roots.push({
        ...graph.roots[0]!,
        input_index: 1,
        state_index: pla.index,
      });
    else if (kind === "version") pla.facts.ram_version = null;
    else
      graph.frontiers.push({
        state_index: pha.index,
        address: pha.address,
        reason: "dma-context",
        message: "Original stack boundary",
        source_bytes: [],
      });
    expect(
      new SnesGameplayMemoryGraph(graph).predecessors(pla.index),
      kind,
    ).toEqual([]);
  }
});
