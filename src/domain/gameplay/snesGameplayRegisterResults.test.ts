import { expect, it } from "vitest";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import {
  snesGameplayRegisterValueFact,
  snesGameplayResultFlags,
} from "./snesGameplayValueSources.js";
import { snesGameplayRegisterResult } from "./snesGameplayRegisterResults.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueByte,
} from "./gameplayValueProvenance.js";

const ref = (index: number) => `/discovery/states/${index}`;
const readRef = (index: number, byte = 0) => `${ref(index)}/data_reads/${byte}`;
async function fixture(
  program: readonly number[],
  word = false,
  setup?: (bytes: Uint8Array) => void,
) {
  const bytes = snesGameplayFixtureBytes("threshold").bytes;
  bytes.fill(0xdb, 512, 768);
  bytes.set([0, 0x80, 0x34, 0x12], 512 + 0x100);
  bytes[512 + 0x201] = 0x80;
  setup?.(bytes);
  const sample = await snesStateChangeFixture(program, { bytes, m: !word });
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  const raw = { ...sample.raw, discovery: sample.raw.discovery },
    snapshot = structuredClone(raw),
    source = adaptSnesGameplaySource(raw),
    values = gameplayValueProvenanceSchema.parse(
      source.value_provenance ?? {
        qualification: "local-discovery-register-value",
        nodes: [],
        stores: [],
      },
    ),
    states = raw.discovery.states.filter((state) => state.status === "decoded");
  expect(raw).toEqual(snapshot);
  for (const packet of [
    ...(values.register_results ?? []),
    ...(values.conditions ?? []),
  ])
    for (const pointer of packet.source_refs) {
      let current: unknown = raw;
      for (const key of pointer.slice(1).split("/"))
        current = Reflect.get(current as object, key);
      expect(current, pointer).not.toBeUndefined();
    }
  return { raw, source, values, states };
}
type Sample = Awaited<ReturnType<typeof fixture>>;
function result(sample: Sample, mnemonic: string) {
  const record = sample.values.register_results?.find(
    (record) => record.operator === mnemonic,
  );
  if (record === undefined)
    throw new Error(`Missing original ${mnemonic} result`);
  return record;
}
function roots(sample: Sample) {
  return (
    sample.values.conditions?.filter((root) => "register_result_id" in root) ??
    []
  );
}
function ancestry(
  sample: Sample,
  sources: readonly (GameplayValueByte | null)[],
) {
  const nodes = new Map(sample.values.nodes.map((node) => [node.id, node])),
    pending = sources.filter((source) => source !== null),
    seen = new Set<string>(),
    found = [];
  for (
    let source = pending.pop();
    source !== undefined;
    source = pending.pop()
  ) {
    if (seen.has(source.node_id)) continue;
    seen.add(source.node_id);
    const node = nodes.get(source.node_id);
    if (node === undefined) throw new Error("Missing original result source");
    found.push(node);
    pending.push(...gameplayValueNodeInputs(node));
  }
  return found;
}
const stop = [1, 0xdb, 0xdb];
const initialized = (word: boolean) => [
  0xa9,
  word ? 0 : 0x80,
  ...(word ? [0x80] : []),
  0x8d,
  0,
  9,
];

it.each([
  ["LDA", 0xad, false, 0x30],
  ["LDA", 0xad, true, 0x30],
  ["LDX", 0xae, false, 0xd0],
  ["LDX", 0xae, true, 0x30],
  ["LDY", 0xac, false, 0x30],
  ["LDY", 0xac, true, 0xd0],
] as const)(
  "binds bare %s opcode=%s word=%s native NZ to its original result without a store or arithmetic node",
  async (mnemonic, opcode, word, branch) => {
    const sample = await fixture(
        [
          ...(word && mnemonic !== "LDA" ? [0xc2, 0x10] : []),
          ...initialized(word),
          opcode,
          0,
          9,
          branch,
          ...stop,
        ],
        word,
      ),
      record = result(sample, mnemonic),
      producer = sample.states.find(
        (state) => `snes-state:${state.index}` === record.point_id,
      )!;
    expect(record).toMatchObject({
      register: mnemonic[2]!.toLowerCase(),
      model: "snes-65c816",
      width_bits: word ? 16 : 8,
    });
    expect(record.result.map((fact) => fact.value)).toEqual(
      word ? [0, 0x80] : [0x80],
    );
    expect(record.flags_after).toEqual(snesGameplayResultFlags(producer));
    expect(roots(sample)).toHaveLength(1);
    expect(roots(sample)[0]).toMatchObject({
      register_result_id: record.id,
      flag: branch === 0x30 ? "n" : "z",
    });
    expect(roots(sample)[0]!.source_refs).toContain(
      record.flags_after[branch === 0x30 ? "n" : "z"].source_ref,
    );
    expect(
      ancestry(sample, record.sources)
        .filter((node) => node.kind === "read")
        .map((node) => node.read_ref),
    ).toEqual(
      word
        ? [readRef(producer.index, 1), readRef(producer.index)]
        : [readRef(producer.index)],
    );
    expect(
      sample.values.nodes.some(
        (node) =>
          node.kind === "arithmetic" ||
          node.kind === "logical" ||
          node.kind === "unary",
      ),
    ).toBe(false);
    expect(
      sample.source.state_change_facts?.some(
        (fact) => fact.point_id === record.point_id,
      ),
    ).toBe(false);
  },
);

