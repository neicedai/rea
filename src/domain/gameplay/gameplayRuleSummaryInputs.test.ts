import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { controlKey, labelIndex } from "./gameplayDraftLabels.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayDraftSchema } from "./gameplayExplanation.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { machineStatement } from "./gameplayMachineStatements.js";
import { gameplayInputId, gameplayRuleId } from "./gameplayMechanicGraph.js";
import {
  attachGameplayRuleSummaryInput,
  buildGameplayRuleSummary,
  finalizeGameplayRuleSummaries,
} from "./gameplayRuleSummaries.js";
import {
  snesGameplayFixture,
  type SnesGameplayFixtureKind,
} from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Query = Parameters<typeof buildGameplayRuleSummary>[0];

function rules(source: GameplaySource): Rule[] {
  return source.transfers.flatMap((edge) => {
    if (edge.kind !== "branch-taken" || edge.condition === null) return [];
    const branch = source.nodes.find((node) => node.point.id === edge.from)!;
    return [
      {
        branch: branch.point,
        edge_ref: edge.source_ref,
        outcome: "branch-taken" as const,
        admission: edge.admission,
        unresolved_reason: edge.unresolved_reason,
        condition: edge.condition,
        effects: [],
        region: { point_ids: [], stop_reason: "end" as const },
        interpretation: "conditional-machine-state-candidate" as const,
      },
    ];
  });
}

function query(
  source: GameplaySource,
  rule: Rule,
  game?: GameplayGameInput,
  allocation?: GameplayAllocation,
): Query {
  const labels = labelIndex(
    game,
    new Map(
      source.input_bindings?.map((binding) => [
        controlKey(binding.access_ref, binding.mask),
        binding,
      ]),
    ),
    allocation,
  );
  return {
    rule,
    relation: "condition",
    qualification: null,
    labels,
    scope: new Set(source.nodes.map((node) => node.point.id)),
    accesses: new Map(
      source.nodes.flatMap((node) =>
        node.accesses.map((access) => [access.source_ref, access] as const),
      ),
    ),
    support: machineStatement(rule, labels),
    inputs: [],
    input_refs: [],
    guards: [],
    changes: [],
    outcomes: [],
    boundaries: [],
  };
}

async function fixture(kind: SnesGameplayFixtureKind = "input-mask") {
  const { report: raw } = await snesGameplayFixture(kind),
    source = adaptSnesGameplaySource(raw);
  return { raw, source, rules: rules(source) };
}

function assertReferences(raw: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    const value = ref
      .split("/")
      .slice(1)
      .reduce<unknown>((parent, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return parent !== null &&
          typeof parent === "object" &&
          Object.hasOwn(parent, key)
          ? (parent as Record<string, unknown>)[key]
          : undefined;
      }, raw);
    expect(value, ref).not.toBeUndefined();
  }
}

it("describes real direct SFC input roles and exact source-byte masks instead of a generic input count", async () => {
  for (const [kind, role] of [
    ["input-mask", "被测试的结果来源"],
    ["input-mask-compare", "比较左侧输入"],
    ["subject-input-rhs", "右侧操作数"],
  ] as const) {
    const { raw, source, rules: actual } = await fixture(kind),
      selected = actual[0]!,
      subject = selected.condition.subjects.find(
        (subject) => subject.kind === "input-read",
      )!,
      context = query(source, selected),
      before = structuredClone(source),
      summary = buildGameplayRuleSummary({
        ...context,
        input_refs: [subject.access_ref!],
      });
    expect(summary.inputs_and_guards).toHaveLength(1);
    const part = summary.inputs_and_guards[0]!;
    expect(part).toMatchObject({
      basis: "static-derivation",
      verification: "machine-evidence",
      annotation_ids: [],
    });
    expect(part.text).toContain(role);
    expect(part.text).not.toContain("个实际输入读取来源");
    expect(part.text).toContain("不单独证明");
    expect(part.text).toContain(
      kind === "subject-input-rhs" ? "来源字节未限定掩码" : "来源字节掩码 $10",
    );
    expect(part.text).not.toMatch(/真实按下|按下变化|胜利/u);
    expect(summary.input_uses).toEqual([
      {
        access_ref: subject.access_ref,
        mask: subject.mask,
        source_refs: part.source_refs,
        mechanic_node_ids: part.mechanic_node_ids,
      },
    ]);
    expect(part.source_refs).toContain(selected.edge_ref);
    expect(part.source_refs).toContain(subject.access_ref);
    assertReferences(raw, part.source_refs);
    expect(source).toEqual(before);
    const finalized = finalizeGameplayRuleSummaries(
      [summary],
      [context.support],
    );
    expect(finalized[0]!.inputs_and_guards[0]!.statement_indices).toEqual([0]);
    expect(Object.hasOwn(finalized[0]!, "input_uses")).toBe(false);
    expect(JSON.stringify(finalized)).not.toContain("input_uses");
  }
});

