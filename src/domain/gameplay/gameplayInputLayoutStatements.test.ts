import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  gameplayInputLayoutHypothesisSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import {
  snesGameplayFixture,
  type SnesGameplayFixtureKind,
} from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import {
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
} from "./gameplayMechanicGraph.js";

const evidence = `ev_${"a".repeat(64)}`;
const hypotheses = (
  report: ReturnType<typeof projectCartridgeGameplay>,
  index = 0,
) =>
  report.game_drafts[index]!.statements.filter(
    (statement) => statement.basis === "hardware-layout-hypothesis",
  );
async function fixture(kind: SnesGameplayFixtureKind = "flow-button") {
  const { report: raw } = await snesGameplayFixture(kind),
    source = adaptSnesGameplaySource(raw);
  const project = (
    input: GameplaySource = source,
    games?: readonly GameplayGameInput[],
  ) =>
    cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(input, evidence, games),
    );
  return { raw, source, project, report: project() };
}

it("keeps raw unknowns and trusted mappings unchanged while aggregating every exact use of one candidate bit", async () => {
  const { source, project, report } = await fixture(),
    baseline = project({ ...source, input_layout_hypotheses: [] }),
    input = report.input_candidates[0]!,
    link = report.input_state_links[0]!,
    flow = report.memory_flows[0]!,
    statements = hypotheses(report);
  expect(input.button_mapping).toBeNull();
  expect(input.layout_hypotheses).toHaveLength(1);
  expect(report.memory_accesses).toEqual(baseline.memory_accesses);
  expect(
    report.memory_accesses.find(
      (access) => access.source_ref === input.access_ref,
    ),
  ).toMatchObject({ value: null, bits: null });
  expect(
    report.game_drafts[0]!.statements.filter(
      (statement) => statement.basis !== "hardware-layout-hypothesis",
    ),
  ).toEqual(baseline.game_drafts[0]!.statements);
  expect(statements).toHaveLength(1);
  const statement = statements[0]!;
  expect(statement).toMatchObject({
    verification: "unverified-meaning",
    annotation_ids: [],
  });
  expect(statement.text).toContain("A（$80）");
  expect(statement.text).toContain("自动读取通道 1 低字节");
  expect(statement.text).toContain("未验证");
  expect(statement.text).not.toContain(input.access_ref);
  expect(statement.source_refs).toEqual(
    expect.arrayContaining([
      input.access_ref,
      link.write_ref,
      flow.read_ref,
      ...report.conditional_rules.map((rule) => rule.edge_ref),
    ]),
  );
  expect(statement.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      gameplayInputId(input.access_ref),
      gameplayMemoryWriteId(link.write_ref),
      gameplayMemoryReadId(flow.read_ref),
      ...report.conditional_rules.map((rule) => gameplayRuleId(rule.edge_ref)),
    ]),
  );
  expect(report.game_drafts[0]!.interpretation_origin).toBe(
    "hardware-layout-hypothesis",
  );
});

it("does not name reserved bits or introduce a hypothesis into an otherwise machine-only draft", async () => {
  const { report } = await fixture("flow-input");
  expect(report.input_candidates[0]!.layout_hypotheses).toHaveLength(1);
  expect(report.input_state_links[0]!.mask).toBe(1);
  expect(hypotheses(report)).toEqual([]);
  expect(report.game_drafts[0]!.interpretation_origin).toBe("none");
  expect(
    report.game_drafts[0]!.statements.every(
      (statement) => statement.basis === "static-derivation",
    ),
  ).toBe(true);
});

