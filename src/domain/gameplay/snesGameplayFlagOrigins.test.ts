import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  snesGameplayFixture,
  type SnesGameplayFixtureKind,
} from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const decoded = (graph: SnesCodeDiscovery) =>
  graph.states.filter((state): state is State => state.status === "decoded");
const ref = (state: State) => `/discovery/states/${state.index}`;
async function fixture(kind: SnesGameplayFixtureKind) {
  const { report: original } = await snesGameplayFixture(kind);
  if (original.discovery.status !== "derived")
    throw new Error("Missing SFC discovery");
  const graph = original.discovery,
    source = adaptSnesGameplaySource(original),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`),
    ),
    rules = report.conditional_rules.filter(
      (rule) => rule.admission === "followed",
    );
  for (const rule of rules) {
    for (const pointer of [
      ...rule.condition.producer_refs,
      ...rule.condition.predicate_refs,
      ...rule.condition.subjects.flatMap((subject) => subject.source_refs),
    ]) {
      let value: unknown = original;
      for (const part of pointer.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, pointer).not.toBeUndefined();
    }
  }
  return { graph, report, rules };
}

it("recovers original known CPX/CPY comparisons in both widths after core constraints retire", async () => {
  for (const [kind, mnemonic, width_bits, operand] of [
    ["flag-cpx-byte", "CPX", 8, 1],
    ["flag-cpx-word", "CPX", 16, 0x1234],
    ["flag-cpy-byte", "CPY", 8, 1],
    ["flag-cpy-word", "CPY", 16, 0x1234],
  ] as const) {
    const { graph, report, rules } = await fixture(kind),
      producer = decoded(graph).find(
        (state) => state.instruction.mnemonic === mnemonic,
      )!,
      rule = rules[0]!;
    expect(producer.facts_after.condition_compare).toBeNull();
    expect(
      decoded(graph).find(
        (state) => `snes-state:${state.index}` === rule.branch.id,
      )!.facts_after.condition_compare,
    ).toBeNull();
    expect(rule.condition.predicate).toEqual({
      kind: "comparison",
      width_bits,
      operator: "eq",
      operand: {
        origin: "immediate",
        known_mask: width_bits === 8 ? 255 : 65535,
        value: operand,
      },
    });
    expect(rule.condition.producer_refs).toContain(
      `${ref(producer)}/instruction`,
    );
    expect(rule.condition.predicate_refs).not.toContain(
      `${rule.branch.analysis_ref}/facts_after/condition_compare`,
    );
    const actual = rule.condition.subjects.filter(
      (subject) =>
        subject.kind === "state-variable" && subject.relation === "actual-read",
    );
    expect(actual).toHaveLength(width_bits / 8);
    expect(actual.map((subject) => subject.access_ref)).toEqual(
      report.memory_flows.map((flow) => flow.read_ref),
    );
  }
});

it("keeps the comparison's historical read when a later register or RAM value changes without rewriting the tested flag", async () => {
  for (const [kind, operator, operand] of [
    ["flag-carry-history", "unsigned-ge", 4],
    ["flag-cell-history", "eq", 5],
  ] as const) {
    const { graph, report, rules } = await fixture(kind),
      producer = decoded(graph).find(
        (state) => state.instruction.mnemonic === "CMP",
      )!,
      rule = rules[0]!,
      flow = report.memory_flows[0]!;
    expect(producer.facts_after.condition_compare).toBeNull();
    expect(rule.condition.predicate).toMatchObject({
      kind: "comparison",
      operator,
      operand: { value: operand },
    });
    expect(rule.condition.producer_refs).toContain(
      `${ref(producer)}/instruction`,
    );
    expect(rule.condition.subjects).toContainEqual(
      expect.objectContaining({
        kind: "state-variable",
        role: "lhs",
        relation: "actual-read",
        access_ref: flow.read_ref,
        at_point_id: flow.read_point_id,
      }),
    );
    expect(flow.read_point_id).not.toBe(rule.branch.id);
    if (kind === "flag-carry-history") {
      const branch = decoded(graph).find(
        (state) => state.instruction.mnemonic === "BCS",
      )!;
      expect(branch.facts.a_low).toBe(0);
    } else {
      expect(graph.ram_writes.map((write) => write.value)).toEqual([5, 0]);
      expect(flow.write_ref).toBe("/discovery/ram_writes/0");
    }
  }
});

it("kills old ownership on actual same-value flag writes, including selected REP/SEP bits", async () => {
  for (const kind of [
    "flag-same-nz",
    "flag-same-carry",
    "flag-sep-zero",
    "flag-rep-negative",
    "flag-overflow-unknown",
  ] as const) {
    const { graph, rules } = await fixture(kind),
      producer = decoded(graph).find(
        (state) => state.instruction.mnemonic === "CMP",
      )!,
      condition = rules[0]!.condition;
    if (kind === "flag-same-nz") {
      const replacement = decoded(graph).find(
        (state) =>
          state.index > producer.index && state.instruction.mnemonic === "LDA",
      )!;
      expect(condition.predicate).toEqual({
        kind: "zero-test",
        width_bits: 8,
        operation_width_bits: 8,
        expression: "result",
        mask: null,
        equals_zero: true,
      });
      expect(condition.producer_refs).toContain(
        `${ref(replacement)}/instruction`,
      );
      expect(replacement.facts_after.condition_flags.zero).toBe(true);
    } else expect(condition.predicate).toBeNull();
    expect(condition.subjects).toEqual([]);
    expect(condition.producer_refs).not.toContain(
      `${ref(producer)}/instruction`,
    );
  }
});

it("preserves each untouched comparison flag across other architectural flag writers", async () => {
  for (const [kind, operator] of [
    ["flag-preserve-zero", "eq"],
    ["flag-preserve-carry", "unsigned-ge"],
    ["flag-rep-preserve", "eq"],
    ["flag-sep-overflow", "unsigned-ge"],
    ["flag-bit-carry", "unsigned-ge"],
  ] as const) {
    const { graph, rules } = await fixture(kind),
      producer = decoded(graph).find(
        (state) => state.instruction.mnemonic === "CMP",
      )!;
    expect(rules[0]!.condition.predicate).toMatchObject({
      kind: "comparison",
      operator,
    });
    expect(rules[0]!.condition.producer_refs).toContain(
      `${ref(producer)}/instruction`,
    );
  }
});

it("keeps original partial or unknown RHS bits rather than borrowing a later RAM value", async () => {
  const partial = await fixture("flag-partial-operand"),
    producer = decoded(partial.graph).find(
      (state) => state.instruction.mnemonic === "CMP",
    )!,
    condition = partial.rules[0]!.condition;
  expect(producer.facts_after.condition_compare?.active_flags.carry).toBe(
    false,
  );
  expect(
    decoded(partial.graph).find(
      (state) => state.instruction.mnemonic === "BCC",
    )!.facts_after.condition_compare?.active_flags.carry,
  ).toBe(false);
  expect(condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "unsigned-lt",
    operand: { origin: "evaluated-operand", known_mask: 0x80, value: 0x80 },
  });
  expect(condition.subjects).toContainEqual(
    expect.objectContaining({
      role: "rhs",
      relation: "actual-read",
      access_ref: `${ref(producer)}/data_reads/0`,
    }),
  );
  expect(partial.graph.ram_writes.at(-1)?.value).toBe(0);
  const unknown = await fixture("flag-unknown-operand");
  expect(
    decoded(unknown.graph).find(
      (state) => state.instruction.mnemonic === "CMP",
    )!.facts_after.condition_compare?.active_flags.carry,
  ).toBe(false);
  expect(
    decoded(unknown.graph).find(
      (state) => state.instruction.mnemonic === "BCS",
    )!.facts_after.condition_compare?.active_flags.carry,
  ).toBe(false);
  expect(unknown.rules[0]!.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "unsigned-ge",
    operand: null,
  });
});

it("does not borrow a comparison owner across branch, call, stack or DMA boundaries", async () => {
  for (const kind of [
    "flag-branch-boundary",
    "flag-call-boundary",
    "flag-stack-boundary",
    "flag-phase",
  ] as const) {
    const { graph, rules } = await fixture(kind),
      branch = decoded(graph).find(
        (state) => state.instruction.mnemonic === "BCS",
      )!,
      rule = rules.find(
        (candidate) => candidate.branch.id === `snes-state:${branch.index}`,
      )!;
    expect(branch.instruction.context_after.c).toBe(true);
    expect(rule.condition.predicate).toBeNull();
    expect(rule.condition.producer_refs).toEqual([]);
  }
});

it("keeps a caller's identical initial carry separate from another root's comparison source", async () => {
  const { graph, rules } = await fixture("flag-roots"),
    root = graph.roots[1]!.state_index,
    selected = rules.find((rule) => rule.branch.id === `snes-state:${root}`)!,
    other = rules.find((rule) => rule.branch.id !== `snes-state:${root}`)!;
  expect(selected.condition.value).toBe(true);
  expect(selected.condition.predicate).toBeNull();
  expect(other.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "unsigned-ge",
  });
});