it("retains only an exact caller mask label and preserves its unverified meaning separately from machine conditions", async () => {
  const { source, rules: actual } = await fixture(),
    rule = actual[0]!,
    subject = rule.condition.subjects.find(
      (subject) => subject.kind === "input-read",
    )!,
    game: GameplayGameInput = {
      id: "selected",
      title: "Selected game",
      entry_point_ids: [source.entries[0]!.point_id!],
      objective: null,
      variables: [],
      outcomes: [],
      controls: [
        {
          id: "jump",
          access_ref: subject.access_ref!,
          mask: 0x10,
          button: "跳跃",
          description: "Caller proposes the action",
        },
        {
          id: "run",
          access_ref: subject.access_ref!,
          mask: 0x40,
          button: "奔跑",
          description: "A different bit of the same read",
        },
        {
          id: "whole",
          access_ref: subject.access_ref!,
          mask: null,
          button: "全字节动作",
          description: "An unmatched whole-byte label",
        },
      ],
    },
    context = query(source, rule, game),
    summary = buildGameplayRuleSummary(context),
    input = summary.inputs_and_guards[0]!;
  expect(input.text).toContain("调用者称为 跳跃");
  expect(input.text).toContain("按键解释待验证");
  expect(input.text).not.toContain("奔跑");
  expect(input.text).not.toContain("全字节动作");
  expect(input).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
    annotation_ids: ["jump"],
  });
  expect(summary.condition).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
  });
  expect(summary.input_uses[0]!.mask).toBe(0x10);
});

it("carries a real admitted guard input without assigning it to the later condition and omits zero masks or out-of-scope reads", async () => {
  const { raw, source, rules: actual } = await fixture("input-branch-boundary"),
    guard = actual[0]!,
    target = actual[1]!,
    context = query(source, target),
    guardStatement = machineStatement(guard, context.labels),
    support: GameplayStatement = {
      ...context.support,
      source_refs: [
        ...new Set([
          ...context.support.source_refs,
          ...guardStatement.source_refs,
        ]),
      ],
      mechanic_node_ids: [
        ...new Set([
          ...context.support.mechanic_node_ids,
          ...guardStatement.mechanic_node_ids,
        ]),
      ],
    },
    summary = buildGameplayRuleSummary({
      ...context,
      support,
      guards: [guard],
    }),
    part = summary.inputs_and_guards.find((part) =>
      part.text.startsWith("已保留路径条件的输入来源"),
    )!,
    subject = guard.condition.subjects.find(
      (subject) => subject.kind === "input-read",
    )!;
  expect(part.text).toContain("来源字节掩码 $10");
  expect(part.source_refs).toContain(guard.edge_ref);
  expect(part.source_refs).not.toContain(target.edge_ref);
  expect(part.mechanic_node_ids).toEqual([
    gameplayInputId(subject.access_ref!),
    gameplayRuleId(guard.edge_ref),
  ]);
  expect(summary.input_uses).toHaveLength(1);
  assertReferences(raw, part.source_refs);
  const scope = new Set(context.scope);
  scope.delete(subject.at_point_id);
  const late = buildGameplayRuleSummary({
    ...context,
    support,
    guards: [guard],
    scope,
  });
  expect(late.input_uses).toEqual([]);
  expect(
    late.inputs_and_guards.some((part) => part.text.includes("条件的输入来源")),
  ).toBe(false);
  const zero: Rule = {
      ...guard,
      condition: {
        ...guard.condition,
        subjects: guard.condition.subjects.map((subject) =>
          subject.kind === "input-read" ? { ...subject, mask: 0 } : subject,
        ),
      },
    },
    zeroQuery = query(source, zero),
    zeroSummary = buildGameplayRuleSummary(zeroQuery);
  expect(zeroSummary.input_uses).toEqual([]);
  expect(zeroSummary.inputs_and_guards).toEqual([]);
});