it.each([
  ["TAX", 0xaa, "x"],
  ["TAY", 0xa8, "y"],
  ["TXY", 0x9b, "y"],
  ["TYX", 0xbb, "x"],
  ["TXA", 0x8a, "a"],
  ["TYA", 0x98, "a"],
] as const)(
  "binds %s's fresh byte and word flags to the destination result",
  async (operator, opcode, register) => {
    for (const word of [false, true]) {
      const sample = await fixture(
          [
            ...(word ? [0xc2, 0x10] : []),
            0xa9,
            word ? 0 : 0x80,
            ...(word ? [0x80] : []),
            0xaa,
            0xa8,
            opcode,
            0x30,
            ...stop,
          ],
          word,
        ),
        record = result(sample, operator);
      expect(record.register).toBe(register);
      expect(record.width_bits).toBe(word ? 16 : 8);
      expect(record.result.map((fact) => fact.value)).toEqual(
        word ? [0, 0x80] : [0x80],
      );
      expect(record.sources.every((source) => source !== null)).toBe(true);
      expect(
        sample.values.nodes.some(
          (node) => node.kind === "arithmetic" || node.kind === "unary",
        ),
      ).toBe(false);
    }
  },
);

it.each([false, true])(
  "keeps XBA's flag result byte at M8=%s and never tests full A",
  async (byteMode) => {
    const sample = await fixture(
        [0xa9, 0, 0x80, ...(byteMode ? [0xe2, 0x20] : []), 0xeb, 0x30, ...stop],
        true,
      ),
      record = result(sample, "XBA"),
      producer = sample.states.find(
        (state) => state.instruction.mnemonic === "XBA",
      )!;
    expect(record).toMatchObject({
      register: "a",
      width_bits: 8,
      result: [{ value: 0x80 }],
      flags_after: { n: { value: true } },
    });
    expect(producer.facts_after.a_high).toBe(0);
    const condition = sample.source.transfers.find(
      (transfer) => transfer.condition !== null,
    )!.condition!;
    expect(condition.predicate).toMatchObject({
      kind: "bit-test",
      width_bits: 8,
      bit_index: 7,
    });
    expect(record.sources.every((source) => source !== null)).toBe(true);
    const load = sample.states.find(
      (state) => state.instruction.mnemonic === "LDA",
    )!;
    expect(
      ancestry(sample, record.sources).filter(
        (node) => node.kind === "constant",
      ),
    ).toMatchObject([
      {
        value: 0x80,
        point_id: `snes-state:${load.index}`,
        source_refs: [`${ref(load.index)}/instruction/source_bytes/2`],
      },
    ]);
  },
);

it("retains a historical word index result even after SEP clears the current high byte", async () => {
  const sample = await fixture(
      [0xc2, 0x10, ...initialized(true), 0xae, 0, 9, 0xe2, 0x10, 0x30, ...stop],
      true,
    ),
    record = result(sample, "LDX"),
    branch = sample.states.find(
      (state) => state.instruction.mnemonic === "BMI",
    )!;
  expect(record.width_bits).toBe(16);
  expect(record.result.map((fact) => fact.value)).toEqual([0, 0x80]);
  expect(record.flags_after.n.value).toBe(true);
  expect(branch.facts.x_value).toBe(0);
  expect(branch.instruction.context_before.x).toBe(true);
  expect(record.sources.every((source) => source !== null)).toBe(true);
});

