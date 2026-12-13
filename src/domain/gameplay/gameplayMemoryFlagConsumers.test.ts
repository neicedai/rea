import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const evidence = `ev_${"d".repeat(64)}`;
async function sample(
  platform: "nes" | "snes",
  program?: readonly number[],
  m = true,
) {
  const stop = platform === "nes" ? 2 : 0xdb,
    bytes = program ?? [0xa9, 1, 0x8d, 0, 9, 0xce, 0, 9, 0xf0, 1, stop, stop],
    { source } =
      platform === "nes"
        ? await nesStateChangeFixture(bytes, "trace")
        : await snesStateChangeFixture(bytes, { m }),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, evidence),
    ),
    rule = report.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.condition.memory_result !== undefined,
    )!;
  expect(rule).toBeDefined();
  const root = rule.condition.memory_result!,
    effect = report.state_changes.find(
      (effect) => effect.point.id === root.effect_point_id,
    )!,
    scope = new Set(report.points.map((point) => point.id)),
    index = new GameplayCausalIndex(report),
    slice = index.slice(rule, scope);
  return { source, report, rule, root, effect, scope, index, slice };
}
function statements(
  fixture: Awaited<ReturnType<typeof sample>>,
  report = fixture.report,
) {
  return gameplayUpdateChainStatements({
    index: new GameplayCausalIndex(report),
    rules: [fixture.rule],
    scope: fixture.scope,
    labels: labelIndex(undefined, new Map()),
    game: undefined,
    outcome_supports: new Map(),
    inputWrites: new Map(),
  });
}

it.each(["nes", "snes"] as const)(
  "links a direct %s DEC flag to the actual physical result, without a reload or register value root",
  async (platform) => {
    const fixture = await sample(platform),
      summary = fixture.report.game_drafts[0]!.rule_summaries.find(
        (summary) =>
          summary.condition_ref === fixture.rule.edge_ref &&
          summary.relation === "state-update-chain",
      )!;
    expect(fixture.slice.has_update).toBe(true);
    expect(fixture.slice.memory_result).toEqual(fixture.root);
    expect(fixture.slice.terminal_flows).toEqual([]);
    expect(fixture.slice.value_nodes).toEqual([]);
    expect(fixture.slice.value_conditions).toEqual([]);
    expect(
      fixture.slice.changes.filter(
        (change) => change.operation === "decrement",
      ),
    ).toEqual([fixture.effect]);
    expect(fixture.root.result_write_refs).toEqual(
      fixture.effect.write_facts
        .filter((fact) => fact.phase === "rmw-result")
        .map((fact) => fact.write_ref),
    );
    expect(fixture.effect.flags_after).toMatchObject({
      z: { value: true },
      n: { value: false },
    });
    expect(summary).toBeDefined();
    expect(summary.state_changes.map((part) => part.text).join("\n")).toContain(
      "操作前读取是该更新的输入，不把它当作写回结果",
    );
    expect(fixture.report.game_drafts[0]!.draft_text).toContain(
      "包含 1 次更新",
    );
    expect(fixture.report.game_drafts[0]!.draft_text).toContain(
      "原生输出标志 Z=1，N=0",
    );
    const link = fixture.report.mechanic_graph.links.find(
      (link) =>
        link.kind === "memory-result-condition" &&
        link.to === `condition:${fixture.rule.edge_ref}`,
    )!;
    expect(link).toEqual({
      from: `effect:${fixture.effect.point.id}`,
      to: `condition:${fixture.rule.edge_ref}`,
      kind: "memory-result-condition",
      at_point_id: fixture.rule.branch.id,
      relation: fixture.root.qualification,
      flag: "z",
      role: null,
      byte_position: null,
      mask: null,
      source_refs: fixture.root.source_refs,
    });
    expect(link).not.toHaveProperty("value");
    const state = fixture.report.game_drafts[0]!.state_summaries.find(
      (state) => state.address === fixture.effect.writes[0]!.address,
    )!;
    expect(state.condition_uses).toEqual([]);
    expect(
      state.related_rules.find(
        (use) =>
          use.rule_summary_index ===
          fixture.report.game_drafts[0]!.rule_summaries.indexOf(summary),
      )!.roles,
    ).toEqual(["write-target", "update-operand"]);
  },
);

