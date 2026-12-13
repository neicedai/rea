import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import {
  gameplayValueOperationFlag,
  gameplayValueProvenanceSchema,
  type GameplayValueFlagOperation,
} from "./gameplayValueProvenance.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const point = (state: State) => `snes-state:${state.index}`;
const ref = (state: State) => `/discovery/states/${state.index}`;
async function fixture(program: readonly number[], word = false) {
  const sample = await snesStateChangeFixture(program, { m: !word });
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  const graph = sample.raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    values =
      sample.source.value_provenance === undefined
        ? undefined
        : gameplayValueProvenanceSchema.parse(sample.source.value_provenance),
    operations = (values?.nodes ?? []).filter(
      (node): node is GameplayValueFlagOperation =>
        node.kind === "arithmetic" ||
        node.kind === "logical" ||
        node.kind === "unary",
    );
  for (const node of operations)
    for (const fact of Object.values(node.flags_after ?? {})) {
      let raw: unknown = sample.raw;
      for (const member of fact.source_ref.slice(1).split("/"))
        raw = Reflect.get(raw as object, member);
      expect(raw, fact.source_ref).toBe(fact.value);
    }
  return { ...sample, graph, states, values, operations };
}
function named(states: readonly State[], mnemonic: string) {
  const state = states.find((item) => item.instruction.mnemonic === mnemonic);
  if (state === undefined) throw new Error(`Missing ${mnemonic}`);
  return state;
}

it.each([
  {
    operator: "AND",
    opcode: 0x29,
    operand: 0,
    branch: 0xf0,
    z: true,
    n: false,
  },
  {
    operator: "ORA",
    opcode: 0x09,
    operand: 0x80,
    branch: 0x30,
    z: false,
    n: true,
  },
  {
    operator: "EOR",
    opcode: 0x49,
    operand: 1,
    branch: 0xf0,
    z: true,
    n: false,
  },
] as const)(
  "retains native byte $operator flags and actual RAM sources without storing the result",
  async ({ operator, opcode, operand, branch, z, n }) => {
    const sample = await fixture([
        0x9c,
        0,
        9,
        0xee,
        0,
        9,
        0xad,
        0,
        9,
        opcode,
        operand,
        branch,
        1,
        0xdb,
        0xdb,
      ]),
      producer = named(sample.states, operator),
      operation = sample.operations.find(
        (node) => node.point_id === point(producer),
      )!;
    expect(operation).toMatchObject({
      kind: "logical",
      operator,
      width_bits: 8,
      flags_after: { z: { value: z }, n: { value: n } },
    });
    expect(Object.keys(operation.flags_after!)).toEqual(["z", "n"]);
    const root = sample.values!.conditions![0]!;
    expect(root).toMatchObject({
      operation_id: operation.id,
      flag: branch === 0x30 ? "n" : "z",
    });
    expect(root.source_refs).toContain(
      gameplayValueOperationFlag(operation, root.flag)!.source_ref,
    );
    expect(sample.values!.nodes).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: `${ref(named(sample.states, "LDA"))}/data_reads/0`,
      }),
    );
    const initializer = named(sample.states, "STZ");
    expect(sample.values!.stores).toHaveLength(1);
    expect(sample.values!.stores[0]).toMatchObject({
      point_id: point(initializer),
      source_kind: "literal-zero",
      writes: [
        {
          write_ref: `/discovery/ram_writes/${initializer.ram_writes[0]}`,
          byte_position: 0,
          source: { byte_position: 0 },
        },
      ],
    });
    expect(sample.values!.stores.some((store) => "register" in store)).toBe(
      false,
    );
    expect(
      sample.source.transfers.find(
        (transfer) => transfer.from === root.point_id,
      )?.condition?.producer_refs,
    ).toContain(`${ref(producer)}/instruction`);
  },
);

it.each([
  ["ASL", 0x0a, 0x80],
  ["LSR", 0x4a, 1],
  ["ROL", 0x2a, 0x80],
  ["ROR", 0x6a, 1],
] as const)(
  "binds %s carry to the original register operation independently of incoming carry",
  async (operator, opcode, input) => {
    const sample = await fixture([0xa9, input, opcode, 0xb0, 1, 0xdb, 0xdb]),
      operation = sample.operations[0]!;
    expect(operation).toMatchObject({
      kind: "unary",
      operator,
      register: "a",
      width_bits: 8,
      flags_after: { c: { value: true } },
    });
    expect(Object.keys(operation.flags_after!)).toEqual(["c", "z", "n"]);
    if (operator === "ROL" || operator === "ROR") {
      expect(
        sample.operations
          .map((node) => (node.kind === "unary" ? node.carry_in : null))
          .sort(),
      ).toEqual([false, true]);
      for (const node of sample.operations) {
        const state = sample.states.find(
          (state) => point(state) === node.point_id,
        )!;
        expect(node).toMatchObject({
          carry_in: state.instruction.context_before.c,
        });
      }
    } else expect(operation).toMatchObject({ carry_in: null });
    expect(sample.values!.conditions).toHaveLength(sample.operations.length);
    expect(sample.values!.conditions![0]).toMatchObject({
      operation_id: operation.id,
      flag: "c",
    });
    const condition = sample.source.transfers.find(
      (transfer) => transfer.condition !== null,
    )!.condition!;
    expect(condition.predicate).toEqual({
      kind: "shift-carry",
      operator,
      width_bits: 8,
      is_set: true,
    });
  },
);

