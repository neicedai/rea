import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { gameplayValueProvenanceSchema } from "./gameplayValueProvenance.js";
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
        : gameplayValueProvenanceSchema.parse(sample.source.value_provenance);
  const pointers = [
    ...(values?.nodes.flatMap((node) => [
      ...node.source_refs,
      ...(node.kind === "arithmetic" && node.flags_after !== undefined
        ? Object.values(node.flags_after).map((flag) => flag.source_ref)
        : []),
    ]) ?? []),
    ...(values?.conditions?.flatMap((condition) => condition.source_refs) ??
      []),
    ...sample.source.transfers.flatMap((transfer) => [
      ...(transfer.condition?.producer_refs ?? []),
      ...(transfer.condition?.predicate_refs ?? []),
    ]),
  ];
  for (const pointer of pointers) {
    let raw: unknown = sample.raw;
    for (const part of pointer.slice(1).split("/"))
      raw = Reflect.get(raw as object, part);
    expect(raw, pointer).not.toBeUndefined();
  }
  return { ...sample, graph, states, values };
}
function named(states: readonly State[], mnemonic: string) {
  const state = states.find((item) => item.instruction.mnemonic === mnemonic);
  if (state === undefined) throw new Error(`Missing literal ${mnemonic}`);
  return state;
}

it.each([
  {
    operator: "ADC",
    seed: 0x7e,
    carryOpcode: 0x18,
    opcode: 0x69,
    branchOpcode: 0x70,
    flag: "v",
    result: 0x80,
    c: false,
    n: true,
  },
  {
    operator: "SBC",
    seed: 0x7f,
    carryOpcode: 0x38,
    opcode: 0xe9,
    branchOpcode: 0xb0,
    flag: "c",
    result: 0x7f,
    c: true,
    n: false,
  },
] as const)(
  "retains direct $operator flag use and actual RAM-read ancestry without storing its result",
  async ({
    operator,
    seed,
    carryOpcode,
    opcode,
    branchOpcode,
    flag,
    result,
    c,
    n,
  }) => {
    const sample = await fixture([
        0xd8,
        0xa9,
        seed,
        0x8d,
        0,
        6,
        0xee,
        0,
        6,
        0xad,
        0,
        6,
        carryOpcode,
        opcode,
        1,
        branchOpcode,
        1,
        0xdb,
        0xdb,
      ]),
      producer = named(sample.states, operator),
      branch = named(sample.states, flag === "v" ? "BVS" : "BCS"),
      read = sample.states.find(
        (state) =>
          state.data_reads.length === 1 && state.instruction.mnemonic === "LDA",
      )!,
      update = named(sample.states, "INC"),
      operation = sample.values!.nodes.find(
        (node) => node.kind === "arithmetic",
      )!;
    expect(producer.facts_after.condition_value).toBeNull();
    expect(operation).toMatchObject({
      kind: "arithmetic",
      operator,
      width_bits: 8,
      before: [{ value: seed + 1 }],
      result: [{ value: result }],
      flags_after: {
        c: {
          value: c,
          source_ref: `${ref(producer)}/instruction/context_after/c`,
        },
        z: {
          value: false,
          source_ref: `${ref(producer)}/facts_after/condition_flags/zero`,
        },
        n: {
          value: n,
          source_ref: `${ref(producer)}/facts_after/condition_flags/negative`,
        },
        v: {
          value: true,
          source_ref: `${ref(producer)}/facts_after/condition_flags/overflow`,
        },
      },
    });
    expect(sample.values!.conditions).toEqual([
      expect.objectContaining({
        point_id: point(branch),
        flag,
        operation_id: operation.id,
      }),
    ]);
    expect(sample.values!.conditions![0]!.source_refs).toContain(
      operation.flags_after![flag].source_ref,
    );
    expect(sample.values!.stores).toHaveLength(1);
    expect(sample.values!.nodes).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: `${ref(read)}/data_reads/0`,
        point_id: point(read),
      }),
    );
    expect(sample.source.memory_flows).toContainEqual(
      expect.objectContaining({
        read_ref: `${ref(read)}/data_reads/0`,
        write_point_id: point(update),
      }),
    );
    const condition = sample.source.transfers.find(
      (transfer) =>
        transfer.from === point(branch) && transfer.admission === "followed",
    )!.condition!;
    expect(condition.predicate).toEqual({
      kind: "arithmetic-flag",
      operator,
      width_bits: 8,
      flag,
      is_set: true,
    });
    expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
    expect(condition.subjects).toEqual([]);
    expect(sample.source.input_bit_links).toEqual([]);
  },
);

