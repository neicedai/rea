import { expect, it } from "vitest";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { gameplayEffectId, gameplayRuleId } from "./gameplayMechanicGraph.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayInputPairConditionStatements } from "./gameplayInputPairStatements.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { snesGameplayInputPairFixtureBytes } from "./snesGameplayInputPair.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { gameplayStoredGateConnectionViews } from "./gameplayStoredGateConnection.fixture.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { projectGameplayConditionFormula } from "./gameplayConditionFormula.js";
import { gameplayValueProvenanceNarratives } from "./gameplayValueProvenanceNarrative.js";
import {
  bitZeroConsumersFixture,
  bitZeroPairConsumersFixture,
  chosenBitZeroBranch,
  projectBitZero,
} from "./gameplayBitZeroConsumers.fixture.js";
function game(entry: string): GameplayGameInput {
  return {
    id: "bit-zero",
    title: "Unverified BIT zero meaning",
    entry_point_ids: [entry],
    objective: null,
    controls: [],
    variables: [],
    outcomes: [],
  };
}
function pairQuery(
  fixture: Awaited<ReturnType<typeof bitZeroConsumersFixture>>,
) {
  return {
    rule: fixture.rule,
    flows: fixture.index.conditionFlows(fixture.rule),
    links: fixture.index.pairLinks,
    accesses: fixture.index.accesses,
    scope: fixture.scope,
    labels: labelIndex(undefined, new Map()),
  };
}

function bitFormula(
  fixture: Awaited<ReturnType<typeof bitZeroConsumersFixture>>,
  scope?: ReadonlySet<string>,
) {
  const frame = gameplayStoredGateConnectionViews(fixture.source),
    query = {
      ...frame.query,
      clues: frame.clues,
      owners: frame.owners,
      statements: [],
      game: undefined,
      ...(scope === undefined ? {} : { scope }),
    },
    rule = frame.clues.conditional_rules.find(
      (rule) => rule.edge_ref === fixture.rule.edge_ref,
    )!;
  const decision = projectGameplayConditionDecision({ ...query, rule });
  if (decision === null) throw new Error("Missing original BIT decision");
  const formula = projectGameplayConditionFormula(decision, query);
  if (formula === null) throw new Error("Missing complete BIT formula");
  return formula;
}

function independentStoreInput(
  fixture: Awaited<ReturnType<typeof bitZeroConsumersFixture>>,
  point: string,
) {
  const value = fixture.report.value_provenance!,
    store = value.stores.find((store) => store.point_id === point),
    read = fixture.report.memory_accesses.find(
      (read) => read.cpu_address === 0x4016 && read.kind === "read",
    );
  if (store === undefined || read === undefined)
    throw new Error("Missing original independent store/input");
  return {
    read,
    narrative: gameplayValueProvenanceNarratives({
      nodes: value.nodes,
      stores: [store],
      inputs: [read],
      memory_tests: value.memory_tests ?? [],
      memory_register_operands: value.memory_register_operands ?? [],
      conditions: value.conditions ?? [],
      accesses: fixture.index.accesses,
      labels: labelIndex(undefined, new Map()),
    }),
  };
}

