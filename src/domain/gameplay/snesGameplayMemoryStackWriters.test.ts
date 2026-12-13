import { expect, it } from "vitest";
import { err, ok } from "../result.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "../snesCodeDiscovery.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesRamFootprintContains } from "../snesRamFootprint.js";
import { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { SnesGameplayMemoryWriters } from "./snesGameplayMemoryWriters.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const reference = (state: State) => `/discovery/states/${state.index}`;
const point = (state: State) => `snes-state:${state.index}`;
const writeRef = (state: State, position = 0) =>
  `/discovery/ram_writes/${state.ram_writes[position]}`;
async function fixture(
  program: readonly number[],
  options: Partial<SnesDiscoveryRoot> = {},
) {
  const code = [...program, 0xdb],
    entry = 0x808000;
  const graph = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          const offset = address - entry;
          return offset >= 0 && offset < code.length
            ? ok({ value: code[offset]!, file_offset: 512 + offset })
            : err("Outside literal stack writer source");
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
            ...options,
          },
        ],
        { maxWorkItems: code.length * 2 },
      ),
    ),
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    memory = new SnesGameplayMemoryGraph(graph),
    writers = new SnesGameplayMemoryWriters(graph, memory),
    local = new SnesGameplayLocalMemory(
      graph,
      new SnesGameplayLocalPath(graph),
      memory,
    );
  for (const flow of local.flows())
    for (const ref of flow.source_refs) {
      let value: unknown = { discovery: graph };
      for (const key of ref.slice(1).split("/"))
        value =
          value !== null && typeof value === "object"
            ? Reflect.get(value, key)
            : undefined;
      expect(value, ref).not.toBeUndefined();
    }
  return { graph, states, memory, writers, local };
}
function named(states: readonly State[], mnemonic: string): State {
  const state = states.find((item) => item.instruction.mnemonic === mnemonic);
  if (state === undefined) throw new Error(`Missing actual ${mnemonic}`);
  return state;
}
function reloads(states: readonly State[]): State[] {
  return states.filter(
    (state) =>
      state.instruction.mnemonic === "LDA" && state.data_reads.length > 0,
  );
}

it("retires an equal-value PHA alias while retaining a disjoint writer through the physical push and pull", async () => {
  const { graph, states, writers, local } = await fixture([
      0xa9, 1, 0x8d, 0xf0, 0x1f, 0x8d, 0, 9, 0x48, 0x68, 0xad, 0xf0, 0x1f, 0xad,
      0, 9,
    ]),
    stores = states.filter((state) => state.instruction.mnemonic === "STA"),
    push = named(states, "PHA"),
    pull = named(states, "PLA"),
    [aliased, retained] = reloads(states),
    flow = local
      .flows()
      .find((item) => item.read_point_id === point(retained!))!;
  expect(graph.ram_writes[push.ram_writes[0]!]).toMatchObject({
    ram_offset: 0x1ff0,
    value: 1,
    source: { kind: "stack" },
  });
  expect(aliased!.data_reads[0]).toMatchObject({
    source: "ram",
    value: 1,
    write_index: stores[0]!.ram_writes[0],
  });
  expect(writers.before(aliased!.index, 0x1ff0)).toBeNull();
  expect(writers.before(retained!.index, 0x900)?.write.index).toBe(
    stores[1]!.ram_writes[0],
  );
  expect(flow.write_ref).toBe(writeRef(stores[1]!));
  for (const state of [push, pull]) {
    expect(flow.source_refs).toContain(`${reference(state)}/instruction`);
    expect(flow.source_refs).toContain(`${reference(state)}/facts`);
    expect(flow.source_refs).toContain(`${reference(state)}/facts_after`);
    expect(
      local.flows().some((item) => item.read_point_id === point(state)),
    ).toBe(false);
  }
  expect(local.read(retained!, 0)).toBeUndefined();
  expect(local.flows().some((item) => item.address === 0x1ff0)).toBe(false);
});

it("uses an opaque emulation push's original page footprint without guessing a selected SP or a data writer", async () => {
  const { graph, states, writers, local } = await fixture(
      [
        0xa9, 1, 0x8d, 0x80, 1, 0x8d, 0, 9, 0x48, 0x68, 0xad, 0x80, 1, 0xad, 0,
        9,
      ],
      {
        stack_pointer: undefined,
        context: { e: true, m: true, x: true, c: null },
      },
    ),
    push = named(states, "PHA"),
    pull = named(states, "PLA"),
    [aliased, retained] = reloads(states),
    flow = local
      .flows()
      .find((item) => item.read_point_id === point(retained!))!;
  expect(push.facts.sp_value).toBeNull();
  expect(push.ram_writes).toEqual([]);
  expect(push.ram_invalidations.length).toBeGreaterThan(0);
  expect(
    push.ram_invalidations.some((item) =>
      snesRamFootprintContains(item, 0x180),
    ),
  ).toBe(true);
  expect(
    push.ram_invalidations.every(
      (item) => !snesRamFootprintContains(item, 0x900),
    ),
  ).toBe(true);
  expect(pull.data_reads).toEqual([]);
  expect(writers.before(aliased!.index, 0x180)).toBeNull();
  expect(
    writers.before(retained!.index, 0x900)?.state.instruction.mnemonic,
  ).toBe("STA");
  expect(flow.source_refs).toContain(`${reference(push)}/ram_invalidations/0`);
  expect(flow.source_refs).toContain(`${reference(pull)}/data_reads`);
  expect(local.read(retained!, 0)).toBeUndefined();
  expect(graph.ram_writes.every((write) => write.source.kind !== "stack")).toBe(
    true,
  );
});