it.each([
  ["INC", [0xa9, 0xff, 0x1a], "a", 0xf0],
  ["DEC", [0xa9, 1, 0x3a], "a", 0xf0],
  ["INX", [0xa2, 0, 0xe8], "x", 0xd0],
  ["DEX", [0xa2, 1, 0xca], "x", 0xf0],
  ["INY", [0xa0, 0, 0xc8], "y", 0xd0],
  ["DEY", [0xa0, 1, 0x88], "y", 0xf0],
] as const)(
  "resolves the actual %s register rather than borrowing accumulator values",
  async (operator, prefix, register, branch) => {
    const sample = await fixture([...prefix, branch, 1, 0xdb, 0xdb]),
      operation = sample.operations[0]!;
    expect(operation).toMatchObject({
      kind: "unary",
      operator,
      register,
      width_bits: 8,
    });
    expect(Object.keys(operation.flags_after!)).toEqual(["z", "n"]);
    expect(sample.values!.conditions).toHaveLength(1);
    expect(sample.values!.conditions![0]).toMatchObject({
      operation_id: operation.id,
      flag: "z",
    });
    expect(sample.values!.stores).toEqual([]);
  },
);

it("keeps native unknown logical flags separate from both followed branch outcomes", async () => {
  const sample = await fixture([0xad, 0, 9, 0x29, 0x80, 0xf0, 1, 0xdb, 0xdb]),
    operation = sample.operations[0]!;
  expect(operation).toMatchObject({
    kind: "logical",
    before: [{ value: null }],
    result: [{ value: null }],
    flags_after: { z: { value: null }, n: { value: null } },
  });
  const outcomes = sample.source.transfers.filter(
    (transfer) => transfer.condition !== null,
  );
  expect(outcomes.map((transfer) => transfer.condition!.value).sort()).toEqual([
    false,
    true,
  ]);
  expect(sample.values!.conditions).toHaveLength(1);
});

it("preserves original word operations and every byte after later M/X changes", async () => {
  for (const [operator, prefix, mode] of [
    ["EOR", [0xa9, 1, 0, 0x49, 1, 0], 0x20],
    ["INX", [0xc2, 0x10, 0xa2, 0xff, 0xff, 0xe8], 0x10],
    ["DEY", [0xc2, 0x10, 0xa0, 1, 0, 0x88], 0x10],
  ] as const) {
    const sample = await fixture(
        [...prefix, 0xe2, mode, 0xf0, 1, 0xdb, 0xdb],
        true,
      ),
      operation = sample.operations.find((node) => node.operator === operator)!;
    expect(operation.width_bits).toBe(16);
    expect(operation.before).toHaveLength(2);
    expect(operation.result).toHaveLength(2);
    if (operation.kind === "logical") {
      expect(operation.left).toHaveLength(2);
      expect(operation.right).toHaveLength(2);
    } else if (operation.kind === "unary")
      expect(operation.sources).toHaveLength(2);
    const condition = sample.source.transfers.find(
      (transfer) => transfer.condition !== null,
    )!.condition!;
    expect(condition.predicate).toMatchObject({
      kind: "zero-test",
      operation_width_bits: 16,
    });
    expect(sample.values!.conditions![0]).toMatchObject({
      operation_id: operation.id,
      flag: "z",
    });
  }
});

it("retains word shift carry and logical sign under the producer width after narrowing A", async () => {
  for (const [operator, prefix, branch] of [
    ["ASL", [0xa9, 0, 0x80, 0x0a], 0xb0],
    ["ORA", [0xa9, 0, 0, 0x09, 0, 0x80], 0x30],
  ] as const) {
    const sample = await fixture(
        [...prefix, 0xe2, 0x20, branch, 1, 0xdb, 0xdb],
        true,
      ),
      operation = sample.operations.find((node) => node.operator === operator)!,
      selected = sample.source.transfers.find(
        (transfer) => transfer.condition !== null,
      )!;
    expect(operation.width_bits).toBe(16);
    expect(operation.before).toHaveLength(2);
    expect(operation.result).toHaveLength(2);
    expect(
      named(sample.states, branch === 0xb0 ? "BCS" : "BMI").instruction
        .context_before.m,
    ).toBe(true);
    expect(selected.condition!.predicate).toMatchObject(
      operator === "ASL"
        ? { kind: "shift-carry", width_bits: 16, operator: "ASL", is_set: true }
        : {
            kind: "bit-test",
            width_bits: 16,
            bit_index: 15,
            is_set: true,
            expression: "result",
          },
    );
    expect(sample.values!.conditions![0]).toMatchObject({
      operation_id: operation.id,
      flag: branch === 0xb0 ? "c" : "n",
    });
  }
});

