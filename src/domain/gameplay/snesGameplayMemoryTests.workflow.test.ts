import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import { z } from "zod";
import {
  snesGameplayMemoryTestsFixture,
  type SnesGameplayMemoryTestKind,
} from "./snesGameplayMemoryTests.fixture.js";
import {
  projectCartridgeGameplay,
  projectCartridgeGameplayClues,
} from "./cartridgeGameplayProjection.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { projectGameplayConditionFormula } from "./gameplayConditionFormula.js";
import { gameplayStoredGateConnectionViews } from "./gameplayStoredGateConnection.fixture.js";
import { resolveComparisonMemorySource } from "./gameplayComparisonMemorySources.fixture.js";
import {
  gameplayValueMemoryTestSchema,
  gameplayValueConditionSchema,
  gameplayValueProvenanceSchema,
  type GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";
import { gameplayMemoryTestId } from "./gameplayValueProvenanceGraph.js";
import { gameplayFlowDraftCardsFixture } from "./gameplayFlowDraftCards.fixture.js";
import {
  gameplayInputId,
  gameplayMemoryReadId,
} from "./gameplayMechanicGraph.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type Sample = Awaited<ReturnType<typeof snesGameplayMemoryTestsFixture>>;
const samples = new Map<SnesGameplayMemoryTestKind, Promise<Sample>>();
function memoryTest(record: GameplayValueMemoryTest) {
  if ("operand_sources" in record)
    throw new Error("Expected an original TSB/TRB memory-read test");
  return record;
}
function sample(kind: SnesGameplayMemoryTestKind) {
  let pending = samples.get(kind);
  if (pending === undefined) {
    pending = snesGameplayMemoryTestsFixture(kind);
    samples.set(kind, pending);
  }
  return pending;
}

function contexts(value: Sample) {
  const current = gameplayStoredGateConnectionViews(value.source),
    query = {
      ...current.query,
      clues: current.clues,
      owners: current.owners,
      statements: [],
      game: undefined,
    };
  return current.clues.conditional_rules
    .filter(
      (rule) =>
        rule.admission === "followed" &&
        rule.branch.address === value.addresses.branch,
    )
    .map((rule) => {
      const decision = projectGameplayConditionDecision({
        ...current.query,
        rule,
      });
      if (decision === null)
        throw new Error("Missing original branch decision");
      return {
        ...current,
        query,
        decision,
        formula: projectGameplayConditionFormula(decision, query),
      };
    });
}

function original(value: Sample, run: () => void) {
  const source = structuredClone(value.source);
  run();
  expect(value.source).toEqual(source);
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
}

function tested(value: Sample) {
  const all = contexts(value);
  expect(all.length).toBeGreaterThan(0);
  for (const current of all) {
    expect(current.decision.native.kind).toBe("memory-test");
    expect(current.formula).not.toBeNull();
  }
  return all;
}

function masks(
  current: ReturnType<typeof contexts>[number],
  address: number,
  expected: readonly number[],
) {
  const formula = current.formula!;
  const reads = formula.inputs.filter((read) => read.cpu_address === address);
  expect(reads.length).toBeGreaterThan(0);
  for (const read of reads) {
    const result = formula.functions.sensitivity(formula.root, read);
    expect([
      result.sensitive_mask,
      result.insensitive_mask,
      result.unknown_mask,
    ]).toEqual(expected);
    for (const witness of result.witnesses) {
      expect(witness.zero.value ^ witness.one.value).toBe(1 << witness.bit);
      expect(witness.zero.truth).not.toBe(witness.one.truth);
    }
  }
}

it.each(["tsb", "trb"] as const)(
  "binds native direct %s Z to old-memory AND A rather than its writeback",
  async (kind) => {
    const value = await sample(kind),
      all = tested(value);
    expect(all).toHaveLength(2);
    for (const current of all) {
      const native = current.decision.native;
      if (native.kind !== "memory-test")
        throw new Error("Missing original memory test");
      const record = memoryTest(native.producer),
        point = value.source.nodes.find(
          (node) => node.point.id === record.point_id,
        )!.point;
      expect(point.address).toBe(value.addresses.update);
      expect(record).toMatchObject({
        width_bits: 8,
        operand_reads: [{ byte_position: 0 }],
      });
      expect(native.native).toBe(record.flags_after.z);
      expect(native.native.value).toBeNull();
      expect(
        resolveComparisonMemorySource(value.raw, native.native.source_ref),
      ).toBeNull();
      expect(current.decision.rule.condition.memory_result).toBeUndefined();
      expect(Object.keys(record.flags_after)).toEqual(["z"]);
      for (const flag of ["negative", "overflow"])
        expect(
          resolveComparisonMemorySource(
            value.raw,
            `${point.analysis_ref}/facts_after/condition_flags/${flag}`,
          ),
        ).toEqual(
          resolveComparisonMemorySource(
            value.raw,
            `${point.analysis_ref}/facts/condition_flags/${flag}`,
          ),
        );
      expect(
        resolveComparisonMemorySource(
          value.raw,
          `${point.analysis_ref}/instruction/context_after/c`,
        ),
      ).toEqual(
        resolveComparisonMemorySource(
          value.raw,
          `${point.analysis_ref}/instruction/context_before/c`,
        ),
      );
      expect(record.operand_reads[0].read_ref).toBe(
        `${point.analysis_ref}/data_reads/0`,
      );
      const operand = current.query.index.accesses.get(
        record.operand_reads[0].read_ref,
      )!;
      expect(operand.value).toBe(16);
      expect(
        current.formula!.suppliers.find(
          (supplier) => supplier.flow.read_ref === operand.source_ref,
        )!.effect.point.mnemonic,
      ).toBe("STA");
      masks(current, 0x4218, [16, 239, 0]);
      const formula = current.formula!,
        read = formula.inputs[0]!,
        result = formula.functions.sensitivity(formula.root, read);
      const witnesses = result.witnesses.flatMap((witness) => [
        witness.zero,
        witness.one,
      ]);
      for (const witness of witnesses)
        expect(witness.truth).toBe(
          ((witness.value & 16) === 0) ===
            current.decision.rule.condition.value,
        );
      if (current.decision.rule.condition.value)
        expect(
          witnesses.some(
            (witness) =>
              witness.truth !==
              ((kind === "tsb" ? 16 | witness.value : 16 & ~witness.value) ===
                0),
          ),
        ).toBe(true);
      original(value, () => {
        for (const ref of [...record.source_refs, ...formula.source_refs])
          expect(resolveComparisonMemorySource(value.raw, ref)).toBeDefined();
        expect(
          value.source.state_change_facts!.find(
            (fact) => fact.point_id === record.point_id,
          )!.flags_after,
        ).toBeUndefined();
      });
    }
    const report = projectCartridgeGameplay(
      value.source,
      `ev_${"a".repeat(64)}`,
    );
    expect(report.game_drafts[0]!.draft_text).toContain("原输入条件筛选分析：");
    expect(report.game_drafts[0]!.draft_text).toContain(
      "数学敏感位 $10；数学不敏感位 $EF；未知位 $00",
    );
  },
);

it.each([
  { kind: "zero-tsb", mask: 0 },
  { kind: "zero-trb", mask: 0 },
  { kind: "full-tsb", mask: 128 },
  { kind: "full-trb", mask: 128 },
  { kind: "and-zero", mask: 0 },
  { kind: "unknown-old", mask: 128 },
  { kind: "port", mask: 0 },
  { kind: "rom", mask: 128 },
] as const)(
  "uses the original direct test for $kind without sampling an operand into a literal",
  async ({ kind, mask }) => {
    const value = await sample(kind),
      all = tested(value);
    original(value, () => {
      for (const current of all) masks(current, 0x4218, [mask, 255 ^ mask, 0]);
      if (kind === "port") {
        const current = all[0]!,
          native = current.decision.native;
        if (native.kind !== "memory-test")
          throw new Error("Missing original test");
        const read = current.query.index.accesses.get(
          memoryTest(native.producer).operand_reads[0].read_ref,
        )!;
        expect(read).toMatchObject({
          cpu_address: 0x2180,
          address: 0x900,
          value: 0,
        });
        const effect = current.clues.state_changes.find(
          (effect) => effect.point.id === native.producer.point_id,
        )!;
        expect(effect.writes[0]!.address).toBe(0x901);
        expect(
          current.formula!.suppliers.find(
            (supplier) => supplier.flow.read_ref === read.source_ref,
          )!.write.address,
        ).toBe(0x900);
      }
      if (kind === "rom") {
        expect(all[0]!.clues.state_changes).toEqual([]);
        const report = projectCartridgeGameplay(
            value.source,
            `ev_${"a".repeat(64)}`,
          ),
          nodes = new Set(report.mechanic_graph.nodes.map((node) => node.id));
        for (const link of report.mechanic_graph.links) {
          expect(nodes.has(link.from), link.from).toBe(true);
          expect(nodes.has(link.to), link.to).toBe(true);
        }
      }
      if (kind === "unknown-old") {
        const formula = all[0]!.formula!,
          input = formula.inputs[0]!;
        expect(
          formula.functions
            .sensitivity(formula.root, input)
            .witnesses.every((witness) =>
              witness.other_values.some(
                ({ parameter }) => parameter.access.space === "snes-wram",
              ),
            ),
        ).toBe(true);
      }
    });
  },
);

it.each(["word-tsb", "word-trb", "byte-xba"] as const)(
  "keeps historical width and logical source slots for $kind",
  async (kind) => {
    const value = await sample(kind),
      all = tested(value);
    original(value, () => {
      for (const current of all) {
        masks(
          current,
          0x4218,
          kind === "byte-xba" ? [0, 255, 0] : [240, 15, 0],
        );
        masks(current, 0x4219, [128, 127, 0]);
        const native = current.decision.native;
        if (native.kind !== "memory-test") throw new Error("Missing word test");
        expect(native.producer.width_bits).toBe(kind === "byte-xba" ? 8 : 16);
        expect(
          memoryTest(native.producer).operand_reads.map(
            (read) => read.byte_position,
          ),
        ).toEqual(kind === "byte-xba" ? [0] : [0, 1]);
        expect(
          resolveComparisonMemorySource(
            value.raw,
            current.decision.rule.branch.context_ref,
          ),
        ).toMatchObject({ m: true });
        if (kind !== "byte-xba") {
          const effect = current.clues.state_changes.find(
            (effect) => effect.point.id === native.producer.point_id,
          )!;
          expect(
            effect.write_facts.map((write) => write.byte_position),
          ).toEqual([1, 0]);
        }
      }
    });
  },
);

it("retains two actual reads of one input address as independent formal parameters", async () => {
  const value = await sample("same-address"),
    all = tested(value);
  original(value, () => {
    for (const current of all) {
      const formula = current.formula!;
      expect(formula.inputs).toHaveLength(2);
      expect(new Set(formula.inputs.map((read) => read.source_ref)).size).toBe(
        2,
      );
      masks(current, 0x4218, [128, 127, 0]);
      for (const input of formula.inputs)
        for (const witness of formula.functions.sensitivity(formula.root, input)
          .witnesses)
          expect(
            witness.other_values.some(
              ({ parameter }) =>
                formula.inputs.includes(parameter.access) &&
                parameter.access !== input,
            ),
          ).toBe(true);
    }
  });
});

it("uses two independent actual IO reads without inventing a definite RAM result or a duplicate graph alias", async () => {
  const value = await sample("io-operand"),
    all = tested(value),
    report = projectCartridgeGameplay(value.source, `ev_${"a".repeat(64)}`);
  expect(all).toHaveLength(2);
  expect(report.state_changes).toHaveLength(1);
  expect(report.state_changes[0]!.write_facts).toMatchObject([
    { phase: "unclassified", certainty: "possible", byte_position: null },
  ]);
  expect(report.state_changes[0]!.writes[0]).toMatchObject({
    address: null,
    value: null,
    bits: null,
  });
  expect(
    resolveComparisonMemorySource(
      value.raw,
      report.state_changes[0]!.writes[0]!.source_ref,
    ),
  ).toBeDefined();
  for (const current of all) {
    const native = current.decision.native;
    if (native.kind !== "memory-test")
      throw new Error("Missing original IO test");
    const read = current.query.index.accesses.get(
      memoryTest(native.producer).operand_reads[0].read_ref,
    )!;
    expect(read).toMatchObject({
      space: "io",
      cpu_address: 0x4218,
      purpose: "data",
    });
    expect(current.formula!.inputs).toHaveLength(2);
    expect(
      new Set(current.formula!.inputs.map((read) => read.source_ref)).size,
    ).toBe(2);
    masks(current, 0x4218, [128, 127, 0]);
    const links = report.mechanic_graph.links.filter(
      (link) =>
        link.kind === "memory-test-operand" &&
        link.to === gameplayMemoryTestId(native.producer.id),
    );
    expect(links).toHaveLength(1);
    expect(links[0]!.from).toBe(gameplayInputId(read.source_ref));
    expect(
      report.mechanic_graph.nodes.some(
        (node) => node.id === gameplayMemoryReadId(read.source_ref),
      ),
    ).toBe(false);
    expect(
      report.mechanic_graph.nodes.some((node) => node.id === links[0]!.from),
    ).toBe(true);
  }
  original(value, () =>
    expect(report.value_provenance!.memory_tests).toHaveLength(1),
  );
});

it.each(["partial-high"] as const)(
  "keeps active missing input information unknown for $kind",
  async (kind) => {
    const value = await sample(kind);
    original(value, () => {
      for (const current of tested(value)) masks(current, 0x4218, [0, 0, 255]);
    });
  },
);

it.each(["unknown-carry", "cancel-carry"] as const)(
  "preserves the original native carry-fork and source-continuity boundary for $kind",
  async (kind) => {
    const value = await sample(kind),
      sourceSnapshot = JSON.stringify(value.source),
      all = tested(value);
    if (value.raw.discovery.status !== "derived")
      throw new Error("Missing original discovery");
    const graph = value.raw.discovery,
      arithmetic = graph.states.filter(
        (state) =>
          state.status === "decoded" && state.instruction.mnemonic === "ADC",
      );
    expect(
      graph.states.some((state) => state.status === "mode-condition"),
    ).toBe(true);
    expect(arithmetic).toHaveLength(2);
    expect(
      new Set(
        arithmetic.map((state) =>
          state.status === "decoded"
            ? state.instruction.context_before.c
            : null,
        ),
      ),
    ).toEqual(new Set([false, true]));
    for (const current of all) {
      if (kind === "cancel-carry") {
        expect(current.formula!.inputs).toEqual([]);
        expect(current.formula!.reasons).toContain("original-unknown");
      } else {
        const carry = current.formula!.functions.assumptions.find(
          (assumption) => assumption.parameter === "carry_in",
        );
        expect(carry).toBeDefined();
        expect(typeof carry!.value).toBe("boolean");
        expect(current.formula!.inputs).toHaveLength(1);
        expect(current.formula!.reasons).toEqual([]);
        const native = current.decision.native;
        if (native.kind !== "memory-test")
          throw new Error("Missing original direct test");
        const ref = memoryTest(native.producer).operand_reads[0].read_ref,
          read = current.query.index.accesses.get(ref);
        expect(read?.value).toBe(255);
        expect(
          current.formula!.suppliers.some(
            (supplier) => supplier.flow.read_ref === ref,
          ),
        ).toBe(false);
        expect(
          current.formula!.functions.parameters.some(
            (parameter) => parameter.key === read,
          ),
        ).toBe(true);
        // Without a qualified supplier the sampled FF is a formal RAM read, not a literal mask.
        masks(current, 0x4218, [128, 127, 0]);
      }
    }
    if (kind === "cancel-carry") {
      const native = all[0]!.decision.native;
      if (native.kind !== "memory-test")
        throw new Error("Missing original joined test");
      const point = value.source.nodes.find(
          (node) => node.point.id === native.producer.point_id,
        )!.point,
        originalState = z
          .object({ index: z.number().int().nonnegative() })
          .parse(resolveComparisonMemorySource(value.raw, point.analysis_ref)),
        incoming = graph.edges.filter(
          (edge) =>
            edge.to_state === originalState.index &&
            edge.admission === "followed",
        );
      expect(incoming).toHaveLength(2);
      expect(
        incoming.every((edge) => {
          const state = graph.states[edge.from_state];
          return (
            state?.status === "decoded" && state.instruction.mnemonic === "AND"
          );
        }),
      ).toBe(true);
      expect(native.native.value).toBe(true);
      expect(
        value.source.value_provenance!.nodes.some(
          (node) =>
            node.kind === "unknown" &&
            node.point_id === native.producer.point_id &&
            node.value.value === 0,
        ),
      ).toBe(true);
    }
    expect(all.length).toBeGreaterThan(0);
    expect(JSON.stringify(value.source)).toBe(sourceSnapshot);
    expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  },
);

it.each(["call", "branch", "phase"] as const)(
  "does not restore an earlier input identity across a native $kind cut",
  async (kind) => {
    const value = await sample(kind);
    original(value, () => {
      for (const current of tested(value))
        expect(current.formula!.inputs).toEqual([]);
    });
  },
);

it("retires only an actually overwritten Z owner while CLC/CLV preserve the original memory test", async () => {
  const replaced = await sample("replace-z"),
    kept = await sample("preserve-z"),
    changedA = await sample("replace-a");
  for (const current of contexts(replaced))
    expect(current.decision.native.kind).toBe("register-result");
  expect(tested(kept)).toHaveLength(2);
  for (const current of tested(changedA))
    expect(current.formula!.inputs).toEqual([]);
  original(replaced, () => original(kept, () => original(changedA, () => {})));
});

it("keeps native known Z and real branch polarity distinct from a contradictory normalized condition", async () => {
  const value = await sample("known"),
    all = tested(value);
  expect(all).toHaveLength(1);
  const current = all[0]!,
    native = current.decision.native;
  if (native.kind !== "memory-test") throw new Error("Missing known memory Z");
  expect(native.native.value).toBe(false);
  expect(current.decision.rule.condition.value).toBe(false);
  expect(
    resolveComparisonMemorySource(value.raw, current.decision.rule.edge_ref),
  ).toMatchObject({ kind: "branch-not-taken" });
  const rule = {
      ...current.decision.rule,
      condition: { ...current.decision.rule.condition, value: true },
    },
    rules = new Map(current.query.index.rules);
  rules.set(rule.edge_ref, rule);
  original(value, () =>
    expect(
      projectGameplayConditionDecision({
        ...current.query,
        index: { ...current.query.index, rules },
        rule,
      })?.native,
    ).toEqual({ kind: "unavailable", reason: "invalid" }),
  );
});

it("keeps unknown native M qualifications on distinct original byte and word tests", async () => {
  const value = await sample("unknown-width"),
    all = tested(value),
    tests = all[0]!.clues.value_provenance!.memory_tests!;
  expect(new Set(tests.map((test) => test.width_bits))).toEqual(
    new Set([8, 16]),
  );
  expect(new Set(tests.map((test) => test.point_id)).size).toBe(2);
  for (const current of all) {
    if (current.decision.native.kind !== "memory-test")
      throw new Error("Missing original width qualification");
    const test = memoryTest(current.decision.native.producer);
    expect(test.operand_reads).toHaveLength(test.width_bits / 8);
    expect(current.decision.native.native.value).toBeNull();
  }
  original(value, () => expect(tests).toHaveLength(2));
});

it("separates before-A continuity from the later native flag-owner frontier", async () => {
  const value = await sample("nop");
  if (value.raw.discovery.status !== "derived")
    throw new Error("Missing native discovery");
  for (const [address, before] of [
    [value.addresses.beforeNop, true],
    [value.addresses.afterNop, false],
  ] as const) {
    const graph = structuredClone(value.raw.discovery),
      state = graph.states.find((state) => state.address === address)!;
    graph.frontiers.push({
      state_index: state.index,
      address: state.address,
      reason: "dma-context",
      message: "Explicit normalized frontier",
      source_bytes: [],
    });
    const raw = { ...value.raw, discovery: graph },
      bounded = {
        ...value,
        raw,
        rawSnapshot: JSON.stringify(raw),
        source: adaptSnesGameplaySource(raw),
      };
    for (const current of contexts(bounded)) {
      if (before) {
        expect(current.decision.native.kind).toBe("memory-test");
        expect(current.formula?.inputs).toEqual([]);
        expect(current.formula?.reasons.length).toBeGreaterThan(0);
      } else {
        expect(current.decision.native.kind).toBe("unavailable");
        expect(current.formula).toBeNull();
      }
    }
    original(bounded, () =>
      expect(value.rawSnapshot).toBe(JSON.stringify(value.raw)),
    );
  }
});

it("requires the original test, operand and before-A scope and rejects a foreign index producer", async () => {
  const value = await sample("tsb"),
    current = tested(value)[0]!,
    native = current.decision.native;
  if (native.kind !== "memory-test") throw new Error("Missing original test");
  const scope = new Set(current.scope);
  scope.delete(native.producer.point_id);
  expect(
    projectGameplayConditionDecision({
      ...current.query,
      scope,
      rule: current.decision.rule,
    })?.native,
  ).toEqual({ kind: "unavailable", reason: "unscoped" });
  const input = current.formula!.inputs[0]!,
    sourceScope = new Set(current.scope);
  sourceScope.delete(input.point_id);
  const partial = projectGameplayConditionFormula(current.decision, {
    ...current.query,
    scope: sourceScope,
  });
  expect(partial?.inputs).toEqual([]);
  expect(partial?.reasons).toContain("missing-or-unscoped");
  const tests = new Map(current.query.index.memory_tests),
    foreign = structuredClone(native.producer);
  tests.set(gameplayMemoryTestId(foreign.id), foreign);
  const query = {
      ...current.query,
      index: { ...current.query.index, memory_tests: tests },
    },
    decision = projectGameplayConditionDecision({
      ...query,
      rule: current.decision.rule,
    });
  expect(
    decision === null ? null : projectGameplayConditionFormula(decision, query),
  ).toBeNull();
  original(value, () => expect(native.producer).not.toBe(foreign));
});

it("rejects malformed tests, wrong original read slots, native leaves and cyclic physical ancestry", async () => {
  const value = await sample("word-trb"),
    current = tested(value)[0]!,
    native = current.decision.native;
  if (native.kind !== "memory-test") throw new Error("Missing original test");
  const record = memoryTest(native.producer),
    provenance = value.source.value_provenance!,
    originalTest = provenance.memory_tests!.find(
      (test) => test.id === record.id,
    )!;
  for (const malformed of [
    { ...record, operand_reads: [record.operand_reads[0]] },
    { ...record, operand_reads: [...record.operand_reads].reverse() },
    {
      ...record,
      flags_after: { ...record.flags_after, n: record.flags_after.z },
    },
    { ...record, register: "a" },
    { ...record, result_write_refs: [] },
  ])
    expect(gameplayValueMemoryTestSchema.safeParse(malformed).success).toBe(
      false,
    );
  for (const malformed of [
    { ...record, point_id: value.source.nodes[0]!.point.id },
    { ...record, source_refs: [] },
    {
      ...record,
      flags_after: {
        z: {
          ...record.flags_after.z,
          source_ref: `${record.operand_reads[0].read_ref}/value`,
        },
      },
    },
    {
      ...record,
      operand_reads: record.operand_reads.map((read) => ({
        ...read,
        read_ref: current.formula!.inputs[0]!.source_ref,
      })),
    },
  ])
    expect(() =>
      projectCartridgeGameplayClues({
        ...value.source,
        value_provenance: gameplayValueProvenanceSchema.parse({
          ...provenance,
          memory_tests: [malformed],
        }),
      }),
    ).toThrow();
  expect(() =>
    projectCartridgeGameplayClues({
      ...value.source,
      value_provenance: {
        ...provenance,
        memory_tests: [originalTest, originalTest],
      },
    }),
  ).toThrow(TypeError);
  const operand = provenance.memory_register_operands!.find(
      (operand) => operand.point_id === record.point_id,
    )!,
    root = provenance.nodes.find(
      (node) => node.id === operand.sources[0]!.node_id,
    )!;
  if (root.kind !== "transport") throw new Error("Missing original A root");
  expect(() =>
    projectCartridgeGameplayClues({
      ...value.source,
      value_provenance: {
        ...provenance,
        nodes: provenance.nodes.map((node) =>
          node === root ? { ...root, source: operand.sources[0]! } : node,
        ),
      },
    }),
  ).toThrow(/Cyclic original value provenance/);
  original(value, () =>
    expect(gameplayValueMemoryTestSchema.parse(record)).toEqual(record),
  );
});

it("preserves strict word/byte test and Z-only binding schemas through actual SDK conversion", async () => {
  const value = await sample("tsb"),
    current = tested(value)[0]!,
    native = current.decision.native;
  if (native.kind !== "memory-test") throw new Error("Missing original test");
  const payload = { test: native.producer, condition: native.root },
    schema = z.strictObject({
      test: gameplayValueMemoryTestSchema,
      condition: gameplayValueConditionSchema,
    }),
    server = new McpServer({ name: "memory-test-contract", version: "0" }),
    client = new Client({ name: "memory-test-contract-test", version: "0" });
  server.registerTool(
    "memory_test_contract",
    { inputSchema: schema.shape, outputSchema: schema.shape },
    async () => ({ content: [], structuredContent: payload }),
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(b);
    await client.connect(a);
    const tool = (await client.listTools()).tools.find(
      (tool) => tool.name === "memory_test_contract",
    )!;
    if (tool.outputSchema === undefined)
      throw new Error("Missing converted output schema");
    const ajv = new Ajv2020({ strict: false });
    for (const wire of [tool.inputSchema, tool.outputSchema]) {
      const document = z.record(z.string(), z.unknown()).parse(wire),
        validate = ajv.compile(document);
      expect(ajv.validateSchema(document)).toBe(true);
      expect(validate(payload)).toBe(true);
      for (const test of [
        { ...payload.test, width_bits: 16 },
        { ...payload.test, operand_reads: [] },
        {
          ...payload.test,
          flags_after: {
            ...payload.test.flags_after,
            n: payload.test.flags_after.z,
          },
        },
      ])
        expect(validate({ ...payload, test })).toBe(false);
      for (const condition of [
        { ...payload.condition, flag: "n" },
        { ...payload.condition, operation_id: "not-this-test" },
      ])
        expect(validate({ ...payload, condition })).toBe(false);
    }
  } finally {
    await client.close();
    await server.close();
  }
});

it("reserves native test construction before allocation and leaves its original report immutable", async () => {
  const value = await sample("tsb"),
    sentinel = new Error("test capture allocation rejected");
  original(value, () =>
    expect(() =>
      adaptSnesGameplaySource(value.raw, {
        reserve(_bytes, phase) {
          if (phase === "snes-value-memory-test") throw sentinel;
        },
      }),
    ).toThrow(sentinel),
  );
});

it("links an empty-legacy direct Z test to its earlier STZ supplier without using the TSB writeback as the tested value", async () => {
  const value = await sample("zero-tsb"),
    frame = gameplayFlowDraftCardsFixture(value.source),
    test = memoryTest(frame.clues.value_provenance!.memory_tests![0]!),
    rule = frame.clues.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.branch.address === value.addresses.branch,
    )!,
    old = frame.query.index.accesses.get(test.operand_reads[0].read_ref)!,
    flow = frame.clues.memory_flows!.find(
      (flow) => flow.read_ref === old.source_ref,
    )!,
    supplier = frame.clues.state_changes.find(
      (effect) => effect.point.id === flow.write_point_id,
    )!,
    cards = frame.cards.filter(
      (card) =>
        card.effect.point.id === supplier.point.id &&
        card.branch.id === rule.branch.id,
    );
  expect(rule.condition.predicate).toBeNull();
  expect(rule.condition.subjects).toEqual([]);
  expect(supplier.point.mnemonic).toBe("STZ");
  expect(supplier.point.id).not.toBe(test.point_id);
  expect(cards).toHaveLength(1);
  const card = cards[0]!;
  expect(card.effect).toBe(supplier);
  expect(card.comparison).toBeNull();
  expect(card.flag).toBe("z");
  expect(card.exits).toHaveLength(1);
  expect(card.exits[0]!.rule).toBe(rule);
  expect(card.exits[0]!.candidates).toEqual([]);
  const evidence = card.exits[0]!.evidence.filter(
    (proof) => proof.kind === "memory-test-read",
  );
  expect(evidence).toHaveLength(1);
  const proof = evidence[0]!;
  if (proof.kind !== "memory-test-read")
    throw new Error("Missing original test-read supply");
  expect(proof.test).toBe(test);
  expect(proof.root.memory_test_id).toBe(test.id);
  expect(proof.uses).toHaveLength(1);
  expect(proof.uses[0]!.flow).toBe(flow);
  expect(proof.uses[0]!.read).toBe(old);
  expect(proof.uses[0]!.write.source_ref).toBe(flow.write_ref);
  expect(card.writes.map(({ write }) => write.source_ref)).toEqual([
    flow.write_ref,
  ]);
  expect(
    frame.cards.some((card) => card.effect.point.id === test.point_id),
  ).toBe(false);
  const rom = await sample("rom");
  expect(gameplayFlowDraftCardsFixture(rom.source).cards).toEqual([]);
  original(value, () => original(rom, () => expect(old.value).toBe(0)));
});
