import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { gameplayInputResultConditionNarratives } from "./gameplayInputResultStatements.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import {
  gameplayEffectId,
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
} from "./gameplayMechanicGraph.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { snesGameplayInputResultFixture } from "./snesGameplayInputResult.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

const evidence = `ev_${"a".repeat(64)}`;
const project = (
  source: Parameters<typeof projectCartridgeGameplay>[0],
  games?: readonly GameplayGameInput[],
) =>
  cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
type Rule = CartridgeGameplayReport["conditional_rules"][number];
function conditionStatements(
  report: CartridgeGameplayReport,
  rule: Rule,
  scope = new Set(report.points.map((point) => point.id)),
  game?: GameplayGameInput,
) {
  return gameplayInputResultConditionNarratives({
    rule,
    flows: report.memory_flows,
    links: new GameplayCausalIndex(report).resultLinks,
    accesses: new Map(
      report.memory_accesses.map((access) => [access.source_ref, access]),
    ),
    labels: labelIndex(game, new Map()),
    scope,
  }).map((input) => input.statement);
}

it("connects conditional copy and inverted bits to their actual result writes and the exact later condition read", async () => {
  for (const kind of ["tsb-byte", "trb-byte"] as const) {
    const fixture = await snesGameplayInputResultFixture(kind),
      report = project(fixture.source),
      link = report.input_result_links[0]!,
      rule = report.conditional_rules.find(
        (candidate) => candidate.admission === "followed",
      )!,
      flow = report.memory_flows.find(
        (candidate) => candidate.write_ref === link.write_ref,
      )!,
      composed = conditionStatements(report, rule);
    expect(report.input_result_links).toHaveLength(1);
    expect(report.mechanic_graph.links).toContainEqual({
      from: gameplayInputId(link.input_ref),
      to: gameplayMemoryWriteId(link.write_ref),
      kind: "input-result-write",
      at_point_id: link.write_point_id,
      relation: kind === "tsb-byte" ? "local-bit-copy" : "local-bit-inversion",
      role: "bit-operand",
      byte_position: 0,
      mask: 128,
      source_refs: link.source_refs,
    });
    expect(report.input_state_links).toEqual([]);
    expect(composed).toHaveLength(1);
    expect(composed[0]!.text).toContain(
      kind === "tsb-byte" ? "同编号位相同" : "同编号位逐位取反",
    );
    expect(composed[0]!.text).toContain("未证明整个判断");
    expect(composed[0]!.source_refs).toEqual(
      expect.arrayContaining([
        link.input_ref,
        link.operand_read_ref,
        link.write_ref,
        flow.read_ref,
        rule.edge_ref,
      ]),
    );
    expect(composed[0]!.mechanic_node_ids).toEqual(
      expect.arrayContaining([
        gameplayInputId(link.input_ref),
        gameplayEffectId(link.write_point_id),
        gameplayMemoryReadId(link.operand_read_ref),
        gameplayMemoryWriteId(link.write_ref),
        gameplayMemoryReadId(flow.read_ref),
        gameplayRuleId(rule.edge_ref),
      ]),
    );
    expect(report.game_drafts[0]!.draft_text).toContain(composed[0]!.text);
    expect(report.game_drafts[0]!.unresolved_questions.join(" ")).toContain(
      "已保留部分结果位方程",
    );
  }
});

it("keeps saturated and unknown operand bits as consumption evidence without fabricating result-bit equations", async () => {
  for (const kind of ["tsb-constant", "trb-constant", "unknown-old"] as const) {
    const fixture = await snesGameplayInputResultFixture(kind),
      report = project(fixture.source);
    expect(
      report.state_changes.some((effect) => effect.register_inputs.length > 0),
    ).toBe(true);
    expect(report.input_result_links).toEqual([]);
    expect(
      report.mechanic_graph.links.some(
        (link) => link.kind === "input-result-write",
      ),
    ).toBe(false);
    expect(
      report.game_drafts[0]!.statements.some((statement) =>
        statement.text.startsWith("寄存器操作数来源"),
      ),
    ).toBe(true);
    expect(
      report.game_drafts[0]!.statements.some((statement) =>
        statement.text.startsWith("输入结果位关系"),
      ),
    ).toBe(false);
  }
});