it("retains a standalone physical update when no earlier operand flow is available, without inventing a terminal read", async () => {
  const fixture = await sample("snes"),
    report = { ...fixture.report, memory_flows: [] },
    slice = new GameplayCausalIndex(report).slice(fixture.rule, fixture.scope),
    result = statements(fixture, report);
  expect(slice.has_update).toBe(true);
  expect(slice.changes).toEqual([fixture.effect]);
  expect(slice.flows).toEqual([]);
  expect(slice.terminal_flows).toEqual([]);
  expect(slice.stops.map((stop) => stop.reason)).toContain("missing-flow");
  expect(result.coveredReads.get(fixture.rule.edge_ref)?.size).toBe(0);
  expect(result.statements[0]!.text).toContain("读改写结果标志");
  expect(result.statements[0]!.text).toContain("包含 1 次更新");
  expect(result.statements[0]!.text).not.toContain(
    "终端条件所引用的实际读取参与以下判断",
  );
});

it("keeps both word result writes and all original operands on one direct negative flag root", async () => {
  const fixture = await sample(
    "snes",
    [0xa9, 0xff, 0x7f, 0x8d, 0, 9, 0xee, 0, 9, 0x30, 1, 0xdb, 0xdb],
    false,
  );
  expect(fixture.root.result_write_refs).toHaveLength(2);
  expect(fixture.effect.width_bits).toBe(16);
  expect(fixture.effect.operand_reads).toHaveLength(2);
  expect(
    fixture.slice.changes.filter(
      (change) => change.point.id === fixture.effect.point.id,
    ),
  ).toHaveLength(1);
  expect(
    fixture.slice.flows.filter(
      (flow) => flow.read_point_id === fixture.effect.point.id,
    ),
  ).toHaveLength(2);
  expect(fixture.rule.condition.predicate).toMatchObject({
    kind: "bit-test",
    width_bits: 16,
    bit_index: 15,
  });
  expect(fixture.report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "memory-result-condition",
      flag: "n",
      byte_position: null,
      mask: null,
    }),
  );
  expect(statements(fixture).statements[0]!.text).toContain("包含 1 次更新");
});

it("uses shift carry as the original RMW flag and never seeds the NES dummy write", async () => {
  const fixture = await sample(
      "nes",
      [0xa9, 0x80, 0x8d, 0, 9, 0x0e, 0, 9, 0xb0, 1, 2, 2],
    ),
    dummy = fixture.effect.write_facts.find(
      (fact) => fact.phase === "rmw-dummy",
    )!;
  expect(dummy).toBeDefined();
  expect(fixture.root.result_write_refs).not.toContain(dummy.write_ref);
  expect(fixture.rule.condition.predicate).toEqual({
    kind: "shift-carry",
    width_bits: 8,
    operator: "ASL",
    is_set: true,
  });
  const invalid: CartridgeGameplayReport = {
      ...fixture.report,
      conditional_rules: fixture.report.conditional_rules.map((rule) =>
        rule === fixture.rule
          ? {
              ...rule,
              condition: {
                ...rule.condition,
                memory_result: {
                  ...fixture.root,
                  result_write_refs: [dummy.write_ref],
                },
              },
            }
          : rule,
      ),
    },
    rule = invalid.conditional_rules.find(
      (rule) => rule.edge_ref === fixture.rule.edge_ref,
    )!;
  expect(
    new GameplayCausalIndex(invalid).slice(rule, fixture.scope).has_update,
  ).toBe(false);
  expect(statements(fixture).statements[0]!.text).toContain(
    "C 标志不解释为结果字节中的某一位",
  );
});

it("scopes the original effect and every upstream writer separately while preserving native unknown flags", async () => {
  const fixture = await sample("snes"),
    withoutEffect = new Set(fixture.scope);
  withoutEffect.delete(fixture.effect.point.id);
  const cut = fixture.index.slice(fixture.rule, withoutEffect);
  expect(cut.has_update).toBe(false);
  expect(cut.memory_result).toBeNull();
  expect(cut.stops.map((stop) => stop.reason)).toContain("out-of-scope");
  const earlier = fixture.slice.changes.find(
      (change) => change.operation === "store",
    )!,
    withoutEarlier = new Set(fixture.scope);
  withoutEarlier.delete(earlier.point.id);
  const clipped = fixture.index.slice(fixture.rule, withoutEarlier);
  expect(clipped.has_update).toBe(true);
  expect(clipped.changes).toEqual([fixture.effect]);
  expect(clipped.stops.map((stop) => stop.reason)).toContain("out-of-scope");
  const unknown: CartridgeGameplayReport = {
    ...fixture.report,
    state_changes: fixture.report.state_changes.map((change) =>
      change === fixture.effect
        ? {
            ...change,
            flags_after: {
              ...change.flags_after!,
              z: { ...change.flags_after!.z, value: null },
            },
          }
        : change,
    ),
  };
  expect(statements(fixture, unknown).statements[0]!.text).toContain(
    "原生标志记录为 未知",
  );
  expect(fixture.rule.condition.value).toBe(true);
});