it("emits a condition-only zero root with no RAM stores", async () => {
  const sample = await fixture([
      0xd8, 0xa9, 0x7f, 0x18, 0x69, 1, 0xd0, 1, 0xdb, 0xdb,
    ]),
    branch = named(sample.states, "BNE"),
    producer = named(sample.states, "ADC"),
    condition = sample.source.transfers.find(
      (transfer) => transfer.from === point(branch),
    )!.condition!;
  expect(sample.values!.stores).toEqual([]);
  expect(sample.values!.conditions).toEqual([
    expect.objectContaining({ point_id: point(branch), flag: "z" }),
  ]);
  expect(condition.predicate).toEqual({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    equals_zero: false,
    expression: "result",
    mask: null,
  });
  expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
});

it("keeps a word sign producer and both original byte inputs after M changes", async () => {
  const sample = await fixture(
      [
        0xd8, 0xa9, 0xff, 0x7f, 0x18, 0x69, 1, 0, 0xe2, 0x20, 0x30, 1, 0xdb,
        0xdb,
      ],
      true,
    ),
    producer = named(sample.states, "ADC"),
    branch = named(sample.states, "BMI"),
    operation = sample.values!.nodes.find(
      (node) => node.kind === "arithmetic",
    )!,
    condition = sample.source.transfers.find(
      (transfer) => transfer.from === point(branch),
    )!.condition!;
  expect(producer.instruction.context_before.m).toBe(false);
  expect(branch.instruction.context_before.m).toBe(true);
  expect(operation).toMatchObject({
    width_bits: 16,
    left: [expect.any(Object), expect.any(Object)],
    right: [expect.any(Object), expect.any(Object)],
    before: [{ value: 255 }, { value: 127 }],
    result: [{ value: 0 }, { value: 128 }],
  });
  expect(sample.values!.conditions).toEqual([
    expect.objectContaining({
      point_id: point(branch),
      flag: "n",
      operation_id: operation.id,
    }),
  ]);
  expect(condition.predicate).toEqual({
    kind: "bit-test",
    width_bits: 16,
    expression: "result",
    bit_index: 15,
    is_set: true,
  });
});