it("requires direct input proofs to remain subsets of the actual canonical owner", async () => {
  const { source, rules: actual } = await fixture(),
    context = query(source, actual[0]!),
    subject = context.rule.condition.subjects.find(
      (subject) => subject.kind === "input-read",
    )!;
  for (const missing of [subject.access_ref, context.rule.edge_ref])
    expect(() =>
      buildGameplayRuleSummary({
        ...context,
        support: {
          ...context.support,
          source_refs: context.support.source_refs.filter(
            (ref) => ref !== missing,
          ),
        },
      }),
    ).toThrow("absent from its canonical statement");
  expect(() =>
    buildGameplayRuleSummary({
      ...context,
      support: { ...context.support, mechanic_node_ids: [] },
    }),
  ).toThrow("absent from its canonical statement");
});

it("attaches a qualified per-use layout excerpt without acquiring unrelated canonical facts or private metadata", async () => {
  const { source, rules: actual } = await fixture(),
    context = query(source, actual[0]!),
    summary = buildGameplayRuleSummary(context),
    use = summary.input_uses[0]!,
    input: GameplayStatement = {
      topic: "controls",
      text: "硬件布局假设：此实际使用的位可能对应 R；设备及读取完成情况未验证。",
      basis: "hardware-layout-hypothesis",
      verification: "unverified-meaning",
      source_refs: [...use.source_refs],
      annotation_ids: [],
      mechanic_node_ids: [...use.mechanic_node_ids],
      input_layout: {
        layout: "snes-standard-controller-auto",
        access_ref: use.access_ref,
        mask: use.mask,
      },
    },
    support: GameplayStatement = {
      ...input,
      text: "Merged canonical layout note for several uses of this read.",
      source_refs: [...input.source_refs, "/unrelated/condition"],
      mechanic_node_ids: [...input.mechanic_node_ids, "unrelated-rule"],
    };
  attachGameplayRuleSummaryInput(summary, input, support);
  const attached = summary.inputs_and_guards.at(-1)!;
  const { topic: _topic, ...facts } = input;
  expect(attached).toMatchObject(facts);
  expect(attached.source_refs).not.toContain("/unrelated/condition");
  expect(attached.mechanic_node_ids).not.toContain("unrelated-rule");
  expect(summary.input_uses).toEqual([use]);
  const final = finalizeGameplayRuleSummaries(
    [summary],
    [context.support, support],
  )[0]!;
  expect(final.inputs_and_guards.at(-1)!.statement_indices).toEqual([1]);
  expect(final.inputs_and_guards.at(-1)!.input_layout).toEqual(
    input.input_layout,
  );
  expect(Object.hasOwn(final, "input_uses")).toBe(false);
  for (const malformed of [
    { ...input, source_refs: ["/foreign/read"] },
    { ...input, mechanic_node_ids: ["foreign-input"] },
    { ...input, annotation_ids: ["foreign-label"] },
  ]) {
    const length = summary.inputs_and_guards.length;
    expect(() =>
      attachGameplayRuleSummaryInput(summary, malformed, support),
    ).toThrow("absent from its canonical statement");
    expect(summary.inputs_and_guards).toHaveLength(length);
  }
  for (const identity of [
    { ...input.input_layout!, mask: 0x20 },
    { ...input.input_layout!, mask: null },
    { ...input.input_layout!, access_ref: context.rule.edge_ref },
  ]) {
    const length = summary.inputs_and_guards.length;
    expect(() =>
      attachGameplayRuleSummaryInput(
        summary,
        { ...input, input_layout: identity },
        support,
      ),
    ).toThrow("input_layout is absent from its canonical statement");
    expect(summary.inputs_and_guards).toHaveLength(length);
  }
});

it("validates layout identities and their qualified canonical support without using shared provenance as identity", async () => {
  const { source } = await fixture(),
    report = projectCartridgeGameplay(source, `ev_${"c".repeat(64)}`),
    draft = report.game_drafts[0]!,
    summaryIndex = draft.rule_summaries.findIndex((summary) =>
      summary.inputs_and_guards.some((part) => part.input_layout !== undefined),
    ),
    partIndex = draft.rule_summaries[summaryIndex]!.inputs_and_guards.findIndex(
      (part) => part.input_layout !== undefined,
    ),
    part = draft.rule_summaries[summaryIndex]!.inputs_and_guards[partIndex]!,
    statementIndex = part.statement_indices[0]!;
  expect(gameplayDraftSchema.safeParse(draft).success).toBe(true);
  for (const identity of [
    { ...part.input_layout!, mask: 0x20 },
    { ...part.input_layout!, mask: null },
    {
      ...part.input_layout!,
      access_ref: draft.rule_summaries[summaryIndex]!.condition_ref,
    },
  ]) {
    const changed = structuredClone(draft);
    changed.rule_summaries[summaryIndex]!.inputs_and_guards[
      partIndex
    ]!.input_layout = identity;
    const parsed = gameplayDraftSchema.safeParse(changed);
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.some((issue) =>
          issue.message.includes("must match an actual canonical statement"),
        ),
      ).toBe(true);
  }
  for (const field of ["basis", "verification", "source_refs"] as const) {
    const changed = structuredClone(draft),
      statement = changed.statements[statementIndex]!;
    if (field === "basis") statement.basis = "static-derivation";
    else if (field === "verification")
      statement.verification = "machine-evidence";
    else
      statement.source_refs = statement.source_refs.filter(
        (ref) => ref !== statement.input_layout!.access_ref,
      );
    const parsed = gameplayDraftSchema.safeParse(changed);
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.some((issue) =>
          issue.message.includes("unverified hardware basis"),
        ),
      ).toBe(true);
  }
});