it("keeps original input guards and independent RAM cards, point labels and caller candidates separate", async () => {
  const fixture = await sample(
      "snes",
      [
        0xa9, 1, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 2, 9, 0xad, 2,
        9, 0xf0, 11, 0xce, 0, 9, 0xf0, 1, 0xdb, 0xa9, 1, 0x8d, 3, 9, 0xdb,
      ],
    ),
    input = fixture.report.input_candidates[0]!,
    game: GameplayGameInput = {
      id: "selected",
      title: "Caller selection",
      entry_point_ids: [fixture.source.entries[0]!.point_id!],
      objective: null,
      controls: [
        {
          id: "exact",
          access_ref: input.access_ref,
          mask: 128,
          button: "ExactAction",
          description: "Caller exact input",
        },
        {
          id: "whole",
          access_ref: input.access_ref,
          mask: null,
          button: "WholeInput",
          description: "Whole read meaning",
        },
      ],
      variables: [
        {
          id: "update",
          space: "snes-wram",
          address: 0x900,
          at_point_ids: [fixture.effect.point.id],
          label: "OriginalUpdate",
          description: "Only the RMW point",
        },
      ],
      outcomes: [
        {
          id: "candidate",
          edge_ref: fixture.rule.edge_ref,
          kind: "win",
          description: "Caller candidate",
        },
      ],
    },
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(fixture.source, evidence, [game]),
    ),
    draft = report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === fixture.rule.edge_ref &&
        summary.relation === "state-update-chain",
    )!,
    guard = report.conditional_rules.find((rule) =>
      rule.effects.some(
        (effect) => effect.point.id === fixture.effect.point.id,
      ),
    )!;
  expect(chain.inputs_and_guards.map((part) => part.text).join("\n")).toContain(
    "ExactAction",
  );
  expect(
    chain.inputs_and_guards.map((part) => part.text).join("\n"),
  ).not.toContain("WholeInput");
  expect(chain.state_changes.map((part) => part.text).join("\n")).toContain(
    "OriginalUpdate",
  );
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(
    draft.rule_summaries.some(
      (summary) =>
        summary.condition_ref === guard.edge_ref &&
        summary.relation === "memory-flow",
    ),
  ).toBe(true);
  expect(
    draft.verification_tasks.find(
      (task) =>
        task.target.type === "control-meaning" &&
        task.target.annotation_id === "whole",
    )!.rule_summary_indices,
  ).toEqual([]);
  expect(draft.draft_text.split("玩法规则速览")[0]).toContain(
    "Caller candidate",
  );
});

it("cuts a cyclic upstream flow while retaining just the original terminal physical update and refuses new allocation without mutation", async () => {
  const fixture = await sample("snes"),
    operand = fixture.effect.operand_reads![0]!.read_ref,
    cyclic = {
      ...fixture.report,
      memory_flows: fixture.report.memory_flows.map((flow) =>
        flow.read_ref === operand
          ? {
              ...flow,
              write_ref: fixture.root.result_write_refs[0],
              write_point_id: fixture.effect.point.id,
            }
          : flow,
      ),
    },
    before = structuredClone(cyclic),
    sourceBefore = structuredClone(fixture.source),
    slice = new GameplayCausalIndex(cyclic).slice(fixture.rule, fixture.scope),
    result = statements(fixture, cyclic);
  expect(slice.cyclic).toBe(true);
  expect(slice.has_update).toBe(true);
  expect(
    result.summaries[0]!.state_changes.some((part) =>
      part.text.includes("原生标志记录为 1"),
    ),
  ).toBe(true);
  expect(result.statements[0]!.text).toContain("不把循环展示为执行顺序");
  const failure = new Error("memory result consumer capacity");
  for (const phase of [
    "causal-memory-effect-index",
    "graph-memory-result-condition",
    "draft-memory-result-statement",
    "draft-play-guide-effect-flags",
  ])
    expect(() =>
      projectCartridgeGameplay(fixture.source, evidence, undefined, {
        reserve(_bytes, at) {
          if (at === phase) throw failure;
        },
      }),
    ).toThrow(failure);
  expect(cyclic).toEqual(before);
  expect(fixture.source).toEqual(sourceBefore);
});
