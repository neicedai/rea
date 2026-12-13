import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { projectGameplayConditionFormula } from "./gameplayConditionFormula.js";
import { gameplayStoredGateConnectionViews } from "./gameplayStoredGateConnection.fixture.js";
import {
  gameplayComparisonMemoryFixture,
  resolveComparisonMemorySource,
} from "./gameplayComparisonMemorySources.fixture.js";
import { nesGameplayInputPairFixture } from "./nesGameplayInputPair.fixture.js";
import { nesGameplaySerialInputFixture } from "./nesGameplaySerialInput.fixture.js";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { nesAddressSelectionConsumer } from "./gameplayAddressSelectionConsumers.fixture.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { snesGameplayInputResultFixture } from "./snesGameplayInputResult.fixture.js";

type Sample = { source: GameplaySource; raw: unknown };
type Formula = NonNullable<ReturnType<typeof projectGameplayConditionFormula>>;

async function nes(prefix: readonly number[], branch = 0xd0) {
  const rom = nesPpuFixture([...prefix, branch, 1, 2, 2]),
    path = "/synthetic/condition-formula.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: null, d: false },
        max_instructions: 64,
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [1, 1],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        branch_choices: [{ address: rom.entry + prefix.length, taken: true }],
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored conditional input samples, not observed play."],
    });
  return { raw, source: adaptNesTraceGameplaySource(raw) };
}

function context(sample: Sample, flag = "z", value = false) {
  const before = structuredClone(sample.source),
    raw = JSON.stringify(sample.raw),
    original = gameplayStoredGateConnectionViews(sample.source);
  for (const rule of original.clues.conditional_rules) {
    const decision = projectGameplayConditionDecision({
      ...original.query,
      rule,
    });
    if (
      decision === null ||
      decision.rule.condition.flag !== flag ||
      decision.rule.condition.value !== value
    )
      continue;
    const query = {
      ...original.query,
      clues: original.clues,
      owners: original.owners,
      statements: [],
      game: undefined,
    };
    const formula = projectGameplayConditionFormula(decision, query);
    if (formula !== null) {
      expect(sample.source).toEqual(before);
      expect(JSON.stringify(sample.raw)).toBe(raw);
      return { ...original, query, decision, formula };
    }
  }
  throw new Error(`Missing original ${flag}=${value} formula`);
}

function input(formula: Formula, position = 0) {
  const access = formula.inputs[position];
  if (access === undefined) throw new Error("Missing actual input parameter");
  return {
    access,
    result: formula.functions.sensitivity(formula.root, access),
  };
}

function masks(formula: Formula, expected: readonly number[], position = 0) {
  const { result } = input(formula, position);
  expect([
    result.sensitive_mask,
    result.insensitive_mask,
    result.unknown_mask,
  ]).toEqual(expected);
  expect(result.sensitive_mask & result.insensitive_mask).toBe(0);
  expect(result.sensitive_mask & result.unknown_mask).toBe(0);
  expect(result.insensitive_mask & result.unknown_mask).toBe(0);
  expect(
    result.sensitive_mask | result.insensitive_mask | result.unknown_mask,
  ).toBe(255);
  expect(result.witnesses.map((witness) => witness.bit).sort()).toEqual(
    Array.from({ length: 8 }, (_, bit) => bit).filter(
      (bit) => (result.sensitive_mask & (1 << bit)) !== 0,
    ),
  );
  for (const witness of result.witnesses) {
    expect(witness.zero.value ^ witness.one.value).toBe(1 << witness.bit);
    expect(witness.zero.value & (1 << witness.bit)).toBe(0);
    expect(witness.one.value & (1 << witness.bit)).not.toBe(0);
    expect(witness.zero.truth).not.toBe(witness.one.truth);
  }
  return result;
}

function immutable(sample: Sample, run: () => void) {
  const raw = JSON.stringify(sample.raw),
    source = structuredClone(sample.source);
  run();
  expect(JSON.stringify(sample.raw)).toBe(raw);
  expect(sample.source).toEqual(source);
}