it("lists whole-byte and combined-mask candidates without turning the list into a chord or a pressed-button observation", async () => {
  const whole = await fixture("input-state-copy"),
    statement = hypotheses(whole.report)[0]!;
  expect(statement.text).toContain("整字节");
  for (const name of ["A（$80）", "X（$40）", "L（$20）", "R（$10）"])
    expect(statement.text).toContain(name);
  expect(statement.text).toContain("$F 未映射");
  expect(statement.text).toContain("不表示这些键同时被按下或任何键已按下");
  const combined = await fixture("input-state-mask-xba"),
    meanings = hypotheses(combined.report);
  expect(meanings).toHaveLength(2);
  const high = meanings.find((item) => item.text.includes("掩码 $F）"))!;
  expect(high.text).toContain("自动读取通道 1 高字节");
  for (const name of ["Up（$8）", "Down（$4）", "Left（$2）", "Right（$1）"])
    expect(high.text).toContain(name);
  expect(high.text).not.toContain("A（$80）");
});

it("keeps caller labels and generated layout meanings separate and contained in each actual game scope", async () => {
  const { source, project, report } = await fixture(),
    input = report.input_candidates[0]!;
  const entry = source.entries[0]!.point_id!,
    end = source.nodes.at(-1)!.point.id;
  const game = (id: string, point: string): GameplayGameInput => ({
    id,
    title: id,
    entry_point_ids: [point],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  });
  const first = game("first", entry);
  first.controls.push(
    {
      id: "jump",
      access_ref: input.access_ref,
      mask: 128,
      button: "跳跃",
      description: "调用者的动作解释",
    },
    {
      id: "run",
      access_ref: input.access_ref,
      mask: 64,
      button: "奔跑",
      description: "另一掩码解释",
    },
  );
  const scoped = project(source, [first, game("second", end)]),
    meaning = hypotheses(scoped)[0]!;
  expect(scoped.game_drafts[0]!.interpretation_origin).toBe(
    "caller-and-hardware-layout-hypothesis",
  );
  expect(meaning.text).not.toContain("跳跃");
  expect(meaning.text).not.toContain("奔跑");
  expect(meaning.annotation_ids).toEqual([]);
  expect(
    scoped.game_drafts[0]!.statements.filter(
      (statement) => statement.basis === "caller-interpretation",
    ).flatMap((statement) => statement.annotation_ids),
  ).toEqual(expect.arrayContaining(["jump", "run"]));
  expect(hypotheses(scoped, 1)).toEqual([]);
  expect(scoped.game_drafts[1]!.interpretation_origin).toBe("caller");
});

it("admits schema-reordered descriptor objects but rejects conflicting metadata, duplicate reads and misplaced source authority", async () => {
  const { source, project } = await fixture(),
    layout = source.input_layout_hypotheses![0]!;
  const normalized = gameplayInputLayoutHypothesisSchema.parse(layout);
  expect(() =>
    project({ ...source, input_layout_hypotheses: [normalized] }),
  ).not.toThrow();
  for (const invalid of [
    { ...layout, channel: 2 as const },
    { ...layout, data_line: 1 as const },
    { ...layout, buttons: [{ button: "A" as const, mask: 1 as const }] },
    { ...layout, source_refs: ["/discovery/roots"] },
  ])
    expect(() =>
      project({ ...source, input_layout_hypotheses: [invalid] }),
    ).toThrow("Inconsistent gameplay input layout");
  expect(() =>
    project({ ...source, input_layout_hypotheses: [layout, layout] }),
  ).toThrow("Inconsistent gameplay input layout");
  expect(() => project({ ...source, operation: "trace_nes_code" })).toThrow(
    "Inconsistent gameplay input layout",
  );
  expect(() =>
    project({
      ...source,
      nodes: source.nodes.map((node) => ({ ...node, input_candidates: [] })),
    }),
  ).toThrow("Missing gameplay bound input");
  expect(
    gameplayInputLayoutHypothesisSchema.safeParse({
      ...layout,
      device_confirmed: true,
    }).success,
  ).toBe(false);
  expect(
    gameplayInputLayoutHypothesisSchema.safeParse({
      ...layout,
      buttons: [{ button: "A", mask: 3 }],
    }).success,
  ).toBe(false);
});