it("retires actual same-value flag writers individually while preserving untouched shift carry", async () => {
  for (const branch of [0xb0, 0xf0]) {
    const sample = await fixture([
      0xa9,
      0x80,
      0x0a,
      0xa9,
      0,
      branch,
      1,
      0xdb,
      0xdb,
    ]);
    const producer = named(sample.states, "ASL"),
      replacement = sample.states
        .filter((state) => state.instruction.mnemonic === "LDA")
        .at(-1)!,
      tested = named(sample.states, branch === 0xb0 ? "BCS" : "BEQ"),
      condition = sample.source.transfers.find(
        (transfer) => transfer.from === point(tested),
      )!.condition!;
    if (branch === 0xb0) {
      const shift = sample.operations.find((node) => node.operator === "ASL")!;
      expect(sample.values!.conditions).toEqual([
        expect.objectContaining({
          point_id: point(tested),
          flag: "c",
          operation_id: shift.id,
        }),
      ]);
      expect(producer.instruction.context_after.c).toBe(true);
      expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
      expect(condition.predicate).toMatchObject({
        kind: "shift-carry",
        operator: "ASL",
        is_set: true,
      });
      expect(sample.values?.register_results ?? []).toEqual([]);
    } else {
      const result = sample.values!.register_results![0]!;
      expect(result).toMatchObject({
        point_id: point(replacement),
        operator: "LDA",
        register: "a",
        width_bits: 8,
        result: [{ value: 0 }],
        flags_after: {
          z: {
            value: true,
            source_ref: `${ref(replacement)}/facts_after/condition_flags/zero`,
          },
        },
      });
      expect(producer.facts_after.condition_flags.zero).toBe(true);
      expect(replacement.facts_after.condition_flags.zero).toBe(true);
      expect(sample.values!.conditions).toEqual([
        expect.objectContaining({
          point_id: point(tested),
          flag: "z",
          register_result_id: result.id,
        }),
      ]);
      expect(sample.values!.conditions![0]!.source_refs).toContain(
        result.flags_after.z.source_ref,
      );
      expect(sample.values!.conditions![0]).not.toHaveProperty("operation_id");
      expect(sample.operations).toEqual([]);
      expect(condition.producer_refs).toContain(
        `${ref(replacement)}/instruction`,
      );
      expect(condition.producer_refs).not.toContain(
        `${ref(producer)}/instruction`,
      );
    }
  }
  const carry = await fixture([0xa9, 0x80, 0x0a, 0x38, 0xb0, 1, 0xdb, 0xdb]);
  expect(carry.values?.conditions ?? []).toEqual([]);
});

it("does not revive operation roots at any frontier, ordinary branch, call or independent root", async () => {
  const sample = await fixture([0xa2, 0, 0xe8, 0xea, 0xd0, 1, 0xdb, 0xdb]),
    branch = named(sample.states, "BNE");
  for (const name of ["INX", "NOP", "BNE"]) {
    const graph = structuredClone(sample.graph),
      boundary = named(sample.states, name);
    graph.frontiers.push({
      state_index: boundary.index,
      address: boundary.address,
      reason: "dma-context",
      message: "Original execution boundary",
      source_bytes: [],
    });
    expect(
      adaptSnesGameplaySource({ ...sample.raw, discovery: graph })
        .value_provenance?.conditions ?? [],
    ).toEqual([]);
  }
  const graph = structuredClone(sample.graph);
  graph.roots.push({
    input_index: 1,
    entry_source: "caller",
    state_index: branch.index,
  });
  expect(
    adaptSnesGameplaySource({ ...sample.raw, discovery: graph })
      .value_provenance?.conditions ?? [],
  ).toEqual([]);
  const twice = await fixture([
    0xa2, 0, 0xe8, 0xd0, 1, 0xdb, 0xd0, 1, 0xdb, 0xdb,
  ]);
  expect(twice.values!.conditions).toHaveLength(1);
  const call = await fixture([
    0xa2, 0, 0xe8, 0x20, 0x10, 0x80, 0xd0, 1, 0xdb, 0xdb, 0xdb, 0xdb, 0xdb,
    0xdb, 0xdb, 0xdb, 0x60,
  ]);
  expect(call.values?.conditions ?? []).toEqual([]);
});

it("keeps memory RMW under the existing effect owner and admits new operation roots before allocation", async () => {
  const memory = await fixture([0x9c, 0, 9, 0xee, 0, 9, 0xd0, 1, 0xdb, 0xdb]);
  expect(memory.values?.conditions ?? []).toEqual([]);
  expect(memory.operations).toEqual([]);
  const sample = await fixture([0xa2, 0, 0xe8, 0xd0, 1, 0xdb, 0xdb]),
    snapshot = JSON.stringify(sample.raw);
  for (const phase of [
    "snes-value-operation-owner",
    "gameplay-value-condition",
    "snes-value-unary",
  ])
    expect(() =>
      adaptSnesGameplaySource(sample.raw, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(phase);
        },
      }),
    ).toThrow(phase);
  expect(JSON.stringify(sample.raw)).toBe(snapshot);
});
