import { expect, it } from "vitest";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import {
  gameplayValueOperationFlag,
  type GameplayValueFlagOperation,
} from "./gameplayValueProvenance.js";
import { gameplayValueProvenanceNarratives } from "./gameplayValueProvenanceNarrative.js";

const evidence = `ev_${"a".repeat(64)}`;
async function sample(
  platform: "nes" | "snes",
  program: readonly number[],
  operator: GameplayValueFlagOperation["operator"],
  m = true,
) {
  const { source } =
      platform === "nes"
        ? await nesStateChangeFixture(program, "trace")
        : await snesStateChangeFixture(program, { m }),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, evidence),
    ),
    operation = report.value_provenance!.nodes.find(
      (node): node is GameplayValueFlagOperation =>
        (node.kind === "logical" || node.kind === "unary") &&
        node.operator === operator,
    );
  if (operation === undefined) throw new Error(`Missing original ${operator}`);
  const root = report.value_provenance!.conditions!.find(
    (root) => "operation_id" in root && root.operation_id === operation.id,
  )!;
  expect(root).toBeDefined();
  const rule = report.conditional_rules.find(
      (rule) =>
        rule.branch.id === root.point_id &&
        rule.condition.flag === root.flag &&
        rule.admission === "followed",
    )!,
    scope = new Set(report.points.map((point) => point.id)),
    index = new GameplayCausalIndex(report),
    slice = index.slice(rule, scope),
    summary = report.game_drafts[0]!.rule_summaries.find(
      (summary) =>
        summary.condition_ref === rule.edge_ref &&
        summary.relation === "state-update-chain",
    )!;
  return {
    source,
    report,
    operation,
    root,
    rule,
    scope,
    index,
    slice,
    summary,
  };
}

it.each(["nes", "snes"] as const)(
  "retains a constant logical direct flag computation for %s without inventing RAM updates",
  async (platform) => {
    const fixture = await sample(
      platform,
      [0xa9, 2, 0x29, 1, 0xf0, 1, 0, 0],
      "AND",
    );
    expect(fixture.slice.has_update).toBe(false);
    expect(fixture.slice.value_conditions).toEqual([]);
    expect(fixture.slice.value_nodes).toEqual([]);
    expect(fixture.report.value_provenance!.conditions).toContainEqual(
      fixture.root,
    );
    expect(fixture.report.value_provenance!.nodes).toContainEqual(
      fixture.operation,
    );
    expect(fixture.slice.changes).toEqual([]);
    expect(fixture.slice.flows).toEqual([]);
    expect(fixture.slice.value_stores).toEqual([]);
    expect(fixture.report.value_provenance!.stores).toEqual([]);
    expect(fixture.summary).toBeUndefined();
    expect(fixture.operation.flags_after!.z.value).toBe(true);
    expect(fixture.report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "value-condition",
        from: `value:${fixture.operation.id}`,
        to: `condition:${fixture.rule.edge_ref}`,
        flag: "z",
      }),
    );
  },
);

it.each(["nes", "snes"] as const)(
  "keeps %s shift carry distinct from result bits and follows its actual RAM source writer",
  async (platform) => {
    const fixture = await sample(
      platform,
      [0xa9, 0x7f, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x0a, 0xb0, 1, 0, 0],
      "ASL",
    );
    expect(fixture.operation).toMatchObject({
      before: [{ value: 0x80 }],
      result: [{ value: 0 }],
      flags_after: { c: { value: true } },
    });
    expect(fixture.rule.condition.predicate).toEqual({
      kind: "shift-carry",
      operator: "ASL",
      width_bits: 8,
      is_set: true,
    });
    expect(fixture.slice.has_update).toBe(true);
    expect(fixture.slice.value_stores).toEqual([]);
    expect(
      fixture.slice.flows.some(
        (flow) => flow.address === 0x100 || flow.address === 0x900,
      ),
    ).toBe(true);
    expect(
      fixture.slice.changes.some((change) => change.operation === "increment"),
    ).toBe(true);
    expect(
      fixture.summary.state_changes.map((part) => part.text).join("\n"),
    ).toContain("也不把该标志解释为结果字节中的某一位");
  },
);

it("retains both source bytes and historical operation width on a direct word shift", async () => {
  const fixture = await sample(
    "snes",
    [0xa9, 1, 0x80, 0x0a, 0xb0, 1, 0xdb, 0xdb],
    "ASL",
    false,
  );
  expect(fixture.operation.width_bits).toBe(16);
  expect(fixture.rule.condition.predicate).toMatchObject({
    kind: "shift-carry",
    width_bits: 16,
  });
  expect(
    fixture.slice.value_nodes.filter(
      (node) => node.id === fixture.operation.id,
    ),
  ).toHaveLength(1);
  if (fixture.operation.kind !== "unary") throw new Error("Expected unary");
  for (const source of fixture.operation.sources)
    expect(
      fixture.slice.value_nodes.some((node) => node.id === source.node_id),
    ).toBe(true);
  const scope = new Set(fixture.scope);
  scope.delete(fixture.operation.point_id);
  const clipped = fixture.index.slice(fixture.rule, scope);
  expect(clipped.has_update).toBe(false);
  expect(clipped.value_conditions).toEqual([]);
  expect(clipped.stops.some((stop) => stop.reason === "out-of-scope")).toBe(
    true,
  );
});