it("preserves only untouched arithmetic flags and retires same-value C/N writers", async () => {
  const prefix = [0xd8, 0xa9, 0x7f, 0x18, 0x69, 1],
    overflow = await fixture([...prefix, 0xa9, 0x80, 0x70, 1, 0xdb, 0xdb]),
    negative = await fixture([...prefix, 0xa9, 0x80, 0x30, 1, 0xdb, 0xdb]),
    carry = await fixture([...prefix, 0x18, 0x90, 1, 0xdb, 0xdb]);
  const producer = named(overflow.states, "ADC");
  expect(overflow.values!.conditions).toEqual([
    expect.objectContaining({ flag: "v" }),
  ]);
  expect(
    overflow.source.transfers.find((transfer) => transfer.condition !== null)!
      .condition!.producer_refs,
  ).toContain(`${ref(producer)}/instruction`);
  const replacement = negative.states
      .filter((state) => state.instruction.mnemonic === "LDA")
      .at(-1)!,
    result = negative.values!.register_results![0]!,
    branch = named(negative.states, "BMI");
  expect(result).toMatchObject({
    point_id: point(replacement),
    operator: "LDA",
    register: "a",
    width_bits: 8,
    result: [{ value: 0x80 }],
    flags_after: {
      n: {
        value: true,
        source_ref: `${ref(replacement)}/facts_after/condition_flags/negative`,
      },
    },
  });
  expect(replacement.facts_after.condition_flags.negative).toBe(true);
  expect(negative.values!.conditions).toEqual([
    expect.objectContaining({
      point_id: point(branch),
      flag: "n",
      register_result_id: result.id,
    }),
  ]);
  expect(negative.values!.conditions![0]!.source_refs).toContain(
    result.flags_after.n.source_ref,
  );
  expect(negative.values!.conditions![0]).not.toHaveProperty("operation_id");
  expect(
    negative.values!.nodes.some((node) => node.kind === "arithmetic"),
  ).toBe(false);
  expect(
    negative.source.transfers.find((transfer) => transfer.condition !== null)!
      .condition!.producer_refs,
  ).not.toContain(`${ref(named(negative.states, "ADC"))}/instruction`);
  expect(carry.values?.conditions ?? []).toEqual([]);
  expect(
    carry.source.transfers.find((transfer) => transfer.condition !== null)!
      .condition!.predicate,
  ).toBeNull();
});

it("keeps an unknown native carry separate from both derived branch outcomes", async () => {
  const sample = await fixture([
      0xd8, 0xad, 0x18, 0x42, 0x18, 0x69, 1, 0xb0, 1, 0xdb, 0xdb,
    ]),
    producer = named(sample.states, "ADC"),
    operation = sample.values!.nodes.find(
      (node) => node.kind === "arithmetic",
    )!,
    conditions = sample.source.transfers
      .filter((transfer) => transfer.condition !== null)
      .map((transfer) => transfer.condition!);
  expect(producer.instruction.context_after.c).toBeNull();
  expect(operation).toMatchObject({
    flags_after: {
      c: {
        value: null,
        source_ref: `${ref(producer)}/instruction/context_after/c`,
      },
    },
  });
  expect(sample.values!.conditions).toHaveLength(1);
  expect(sample.values!.conditions![0]!.source_refs).toContain(
    operation.flags_after!.c.source_ref,
  );
  expect(conditions.map((condition) => condition.value).sort()).toEqual([
    false,
    true,
  ]);
  expect(
    conditions.every(
      (condition) => condition.predicate?.kind === "arithmetic-flag",
    ),
  ).toBe(true);
});

it("does not revive an arithmetic root at producer, intervening or branch frontiers", async () => {
  const sample = await fixture([
    0xd8, 0xa9, 0x7f, 0x18, 0x69, 1, 0xea, 0x70, 1, 0xdb, 0xdb,
  ]);
  for (const mnemonic of ["ADC", "NOP", "BVS"]) {
    const boundary = named(sample.states, mnemonic),
      graph = structuredClone(sample.graph);
    graph.frontiers.push({
      state_index: boundary.index,
      address: boundary.address,
      reason: "dma-context",
      message: "Original execution phase boundary",
      source_bytes: [],
    });
    const cut = adaptSnesGameplaySource({ ...sample.raw, discovery: graph });
    expect(cut.value_provenance?.conditions ?? []).toEqual([]);
  }
});

it("admits arithmetic-owner and condition-root allocation before publishing a source", async () => {
  const sample = await fixture([
      0xd8, 0xa9, 0x7f, 0x18, 0x69, 1, 0x70, 1, 0xdb, 0xdb,
    ]),
    snapshot = JSON.stringify(sample.raw);
  for (const phase of [
    "snes-gameplay-flag-owners",
    "snes-value-operation-owner",
    "gameplay-value-condition",
  ]) {
    expect(() =>
      adaptSnesGameplaySource(sample.raw, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(phase);
        },
      }),
    ).toThrow(phase);
    expect(JSON.stringify(sample.raw)).toBe(snapshot);
  }
});