function refs(sample: Sample, formula: Formula) {
  for (const ref of formula.source_refs)
    expect(resolveComparisonMemorySource(sample.raw, ref)).toBeDefined();
  for (const supplier of formula.suppliers) {
    expect(sample.source.memory_flows).toContain(supplier.flow);
    expect(supplier.flow.write_ref).toBe(supplier.write.source_ref);
    expect(supplier.effect.writes).toContain(supplier.write);
  }
}

it.each([
  {
    kind: "comparison",
    prefix: [0xad, 0x16, 0x40, 0x29, 15, 0x85, 16, 0xa5, 16, 0xc9, 2],
    flag: "z",
    mask: 15,
    branch: 0xd0,
  },
  {
    kind: "register-result",
    prefix: [0xad, 0x16, 0x40, 0x85, 16, 0xa5, 16],
    flag: "z",
    mask: 255,
    branch: 0xd0,
  },
  {
    kind: "operation",
    prefix: [0xad, 0x16, 0x40, 0x0a],
    flag: "c",
    mask: 128,
    branch: 0x90,
  },
  {
    kind: "memory-result",
    prefix: [0xad, 0x16, 0x40, 0x85, 16, 0x06, 16],
    flag: "c",
    mask: 128,
    branch: 0x90,
  },
] as const)(
  "composes the authentic FC $kind root without making sampled controller bytes constant",
  async (entry) => {
    const sample = await nes(entry.prefix, entry.branch),
      { formula, decision } = context(sample, entry.flag);
    expect(decision.native.kind).toBe(entry.kind);
    expect(input(formula).access.value).toBeNull();
    expect(input(formula).access.bits!.known_mask & 1).toBe(1);
    expect(input(formula).access.bits!.value & 1).toBe(1);
    immutable(sample, () => {
      const result = masks(formula, [entry.mask, 255 ^ entry.mask, 0]);
      refs(sample, formula);
      expect(formula.decision).toBe(decision);
      if (entry.kind === "comparison" || entry.kind === "register-result") {
        expect(formula.suppliers).toHaveLength(1);
        expect(formula.suppliers[0]!.flow.read_ref).toContain("/data_reads/0");
      }
      if (entry.kind === "memory-result") {
        if (decision.native.kind !== "memory-result")
          throw new Error("Missing original memory flag owner");
        expect(
          decision.native.producer.write_facts.map((fact) => fact.phase),
        ).toEqual(["rmw-dummy", "rmw-result"]);
        expect(decision.native.root.result_write_refs).toEqual([
          decision.native.producer.write_facts[1]!.write_ref,
        ]);
        expect(
          formula.suppliers.every((supplier) =>
            supplier.effect.write_facts.some(
              (fact) =>
                fact.write_ref === supplier.write.source_ref &&
                fact.phase !== "rmw-dummy",
            ),
          ),
        ).toBe(true);
      }
      if (entry.kind === "comparison")
        for (const witness of result.witnesses)
          for (const value of [witness.zero, witness.one])
            expect(value.truth).toBe((value.value & 15) !== 2);
    });
  },
);