it("retains direct index updates and native unknowns independently of a chosen condition", async () => {
  const fixture = await sample(
    "snes",
    [0xa2, 0xff, 0xe8, 0xf0, 1, 0xdb, 0xdb],
    "INX",
  );
  expect(fixture.slice.has_update).toBe(true);
  expect(fixture.operation).toMatchObject({
    register: "x",
    width_bits: 8,
    result: [{ value: 0 }],
  });
  const operation = fixture.operation;
  if (operation.kind !== "unary") throw new Error("Expected unary");
  const unknown = {
      ...operation,
      flags_after: {
        z: { ...operation.flags_after!.z, value: null },
        n: operation.flags_after!.n,
      },
    },
    clues = {
      ...fixture.report,
      value_provenance: {
        ...fixture.report.value_provenance!,
        nodes: fixture.report.value_provenance!.nodes.map((node) =>
          node.id === operation.id ? unknown : node,
        ),
      },
    },
    slice = new GameplayCausalIndex(clues).slice(fixture.rule, fixture.scope);
  expect(gameplayValueOperationFlag(unknown, "z")!.value).toBeNull();
  expect(slice.value_conditions).toEqual([fixture.root]);
  expect(
    gameplayValueProvenanceNarratives({
      nodes: slice.value_nodes,
      stores: [],
      inputs: [],
      accesses: new Map(),
      conditions: slice.value_conditions,
      labels: labelIndex(undefined, new Map()),
    })
      .values.map((part) => part.text)
      .join("\n"),
  ).toContain("原生标志记录为 未知");
});

it("keeps the independent RAM card for a logical-only condition and leaves stored logical comparisons unchanged", async () => {
  const direct = await sample(
      "snes",
      [0xad, 0, 8, 0x8d, 0, 9, 0xad, 0, 9, 0x29, 1, 0xf0, 1, 0xdb, 0xdb],
      "AND",
    ),
    summaries = direct.report.game_drafts[0]!.rule_summaries.filter(
      (summary) => summary.condition_ref === direct.rule.edge_ref,
    ),
    statements = gameplayUpdateChainStatements({
      index: direct.index,
      rules: [direct.rule],
      scope: direct.scope,
      labels: labelIndex(undefined, new Map()),
      game: undefined,
      outcome_supports: new Map(),
      inputWrites: new Map(),
    });
  expect(direct.slice.has_update).toBe(false);
  expect(direct.slice.terminal_flows).toEqual([]);
  expect(summaries.some((summary) => summary.relation === "memory-flow")).toBe(
    true,
  );
  expect(statements.coveredReads.has(direct.rule.edge_ref)).toBe(false);
  const { source } = await snesStateChangeFixture([
      0xa9, 2, 0x29, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 0, 0xf0, 1, 0xdb, 0xdb,
    ]),
    stored = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, evidence),
    ),
    rule = stored.conditional_rules.find(
      (rule) => rule.admission === "followed",
    )!,
    scope = new Set(stored.points.map((point) => point.id));
  expect(new GameplayCausalIndex(stored).slice(rule, scope).has_update).toBe(
    false,
  );
  expect(
    stored.game_drafts[0]!.rule_summaries.filter(
      (summary) => summary.condition_ref === rule.edge_ref,
    ).map((summary) => summary.relation),
  ).toContain("memory-flow");
});

it("retains a logical direct flag root through the actual upstream RAM update without making the mask an update", async () => {
  const fixture = await sample(
    "snes",
    [0xa9, 2, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0x29, 1, 0xd0, 1, 0xdb, 0xdb],
    "AND",
  );
  expect(fixture.slice.has_update).toBe(true);
  expect(fixture.slice.value_conditions).toEqual([fixture.root]);
  expect(fixture.slice.value_nodes).toContainEqual(fixture.operation);
  expect(fixture.slice.flows.some((flow) => flow.address === 0x900)).toBe(true);
  expect(
    fixture.slice.changes.filter((change) => change.operation === "increment"),
  ).toHaveLength(1);
  expect(
    fixture.summary.state_changes.map((part) => part.text).join("\n"),
  ).toContain("本分支直接测试原 AND 运算产生的 Z 标志");
  expect(fixture.report.game_drafts[0]!.draft_text).toContain("包含 1 次更新");
});
