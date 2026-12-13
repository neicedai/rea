import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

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
    snapshot = JSON.stringify(sample.raw),
    report = projectCartridgeGameplay(sample.source, `ev_${"c".repeat(64)}`);
  for (const fact of sample.source.state_change_facts ?? [])
    for (const flag of Object.values(fact.flags_after ?? {})) {
      let raw: unknown = sample.raw;
      for (const key of flag.source_ref.slice(1).split("/"))
        raw = Reflect.get(raw as object, key);
      expect(raw, flag.source_ref).toBe(flag.value);
      expect(fact.source_refs).toContain(flag.source_ref);
    }
  expect(JSON.stringify(sample.raw)).toBe(snapshot);
  return { ...sample, graph, states, report };
}
function named(states: readonly State[], mnemonic: string) {
  const state = states.find(
    (candidate) => candidate.instruction.mnemonic === mnemonic,
  );
  if (state === undefined) throw new Error(`Missing ${mnemonic}`);
  return state;
}
const cases = [
  { operator: "INC", opcode: 0xee, input: 255, branch: 0xf0, flag: "z" },
  { operator: "DEC", opcode: 0xce, input: 1, branch: 0xf0, flag: "z" },
  { operator: "ASL", opcode: 0x0e, input: 128, branch: 0xb0, flag: "c" },
  { operator: "LSR", opcode: 0x4e, input: 1, branch: 0xb0, flag: "c" },
  { operator: "ROL", opcode: 0x2e, input: 128, branch: 0xb0, flag: "c" },
  { operator: "ROR", opcode: 0x6e, input: 1, branch: 0xb0, flag: "c" },
] as const;

it.each(cases)(
  "binds the original byte memory $operator result without a fake load or register operation",
  async ({ operator, opcode, input, branch, flag }) => {
    const sample = await fixture([
        0xa9,
        input,
        0x8d,
        0,
        9,
        opcode,
        0,
        9,
        branch,
        1,
        0xdb,
        0xdb,
      ]),
      conditions = sample.source.transfers.flatMap((transfer) =>
        transfer.admission !== "followed" ||
        transfer.condition?.memory_result === undefined
          ? []
          : [transfer.condition],
      );
    expect(conditions.length).toBeGreaterThan(0);
    for (const condition of conditions) {
      const result = condition.memory_result!,
        fact = sample.source.state_change_facts!.find(
          (fact) => fact.point_id === result.effect_point_id,
        )!,
        producer = sample.states.find(
          (state) => point(state) === fact.point_id,
        )!;
      expect(producer.instruction.mnemonic).toBe(operator);
      expect(result).toMatchObject({
        qualification: "local-discovery-memory-result",
        result_write_refs: [fact.writes[0]!.write_ref],
      });
      expect(fact.writes[0]).toMatchObject({
        phase: "rmw-result",
        certainty: "definite",
        byte_position: 0,
      });
      expect(condition.subjects).toEqual([]);
      expect(condition.producer_refs).toContain(`${ref(producer)}/instruction`);
      const native =
        flag === "c" && "c" in fact.flags_after!
          ? fact.flags_after.c
          : fact.flags_after!.z;
      expect(native.value).toBe(true);
      expect(result.source_refs).toContain(native.source_ref);
      expect(condition.predicate_refs).toContain(native.source_ref);
      expect(Object.keys(fact.flags_after!).toSorted()).toEqual(
        flag === "c" ? ["c", "n", "z"] : ["n", "z"],
      );
      expect(condition.predicate).toMatchObject(
        flag === "c"
          ? { kind: "shift-carry", operator, width_bits: 8, is_set: true }
          : {
              kind: "zero-test",
              width_bits: 8,
              operation_width_bits: 8,
              expression: "result",
              mask: null,
              equals_zero: true,
            },
      );
    }
    expect(sample.source.value_provenance?.conditions ?? []).toEqual([]);
    expect(
      sample.source.value_provenance?.nodes.some(
        (node) => node.kind === "unary",
      ),
    ).toBe(false);
  },
);

it.each(cases)(
  "keeps high-first word $operator writes but binds result bytes in logical low/high order",
  async ({ operator, opcode, input, branch }) => {
    const wordInput =
        operator === "INC"
          ? 65535
          : operator === "ASL" || operator === "ROL"
            ? 0x8000
            : input,
      sample = await fixture(
        [
          0xa9,
          wordInput & 255,
          wordInput >>> 8,
          0x8d,
          0,
          9,
          opcode,
          0,
          9,
          0xe2,
          0x20,
          branch,
          1,
          0xdb,
          0xdb,
        ],
        true,
      ),
      conditions = sample.source.transfers.flatMap((transfer) =>
        transfer.admission !== "followed" ||
        transfer.condition?.memory_result === undefined
          ? []
          : [transfer.condition],
      );
    expect(conditions.length).toBeGreaterThan(0);
    for (const condition of conditions) {
      const result = condition.memory_result!,
        fact = sample.source.state_change_facts!.find(
          (fact) => fact.point_id === result.effect_point_id,
        )!;
      expect(fact.writes.map((write) => write.byte_position)).toEqual([1, 0]);
      expect(
        result.result_write_refs.map(
          (reference) =>
            fact.writes.find((write) => write.write_ref === reference)!
              .byte_position,
        ),
      ).toEqual([0, 1]);
      expect(fact.operand_reads?.map((read) => read.byte_position)).toEqual([
        0, 1,
      ]);
      expect(condition.predicate).toMatchObject({ width_bits: 16 });
    }
  },
);