it.each([128, 0])(
  "composes actual SFC RAM reloads through AND $%i while preserving both native unknown exits",
  async (mask) => {
    const sample = await gameplayComparisonMemoryFixture([
        0xad,
        0x18,
        0x42,
        0x8d,
        0,
        9,
        0xad,
        0,
        9,
        0x29,
        mask,
        0xc9,
        mask,
        0xf0,
        1,
        0xdb,
        0xdb,
      ]),
      { formula, decision } = context(sample, "z", true);
    immutable(sample, () => {
      masks(formula, [mask, 255 ^ mask, 0]);
      refs(sample, formula);
      expect(formula.suppliers).toHaveLength(1);
      expect(formula.suppliers[0]!.effect.point.mnemonic).toBe("STA");
      if (mask !== 0) {
        expect(decision.native.kind).toBe("comparison");
        if (decision.native.kind === "comparison")
          expect(decision.native.native.value).toBeNull();
      }
      const report = projectCartridgeGameplay(
          sample.source,
          `ev_${"a".repeat(64)}`,
        ),
        text = report.game_drafts[0]!.draft_text;
      expect(text).toContain("原输入条件筛选分析：");
      expect(text).toContain("原输入条件筛选分析结束。");
      expect(text).toContain(input(formula).access.source_ref);
      expect(text).toContain(decision.rule.edge_ref);
      if (mask === 128) {
        const parsed = cartridgeGameplayReportSchema.parse(
            JSON.parse(JSON.stringify(report)),
          ),
          query = {
            ...context(sample).query,
            clues: parsed,
            owners: [],
            statements: [],
          },
          index = indexGameplayPlayGuideFacts(query),
          rule = parsed.conditional_rules.find(
            (candidate) => candidate.edge_ref === decision.rule.edge_ref,
          )!,
          decoded = projectGameplayConditionDecision({ ...query, index, rule });
        if (decoded === null)
          throw new Error("Missing decoded original decision");
        const retained = projectGameplayConditionFormula(decoded, {
          ...query,
          index,
        });
        if (retained === null)
          throw new Error("Missing decoded supplier formula");
        masks(retained, [128, 127, 0]);
        const supplier = retained.suppliers[0]!;
        expect(
          supplier.effect.writes.find(
            (write) => write.source_ref === supplier.write.source_ref,
          ),
        ).not.toBe(supplier.write);
        expect(supplier.write).toBe(
          index.accesses.get(supplier.write.source_ref),
        );
        const accesses = new Map(index.accesses),
          write = accesses.get(retained.suppliers[0]!.write.source_ref)!;
        accesses.set(write.source_ref, {
          ...write,
          value: write.value === null ? 0 : write.value ^ 1,
        });
        const conflict = projectGameplayConditionFormula(decoded, {
          ...query,
          index: { ...index, accesses },
        });
        expect(conflict?.inputs).toEqual([]);
        expect(conflict?.reasons).toContain("unqualified-flow");
      }
    });
  },
);

it("does not reconnect an earlier input after a separate same-value literal overwrite or a later load", async () => {
  const sample = await nes([
      0xad, 0x16, 0x40, 0x29, 1, 0x85, 16, 0xa9, 1, 0x85, 16, 0xa5, 16, 0xc9, 2,
    ]),
    { formula } = context(sample);
  expect(formula.inputs).toEqual([]);
  expect(
    sample.source.nodes
      .flatMap((node) => node.accesses)
      .filter((access) => access.kind === "write" && access.address === 16)
      .map((access) => access.value),
  ).toEqual([1, 1]);
  expect(formula.suppliers).toHaveLength(1);
  expect(formula.suppliers[0]!.effect.point.mnemonic).toBe("STA");
  expect(formula.suppliers[0]!.flow.write_ref).toBe(
    "/code_trace/instructions/4/writes/0",
  );
  immutable(sample, () => refs(sample, formula));
});

it("retains the original loaded supplier when a same-value store occurs after that actual read", async () => {
  const sample = await nes(
      [
        0xad, 0x16, 0x40, 0x29, 1, 0x85, 16, 0xa5, 16, 0xa2, 1, 0x86, 16, 0xc9,
        1,
      ],
      0xf0,
    ),
    { formula } = context(sample, "z", true);
  masks(formula, [1, 254, 0]);
  expect(
    sample.source.nodes
      .flatMap((node) => node.accesses)
      .filter((access) => access.kind === "write" && access.address === 16)
      .map((access) => access.value),
  ).toEqual([1, 1]);
  expect(formula.suppliers).toHaveLength(1);
  expect(formula.suppliers[0]!.flow.write_ref).toBe(
    "/code_trace/instructions/2/writes/0",
  );
  expect(formula.suppliers[0]!.flow.read_ref).toBe(
    "/code_trace/instructions/3/data_reads/0",
  );
  immutable(sample, () => refs(sample, formula));
});