it("connects both native BIT Z sides to exact reads while counting only the earlier real RAM update", async () => {
  const body = [
      0xa9, 0, 0x85, 0x10, 0xe6, 0x10, 0xad, 0x16, 0x40, 0x29, 1, 0x85, 0x20,
      0xa5, 0x20, 0x24, 0x10, 0x85, 0x10,
    ],
    fixture = await bitZeroConsumersFixture(body, chosenBitZeroBranch(body)),
    subjects = fixture.rule.condition.subjects,
    slice = fixture.index.slice(fixture.rule, fixture.scope),
    increment = fixture.report.state_changes.find(
      (change) => change.operation === "increment",
    )!,
    later = fixture.report.state_changes
      .filter((change) => change.writes.some((write) => write.address === 0x10))
      .at(-1)!;
  expect(subjects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "input-read",
        role: "bit-input",
        mask: 1,
      }),
      expect.objectContaining({
        kind: "state-variable",
        role: "bit-input",
        relation: "actual-read",
        address: 0x20,
        mask: 1,
      }),
      expect.objectContaining({
        kind: "state-variable",
        role: "bit-operand",
        at_point_id: fixture.bit.id,
        address: 0x10,
        mask: 1,
      }),
    ]),
  );
  expect(fixture.rule.condition.memory_result).toBeUndefined();
  expect(
    fixture.report.value_provenance?.conditions?.some(
      (root) =>
        root.point_id === fixture.rule.branch.id && !("memory_test_id" in root),
    ) ?? false,
  ).toBe(false);
  const test = fixture.report.value_provenance!.memory_tests!.find(
    (test) => test.point_id === fixture.bit.id,
  )!;
  expect(test).toMatchObject({ operator: "BIT" });
  expect(fixture.report.value_provenance!.conditions).toContainEqual(
    expect.objectContaining({
      point_id: fixture.rule.branch.id,
      flag: "z",
      memory_test_id: test.id,
    }),
  );
  expect(
    fixture.report.state_changes.some(
      (effect) => effect.point.id === fixture.bit.id,
    ),
  ).toBe(false);
  expect(slice.has_update).toBe(true);
  expect(slice.changes.map((change) => change.point.id)).toContain(
    increment.point.id,
  );
  expect(slice.changes.map((change) => change.point.id)).not.toContain(
    later.point.id,
  );
  expect(
    slice.changes.filter((change) => change.operation === "increment"),
  ).toHaveLength(1);
  expect(slice.terminal_flows.map((flow) => flow.address)).toEqual([0x10]);
  const inputFlow = fixture.report.memory_flows.find(
    (flow) => flow.address === 0x20,
  )!;
  const mixed = independentStoreInput(fixture, inputFlow.write_point_id);
  expect(
    mixed.narrative.inputs.some((part) =>
      part.text.startsWith("运算值来源输入："),
    ),
  ).toBe(true);
  expect(mixed.narrative.input_uses).toContainEqual(
    expect.objectContaining({ access_ref: mixed.read.source_ref, mask: null }),
  );
  expect(
    fixture.report.game_drafts[0]!.rule_summaries.some(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "memory-flow" &&
        summary.state_changes.some((part) =>
          part.mechanic_node_ids.includes(
            gameplayEffectId(inputFlow.write_point_id),
          ),
        ),
    ),
  ).toBe(true);
  const summary = fixture.report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.condition_ref === fixture.rule.edge_ref &&
      summary.relation === "state-update-chain",
  )!;
  expect(
    summary.state_changes.some((part) =>
      part.mechanic_node_ids.includes(gameplayEffectId(increment.point.id)),
    ),
  ).toBe(true);
  expect(summary.condition.text).not.toMatch(/按键.*(?:必然|即可)|溢出/u);
  for (const point of [fixture.bit.id, increment.point.id]) {
    const scope = new Set(fixture.scope);
    scope.delete(point);
    expect(fixture.index.slice(fixture.rule, scope).has_update).toBe(false);
  }
});

it.each([
  [0xa9, 0, 0x2c, 0x16, 0x40],
  [0xa9, 0, 0x85, 2, 0xad, 0x16, 0x40, 0x24, 2],
])(
  "keeps a structurally zero BIT expression free of input participation and invented updates: %j",
  async (...body) => {
    const fixture = await bitZeroConsumersFixture(body),
      draft = fixture.report.game_drafts[0]!,
      summaries = draft.rule_summaries.filter(
        (summary) => summary.condition_ref === fixture.rule.edge_ref,
      );
    expect(fixture.rule.condition.predicate).toMatchObject({
      kind: "zero-test",
      equals_zero: true,
    });
    expect(fixture.rule.condition.subjects).toEqual([]);
    expect(fixture.index.slice(fixture.rule, fixture.scope).has_update).toBe(
      false,
    );
    expect(
      fixture.report.mechanic_graph.links.filter(
        (link) =>
          link.to === gameplayRuleId(fixture.rule.edge_ref) &&
          (link.kind === "condition-input" || link.kind === "read-condition"),
      ),
    ).toEqual([]);
    expect(
      summaries.every((summary) => summary.relation !== "state-update-chain"),
    ).toBe(true);
    expect(summaries.flatMap((summary) => summary.inputs_and_guards)).toEqual(
      [],
    );
    const formula = bitFormula(fixture),
      input = formula.inputs.find((read) => read.cpu_address === 0x4016)!;
    expect(input).toBeDefined();
    expect(formula.functions.sensitivity(formula.root, input)).toMatchObject({
      sensitive_mask: 0,
      insensitive_mask: 255,
      unknown_mask: 0,
    });
    expect(formula.source_refs).toContain(input.source_ref);
    expect(draft.draft_text).toContain("原 BIT 测试来源读取：");
  },
);

