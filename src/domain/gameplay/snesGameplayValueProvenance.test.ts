import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueNode,
  type GameplayValueProvenance,
  type GameplayValueStore,
} from "./gameplayValueProvenance.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { snesGameplayRegisterValueFact } from "./snesGameplayValueSources.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const point = (state: State) => `snes-state:${state.index}`;
const readRef = (state: State, index = 0) =>
  `/discovery/states/${state.index}/data_reads/${index}`;
const writeRef = (state: State, index = 0) =>
  `/discovery/ram_writes/${state.ram_writes[index]}`;
async function fixture(program: readonly number[]) {
  const { raw, source } = await snesStateChangeFixture(program);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    values = gameplayValueProvenanceSchema.parse(source.value_provenance);
  for (const owner of [...values.nodes, ...values.stores])
    for (const ref of owner.source_refs) {
      let value: unknown = raw;
      for (const part of ref.slice(1).split("/"))
        value = Reflect.get(value as object, part);
      expect(value, ref).not.toBeUndefined();
    }
  expect(new Set(values.nodes.map((node) => node.id)).size).toBe(
    values.nodes.length,
  );
  return { raw, graph, states, source, values };
}
function named(states: readonly State[], name: string) {
  return states.filter((state) => state.instruction.mnemonic === name);
}
function store(values: GameplayValueProvenance, state: State) {
  const result = values.stores.find((item) => item.point_id === point(state));
  if (result === undefined) throw new Error("Missing original store value");
  if ("source_kind" in result)
    throw new Error("Expected the original register store");
  return result;
}
function reachable(
  values: GameplayValueProvenance,
  root: GameplayValueStore,
): GameplayValueNode[] {
  const byId = new Map(values.nodes.map((node) => [node.id, node])),
    pending = root.writes.map((write) => write.source),
    seen = new Set<string>(),
    result: GameplayValueNode[] = [];
  for (let ref = pending.pop(); ref !== undefined; ref = pending.pop()) {
    const node = byId.get(ref.node_id)!;
    expect(node).toBeDefined();
    expect(ref.byte_position).toBeLessThan(node.width_bits / 8);
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    result.push(node);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return result;
}

it("preserves original null register scalars independently of complete known bits and architectural index high zeros", async () => {
  const { states } = await fixture([
      0xd8, 0xa9, 2, 0x18, 0x69, 1, 0x8d, 0, 6, 0xdb,
    ]),
    state = structuredClone(named(states, "ADC")[0]!);
  for (const after of [false, true]) {
    const facts = after ? state.facts_after : state.facts;
    facts.a_low = null;
    facts.a_high = null;
    facts.x_value = null;
    facts.y_value = null;
    facts.d_value = null;
    facts.dbr_value = null;
    facts.register_byte_facts = {
      a_low: {
        known_mask: 255,
        value: 0x23,
        origin_state: state.index,
        origin_byte: 0,
      },
      a_high: {
        known_mask: 255,
        value: 0xab,
        origin_state: state.index,
        origin_byte: 1,
      },
      x_low: null,
      x_high: null,
      y_low: null,
      y_high: null,
      d_low: {
        known_mask: 255,
        value: 0xcd,
        origin_state: state.index,
        origin_byte: 0,
      },
      d_high: {
        known_mask: 255,
        value: 0x12,
        origin_state: state.index,
        origin_byte: 1,
      },
      dbr: {
        known_mask: 255,
        value: 0x34,
        origin_state: state.index,
        origin_byte: 0,
      },
    };
    for (const [field, value] of [
      ["a_low", 0x23],
      ["a_high", 0xab],
      ["x_high", 0],
      ["d_low", 0xcd],
      ["d_high", 0x12],
      ["dbr", 0x34],
    ] as const)
      expect(snesGameplayRegisterValueFact(state, field, after)).toEqual({
        value: null,
        bits: { known_mask: 255, value },
      });
    expect(snesGameplayRegisterValueFact(state, "x_low", after)).toEqual({
      value: null,
      bits: null,
    });
    facts.d_value = 0x5678;
    expect(snesGameplayRegisterValueFact(state, "d_low", after).value).toBe(
      0x78,
    );
    expect(snesGameplayRegisterValueFact(state, "d_high", after).value).toBe(
      0x56,
    );
  }
});

it("retains actual RAM-read to ADC/SBC to store provenance using native before/result facts and incoming carry", async () => {
  for (const subtract of [false, true]) {
    const { states, source, values } = await fixture([
        0xd8,
        0xa9,
        subtract ? 0 : 255,
        0x8d,
        0,
        6,
        0xad,
        0,
        6,
        subtract ? 0x38 : 0x18,
        subtract ? 0xe9 : 0x69,
        1,
        0x8d,
        1,
        6,
        0xad,
        1,
        6,
        0xc9,
        subtract ? 255 : 0,
        0xd0,
        1,
        0xdb,
        0xdb,
      ]),
      input = named(states, "LDA")[1]!,
      operation = named(states, subtract ? "SBC" : "ADC")[0]!,
      target = named(states, "STA")[1]!,
      captured = store(values, target),
      ancestors = reachable(values, captured),
      arithmetic = ancestors.find((node) => node.kind === "arithmetic")!;
    expect(arithmetic).toMatchObject({
      kind: "arithmetic",
      operator: subtract ? "SBC" : "ADC",
      width_bits: 8,
      point_id: point(operation),
      carry_in: subtract,
      decimal_mode: false,
      model: "snes-65c816",
      before: [{ value: subtract ? 0 : 255 }],
      operand: [{ value: 1 }],
      result: [{ value: subtract ? 255 : 0 }],
    });
    expect(operation.instruction.context_after.c).toBe(!subtract);
    expect(ancestors.filter((node) => node.kind === "read")).toEqual([
      expect.objectContaining({
        point_id: point(input),
        read_ref: readRef(input),
      }),
    ]);
    expect(captured).toMatchObject({
      register: "a",
      writes: [{ write_ref: writeRef(target), byte_position: 0 }],
    });
    const fact = source.state_change_facts!.find(
      (item) => item.point_id === point(target),
    )!;
    expect(fact.operand_reads).toBeNull();
    expect(fact.writes[0]!.phase).toBe("store");
    expect(source.input_state_links).toEqual([]);
  }
});

it("bridges a copied RMW result through a real register transfer without replacing its original read by the historical writer", async () => {
  const { graph, states, source, values } = await fixture([
      0xa9, 2, 0x8d, 0, 6, 0xee, 0, 6, 0xad, 0, 6, 0xaa, 0x8e, 1, 6, 0xee, 1, 6,
      0xad, 1, 6, 0xc9, 4, 0xd0, 1, 0xdb, 0xdb,
    ]),
    copiedRead = named(states, "LDA")[1]!,
    target = named(states, "STX")[0]!,
    ancestors = reachable(values, store(values, target)),
    earlierUpdate = named(states, "INC")[0]!,
    flow = source.memory_flows!.find(
      (item) => item.read_ref === readRef(copiedRead),
    )!;
  expect(store(values, target).register).toBe("x");
  expect(flow.write_ref).toBe(writeRef(earlierUpdate));
  expect(
    graph.ram_writes[
      copiedRead.data_reads[0]!.source === "ram"
        ? copiedRead.data_reads[0]!.write_index!
        : -1
    ]!.source.kind,
  ).toBe("read-modify-write");
  expect(ancestors.filter((node) => node.kind === "read")).toEqual([
    expect.objectContaining({
      read_ref: readRef(copiedRead),
      point_id: point(copiedRead),
    }),
  ]);
  expect(ancestors.some((node) => node.kind === "arithmetic")).toBe(false);
  expect(ancestors.some((node) => node.point_id === point(earlierUpdate))).toBe(
    false,
  );
});

it("keeps both bytes of word arithmetic and their cross-byte carry in one original operation shared by both actual store bytes", async () => {
  const { states, values, source } = await fixture([
      0xd8, 0xc2, 0x20, 0xa9, 0xff, 0, 0x8d, 0, 6, 0xad, 0, 6, 0x18, 0x69, 1, 0,
      0x8d, 2, 6, 0xdb,
    ]),
    read = named(states, "LDA")[1]!,
    target = named(states, "STA")[1]!,
    captured = store(values, target),
    ancestors = reachable(values, captured),
    arithmetic = ancestors.filter((node) => node.kind === "arithmetic");
  expect(
    captured.writes.map((write) => [write.write_ref, write.byte_position]),
  ).toEqual([
    [writeRef(target), 0],
    [writeRef(target, 1), 1],
  ]);
  expect(arithmetic).toHaveLength(1);
  expect(arithmetic[0]).toMatchObject({
    width_bits: 16,
    carry_in: false,
    before: [{ value: 255 }, { value: 0 }],
    operand: [{ value: 1 }, { value: 0 }],
    result: [{ value: 0 }, { value: 1 }],
  });
  expect(
    ancestors
      .filter((node) => node.kind === "read")
      .map((node) => node.read_ref)
      .sort(),
  ).toEqual([readRef(read), readRef(read, 1)]);
  expect(source.input_bit_links).toEqual([]);
  expect(source.input_pair_links).toEqual([]);
});

it("detaches an equal constant overwrite from a prior RAM read rather than borrowing equal values as source identity", async () => {
  const { states, values } = await fixture([
      0xa9, 3, 0x8d, 0, 6, 0xad, 0, 6, 0xa9, 3, 0x8d, 1, 6, 0xdb,
    ]),
    overwrittenRead = named(states, "LDA")[1]!,
    replacement = named(states, "LDA")[2]!,
    target = named(states, "STA")[1]!,
    ancestors = reachable(values, store(values, target));
  expect(overwrittenRead.data_reads[0]!.value).toBe(3);
  expect(ancestors.filter((node) => node.kind === "read")).toEqual([]);
  expect(ancestors).toContainEqual(
    expect.objectContaining({
      kind: "constant",
      point_id: point(replacement),
      value: 3,
    }),
  );
  expect(
    ancestors.some((node) => node.point_id === point(overwrittenRead)),
  ).toBe(false);
});

it("keeps actual register and memory arithmetic operands separate from a later logical operation whose result is constant", async () => {
  const { states, values, source } = await fixture([
      0xd8, 0xa9, 2, 0x8d, 0, 6, 0xa9, 3, 0x8d, 1, 6, 0xad, 0, 6, 0x18, 0x6d, 1,
      6, 0x8d, 2, 6, 0xad, 2, 6, 0x29, 0xf0, 0x8d, 3, 6, 0xdb,
    ]),
    arithmetic = named(states, "ADC")[0]!,
    left = named(states, "LDA")[2]!,
    arithmeticStore = named(states, "STA")[2]!,
    logical = named(states, "AND")[0]!,
    logicalRead = named(states, "LDA")[3]!,
    logicalStore = named(states, "STA")[3]!,
    arithmeticParents = reachable(values, store(values, arithmeticStore)),
    logicalParents = reachable(values, store(values, logicalStore));
  expect(
    arithmeticParents.find((node) => node.kind === "arithmetic"),
  ).toMatchObject({
    kind: "arithmetic",
    before: [{ value: 2 }],
    operand: [{ value: 3 }],
    result: [{ value: 5 }],
  });
  expect(
    arithmeticParents
      .filter((node) => node.kind === "read")
      .map((node) => node.read_ref)
      .sort(),
  ).toEqual([readRef(left), readRef(arithmetic)].sort());
  expect(logicalParents.find((node) => node.kind === "logical")).toMatchObject({
    kind: "logical",
    point_id: point(logical),
    operator: "AND",
    before: [{ value: 5 }],
    operand: [{ value: 240 }],
    result: [{ value: 0 }],
  });
  expect(logicalParents.filter((node) => node.kind === "read")).toEqual([
    expect.objectContaining({ read_ref: readRef(logicalRead) }),
  ]);
  expect(logicalParents.some((node) => node.kind === "arithmetic")).toBe(false);
  expect(source.memory_flows).toContainEqual(
    expect.objectContaining({
      read_ref: readRef(logicalRead),
      write_ref: writeRef(arithmeticStore),
    }),
  );
});

it("shares a long unchanged register prefix between actual stores while each transport retains only its own point and arrival proof", async () => {
  const { graph, states, source, values } = await fixture([
      0xa9,
      2,
      0x8d,
      0,
      6,
      0xad,
      0,
      6,
      ...Array<number>(24).fill(0xea),
      0x8d,
      1,
      6,
      0x8d,
      2,
      6,
      0xdb,
    ]),
    targets = named(states, "STA").slice(1),
    first = reachable(values, store(values, targets[0]!)),
    second = reachable(values, store(values, targets[1]!));
  expect(values.nodes.length).toBeLessThan(first.length + second.length);
  expect(values.nodes.filter((node) => node.kind === "read")).toHaveLength(1);
  for (const node of values.nodes.filter((node) => node.kind === "transport")) {
    const owner = source.nodes.find((item) => item.point.id === node.point_id)!;
    expect(
      node.source_refs.every(
        (ref) =>
          ref.startsWith(`${owner.point.analysis_ref}/`) ||
          graph.edges.some(
            (edge) =>
              ref === `/discovery/edges/${edge.index}` &&
              `snes-state:${edge.to_state}` === node.point_id,
          ),
      ),
    ).toBe(true);
  }
});

it("preserves qualified C/D numeric ancestry while keeping Boolean, stack, frontier and independent-root boundaries", async () => {
  const mode = await fixture([
    0xa9, 2, 0x8d, 0, 6, 0xad, 0, 6, 0x18, 0x69, 1, 0x8d, 1, 6, 0xdb,
  ]);
  expect(
    mode.graph.states.some((state) => state.status === "mode-condition"),
  ).toBe(true);
  const modeTrace = new SnesGameplayInputTrace(mode.graph),
    modeRead = named(mode.states, "LDA")[1]!,
    modeTargets = named(mode.states, "STA").slice(1);
  expect(modeTargets).toHaveLength(2);
  for (const target of modeTargets) {
    const parents = reachable(mode.values, store(mode.values, target)),
      operation = parents.find((node) => node.kind === "arithmetic");
    expect(
      parents.some(
        (node) => node.kind === "read" && node.read_ref === readRef(modeRead),
      ),
    ).toBe(true);
    expect(operation).toMatchObject({
      kind: "arithmetic",
      operator: "ADC",
      carry_in: false,
      decimal_mode: target.facts.decimal_mode,
    });
    expect(
      modeTrace.register({
        state: target,
        field: "a_low",
        after: false,
        role: "lhs",
        byte_position: 0,
        mask: 255,
      }),
    ).toEqual([]);
  }
  const stack = await fixture([
      0xa9, 2, 0x8d, 0, 6, 0xad, 0, 6, 0x48, 0x68, 0x8d, 1, 6, 0xdb,
    ]),
    target = named(stack.states, "STA")[1]!;
  expect(
    reachable(stack.values, store(stack.values, target)).some(
      (node) => node.kind === "read",
    ),
  ).toBe(false);
  const trace = new SnesGameplayInputTrace(stack.graph);
  expect(
    trace.register({
      state: target,
      field: "a_low",
      after: false,
      role: "lhs",
      byte_position: 0,
      mask: 255,
    }),
  ).toEqual([]);
  const copied = await fixture([
      0xa9, 2, 0x8d, 0, 6, 0xad, 0, 6, 0x8d, 1, 6, 0xdb,
    ]),
    copiedTarget = named(copied.states, "STA")[1]!,
    copiedRead = named(copied.states, "LDA")[1]!;
  expect(
    reachable(copied.values, store(copied.values, copiedTarget)).some(
      (node) => node.kind === "read",
    ),
  ).toBe(true);
  for (const kind of ["root", "frontier"] as const) {
    const graph = structuredClone(copied.graph),
      read = graph.states[copiedRead.index]!;
    if (kind === "root")
      graph.roots.push({
        ...graph.roots[0]!,
        input_index: 1,
        state_index: copiedTarget.index,
      });
    else
      graph.frontiers.push({
        state_index: copiedRead.index,
        address: read.address,
        reason: "dma-context",
        message: "Original source boundary",
        source_bytes: [],
      });
    const values = new SnesGameplayInputTrace(graph).valueProvenance();
    expect(
      reachable(values, store(values, copiedTarget)).some(
        (node) => node.kind === "read",
      ),
    ).toBe(false);
  }
});

it("admits value operation and store representation before publishing a source result", async () => {
  const { raw } = await fixture([
    0xd8, 0xa9, 2, 0x8d, 0, 6, 0xad, 0, 6, 0x18, 0x69, 1, 0x8d, 1, 6, 0xdb,
  ]);
  for (const phase of [
    "snes-value-operation",
    "gameplay-value-node",
    "gameplay-value-store",
  ] as const) {
    const failure = new Error(phase);
    expect(() =>
      adaptSnesGameplaySource(raw, {
        reserve(_bytes, current) {
          if (current === phase) throw failure;
        },
      }),
    ).toThrow(failure);
  }
});