it("narrows only the exact actual-read mask and uses caller labels at that narrowed mask", async () => {
  for (const mask of [0x40, 0x08]) {
    const fixture = await snesStateChangeFixture([
        0x9c,
        0,
        9,
        0xad,
        0x18,
        0x42,
        0x29,
        0xf0,
        0x0c,
        0,
        9,
        0xad,
        0,
        9,
        0x29,
        mask,
        0xc9,
        mask,
        0xd0,
        1,
        0xdb,
        0xdb,
      ]),
      report = project(fixture.source),
      input = report.input_candidates[0]!,
      rule = report.conditional_rules.find(
        (candidate) => candidate.admission === "followed",
      )!,
      game: GameplayGameInput = {
        id: "caller",
        title: "Caller meaning",
        entry_point_ids: [fixture.source.entries[0]!.point_id!],
        variables: [],
        outcomes: [],
        objective: null,
        controls: [0x40, 0x80].map((selected) => ({
          id: `control-${selected}`,
          access_ref: input.access_ref,
          mask: selected,
          button: selected === 0x40 ? "候选动作" : "另一个候选动作",
          description: "Unverified caller action",
        })),
      },
      narrowed = conditionStatements(report, rule, undefined, game);
    expect(report.input_result_links[0]!.mask).toBe(0xf0);
    if (mask === 0x08) expect(narrowed).toEqual([]);
    else {
      expect(narrowed).toHaveLength(1);
      expect(narrowed[0]!.text).toContain("掩码 $40");
      expect(narrowed[0]!.annotation_ids).toEqual(["control-64"]);
      expect(narrowed[0]!.verification).toBe("unverified-meaning");
      expect(narrowed[0]!.source_refs).toContain(rule.edge_ref);
    }
  }
});

it("retains an earlier equation as an event while refusing to connect a later same-value overwrite to it", async () => {
  const fixture = await snesStateChangeFixture([
      0x9c, 0, 9, 0xad, 0x18, 0x42, 0x29, 0x80, 0x0c, 0, 9, 0xa9, 0x80, 0x8d, 0,
      9, 0xad, 0, 9, 0xc9, 0x80, 0xd0, 1, 0xdb, 0xdb,
    ]),
    report = project(fixture.source),
    rule = report.conditional_rules.find(
      (candidate) => candidate.admission === "followed",
    )!;
  expect(report.input_result_links).toHaveLength(1);
  expect(conditionStatements(report, rule)).toEqual([]);
  expect(
    report.game_drafts[0]!.statements.filter((statement) =>
      statement.text.startsWith("输入结果位关系"),
    ),
  ).toHaveLength(1);
});

it("preserves physical port operand/result cells and operation-byte coordinates without leaking proofs across game scopes", async () => {
  const fixture = await snesGameplayInputResultFixture("port"),
    report = project(fixture.source),
    link = report.input_result_links[0]!,
    statement = report.game_drafts[0]!.statements.find((item) =>
      item.text.startsWith("输入结果位关系"),
    )!,
    late = project(fixture.source, [
      {
        id: "late",
        title: "Later only",
        entry_point_ids: [link.write_point_id],
        controls: [],
        variables: [],
        outcomes: [],
        objective: null,
      },
    ]);
  expect(statement.text).toContain("WRAM[$901]");
  expect(statement.text).toContain("实际读取的 WRAM[$900]");
  expect(late.input_result_links).toEqual(report.input_result_links);
  expect(late.game_drafts[0]!.scope_point_ids).not.toContain(
    link.input_point_id,
  );
  expect(late.game_drafts[0]!.draft_text).not.toContain("输入结果位关系");
  const word = await snesGameplayInputResultFixture("tsb-word-xba"),
    wordReport = project(word.source);
  expect(
    wordReport.input_result_links.map((item) => [
      item.byte_position,
      item.mask,
    ]),
  ).toEqual([
    [1, 0xf0],
    [0, 0x80],
  ]);
  for (const item of wordReport.input_result_links)
    expect(wordReport.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "input-result-write",
        from: gameplayInputId(item.input_ref),
        to: gameplayMemoryWriteId(item.write_ref),
        byte_position: item.byte_position,
        mask: item.mask,
      }),
    );
});

it("keeps local equations distinct from an unexpanded cyclic update sequence", async () => {
  const fixture = await snesGameplayInputResultFixture("tsb-byte"),
    report = project(fixture.source),
    link = report.input_result_links[0]!,
    original = report.memory_flows.find(
      (flow) => flow.read_ref === link.operand_read_ref,
    )!,
    model = {
      ...report,
      memory_flows: report.memory_flows.map((flow) =>
        flow === original
          ? {
              ...flow,
              write_ref: link.write_ref,
              write_point_id: link.write_point_id,
            }
          : flow,
      ),
    },
    scope = new Set(report.points.map((point) => point.id)),
    rule = report.conditional_rules.find(
      (candidate) => candidate.admission === "followed",
    )!,
    index = new GameplayCausalIndex(model),
    slice = index.slice(rule, scope),
    composed = gameplayUpdateChainStatements({
      index,
      rules: [rule],
      labels: labelIndex(undefined, new Map()),
      scope,
      game: undefined,
      outcome_supports: new Map(),
      inputWrites: new Map(),
    });
  expect(slice.cyclic).toBe(true);
  expect(report.input_result_links).toHaveLength(1);
  expect(composed.statements[0]!.text).not.toContain("输入结果位关系");
  expect(composed.statements[0]!.text).toContain("不把循环展示为执行顺序");
});
