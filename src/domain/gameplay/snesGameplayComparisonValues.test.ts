import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueComparison,
  type GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const point = (state: State) => `snes-state:${state.index}`;
const ref = (state: State) => `/discovery/states/${state.index}`;
const programs = {
  ADC: [
    0xd8, 0x9c, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x18, 0x69, 1, 0xc9, 2, 0xf0, 1,
    0xdb, 0xdb,
  ],
  ASL: [
    0xd8, 0x9c, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x0a, 0xc9, 2, 0xf0, 1, 0xdb,
    0xdb,
  ],
};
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
  for (const record of values?.comparisons ?? [])
    for (const pointer of [
      ...record.source_refs,
      ...Object.values(record.flags_after).map((flag) => flag.source_ref),
      ...(values?.conditions?.flatMap((root) => root.source_refs) ?? []),
    ]) {
      let raw: unknown = sample.raw;
      for (const part of pointer.slice(1).split("/"))
        raw = Reflect.get(raw as object, part);
      expect(raw, pointer).not.toBeUndefined();
    }
  return { ...sample, graph, states, values };
}
function named(states: readonly State[], mnemonic: string) {
  const found = states.find((state) => state.instruction.mnemonic === mnemonic);
  if (found === undefined) throw new Error(`Missing original ${mnemonic}`);
  return found;
}
function ancestors(
  values: GameplayValueProvenance,
  comparison: GameplayValueComparison,
) {
  const nodes = new Map(values.nodes.map((node) => [node.id, node])),
    pending = [...comparison.left, ...comparison.right],
    seen = new Set<string>();
  while (pending.length > 0) {
    const source = pending.pop()!,
      node = nodes.get(source.node_id)!;
    expect(node).toBeDefined();
    expect(source.byte_position).toBeLessThan(node.width_bits / 8);
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return values.nodes.filter((node) => seen.has(node.id));
}

it.each(["ADC", "ASL"] as const)(
  "retains original %s values consumed by CMP without any STA or result reload",
  async (operator) => {
    const sample = await fixture(programs[operator]),
      producer = named(sample.states, "CMP"),
      branch = named(sample.states, "BEQ"),
      read = named(sample.states, "LDA"),
      update = named(sample.states, "INC"),
      comparison = sample.values!.comparisons![0]!,
      lineage = ancestors(sample.values!, comparison);
    expect(
      sample.states.some((state) => state.instruction.mnemonic === "STA"),
    ).toBe(false);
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
    expect(comparison).toMatchObject({
      point_id: point(producer),
      operator: "CMP",
      register: "a",
      model: "snes-65c816",
      width_bits: 8,
      before: [{ value: 2 }],
      operand: [{ value: 2 }],
      flags_after: {
        c: {
          value: true,
          source_ref: `${ref(producer)}/instruction/context_after/c`,
        },
        z: {
          value: true,
          source_ref: `${ref(producer)}/facts_after/condition_flags/zero`,
        },
        n: {
          value: false,
          source_ref: `${ref(producer)}/facts_after/condition_flags/negative`,
        },
      },
    });
    expect("result" in comparison).toBe(false);
    expect(sample.values!.conditions).toEqual([
      expect.objectContaining({
        point_id: point(branch),
        flag: "z",
        comparison_id: comparison.id,
        source_refs: expect.arrayContaining([
          comparison.flags_after.z.source_ref,
        ]),
      }),
    ]);
    expect(lineage).toContainEqual(
      expect.objectContaining({
        kind: operator === "ADC" ? "arithmetic" : "unary",
        operator,
      }),
    );
    expect(lineage).toContainEqual(
      expect.objectContaining({
        kind: "read",
        point_id: point(read),
        read_ref: `${ref(read)}/data_reads/0`,
      }),
    );
    expect(sample.source.memory_flows).toContainEqual(
      expect.objectContaining({
        read_point_id: point(read),
        write_point_id: point(update),
      }),
    );
    const condition = sample.source.transfers.find(
      (transfer) =>
        transfer.from === point(branch) && transfer.admission === "followed",
    )!.condition!;
    expect(condition.predicate).toMatchObject({
      kind: "comparison",
      width_bits: 8,
      operator: "eq",
      operand: { value: 2 },
    });
    expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
    expect(condition.subjects).toEqual([]);
  },
);

it("retains all word comparison operands and actual RHS read identities", async () => {
  const sample = await fixture(
      [
        0xd8, 0xa9, 0xff, 0x7f, 0x8d, 0, 9, 0xa9, 0, 0x80, 0x8d, 2, 9, 0xad, 0,
        9, 0x18, 0x69, 1, 0, 0xcd, 2, 9, 0xf0, 1, 0xdb, 0xdb,
      ],
      true,
    ),
    producer = named(sample.states, "CMP"),
    comparison = sample.values!.comparisons![0]!,
    lineage = ancestors(sample.values!, comparison);
  expect(comparison).toMatchObject({
    width_bits: 16,
    before: [{ value: 0 }, { value: 128 }],
    operand: [{ value: 0 }, { value: 128 }],
    left: [expect.any(Object), expect.any(Object)],
    right: [expect.any(Object), expect.any(Object)],
  });
  expect(lineage.filter((node) => node.kind === "arithmetic")).toHaveLength(1);
  for (const position of [0, 1]) {
    const source = comparison.right[position]!,
      node = sample.values!.nodes.find((node) => node.id === source.node_id)!;
    expect(node).toMatchObject({
      kind: "read",
      point_id: point(producer),
      read_ref: `${ref(producer)}/data_reads/${position}`,
    });
  }
});

it("keeps the original M/X comparison width after later mode changes", async () => {
  for (const [program, operator, register, operand] of [
    [
      [0xc2, 0x20, 0xa9, 2, 0, 0xc9, 2, 0, 0xe2, 0x20, 0xf0, 1, 0xdb, 0xdb],
      "CMP",
      "a",
      2,
    ],
    [
      [
        0xc2, 0x10, 0xa2, 0x34, 0x12, 0xe0, 0x34, 0x12, 0xe2, 0x10, 0xf0, 1,
        0xdb, 0xdb,
      ],
      "CPX",
      "x",
      0x1234,
    ],
    [
      [
        0xc2, 0x10, 0xa0, 0x34, 0x12, 0xc0, 0x34, 0x12, 0xe2, 0x10, 0xf0, 1,
        0xdb, 0xdb,
      ],
      "CPY",
      "y",
      0x1234,
    ],
  ] as const) {
    const sample = await fixture(program),
      comparison = sample.values!.comparisons![0]!,
      branch = named(sample.states, "BEQ"),
      producer = named(sample.states, operator);
    expect(
      branch.instruction.context_before[operator === "CMP" ? "m" : "x"],
    ).toBe(true);
    expect(
      producer.instruction.context_before[operator === "CMP" ? "m" : "x"],
    ).toBe(false);
    expect(comparison).toMatchObject({
      operator,
      register,
      width_bits: 16,
      before: [{ value: operand & 255 }, { value: operand >>> 8 }],
      operand: [{ value: operand & 255 }, { value: operand >>> 8 }],
    });
  }
});

it("retires same-value N/Z replacements while preserving the comparison C owner", async () => {
  const prefix = [0xd8, 0xa9, 2, 0xc9, 1, 0xa9, 2];
  for (const [opcode, mnemonic, flag] of [
    [0xb0, "BCS", "c"],
    [0xd0, "BNE", "z"],
    [0x10, "BPL", "n"],
  ] as const) {
    const sample = await fixture([...prefix, opcode, 1, 0xdb, 0xdb]),
      branch = named(sample.states, mnemonic),
      roots =
        sample.values?.conditions?.filter(
          (root) => root.point_id === point(branch),
        ) ?? [];
    if (flag === "c") {
      expect(roots).toEqual([
        expect.objectContaining({
          flag: "c",
          comparison_id: sample.values!.comparisons![0]!.id,
        }),
      ]);
      expect(sample.values!.comparisons![0]!.before).toMatchObject([
        { value: 2 },
      ]);
      expect(sample.values?.register_results ?? []).toEqual([]);
    } else {
      const replacement = sample.states
          .filter((state) => state.instruction.mnemonic === "LDA")
          .at(-1)!,
        result = sample.values!.register_results![0]!,
        field = flag === "z" ? "zero" : "negative";
      expect(result).toMatchObject({
        point_id: point(replacement),
        operator: "LDA",
        register: "a",
        width_bits: 8,
        result: [{ value: 2 }],
        flags_after: {
          [flag]: {
            value: false,
            source_ref: `${ref(replacement)}/facts_after/condition_flags/${field}`,
          },
        },
      });
      expect(replacement.facts_after.condition_flags[field]).toBe(false);
      expect(roots).toEqual([
        expect.objectContaining({
          point_id: point(branch),
          flag,
          register_result_id: result.id,
        }),
      ]);
      expect(roots[0]!.source_refs).toContain(
        result.flags_after[flag].source_ref,
      );
      expect(roots[0]).not.toHaveProperty("comparison_id");
      expect(sample.values?.comparisons ?? []).toEqual([]);
      const condition = sample.source.transfers.find(
        (transfer) => transfer.from === point(branch),
      )!.condition!;
      expect(condition.producer_refs).toContain(
        `${ref(replacement)}/instruction`,
      );
      expect(condition.producer_refs).not.toContain(
        `${ref(named(sample.states, "CMP"))}/instruction`,
      );
    }
  }
});

it("preserves partial native scalar unknowns separately from compared bits and branch outcomes", async () => {
  const sample = await fixture([
      0xd8, 0xad, 0x18, 0x42, 0x0a, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    producer = named(sample.states, "CMP"),
    comparison = sample.values!.comparisons![0]!,
    conditions = sample.source.transfers
      .filter((transfer) => transfer.condition !== null)
      .map((transfer) => transfer.condition!);
  expect(producer.facts.a_low).toBeNull();
  expect(comparison.before[0]).toMatchObject({
    value: null,
    bits: { known_mask: 1, value: 0 },
  });
  expect(comparison.flags_after.z).toEqual({
    value: null,
    source_ref: `${ref(producer)}/facts_after/condition_flags/zero`,
  });
  expect(sample.values!.conditions).toHaveLength(1);
  expect(conditions.map((condition) => condition.value).sort()).toEqual([
    false,
    true,
  ]);
});

it("cuts comparison value bridges at any intermediate frontier without retiring typed comparison history", async () => {
  const sample = await fixture([
      0xd8, 0x9c, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x0a, 0xea, 0xc9, 2, 0xea, 0xf0,
      1, 0xdb, 0xdb,
    ]),
    producer = named(sample.states, "CMP"),
    branch = named(sample.states, "BEQ"),
    nops = sample.states.filter(
      (state) => state.instruction.mnemonic === "NOP",
    );
  for (const boundary of [producer, nops[1]!, branch]) {
    const graph = structuredClone(sample.graph);
    graph.frontiers.push({
      state_index: boundary.index,
      address: boundary.address,
      reason: "dma-context",
      message: "Original staged execution frontier",
      source_bytes: [],
    });
    const cut = adaptSnesGameplaySource({ ...sample.raw, discovery: graph }),
      condition = cut.transfers.find(
        (transfer) =>
          transfer.from === point(branch) && transfer.admission === "followed",
      )!.condition!;
    expect(cut.value_provenance?.conditions ?? []).toEqual([]);
    expect(condition.predicate).toMatchObject({
      kind: "comparison",
      operator: "eq",
      operand: { value: 2 },
    });
  }
  const graph = structuredClone(sample.graph),
    boundary = nops[0]!;
  graph.frontiers.push({
    state_index: boundary.index,
    address: boundary.address,
    reason: "dma-context",
    message: "Original pre-comparison source frontier",
    source_bytes: [],
  });
  const cut = adaptSnesGameplaySource({ ...sample.raw, discovery: graph }),
    values = cut.value_provenance!;
  expect(values.comparisons![0]!.before).toMatchObject([{ value: 2 }]);
  expect(
    ancestors(values, values.comparisons![0]!).some(
      (node) => node.kind === "unary" || node.kind === "arithmetic",
    ),
  ).toBe(false);
});

it("cannot bridge comparison values across calls, earlier branches, independent roots or execution phases", async () => {
  const call = await fixture([
      0xd8, 0xa9, 2, 0xc9, 2, 0x20, 0x10, 0x80, 0xf0, 1, 0xdb, 0xdb, 0xdb, 0xdb,
      0xdb, 0xdb, 0x60,
    ]),
    branch = await fixture([
      0xd8, 0xa9, 2, 0xc9, 2, 0xf0, 1, 0xdb, 0xf0, 1, 0xdb, 0xdb,
    ]);
  expect(call.values?.conditions ?? []).toEqual([]);
  expect(branch.values!.conditions).toHaveLength(1);
  const original = await fixture(programs.ADC),
    graph = structuredClone(original.graph),
    terminal = named(original.states, "BEQ");
  graph.roots.push({
    input_index: 1,
    entry_source: "caller",
    state_index: terminal.index,
  });
  expect(
    adaptSnesGameplaySource({ ...original.raw, discovery: graph })
      .value_provenance?.conditions ?? [],
  ).toEqual([]);
  const phase = await snesGameplayFixture("flag-phase");
  if (phase.report.discovery.status !== "derived")
    throw new Error(phase.report.discovery.reason);
  expect(
    phase.report.discovery.states.some(
      (state) => state.status === "dma-transfer",
    ),
  ).toBe(true);
  expect(
    adaptSnesGameplaySource(phase.report).value_provenance?.conditions ?? [],
  ).toEqual([]);
});

it("does not borrow earlier computation through a same-value reload and admits comparison resources before allocation", async () => {
  const sample = await fixture([
    0xd8, 0x9c, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x0a, 0xa9, 2, 0xc9, 2, 0xf0, 1,
    0xdb, 0xdb,
  ]);
  expect(sample.values!.comparisons![0]!.before).toMatchObject([{ value: 2 }]);
  expect(sample.values!.nodes.some((node) => node.kind === "unary")).toBe(
    false,
  );
  const snapshot = JSON.stringify(sample.raw);
  for (const phase of [
    "snes-value-comparison-inputs",
    "gameplay-value-comparison",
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