it("keeps a byte load's flag width after M widens and a transfer's truncated sign distinct from its source", async () => {
  const load = await fixture([
    ...initialized(false),
    0xad,
    0,
    9,
    0xc2,
    0x20,
    0x30,
    ...stop,
  ]);
  expect(result(load, "LDA").width_bits).toBe(8);
  const transfer = await fixture([0xa9, 0x80, 0, 0xaa, 0x30, ...stop], true),
    record = result(transfer, "TAX");
  expect(record).toMatchObject({
    width_bits: 8,
    result: [{ value: 0x80 }],
    flags_after: { n: { value: true } },
  });
  expect(
    transfer.states.find((state) => state.instruction.mnemonic === "LDA")!
      .facts_after.condition_flags.negative,
  ).toBe(false);
});

it("retains a word transfer's hidden A high byte and nullable identity independently of native numeric knowledge", async () => {
  const sample = await fixture(
      [0xc2, 0x10, 0xa9, 0, 1, 0xe2, 0x20, 0xa9, 1, 0xaa, 0xd0, ...stop],
      true,
    ),
    record = result(sample, "TAX");
  expect(record).toMatchObject({
    width_bits: 16,
    result: [{ value: 1 }, { value: 1 }],
  });
  expect(record.sources[0]).not.toBeNull();
  expect(record.sources[1]).not.toBeNull();
  const high = sample.states.find(
    (state) => state.instruction.mnemonic === "LDA",
  )!;
  expect(
    ancestry(sample, [record.sources[1]!]).filter(
      (node) => node.kind === "constant",
    ),
  ).toMatchObject([
    {
      value: 1,
      point_id: `snes-state:${high.index}`,
      source_refs: [`${ref(high.index)}/instruction/source_bytes/2`],
    },
  ]);
  expect(
    ancestry(sample, record.sources).some((node) => node.kind === "unknown"),
  ).toBe(false);
  const opaque = await fixture(
      [
        0xc2,
        0x10,
        0xa9,
        0,
        1,
        0x48,
        0x68,
        0xe2,
        0x20,
        0xa9,
        1,
        0xaa,
        0xd0,
        ...stop,
      ],
      true,
    ),
    partial = result(opaque, "TAX");
  expect(partial).toMatchObject({
    width_bits: 16,
    result: [{ value: 1 }, { value: 1 }],
    flags_after: { n: { value: false }, z: { value: false } },
  });
  expect(record.flags_after).toMatchObject({
    n: { value: false },
    z: { value: false },
  });
  expect(partial.sources[0]).not.toBeNull();
  expect(partial.sources[1]).toBeNull();
  expect(
    ancestry(opaque, partial.sources).some((node) => node.kind === "unknown"),
  ).toBe(false);
});

it("keeps unknown native flags unchanged across both branch alternatives and preserves precise retained masks", async () => {
  const sample = await fixture([
      0xad,
      0x18,
      0x42,
      0x29,
      1,
      0xaa,
      0xf0,
      ...stop,
    ]),
    record = result(sample, "TAX"),
    producer = sample.states.find(
      (state) => state.instruction.mnemonic === "TAX",
    )!,
    conditions = sample.source.transfers
      .filter((transfer) => transfer.condition !== null)
      .map((transfer) => transfer.condition!);
  expect(record.result[0].value).toBeNull();
  expect(record.flags_after.z.value).toBeNull();
  expect(roots(sample)).toHaveLength(1);
  expect(conditions.map((condition) => condition.value).sort()).toEqual([
    false,
    true,
  ]);
  for (const condition of conditions) {
    expect(condition.predicate).toMatchObject({
      kind: "zero-test",
      expression: "masked-result",
      mask: 1,
      width_bits: 8,
    });
    expect(condition.producer_refs).toContain(
      `${ref(producer.index)}/instruction`,
    );
    expect(condition.subjects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "input-read", mask: 1 }),
      ]),
    );
  }
  expect(ancestry(sample, record.sources)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "logical", operator: "AND" }),
    ]),
  );
});