it("does not turn a retained ROM address-selection dependency into a value operand function", async () => {
  const sample = await nesAddressSelectionConsumer(
      [0xad, 0x16, 0x40, 0x29, 1, 0xaa, 0xbd, 0, 0xc2, 0xc9, 7, 0xd0, 1, 2, 2],
      true,
    ),
    { formula } = context(sample, "z", true);
  expect(sample.source.value_provenance?.address_selections).toHaveLength(1);
  expect(sample.report.input_candidates).toHaveLength(1);
  expect(formula.inputs).toEqual([]);
  immutable(sample, () => refs(sample, formula));
});

it("uses the explicit BIT Z source while still requiring an admitted root without inventing a value operation", async () => {
  const sample = await nes([0xad, 0x16, 0x40, 0x85, 16, 0xa9, 1, 0x24, 16]),
    supplied = context(sample, "z", false);
  expect(supplied.decision.native.kind).toBe("memory-test");
  expect(supplied.formula.inputs).toHaveLength(1);
  expect(
    supplied.formula.functions.sensitivity(
      supplied.formula.root,
      supplied.formula.inputs[0]!,
    ).sensitive_mask,
  ).toBe(1);
  const withoutRoot = structuredClone(sample.source);
  delete withoutRoot.value_provenance!.memory_tests;
  withoutRoot.value_provenance!.conditions =
    withoutRoot.value_provenance!.conditions!.filter(
      (root) => !("memory_test_id" in root),
    );
  const current = gameplayStoredGateConnectionViews(withoutRoot),
    view = current.views.find(
      (entry) => entry.query.owner.condition_ref !== null,
    )!;
  const decision = projectGameplayConditionDecision(view.query);
  expect(decision?.native).toEqual({
    kind: "unavailable",
    reason: "missing-root",
  });
  expect(decision?.rule.condition.predicate?.kind).toBe("zero-test");
  if (decision === null) throw new Error("Missing original BIT condition");
  expect(
    projectGameplayConditionFormula(decision, {
      ...view.query,
      clues: current.clues,
      owners: current.owners,
      statements: [],
      game: undefined,
    }),
  ).toBeNull();
  expect(
    sample.source.value_provenance?.nodes.some(
      (node) => "operator" in node && node.operator === "AND",
    ),
  ).toBe(false);
});

it("keeps two reads with the same retained controller D0 independent through a true dual-input CMP", async () => {
  const sample = await nes(
      [
        0xad, 0x16, 0x40, 0x85, 16, 0xad, 0x16, 0x40, 0x85, 17, 0xa5, 16, 0xc5,
        17,
      ],
      0xf0,
    ),
    { formula } = context(sample, "z", true);
  expect(formula.inputs).toHaveLength(2);
  expect(formula.inputs[0]!.source_ref).not.toBe(formula.inputs[1]!.source_ref);
  expect(formula.inputs.map((access) => access.value)).toEqual([null, null]);
  for (const access of formula.inputs) {
    expect(access.bits!.known_mask & 1).toBe(1);
    expect(access.bits!.value & 1).toBe(1);
  }
  for (const position of [0, 1]) {
    const result = masks(formula, [255, 0, 0], position),
      other = input(formula, 1 - position).access;
    for (const witness of result.witnesses) {
      const value = witness.other_values.find(
        ({ parameter }) => parameter.access === other,
      );
      expect(value).toBeDefined();
      for (const target of [witness.zero, witness.one])
        expect(target.truth).toBe(target.value === value!.value);
    }
  }
  immutable(sample, () => refs(sample, formula));
});