it("admits direct use and attachment growth before exposing a new part", async () => {
  const { source, rules: actual } = await fixture(),
    allocation: GameplayAllocation = {
      reserve(_bytes, phase) {
        if (phase === "draft-rule-summary-direct-input")
          throw new Error("direct-input admission refused");
      },
    };
  expect(() =>
    buildGameplayRuleSummary(query(source, actual[0]!, undefined, allocation)),
  ).toThrow("direct-input admission refused");
  const context = query(source, actual[0]!),
    summary = buildGameplayRuleSummary(context),
    before = summary.inputs_and_guards.length,
    input: GameplayStatement = {
      topic: "controls",
      text: "A qualified excerpt.",
      basis: "hardware-layout-hypothesis",
      verification: "unverified-meaning",
      source_refs: [],
      annotation_ids: [],
      mechanic_node_ids: [],
    };
  expect(() =>
    attachGameplayRuleSummaryInput(summary, input, input, {
      reserve(_bytes, phase) {
        if (phase === "draft-rule-summary-attached-input")
          throw new Error("attachment admission refused");
      },
    }),
  ).toThrow("attachment admission refused");
  expect(summary.inputs_and_guards).toHaveLength(before);
});

it("omits historical NES input origins outside a later selected scope while retaining the original detailed condition", async () => {
  const { raw, source } = await nesStateChangeFixture(
      [0xad, 0x16, 0x40, 0x29, 1, 0xf0, 1, 0xea, 0x85, 2, 0x02],
      "discovery",
    ),
    rule = rules(source).find((rule) => rule.admission === "followed")!,
    context = query(source, rule),
    subject = rule.condition.subjects.find(
      (subject) => subject.kind === "input-read",
    )!,
    original = context.accesses.get(subject.access_ref!)!,
    before = structuredClone(source),
    full = buildGameplayRuleSummary(context);
  expect(subject.relation).toBe("local-dataflow");
  expect(subject.at_point_id).toBe(rule.branch.id);
  expect(original.point_id).not.toBe(subject.at_point_id);
  expect(original).toMatchObject({
    kind: "read",
    purpose: "data",
    space: "io",
  });
  expect(original.cpu_address).toBe(0x4016);
  expect(full.input_uses).toHaveLength(1);
  expect(full.input_uses[0]).toMatchObject({
    access_ref: subject.access_ref,
    mask: 1,
  });
  const scope = new Set(context.scope);
  scope.delete(original.point_id);
  expect(scope.has(subject.at_point_id)).toBe(true);
  expect(scope.has(rule.branch.id)).toBe(true);
  const late = buildGameplayRuleSummary({ ...context, scope });
  expect(late.input_uses).toEqual([]);
  expect(late.inputs_and_guards).toEqual([]);
  expect(late.condition.source_refs).toContain(subject.access_ref);
  expect(context.support.text).toContain(subject.access_ref);
  assertReferences(raw, late.condition.source_refs);
  const selected = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, `ev_${"e".repeat(64)}`, [
      {
        id: "after-input-read",
        title: "After the original input read",
        entry_point_ids: [rule.branch.id],
        objective: null,
        controls: [],
        variables: [],
        outcomes: [],
      },
    ]),
  );
  const draft = selected.game_drafts[0]!,
    card = draft.rule_summaries.find(
      (summary) =>
        summary.relation === "condition" &&
        summary.condition_ref === rule.edge_ref,
    )!;
  expect(draft.scope_point_ids).not.toContain(original.point_id);
  expect(draft.scope_point_ids).toContain(rule.branch.id);
  expect(card.inputs_and_guards).toEqual([]);
  expect(card.condition.source_refs).toContain(subject.access_ref);
  expect(
    draft.statements.some((statement) =>
      statement.text.includes(subject.access_ref),
    ),
  ).toBe(true);
  expect(source).toEqual(before);
});