it("binds a transfer after native ADC to its fresh writer while retaining the original arithmetic ancestry", async () => {
  const sample = await fixture([
      0xd8,
      0xad,
      0x18,
      0x42,
      0x18,
      0x69,
      1,
      0xaa,
      0xf0,
      ...stop,
    ]),
    record = result(sample, "TAX");
  expect(roots(sample)[0]).toMatchObject({ register_result_id: record.id });
  expect(ancestry(sample, record.sources)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "arithmetic", operator: "ADC" }),
    ]),
  );
  expect(record.flags_after.z.value).toBeNull();
});

it("keeps a bare indexed ROM load and complete address selection without manufacturing a store or update", async () => {
  for (const word of [false, true]) {
    const sample = await fixture([0xa2, 1, 0xbd, 0, 0x81, 0xd0, ...stop], word),
      record = result(sample, "LDA");
    expect(sample.values.stores).toEqual([]);
    expect(sample.source.state_change_facts).toEqual([]);
    expect(sample.values.address_selections).toHaveLength(1);
    expect(sample.values.address_selections![0]!.reads).toHaveLength(
      word ? 2 : 1,
    );
    expect(record.width_bits).toBe(word ? 16 : 8);
    expect(
      sample.values.nodes.some(
        (node) => node.kind === "arithmetic" || node.kind === "unary",
      ),
    ).toBe(false);
  }
});

it("does not confuse a later RAM write, preserved flags and a same-value flag replacement", async () => {
  const preserved = await fixture([
      ...initialized(false),
      0xad,
      0,
      9,
      0x9c,
      0,
      9,
      0x18,
      0xb8,
      0x30,
      ...stop,
    ]),
    record = result(preserved, "LDA"),
    producer = preserved.states.find(
      (state) => `snes-state:${state.index}` === record.point_id,
    )!;
  expect(ancestry(preserved, record.sources)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "read",
        read_ref: readRef(producer.index),
      }),
    ]),
  );
  const replaced = await fixture([
    0xa2,
    1,
    0xbd,
    0,
    0x81,
    0xa0,
    0x80,
    0x30,
    ...stop,
  ]);
  expect(
    replaced.values.register_results?.map((record) => record.operator),
  ).toEqual(["LDY"]);
  expect(replaced.values.address_selections).toBeUndefined();
  const retired = await fixture([
    ...initialized(false),
    0xad,
    0,
    9,
    0xe2,
    2,
    0xf0,
    ...stop,
  ]);
  expect(roots(retired)).toEqual([]);
});

it.each([
  ["branch", [0x80, 0]],
  ["call", [0x20, 0x80, 0x80]],
  ["DMA", [0x8d, 0x0b, 0x42]],
] as const)(
  "keeps a real %s boundary from binding a previous load result",
  async (kind, corridor) => {
    const sample = await fixture(
      [0xa9, 1, 0xad, 1, 0x81, ...corridor, 0xd0, ...stop],
      false,
      (bytes) => {
        bytes[512 + 0x80] = 0x60;
      },
    );
    expect(roots(sample)).toEqual([]);
    if (kind === "DMA")
      expect(
        sample.raw.discovery.states.some(
          (state) => state.status === "dma-unresolved",
        ),
      ).toBe(true);
  },
);

it("keeps producer, intermediate, branch frontiers and independent roots outside the new binding", async () => {
  const sample = await fixture([
    ...initialized(false),
    0xad,
    0,
    9,
    0xea,
    0x30,
    ...stop,
  ]);
  for (const name of ["LDA", "NOP", "BMI"]) {
    const raw = structuredClone(sample.raw),
      state = sample.states
        .filter((state) => state.instruction.mnemonic === name)
        .at(-1)!;
    raw.discovery.frontiers.push({
      state_index: state.index,
      address: state.address,
      reason: "dma-context",
      message: "Explicit original value frontier",
      source_bytes: [],
    });
    const snapshot = structuredClone(raw);
    expect(
      adaptSnesGameplaySource(raw).value_provenance?.conditions?.filter(
        (root) => "register_result_id" in root,
      ) ?? [],
    ).toEqual([]);
    expect(raw).toEqual(snapshot);
  }
  const raw = structuredClone(sample.raw),
    branch = sample.states.find(
      (state) => state.instruction.mnemonic === "BMI",
    )!;
  raw.discovery.roots.push({
    input_index: 1,
    entry_source: "caller",
    state_index: branch.index,
  });
  expect(
    adaptSnesGameplaySource(raw).value_provenance?.conditions?.filter(
      (root) => "register_result_id" in root,
    ) ?? [],
  ).toEqual([]);
});