it.each([
  { operator: "TSB", opcode: 0x0c, old: 0, mask: 128 },
  { operator: "TRB", opcode: 0x1c, old: 0, mask: 0 },
  { operator: "TRB", opcode: 0x1c, old: 255, mask: 128 },
] as const)(
  "uses the original literal initializer and only certified A bits for $operator old=$old",
  async (entry) => {
    const sample = await gameplayComparisonMemoryFixture([
        0xa9,
        entry.old,
        0x8d,
        0,
        9,
        0xad,
        0x18,
        0x42,
        0x29,
        128,
        entry.opcode,
        0,
        9,
        0xad,
        0,
        9,
        0x29,
        128,
        0xc9,
        entry.mask === 0 ? 0 : 128,
        0xf0,
        1,
        0xdb,
        0xdb,
      ]),
      { formula } = context(sample, "z", true),
      effect = sample.report.state_changes.find(
        (candidate) => candidate.point.mnemonic === entry.operator,
      )!;
    expect(effect.register_inputs).toMatchObject([
      { mask: 128, byte_position: 0 },
    ]);
    expect(effect.register_inputs).toHaveLength(1);
    immutable(sample, () => {
      masks(formula, [entry.mask, 255 ^ entry.mask, 0]);
      refs(sample, formula);
      expect(
        formula.suppliers.some(
          (supplier) => supplier.effect.point.id === effect.point.id,
        ),
      ).toBe(true);
    });
  },
);

it("does not turn an unknown old operand or a sampled-zero boundary into a universal TRB zero function", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xad, 0x18, 0x42, 0x29, 128, 0x1c, 0, 9, 0xad, 0, 9, 0x29, 128, 0xc9, 0,
      0xf0, 1, 0xdb, 0xdb,
    ]),
    old = sample.source.nodes
      .find((node) => node.point.mnemonic === "TRB")!
      .accesses.find((access) => access.kind === "read")!,
    native = context(sample, "z", true).formula;
  expect(old.value).toBeNull();
  expect(
    sample.source.memory_flows?.some(
      (flow) => flow.read_ref === old.source_ref,
    ),
  ).toBe(false);
  // An explicit canonical boundary sample changes no native source or supplier identity.
  const boundary = {
      ...sample,
      source: {
        ...sample.source,
        nodes: sample.source.nodes.map((node) => ({
          ...node,
          accesses: node.accesses.map((access) =>
            access === old
              ? { ...access, value: 0, bits: { known_mask: 255, value: 0 } }
              : access,
          ),
        })),
      },
    },
    sampled = context(boundary, "z", true).formula;
  masks(native, [128, 127, 0]);
  const result = masks(sampled, [128, 127, 0]);
  for (const witness of result.witnesses) {
    const originalOld = witness.other_values.find(
      ({ parameter }) => parameter.access.source_ref === old.source_ref,
    );
    expect(originalOld).toBeDefined();
    expect(originalOld!.value & 128).toBe(128);
  }
  immutable(sample, () => refs(sample, native));
  immutable(boundary, () => refs(boundary, sampled));
});

