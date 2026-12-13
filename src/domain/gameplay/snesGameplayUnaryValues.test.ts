import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueNode,
  type GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const point = (state: State) => `snes-state:${state.index}`;
const readRef = (state: State, byte = 0) =>
  `/discovery/states/${state.index}/data_reads/${byte}`;

async function fixture(program: readonly number[], word = false) {
  const sample = await snesStateChangeFixture(program, { m: !word });
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  const graph = sample.raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    values = gameplayValueProvenanceSchema.parse(
      sample.source.value_provenance,
    );
  for (const node of values.nodes)
    for (const ref of node.source_refs) {
      let raw: unknown = sample.raw;
      for (const part of ref.slice(1).split("/"))
        raw = Reflect.get(raw as object, part);
      expect(raw, ref).not.toBeUndefined();
    }
  return { ...sample, graph, states, values };
}
function named(states: readonly State[], mnemonic: string) {
  return states.filter((state) => state.instruction.mnemonic === mnemonic);
}
function ancestors(values: GameplayValueProvenance, target: State) {
  const store = values.stores.find((item) => item.point_id === point(target));
  if (store === undefined) throw new Error("Missing actual unary result store");
  const nodes = new Map(values.nodes.map((node) => [node.id, node])),
    seen = new Set<string>(),
    pending = store.writes.map((write) => write.source),
    result: GameplayValueNode[] = [];
  for (
    let selected = pending.pop();
    selected !== undefined;
    selected = pending.pop()
  ) {
    const node = nodes.get(selected.node_id)!;
    expect(node).toBeDefined();
    expect(selected.byte_position).toBeLessThan(node.width_bits / 8);
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    result.push(node);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return { store, nodes: result };
}

it.each([
  ["ASL", 0x0a, 6, 7],
  ["LSR", 0x4a, 1, 2],
] as const)(
  "retains the actual counter read through register %s and native arithmetic without replacing the read by its RMW writer",
  async (operator, opcode, shifted, expected) => {
    const { source, states, values } = await fixture([
        0xd8,
        0xa9,
        2,
        0x8d,
        0,
        6,
        0xee,
        0,
        6,
        0xad,
        0,
        6,
        opcode,
        0x18,
        0x69,
        1,
        0x8d,
        1,
        6,
        0xad,
        1,
        6,
        0xc9,
        expected,
        0xd0,
        1,
        0xdb,
        0xdb,
      ]),
      read = named(states, "LDA")[1]!,
      update = named(states, "INC")[0]!,
      target = named(states, "STA")[1]!,
      lineage = ancestors(values, target),
      unary = lineage.nodes.find((node) => node.kind === "unary")!;
    expect(unary).toMatchObject({
      operator,
      register: "a",
      model: "snes-65c816",
      width_bits: 8,
      carry_in: null,
      before: [{ value: 3 }],
      result: [{ value: shifted }],
    });
    expect(
      lineage.nodes.find((node) => node.kind === "arithmetic"),
    ).toMatchObject({
      before: [{ value: shifted }],
      result: [{ value: expected }],
    });
    expect(lineage.nodes.filter((node) => node.kind === "read")).toEqual([
      expect.objectContaining({
        point_id: point(read),
        read_ref: readRef(read),
      }),
    ]);
    expect(source.memory_flows).toContainEqual(
      expect.objectContaining({
        read_ref: readRef(read),
        write_point_id: point(update),
      }),
    );
    expect(lineage.nodes.some((node) => node.point_id === point(update))).toBe(
      false,
    );
    const fact = source.state_change_facts!.find(
      (item) => item.point_id === point(target),
    )!;
    expect(fact.operand_reads).toBeNull();
    expect(fact.writes[0]!.phase).toBe("store");
  },
);

it("keeps both bytes of a native word shift in one shared operation and selects each actual output coordinate", async () => {
  const { states, values } = await fixture(
      [0xd8, 0xa9, 0x80, 1, 0x8d, 0, 6, 0xad, 0, 6, 0x0a, 0x8d, 2, 6, 0xdb],
      true,
    ),
    read = named(states, "LDA")[1]!,
    target = named(states, "STA")[1]!,
    lineage = ancestors(values, target),
    unary = lineage.nodes.filter((node) => node.kind === "unary");
  expect(unary).toHaveLength(1);
  expect(unary[0]).toMatchObject({
    operator: "ASL",
    width_bits: 16,
    sources: [expect.any(Object), expect.any(Object)],
    before: [{ value: 0x80 }, { value: 1 }],
    result: [{ value: 0 }, { value: 3 }],
  });
  expect(lineage.store.writes.map((write) => write.byte_position)).toEqual([
    0, 1,
  ]);
  expect(
    lineage.nodes
      .filter((node) => node.kind === "read")
      .map((node) => node.read_ref)
      .sort(),
  ).toEqual([readRef(read), readRef(read, 1)]);
  for (const write of lineage.store.writes) {
    let selected = write.source;
    for (;;) {
      const node = values.nodes.find((node) => node.id === selected.node_id)!;
      if (node.kind !== "transport") break;
      selected = node.source;
    }
    expect(selected.byte_position).toBe(write.byte_position);
    expect(selected.node_id).toBe(unary[0]!.id);
  }
});

it("selects native index width independently from byte accumulator width", async () => {
  const { values } = await fixture([
    0xc2, 0x10, 0xa2, 0xff, 0, 0x8e, 0, 6, 0xae, 0, 6, 0xe8, 0x8e, 2, 6, 0xdb,
  ]);
  const unary = values.nodes.filter((node) => node.kind === "unary");
  expect(unary).toHaveLength(1);
  expect(unary[0]).toMatchObject({
    operator: "INX",
    register: "x",
    width_bits: 16,
    carry_in: null,
    before: [{ value: 255 }, { value: 0 }],
    result: [{ value: 0 }, { value: 1 }],
  });
});

it("retains rotate input carry separately from produced carry and keeps native unknown-carry partitions separate", async () => {
  const known = await fixture([0xa9, 0x80, 0x38, 0x6a, 0x8d, 0, 6, 0xdb]),
    rotated = named(known.states, "ROR")[0]!,
    actual = known.values.nodes.find((node) => node.kind === "unary")!;
  expect(rotated.instruction.context_after.c).toBe(false);
  expect(actual).toMatchObject({
    carry_in: true,
    before: [{ value: 0x80 }],
    result: [{ value: 0xc0 }],
  });
  const unknown = await fixture([0xa9, 0x80, 0x6a, 0x8d, 0, 6, 0xdb]),
    partitions = unknown.values.nodes.filter((node) => node.kind === "unary");
  expect(
    unknown.graph.states.some(
      (state) =>
        state.status === "mode-condition" && state.cause === "carry-input",
    ),
  ).toBe(true);
  expect(partitions).toHaveLength(2);
  expect(partitions.map((node) => node.carry_in).sort()).toEqual([false, true]);
  for (const node of partitions) {
    const state = unknown.states.find(
      (state) => point(state) === node.point_id,
    )!;
    expect(node.carry_in).toBe(state.instruction.context_before.c);
  }
});

it("retains accumulator and index increments/decrements on their native register and width without manufacturing RAM effects", async () => {
  const { source, values } = await fixture([
    0xa9, 2, 0x1a, 0x3a, 0x8d, 0, 6, 0xa2, 2, 0xe8, 0xca, 0x8e, 1, 6, 0xa0, 2,
    0xc8, 0x88, 0x8c, 2, 6, 0xdb,
  ]);
  const unary = values.nodes.filter((node) => node.kind === "unary");
  expect(unary.map((node) => [node.operator, node.register])).toEqual([
    ["INC", "a"],
    ["DEC", "a"],
    ["INX", "x"],
    ["DEX", "x"],
    ["INY", "y"],
    ["DEY", "y"],
  ]);
  expect(
    unary.every((node) => node.width_bits === 8 && node.carry_in === null),
  ).toBe(true);
  for (const [index, node] of unary.entries()) {
    expect(node.before[0].value).toBe(index % 2 === 0 ? 2 : 3);
    expect(node.result[0].value).toBe(index % 2 === 0 ? 3 : 2);
    expect(
      source.state_change_facts!.some(
        (fact) => fact.point_id === node.point_id,
      ),
    ).toBe(false);
  }
});

it("preserves partial raw scalar knowledge while leaving the old Boolean input channel opaque", async () => {
  const { graph, states, source, values } = await fixture([
      0xad, 0x18, 0x42, 0x29, 0x80, 0x0a, 0x8d, 0, 6, 0xdb,
    ]),
    target = named(states, "STA")[0]!,
    unary = values.nodes.find((node) => node.kind === "unary")!,
    input = named(states, "LDA")[0]!;
  expect(unary.before[0]).toMatchObject({
    value: null,
    bits: { known_mask: 127, value: 0 },
  });
  expect(unary.result[0].value).toBe(0);
  expect(ancestors(values, target).nodes).toContainEqual(
    expect.objectContaining({ kind: "read", read_ref: readRef(input) }),
  );
  expect(source.input_state_links).toEqual([]);
  expect(source.input_bit_links).toEqual([]);
  expect(source.input_pair_links).toEqual([]);
  expect(
    new SnesGameplayInputTrace(graph).register({
      state: target,
      field: "a_low",
      after: false,
      role: "lhs",
      byte_position: 0,
      mask: 255,
    }),
  ).toEqual([]);
});

it("preserves the untouched hidden accumulator byte without attributing its later store to the low-byte unary update", async () => {
  const { graph, states, source, values } = await fixture([
      0xad, 0x18, 0x42, 0xeb, 0xa9, 3, 0x0a, 0xeb, 0x8d, 0, 6, 0xdb,
    ]),
    target = named(states, "STA")[0]!,
    input = named(states, "LDA")[0]!,
    unary = named(states, "ASL")[0]!,
    trace = new SnesGameplayInputTrace(graph),
    result = trace.byte({ state: unary, field: "a_high", after: true });
  expect(ancestors(values, target).nodes).toContainEqual(
    expect.objectContaining({ kind: "read", read_ref: readRef(input) }),
  );
  expect(values.nodes.some((node) => node.kind === "unary")).toBe(false);
  expect(source.input_state_links).toEqual([]);
  for (const [index, bit] of result.bits.entries())
    expect(bit.expression).toBe(
      trace.expressions.opaque(`register:${unary.index}:a_high:after`, index),
    );
});

it("prunes a unary ancestor after a same-value reload and retains original stack and explicit frontier boundaries", async () => {
  const overwritten = await fixture([
    0xa9, 3, 0x8d, 0, 6, 0xad, 0, 6, 0x0a, 0xa9, 6, 0x8d, 1, 6, 0xdb,
  ]);
  expect(overwritten.values.nodes.some((node) => node.kind === "unary")).toBe(
    false,
  );
  const stack = await fixture([
      0xa9, 3, 0x8d, 0, 6, 0xad, 0, 6, 0x0a, 0x48, 0x68, 0x8d, 1, 6, 0xdb,
    ]),
    stackTarget = named(stack.states, "STA")[1]!;
  expect(
    ancestors(stack.values, stackTarget).nodes.some(
      (node) => node.kind === "unary",
    ),
  ).toBe(false);
  const actual = await fixture([
      0xa9, 3, 0x8d, 0, 6, 0xad, 0, 6, 0x0a, 0x8d, 1, 6, 0xdb,
    ]),
    boundary = named(actual.states, "ASL")[0]!,
    target = named(actual.states, "STA")[1]!,
    graph = structuredClone(actual.graph);
  graph.frontiers.push({
    state_index: boundary.index,
    address: boundary.address,
    reason: "dma-context",
    message: "Original execution phase boundary",
    source_bytes: [],
  });
  const cut = new SnesGameplayInputTrace(graph).valueProvenance();
  expect(
    ancestors(cut, target).nodes.some(
      (node) => node.kind === "read" || node.kind === "unary",
    ),
  ).toBe(false);
});

it("keeps memory RMW shifts in the original effect model and admits unary representation before allocation", async () => {
  const memory = await fixture([
    0xa9, 3, 0x8d, 0, 6, 0x0e, 0, 6, 0xad, 0, 6, 0x8d, 1, 6, 0xdb,
  ]);
  expect(memory.values.nodes.some((node) => node.kind === "unary")).toBe(false);
  const update = named(memory.states, "ASL")[0]!,
    fact = memory.source.state_change_facts!.find(
      (fact) => fact.point_id === point(update),
    )!;
  expect(fact.writes.every((write) => write.phase === "rmw-result")).toBe(true);
  expect(fact.operand_reads).toHaveLength(1);
  const original = await fixture([0xa9, 3, 0x0a, 0x8d, 0, 6, 0xdb]),
    snapshot = JSON.stringify(original.raw);
  for (const phase of ["snes-value-unary-plan", "snes-value-unary"]) {
    expect(() =>
      adaptSnesGameplaySource(original.raw, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(phase);
        },
      }),
    ).toThrow(phase);
    expect(JSON.stringify(original.raw)).toBe(snapshot);
  }
});