it("retains a possible partial-bit influence and never borrows the controller D0 or whole-read meaning", async () => {
  const body = [0xa5, 2, 0x29, 64, 0x2c, 0x16, 0x40],
    fixture = await bitZeroConsumersFixture(body, chosenBitZeroBranch(body)),
    operand = fixture.rule.condition.subjects.find(
      (subject) =>
        subject.kind === "input-read" && subject.role === "bit-operand",
    )!,
    selected = game(fixture.source.entries[0]!.point_id!);
  expect(fixture.rule.condition.predicate).toMatchObject({
    expression: "retained-expression",
    mask: null,
  });
  expect(operand.mask).toBe(64);
  const producer = fixture.trace.instructions.find(
    (instruction) => instruction.mnemonic === "BIT",
  )!;
  expect(producer.cpu_after.z).toBeNull();
  expect(fixture.rule.condition.outcome_basis).toBe("caller-branch-choice");
  for (const [id, mask, button] of [
    ["exact", 64, "PossibleBit6"],
    ["d0", 1, "ControllerD0"],
    ["whole", null, "WholeRead"],
  ] as const)
    selected.controls.push({
      id,
      access_ref: operand.access_ref!,
      mask,
      button,
      description: "Caller interpretation only",
    });
  selected.outcomes.push({
    id: "candidate",
    edge_ref: fixture.rule.edge_ref,
    kind: "progression",
    description: "Candidate exact Z edge",
  });
  const late = {
      ...selected,
      id: "late",
      entry_point_ids: [fixture.rule.branch.id],
      controls: [],
      variables: [],
    },
    report = projectBitZero(fixture.source, [selected, late]),
    draft = report.game_drafts[0]!,
    summary = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "condition",
    )!;
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("PossibleBit6");
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).not.toMatch(/ControllerD0|WholeRead/u);
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  for (const id of ["d0", "whole"])
    expect(
      draft.verification_tasks.find(
        (task) =>
          task.target.type === "control-meaning" &&
          task.target.annotation_id === id,
      )!.rule_summary_indices,
    ).toEqual([]);
  expect(report.game_drafts[1]!.draft_text).not.toContain("PossibleBit6");
  expect(
    draft.rule_summaries
      .filter((summary) => summary.condition_ref !== fixture.rule.edge_ref)
      .flatMap((summary) => summary.candidate_results),
  ).toEqual([]);
  const formula = bitFormula(fixture),
    input = formula.inputs.find(
      (read) => read.source_ref === operand.access_ref,
    )!;
  expect(input).toBeDefined();
  expect(formula.functions.sensitivity(formula.root, input)).toMatchObject({
    sensitive_mask: 64,
    insensitive_mask: 191,
    unknown_mask: 0,
  });
  const scope = new Set(fixture.scope),
    before = fixture.report.memory_accesses.find(
      (read) =>
        read.kind === "read" && read.space === "nes-ram" && read.address === 2,
    )!;
  scope.delete(before.point_id);
  const bounded = bitFormula(fixture, scope),
    boundedInput = bounded.inputs.find(
      (read) => read.source_ref === operand.access_ref,
    )!;
  expect(boundedInput).toBeDefined();
  expect(
    bounded.functions.sensitivity(bounded.root, boundedInput),
  ).toMatchObject({
    sensitive_mask: 0,
    insensitive_mask: 0,
    unknown_mask: 255,
  });
});