it("preserves the actual WRAM-port operand and input even when its result is written to a different cell", async () => {
  const sample = await snesGameplayInputResultFixture("port"),
    { formula, query } = context(sample),
    effect = formula.suppliers.find(
      (supplier) => supplier.effect.point.mnemonic === "TSB",
    )!.effect,
    operand = query.index.accesses.get(effect.operand_reads![0]!.read_ref)!,
    result = effect.write_facts.find((fact) => fact.phase === "rmw-result")!,
    write = query.index.accesses.get(result.write_ref)!;
  expect(operand.address).toBe(0x900);
  expect(operand.cpu_address).toBe(0x2180);
  expect(write.address).toBe(0x901);
  expect(effect.operand_reads![0]!.byte_position).toBe(result.byte_position);
  expect(operand.value).toBe(0);
  const old = formula.suppliers.find(
    (supplier) => supplier.flow.read_ref === operand.source_ref,
  )!;
  expect(old.effect.point.mnemonic).toBe("STZ");
  expect(old.write.address).toBe(0x900);
  expect(
    formula.suppliers.some(
      (supplier) =>
        supplier.flow.read_ref === operand.source_ref &&
        supplier.write.address === 0x901,
    ),
  ).toBe(false);
  expect(effect.register_inputs[0]!.input_ref).toBe(
    input(formula).access.source_ref,
  );
  const zero = sample.source.value_provenance!.stores.find(
    (store) => store.point_id === old.effect.point.id,
  )!;
  expect(zero).toMatchObject({ source_kind: "literal-zero" });
  expect(zero).not.toHaveProperty("register");
  const source = zero.writes.find(
      (binding) => binding.write_ref === old.write.source_ref,
    )!.source,
    literal = sample.source.value_provenance!.nodes.find(
      (node) => node.id === source.node_id,
    )!;
  expect(literal).toMatchObject({
    kind: "constant",
    width_bits: 8,
    value: 0,
    point_id: old.effect.point.id,
  });
  expect(literal.source_refs).toContain(`${old.write.source_ref}/source`);
  // The original STZ and the complete consumed-A expression now supply both operands.
  expect(formula.reasons).not.toContain("missing-write-source");
  immutable(sample, () => {
    masks(formula, [128, 127, 0]);
    refs(sample, formula);
  });
});

it("uses the XBA logical result byte rather than the original word low-byte slot", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xc2, 0x20, 0xad, 0x18, 0x42, 0xeb, 0x30, 1, 0xdb, 0xdb,
    ]),
    { formula, decision } = context(sample, "n", true);
  expect(decision.native.kind).toBe("register-result");
  expect(formula.inputs).toHaveLength(1);
  expect(input(formula).access.source_ref).toMatch(/\/data_reads\/1$/);
  immutable(sample, () => masks(formula, [128, 127, 0]));
});

it("retains cross-byte ASL dependence and discards only the original top bit of a real word", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xc2, 0x20, 0xad, 0x18, 0x42, 0x0a, 0xc9, 0, 1, 0xd0, 1, 0xdb, 0xdb,
    ]),
    { formula } = context(sample);
  expect(formula.inputs).toHaveLength(2);
  for (const [position, access] of formula.inputs.entries())
    masks(
      formula,
      access.source_ref.endsWith("/0") ? [255, 0, 0] : [127, 128, 0],
      position,
    );
  immutable(sample, () => refs(sample, formula));
});

it.each([false, true])(
  "preserves an opaque high sibling until a genuine word AND removes it (masked=%s)",
  async (masked) => {
    const sample = await gameplayComparisonMemoryFixture([
        0xad,
        0x18,
        0x42,
        0xc2,
        0x20,
        ...(masked ? [0x29, 255, 0] : []),
        0xc9,
        2,
        0,
        0xd0,
        1,
        0xdb,
        0xdb,
      ]),
      { formula } = context(sample);
    immutable(sample, () => masks(formula, masked ? [255, 0, 0] : [0, 0, 255]));
  },
);