it("keeps native unknown and partial-word flags independent of selected branch outcomes", async () => {
  const unknown = await fixture([0xce, 0, 9, 0xf0, 1, 0xdb, 0xdb]),
    fact = unknown.source.state_change_facts![0]!,
    conditions = unknown.source.transfers.flatMap((transfer) =>
      transfer.condition?.memory_result === undefined
        ? []
        : [transfer.condition],
    );
  expect(fact.flags_after).toMatchObject({
    z: { value: null },
    n: { value: null },
  });
  expect(conditions.map((condition) => condition.value).sort()).toEqual([
    false,
    true,
  ]);
  const partial = await fixture([
      0x9c, 0, 9, 0xc2, 0x20, 0xce, 0, 9, 0xd0, 1, 0xdb, 0xdb,
    ]),
    producer = named(partial.states, "DEC"),
    captured = partial.source.state_change_facts!.find(
      (item) => item.point_id === point(producer),
    )!;
  expect(producer.data_reads.map((read) => read.value)).toEqual([0, null]);
  expect(captured.flags_after).toMatchObject({
    z: { value: false },
    n: { value: null },
  });
  expect(
    partial.source.transfers.some(
      (transfer) =>
        transfer.condition?.memory_result?.effect_point_id === point(producer),
    ),
  ).toBe(true);
});

it("keeps outgoing rotate carry separate from native incoming-carry partitions", async () => {
  const sample = await fixture([
      0xa9, 0x80, 0x8d, 0, 9, 0x2e, 0, 9, 0xb0, 1, 0xdb, 0xdb,
    ]),
    producers = sample.states.filter(
      (state) => state.instruction.mnemonic === "ROL",
    );
  expect(
    producers.map((state) => state.instruction.context_before.c).sort(),
  ).toEqual([false, true]);
  for (const state of producers) {
    const fact = sample.source.state_change_facts!.find(
      (fact) => fact.point_id === point(state),
    )!;
    expect(fact.flags_after).toMatchObject({ c: { value: true } });
    expect("carry_in" in fact).toBe(false);
  }
});

it("tests the original byte or word memory sign without a register-result subject", async () => {
  for (const word of [false, true]) {
    const sample = await fixture(
        [
          0xa9,
          0,
          ...(word ? [0] : []),
          0x8d,
          0,
          9,
          0xce,
          0,
          9,
          0x30,
          1,
          0xdb,
          0xdb,
        ],
        word,
      ),
      condition = sample.source.transfers.find(
        (transfer) =>
          transfer.admission === "followed" &&
          transfer.condition?.memory_result !== undefined,
      )!.condition!,
      producer = named(sample.states, "DEC");
    expect(condition.flag).toBe("n");
    expect(condition.predicate).toEqual({
      kind: "bit-test",
      expression: "result",
      width_bits: word ? 16 : 8,
      bit_index: word ? 15 : 7,
      is_set: true,
    });
    expect(condition.subjects).toEqual([]);
    expect(condition.predicate_refs).toContain(
      `${ref(producer)}/facts_after/condition_flags/negative`,
    );
  }
});

it("retires actual per-flag writers even at the same value and preserves untouched memory C/NZ", async () => {
  const prefix = [0xa9, 0x80, 0x8d, 0, 9, 0x0e, 0, 9];
  const preserved = await fixture([...prefix, 0xa9, 0, 0xb0, 1, 0xdb, 0xdb]);
  expect(
    preserved.source.transfers.some(
      (transfer) => transfer.condition?.memory_result !== undefined,
    ),
  ).toBe(true);
  for (const suffix of [
    [0x38, 0xb0],
    [0xa9, 0, 0xf0],
  ]) {
    const retired = await fixture([...prefix, ...suffix, 1, 0xdb, 0xdb]);
    expect(
      retired.source.transfers.every(
        (transfer) => transfer.condition?.memory_result === undefined,
      ),
    ).toBe(true);
  }
  const nz = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xce, 0, 9, 0x38, 0xf0, 1, 0xdb, 0xdb,
  ]);
  expect(
    nz.source.transfers.some(
      (transfer) => transfer.condition?.memory_result !== undefined,
    ),
  ).toBe(true);
});