it("keeps an independent low-byte store separate from a high-byte-only BIT source in the same word recipe", async () => {
  const fixture = await snesStateChangeFixture([
      0xc2, 0x20, 0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 0xe2, 0x20, 0x8d, 0, 9,
      0xee, 0, 9, 0xeb, 0x2c, 0, 9, 0xf0, 1, 0xdb, 0xdb,
    ]),
    report = projectBitZero(fixture.source),
    value = report.value_provenance!,
    low = report.memory_accesses.find(
      (read) => read.kind === "read" && read.cpu_address === 0x4218,
    )!,
    high = report.memory_accesses.find(
      (read) => read.kind === "read" && read.cpu_address === 0x4219,
    )!,
    entry = report.entry_points[0]?.point_id;
  if (entry === undefined || entry === null)
    throw new Error("Missing original SFC entry");
  const selected = game(entry);
  expect(value.memory_tests).toContainEqual(
    expect.objectContaining({ operator: "BIT" }),
  );
  for (const [id, read, button] of [
    ["low", low, "LowByteValue"],
    ["high", high, "HighByteTest"],
  ] as const)
    selected.controls.push({
      id,
      access_ref: read.source_ref,
      mask: null,
      button,
      description: "Caller source hypothesis",
    });
  const query = {
      nodes: value.nodes,
      stores: value.stores,
      inputs: [low, high],
      conditions: value.conditions ?? [],
      memory_tests: value.memory_tests ?? [],
      memory_register_operands: value.memory_register_operands ?? [],
      accesses: new Map(
        report.memory_accesses.map((read) => [read.source_ref, read]),
      ),
      labels: labelIndex(selected, new Map()),
    },
    narrative = gameplayValueProvenanceNarratives(query);
  expect(narrative.inputs.map((part) => part.text).join(" ")).toContain(
    "LowByteValue",
  );
  expect(narrative.inputs.map((part) => part.text).join(" ")).not.toContain(
    "HighByteTest",
  );
  expect(narrative.input_uses.map((use) => use.access_ref)).toContain(
    low.source_ref,
  );
  expect(narrative.input_uses.map((use) => use.access_ref)).not.toContain(
    high.source_ref,
  );
  expect(
    narrative.values.some(
      (part) =>
        part.text.startsWith("原 BIT 测试来源读取：") &&
        part.source_refs.includes(high.source_ref) &&
        part.annotation_ids.length === 0,
    ),
  ).toBe(true);
  const snapshot = JSON.stringify(fixture.source),
    rejected = new Error("BIT source identity capacity rejected");
  expect(() =>
    gameplayValueProvenanceNarratives({
      ...query,
      labels: {
        ...query.labels,
        allocation: {
          reserve(_bytes, phase) {
            if (phase === "draft-bit-test-source-id") throw rejected;
          },
        },
      },
    }),
  ).toThrow(rejected);
  expect(JSON.stringify(fixture.source)).toBe(snapshot);
});

it.each(["input", "operand"] as const)(
  "keeps a single-bit pair acceptance table only on the admitted masked %s side",
  async (mode) => {
    const fixture = await bitZeroPairConsumersFixture(mode),
      query = pairQuery(fixture),
      expression = mode === "input" ? "masked-value" : "masked-operand",
      narratives = gameplayInputPairConditionStatements(query);
    expect(fixture.rule.condition.predicate).toMatchObject({
      expression,
      mask: 1,
      equals_zero: false,
    });
    expect(
      fixture.rule.condition.subjects.every(
        (subject) =>
          subject.role === (mode === "input" ? "bit-input" : "bit-operand"),
      ),
    ).toBe(true);
    if (mode === "input") {
      const read = fixture.report.memory_accesses.find(
        (access) =>
          access.kind === "read" && access.point_id === fixture.bit.id,
      )!;
      expect(fixture.rule.condition.predicate_refs).toContain(read.source_ref);
      expect(
        fixture.report.memory_flows.some(
          (flow) => flow.read_ref === read.source_ref,
        ),
      ).toBe(true);
    }
    expect(narratives).toHaveLength(1);
    expect(narratives[0]!.statement.text).toContain(
      "本次已选条件对较早→较晚原位接受的取值对为 1→1",
    );
    const predicate = fixture.rule.condition.predicate;
    if (
      predicate?.kind !== "zero-test" ||
      predicate.width_bits !== 8 ||
      predicate.operation_width_bits !== 8 ||
      (predicate.expression !== "masked-value" &&
        predicate.expression !== "masked-operand")
    )
      throw new Error("Missing admitted native masked zero predicate");
    const fields = {
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      mask: predicate.mask,
      equals_zero: predicate.equals_zero,
    } as const;
    const wrongDirection = gameplayInputPairConditionStatements({
      ...query,
      rule: {
        ...query.rule,
        condition: {
          ...query.rule.condition,
          predicate:
            mode === "input"
              ? { ...fields, expression: "masked-operand" }
              : { ...fields, expression: "masked-value" },
        },
      },
    });
    expect(wrongDirection[0]!.statement.text).toContain("仅确认这些位参与条件");
    expect(wrongDirection[0]!.statement.text).not.toContain(
      "本次已选条件对较早→较晚原位接受",
    );
  },
);