it("retains native word push order at an emulation boundary without imposing page-01 geometry or emitting stack-read flows", async () => {
  const { graph, states, writers, local } = await fixture(
      [0xa9, 1, 0x8d, 0, 9, 0xf4, 0x34, 0x12, 0x2b, 0xad, 0, 9],
      { stack_pointer: 0x100, context: { e: true, m: true, x: true, c: null } },
    ),
    push = named(states, "PEA"),
    pulls = states.filter((state) => state.instruction.mnemonic === "PLD"),
    read = reloads(states)[0]!,
    writes = push.ram_writes.map((index) => graph.ram_writes[index]!),
    result = writers.before(read.index, 0x900)!;
  expect(
    writes.map((write) => [write.cpu_address, write.value, write.byte_index]),
  ).toEqual([
    [0x100, 0x12, 0],
    [0xff, 0x34, 1],
  ]);
  expect(
    pulls.map((state) => state.data_reads.map((byte) => byte.cpu_address)),
  ).toEqual([[0x1ff, 0x200]]);
  expect(result.write.ram_offset).toBe(0x900);
  const refs = [...writers.references(result, read.index)];
  expect(refs.indexOf(writeRef(push))).toBeLessThan(
    refs.indexOf(writeRef(push, 1)),
  );
  for (const state of [push, ...pulls]) {
    expect(refs).toContain(`${reference(state)}/instruction`);
    expect(
      local.flows().some((item) => item.read_point_id === point(state)),
    ).toBe(false);
  }
  expect(local.read(read, 0)).toBeUndefined();
});

it("applies an unqualified native push's original invalidation before its retained physical suffix and resets proof at a later fresh write", async () => {
  const { graph, states, writers, local } = await fixture(
      [
        0xa9, 1, 0x8d, 0, 9, 0x8d, 0xff, 0x1f, 0xc2, 0x20, 0x48, 0xe2, 0x20,
        0xad, 0, 9, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9,
      ],
      { stack_pointer: 0x2000 },
    ),
    push = named(states, "PHA"),
    [before, after] = reloads(states),
    fresh = states.find(
      (state) =>
        state.instruction.mnemonic === "STA" && state.address > before!.address,
    )!,
    final = writers.before(after!.index, 0x900)!;
  expect(push.ram_invalidations).toContainEqual(
    expect.objectContaining({ write_position: 0 }),
  );
  expect(
    push.ram_invalidations.some((item) =>
      snesRamFootprintContains(item, 0x900),
    ),
  ).toBe(true);
  expect(graph.ram_writes[push.ram_writes[0]!]).toMatchObject({
    ram_offset: 0x1fff,
    source: { kind: "unowned-stack" },
  });
  expect(writers.before(before!.index, 0x900)).toBeNull();
  expect(writers.before(before!.index, 0x1fff)).toBeNull();
  expect(final.write.index).toBe(fresh.ram_writes[0]);
  expect([...writers.references(final, after!.index)]).not.toContain(
    `${reference(push)}/instruction`,
  );
  expect(local.read(after!, 0)?.state.index).toBe(fresh.index);
});

it("preserves a pull's first arrival checkpoint across a long transparent corridor and shares its proof across an actual join", async () => {
  const { states, memory, graph } = await fixture([
      0xa9,
      1,
      0x8d,
      0,
      9,
      0x48,
      0x68,
      ...Array<number>(512).fill(0xea),
      0xad,
      0x18,
      0x42,
      0xf0,
      0,
      0xa9,
      0,
      0xad,
      0,
      9,
    ]),
    pull = named(states, "PLA"),
    arrival = states.find(
      (state) => state.address === pull.instruction.next_address,
    )!,
    read = reloads(states).at(-1)!,
    phases: string[] = [],
    writers = new SnesGameplayMemoryWriters(graph, memory, {
      reserve(_bytes, phase) {
        phases.push(phase);
      },
    }),
    result = writers.before(read.index, 0x900)!;
  expect(memory.resolutionIndex(pull.index)).toBe(pull.index);
  expect(memory.resolutionIndex(arrival.index)).toBe(arrival.index);
  expect(
    memory.resolutionIndex(
      states.filter((state) => state.instruction.mnemonic === "NOP").at(-1)!
        .index,
    ),
  ).toBe(arrival.index);
  expect(result.joined).toBe(true);
  const refs = [...writers.references(result, read.index)];
  expect(
    refs.filter((ref) => ref === `${reference(pull)}/instruction`),
  ).toHaveLength(1);
  expect(
    phases.filter((phase) => phase === "snes-memory-writer-memo-entry").length,
  ).toBeLessThan(48);
  const previous = phases.length;
  expect(writers.before(read.index, 0x900)).toBe(result);
  expect(phases).toHaveLength(previous);
});

it("admits each new sequential stack proof before allocation and preserves the original graph on refusal", async () => {
  const { graph, states, memory } = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0x48, 0x68, 0xad, 0, 9,
    ]),
    read = reloads(states)[0]!,
    snapshot = JSON.stringify(graph),
    failure = new Error("sequential stack proof admission"),
    phases: string[] = [],
    writers = new SnesGameplayMemoryWriters(graph, memory, {
      reserve(_bytes, phase) {
        phases.push(phase);
        if (phase === "snes-memory-writer-control-proof") throw failure;
      },
    });
  expect(() => writers.before(read.index, 0x900)).toThrow(failure);
  expect(phases.at(-1)).toBe("snes-memory-writer-control-proof");
  expect(JSON.stringify(graph)).toBe(snapshot);
});