it("cuts memory flag ownership at all frontiers, independent roots, branches and calls", async () => {
  const sample = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xce, 0, 9, 0xea, 0xf0, 1, 0xdb, 0xdb,
  ]);
  for (const mnemonic of ["DEC", "NOP", "BEQ"]) {
    const graph = structuredClone(sample.graph),
      boundary = named(sample.states, mnemonic);
    graph.frontiers.push({
      state_index: boundary.index,
      address: boundary.address,
      reason: "dma-context",
      message: "Original memory flag boundary",
      source_bytes: [],
    });
    const source = adaptSnesGameplaySource({ ...sample.raw, discovery: graph });
    expect(
      source.transfers.every(
        (transfer) => transfer.condition?.memory_result === undefined,
      ),
    ).toBe(true);
  }
  const graph = structuredClone(sample.graph);
  graph.roots.push({
    input_index: 1,
    entry_source: "caller",
    state_index: named(sample.states, "BEQ").index,
  });
  expect(
    adaptSnesGameplaySource({
      ...sample.raw,
      discovery: graph,
    }).transfers.every(
      (transfer) => transfer.condition?.memory_result === undefined,
    ),
  ).toBe(true);
  const branched = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xce, 0, 9, 0xf0, 1, 0xdb, 0xf0, 1, 0xdb, 0xdb,
  ]);
  expect(
    branched.source.transfers.filter(
      (transfer) =>
        transfer.admission === "followed" &&
        transfer.condition?.memory_result !== undefined,
    ),
  ).toHaveLength(1);
  const called = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xce, 0, 9, 0x20, 0x10, 0x80, 0xf0, 1, 0xdb, 0xdb,
    0xdb, 0x60,
  ]);
  expect(
    called.source.transfers.every(
      (transfer) => transfer.condition?.memory_result === undefined,
    ),
  ).toBe(true);
  const phased = await fixture([
    0xa9, 1, 0x8d, 0, 9, 0xce, 0, 9, 0x8d, 0x0b, 0x42, 0xf0, 1, 0xdb, 0xdb,
  ]);
  expect(
    phased.graph.states.some((state) => state.status === "dma-unresolved"),
  ).toBe(true);
  expect(
    phased.source.transfers.every(
      (transfer) => transfer.condition?.memory_result === undefined,
    ),
  ).toBe(true);
});

it("rejects incomplete, uncertain or unknown-width witnesses without inventing a result read", async () => {
  const sample = await fixture(
      [0xa9, 1, 0, 0x8d, 0, 9, 0xce, 0, 9, 0xf0, 1, 0xdb, 0xdb],
      true,
    ),
    original = named(sample.states, "DEC");
  for (const mode of [
    "missing-read",
    "missing-write",
    "possible",
    "unknown-width",
  ] as const) {
    const graph = structuredClone(sample.graph),
      state = graph.states[original.index]!;
    if (state.status !== "decoded")
      throw new Error("Missing original RMW state");
    if (mode === "missing-read") state.data_reads.pop();
    else if (mode === "missing-write") state.ram_writes.pop();
    else if (mode === "possible")
      graph.ram_writes[state.ram_writes[0]!]!.definite = false;
    else state.instruction.context_before.m = null;
    const source = adaptSnesGameplaySource({ ...sample.raw, discovery: graph }),
      fact = source.state_change_facts!.find(
        (fact) => fact.point_id === point(state),
      )!;
    expect(fact.flags_after).toBeUndefined();
    expect(
      source.transfers.every(
        (transfer) => transfer.condition?.memory_result === undefined,
      ),
    ).toBe(true);
  }
});

it("does not relabel accumulator or TSB/TRB flag semantics as a memory result", async () => {
  for (const program of [
    [0xa9, 255, 0x1a, 0xf0, 1, 0xdb, 0xdb],
    [0xa9, 1, 0x8d, 0, 9, 0x0c, 0, 9, 0xf0, 1, 0xdb, 0xdb],
    [0xa9, 1, 0x8d, 0, 9, 0x1c, 0, 9, 0xf0, 1, 0xdb, 0xdb],
  ]) {
    const sample = await fixture(program);
    expect(
      sample.source.transfers.every(
        (transfer) => transfer.condition?.memory_result === undefined,
      ),
    ).toBe(true);
    expect(
      sample.source.state_change_facts!.every(
        (fact) => fact.flags_after === undefined,
      ),
    ).toBe(true);
  }
});

it("admits native flag leaves and bindings before allocation while preserving the original source", async () => {
  const sample = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xce, 0, 9, 0xf0, 1, 0xdb, 0xdb,
    ]),
    snapshot = JSON.stringify(sample.raw);
  for (const phase of [
    "snes-memory-result-native-flags",
    "gameplay-memory-result-flags",
    "snes-memory-result-fact-index",
    "snes-memory-result-condition",
    "gameplay-memory-result-binding",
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