it("keeps a raw-known RAM counterpart as a joint source and suppresses legacy ambiguous masked acceptance tables", async () => {
  const fixture = await bitZeroPairConsumersFixture("joint-input"),
    query = pairQuery(fixture);
  expect(fixture.rule.condition.predicate).toMatchObject({
    expression: "retained-expression",
  });
  const predicate = {
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "masked-value",
    mask: 1,
    equals_zero: false,
  } as const;
  // Exercise the already admitted legacy SFC shape at the consumer boundary;
  // the original NES source and its native predicate remain unchanged.
  const legacyRule = {
      ...fixture.rule,
      condition: { ...fixture.rule.condition, predicate },
    },
    dual = gameplayInputPairConditionStatements({ ...query, rule: legacyRule });
  expect(dual[0]!.statement.text).not.toContain(
    "本次已选条件对较早→较晚原位接受",
  );
  const inputOnly = {
      ...legacyRule,
      condition: {
        ...legacyRule.condition,
        subjects: legacyRule.condition.subjects.filter(
          (subject) => subject.role === "bit-input",
        ),
      },
    },
    directional = gameplayInputPairConditionStatements({
      ...query,
      rule: inputOnly,
    });
  expect(directional[0]!.statement.text).toContain(
    "本次已选条件对较早→较晚原位接受的取值对为 1→1",
  );
});

it("retains a two-read function as one side of a joint BIT test without presenting its table as sufficient for the whole condition", async () => {
  const fixture = await bitZeroPairConsumersFixture("joint"),
    query = pairQuery(fixture),
    result = gameplayInputPairConditionStatements(query);
  expect(fixture.rule.condition.predicate).toMatchObject({
    expression: "retained-expression",
    mask: null,
  });
  expect(
    new Set(fixture.rule.condition.subjects.map((subject) => subject.role)),
  ).toEqual(new Set(["bit-input", "bit-operand"]));
  expect(result).toHaveLength(1);
  expect(result[0]!.statement.text).toContain("本次写入的位 0 为 1 的条件");
  expect(result[0]!.statement.text).toContain("仅确认这些位参与条件");
  expect(result[0]!.statement.text).not.toContain(
    "本次已选条件对较早→较晚原位接受",
  );
  expect(result[0]!.input_refs).toEqual(
    expect.arrayContaining(
      fixture.report.input_pair_links.flatMap((link) => [
        link.earlier_input_ref,
        link.later_input_ref,
      ]),
    ),
  );
  expect(
    fixture.report.input_pair_links.every(
      (link) => link.write_point_id !== fixture.bit.id,
    ),
  ).toBe(true);
  expect(fixture.index.slice(fixture.rule, fixture.scope).has_update).toBe(
    false,
  );
  expect(
    fixture.report.game_drafts[0]!.rule_summaries.some(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "memory-flow",
    ),
  ).toBe(true);
  for (const point of [
    ...new Set(
      fixture.report.input_pair_links.flatMap((link) => [
        link.earlier_input_point_id,
        link.later_input_point_id,
        link.write_point_id,
      ]),
    ),
    fixture.bit.id,
    fixture.rule.branch.id,
  ]) {
    const scope = new Set(fixture.scope);
    scope.delete(point);
    expect(gameplayInputPairConditionStatements({ ...query, scope })).toEqual(
      [],
    );
  }
});

it("preserves native SFC retained BIT functions and declines an ambiguous legacy mask direction at the consumer boundary", async () => {
  const literal = snesGameplayInputPairFixtureBytes("both"),
    body = [
      ...literal.program.slice(0, literal.result_read - literal.root),
      0xa9,
      0x80,
      0x2c,
      4,
      9,
      0xf0,
      1,
      0xdb,
      0xdb,
    ],
    native = await snesStateChangeFixture(body),
    report = projectBitZero(native.source),
    rule = report.conditional_rules.find(
      (rule) => rule.admission === "followed" && rule.condition.flag === "z",
    )!,
    index = new GameplayCausalIndex(report),
    scope = new Set(report.points.map((point) => point.id)),
    result = gameplayInputPairConditionStatements({
      // This legacy consumer-boundary variant does not replace the native source.
      rule: {
        ...rule,
        condition: {
          ...rule.condition,
          predicate: {
            kind: "zero-test",
            width_bits: 8,
            operation_width_bits: 8,
            expression: "masked-value",
            mask: 128,
            equals_zero: rule.condition.value,
          },
        },
      },
      flows: index.conditionFlows(rule),
      links: index.pairLinks,
      accesses: index.accesses,
      scope,
      labels: labelIndex(undefined, new Map()),
    });
  expect(rule.condition.predicate).toMatchObject({
    expression: "retained-expression",
    mask: null,
  });
  expect(
    rule.condition.subjects.some((subject) => subject.role === "bit-operand"),
  ).toBe(true);
  expect(result).toHaveLength(1);
  expect(result[0]!.statement.text).toContain("本次写入的位 7 为 1 的条件");
  expect(result[0]!.statement.text).not.toContain(
    "本次已选条件对较早→较晚原位接受",
  );
});