// Independent binary/WDC digit oracle, with the original C=false child parameter.
function incremented(value: number, decimal: boolean) {
  if (!decimal) return (value + 1) & 255;
  let carry = 0,
    result = 0;
  for (const shift of [0, 4]) {
    const raw = ((value >>> shift) & 15) + Number(shift === 0) + carry,
      adjusted = raw + (raw > 9 ? 6 : 0);
    result |= (adjusted & 15) << shift;
    carry = Number(adjusted > 15);
  }
  return result;
}
function decimalChildren(
  sample: Awaited<ReturnType<typeof gameplayComparisonMemoryFixture>>,
  current: ReturnType<typeof gameplayStoredGateConnectionViews>,
) {
  const modes = new Set<boolean>(),
    query = {
      ...current.query,
      clues: current.clues,
      owners: current.owners,
      statements: [],
      game: undefined,
    };
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing original SFC decimal partition");
  const graph = sample.raw.discovery;
  for (const rule of current.clues.conditional_rules) {
    if (
      rule.admission !== "followed" ||
      rule.condition.flag !== "z" ||
      rule.condition.value
    )
      continue;
    const original = projectGameplayConditionDecision({ ...query, rule });
    if (original?.native.kind !== "comparison")
      throw new Error("Missing original child comparison");
    expect(original.native.native.value).toBeNull();
    const child = projectGameplayConditionFormula(original, query);
    if (child === null) throw new Error("Missing qualified child formula");
    const assumptions = child.functions.assumptions,
      decimal = assumptions.find((item) => item.parameter === "decimal_mode"),
      operation = decimal?.operation,
      native = graph.states.find(
        (state) => `snes-state:${state.index}` === operation?.point_id,
      );
    if (native?.status !== "decoded" || operation?.kind !== "arithmetic")
      throw new Error("Missing original ADC child");
    expect(operation.operator).toBe("ADC");
    expect(operation.carry_in).toBe(false);
    expect(operation.carry_in).toBe(native.instruction.context_before.c);
    expect(operation.decimal_mode).toBe(native.facts.decimal_mode);
    expect(decimal?.value).toBe(native.facts.decimal_mode);
    expect(
      assumptions.find((item) => item.parameter === "carry_in")?.value,
    ).toBe(false);
    expect(typeof operation.decimal_mode).toBe("boolean");
    modes.add(operation.decimal_mode!);
    expect(child.inputs).toHaveLength(1);
    expect(input(child).access).toMatchObject({
      cpu_address: 0x4218,
      value: null,
    });
    const result = masks(child, [255, 0, 0]);
    for (const witness of result.witnesses)
      for (const value of [witness.zero, witness.one])
        expect(value.truth).toBe(
          incremented(value.value, operation.decimal_mode!) !== 0x10,
        );
    refs(sample, child);
  }
  expect([...modes].sort()).toEqual([false, true]);
}

it.each([
  { mode: "unknown carry", prefix: [0xd8], operation: [0x69, 1] },
  { mode: "unknown decimal", prefix: [0x18], operation: [0x69, 1] },
  { mode: "known decimal", prefix: [0xf8, 0x18], operation: [0x69, 1] },
] as const)(
  "retains $mode rather than borrowing the selected native exit as an arithmetic assumption",
  async (entry) => {
    const sample = await gameplayComparisonMemoryFixture([
        ...entry.prefix,
        0xad,
        0x18,
        0x42,
        ...entry.operation,
        0xc9,
        0x10,
        0xd0,
        1,
        0xdb,
        0xdb,
      ]),
      current = gameplayStoredGateConnectionViews(sample.source);
    if (entry.mode === "unknown carry") {
      const rule = current.clues.conditional_rules.find(
          (candidate) =>
            candidate.admission === "followed" && !candidate.condition.value,
        )!,
        decision = projectGameplayConditionDecision({ ...current.query, rule });
      expect(decision?.native).toEqual({
        kind: "unavailable",
        reason: "missing-root",
      });
      if (decision === null)
        throw new Error("Missing original unknown-C condition");
      expect(
        projectGameplayConditionFormula(decision, {
          ...current.query,
          clues: current.clues,
          owners: current.owners,
          statements: [],
          game: undefined,
        }),
      ).toBeNull();
      return;
    }
    const { formula, decision } = context(sample);
    expect(decision.native.kind).toBe("comparison");
    if (decision.native.kind === "comparison")
      expect(decision.native.native.value).toBeNull();
    immutable(sample, () => {
      if (entry.mode === "known decimal") {
        expect(input(formula).result.unknown_mask).toBe(0);
        expect(input(formula).result.sensitive_mask).not.toBe(0);
      } else {
        decimalChildren(sample, current);
      }
      refs(sample, formula);
    });
  },
);