it("corrects a stale retained predicate owner at the original condition selection boundary", async () => {
  const sample = await fixture([
      0xd8,
      0xad,
      0x18,
      0x42,
      0x18,
      0x69,
      1,
      0xaa,
      0xf0,
      ...stop,
    ]),
    raw = structuredClone(sample.raw),
    branch = raw.discovery.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "BEQ",
    ),
    adc = sample.states.find((state) => state.instruction.mnemonic === "ADC")!,
    tax = sample.states.find((state) => state.instruction.mnemonic === "TAX")!;
  if (
    branch?.status !== "decoded" ||
    branch.facts_after.condition_value === null
  )
    throw new Error("Missing retained source boundary");
  // Boundary robustness only: a normal native transfer currently writes a fresh origin.
  branch.facts_after.condition_value.origin_state = adc.index;
  const snapshot = structuredClone(raw),
    source = adaptSnesGameplaySource(raw),
    record = source.value_provenance!.register_results![0]!;
  expect(record.point_id).toBe(`snes-state:${tax.index}`);
  for (const transfer of source.transfers.filter(
    (transfer) => transfer.condition !== null,
  )) {
    expect(transfer.condition!.producer_refs).toContain(
      `${ref(tax.index)}/instruction`,
    );
    expect(transfer.condition!.producer_refs).not.toContain(
      `${ref(adc.index)}/instruction`,
    );
    expect(transfer.condition!.predicate).toMatchObject({
      kind: "zero-test",
      expression: "result",
      mask: null,
    });
  }
  expect(raw).toEqual(snapshot);
});

it("projects nullable native scalars independently of complete known bits without creating an identity", async () => {
  const sample = await fixture([0xa9, 1, 0xaa, 0xd0, ...stop]),
    producer = structuredClone(
      sample.states.find((state) => state.instruction.mnemonic === "TAX")!,
    );
  producer.facts_after.x_value = null;
  producer.facts_after.register_byte_facts = {
    a_low: null,
    a_high: null,
    x_low: {
      known_mask: 255,
      value: 1,
      origin_state: producer.index,
      origin_byte: 0,
    },
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: null,
  };
  const record = snesGameplayRegisterResult(
    { producer, target: { register: "x", width: true } },
    {
      source: () => null,
      result: (field) => snesGameplayRegisterValueFact(producer, field, true),
      flags_after: snesGameplayResultFlags(producer),
      allocation: undefined,
    },
  );
  expect(record).toMatchObject({
    sources: [null],
    result: [{ value: null, bits: { known_mask: 255, value: 1 } }],
  });
});

it("does not register a stale comparison root before the actual passive writer", async () => {
  const sample = await fixture([
      0xad,
      0x18,
      0x42,
      0xc9,
      0,
      0xaa,
      0xf0,
      ...stop,
    ]),
    raw = structuredClone(sample.raw),
    branch = raw.discovery.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "BEQ",
    ),
    compared = sample.states.find(
      (state) => state.instruction.mnemonic === "CMP",
    )!;
  if (
    branch?.status !== "decoded" ||
    compared.facts_after.condition_compare === null
  )
    throw new Error("Missing comparison boundary sample");
  // Explicit stale-metadata boundary; the authenticated native transfer retires this comparison.
  branch.facts_after.condition_compare = structuredClone(
    compared.facts_after.condition_compare,
  );
  const snapshot = structuredClone(raw),
    source = adaptSnesGameplaySource(raw);
  expect(source.value_provenance?.conditions).toEqual([
    expect.objectContaining({
      register_result_id: expect.any(String),
      flag: "z",
    }),
  ]);
  expect(source.value_provenance?.comparisons).toBeUndefined();
  expect(raw).toEqual(snapshot);
});

it.each([
  "snes-register-result-request",
  "snes-register-result-native-flags",
  "snes-value-register-result",
])(
  "precharges %s growth and preserves the native parent when refused",
  async (phase) => {
    const sample = await fixture([0xa2, 1, 0xbd, 0, 0x81, 0xd0, ...stop]),
      snapshot = structuredClone(sample.raw);
    expect(() =>
      adaptSnesGameplaySource(sample.raw, {
        reserve: (_bytes, current) => {
          if (current === phase) throw new Error(phase);
        },
      }),
    ).toThrow(phase);
    expect(sample.raw).toEqual(snapshot);
  },
);