it("retains a genuinely available FC unknown-carry formula without constraining it by the caller's BNE choice", async () => {
  const sample = await nes([0xad, 0x16, 0x40, 0x2a, 0xc9, 2]),
    { formula, decision } = context(sample);
  expect(decision.rule.condition.outcome_basis).toBe("caller-branch-choice");
  expect(
    formula.functions.assumptions.some(
      (entry) => entry.parameter === "carry_in",
    ),
  ).toBe(false);
  immutable(sample, () => masks(formula, [0, 0, 255]));
});

it("consumes authentic packed and pair bits without inventing a whole-byte copy", async () => {
  const sample = await nesGameplayInputPairFixture("public"),
    { formula } = context(sample);
  expect(formula.inputs.length).toBeGreaterThanOrEqual(2);
  for (const access of formula.inputs)
    expect(
      formula.functions.sensitivity(formula.root, access).unknown_mask,
    ).toBe(0);
  immutable(sample, () => refs(sample, formula));
});

it("selects the original serial bit packed into bit seven rather than merging eight reads into one sample", async () => {
  const sample = await nesGameplaySerialInputFixture("packed"),
    { formula } = context(sample),
    first = sample.source.nodes
      .flatMap((node) => node.accesses)
      .find(
        (access) => access.kind === "read" && access.cpu_address === 0x4016,
      )!;
  expect(formula.inputs).toHaveLength(8);
  expect(new Set(formula.inputs.map((access) => access.source_ref)).size).toBe(
    8,
  );
  for (const [position, access] of formula.inputs.entries())
    masks(
      formula,
      access.source_ref === first.source_ref ? [1, 254, 0] : [0, 255, 0],
      position,
    );
  immutable(sample, () => refs(sample, formula));
});

it("does not borrow a missing supplier point and precharges formula expansion", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xad, 0x18, 0x42, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 128, 0xd0, 1, 0xdb, 0xdb,
    ]),
    current = context(sample),
    scope = new Set(current.query.scope),
    sentinel = new Error("formula capacity rejected");
  scope.delete(current.formula.suppliers[0]!.effect.point.id);
  const scoped = projectGameplayConditionFormula(current.decision, {
    ...current.query,
    scope,
  });
  expect(
    scoped === null ||
      scoped.inputs.length === 0 ||
      input(scoped).result.unknown_mask === 255,
  ).toBe(true);
  const duplicate = projectGameplayConditionFormula(current.decision, {
    ...current.query,
    clues: {
      ...current.query.clues,
      memory_flows: [
        ...(current.query.clues.memory_flows ?? []),
        current.formula.suppliers[0]!.flow,
      ],
    },
  });
  expect(duplicate?.reasons).toContain("ambiguous-supplier");
  expect(duplicate?.inputs).toEqual([]);
  const store = current.query.index.value_stores?.get(
      current.formula.suppliers[0]!.effect.point.id,
    )?.[0],
    source = store?.writes[0]!.source;
  expect(source).toBeDefined();
  const key = gameplayValueId(source!.node_id),
    node = current.query.index.values.get(key);
  if (node?.kind !== "transport")
    throw new Error("Expected the original input load transport");
  const values = new Map(current.query.index.values);
  const altered = { ...node, source: source! },
    provenance = current.query.clues.value_provenance;
  if (provenance === undefined) throw new Error("Missing original provenance");
  values.set(key, altered);
  const cyclic = projectGameplayConditionFormula(current.decision, {
    ...current.query,
    clues: {
      ...current.query.clues,
      value_provenance: {
        ...provenance,
        nodes: provenance.nodes.map((original) =>
          original === node ? altered : original,
        ),
      },
    },
    index: { ...current.query.index, values },
  });
  expect(cyclic?.reasons).toContain("cyclic");
  expect(cyclic?.inputs).toEqual([]);
  expect(() =>
    projectGameplayConditionFormula(current.decision, {
      ...current.query,
      allocation: {
        reserve() {
          throw sentinel;
        },
      },
    }),
  ).toThrow(sentinel);
  immutable(sample, () => refs(sample, current.formula));
});
