import { expect, it } from "vitest";
import type {
  GameplayInputPairLink,
  GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayMechanicGraphSchema } from "./gameplayExplanation.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { controlKey, labelIndex } from "./gameplayDraftLabels.js";
import { gameplayInputPairConditionStatements } from "./gameplayInputPairStatements.js";
import { nesGameplayInputPairFixture } from "./nesGameplayInputPair.fixture.js";
import { gameplayInputPairs } from "./gameplayInputPairs.js";

const evidence = `ev_${"e".repeat(64)}`;
const project = (source: GameplaySource) =>
  projectCartridgeGameplay(source, evidence);
async function queryFor(earlier: 0 | 1 = 0, later: 0 | 1 = 1) {
  const fixture = await nesGameplayInputPairFixture("press", {
      earlier,
      later,
    }),
    report = project(fixture.source),
    index = new GameplayCausalIndex(report),
    rule = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    )!,
    bindings = new Map(
      report.input_candidates.flatMap((input) =>
        input.button_mapping === null
          ? []
          : [
              [
                controlKey(input.access_ref, input.button_mapping.mask),
                input.button_mapping,
              ] as const,
            ],
      ),
    );
  return {
    fixture,
    report,
    query: {
      rule,
      flows: index.conditionFlows(rule),
      links: index.pairLinks,
      accesses: index.accesses,
      labels: labelIndex(undefined, bindings),
      scope: new Set(report.points.map((point) => point.id)),
    },
  };
}

it("rejects nonbinary dependencies, reordered or duplicate input owners and nonphysical output anchors", async () => {
  const { source } = await nesGameplayInputPairFixture(),
    pair = source.input_pair_links![0]!,
    report = project(source),
    accesses = new Map(
      report.memory_accesses.map((access) => [access.source_ref, access]),
    );
  expect(
    gameplayInputPairs(source, accesses, report.input_candidates, {
      effects: report.state_changes,
    }),
  ).toEqual(report.input_pair_links);
  for (const patch of [
    { truth_table: 0 },
    { truth_table: 3 },
    { truth_table: 15 },
    { earlier_source_bit: 8 },
    { target_bit: -1 },
    {
      earlier_input_ref: pair.later_input_ref,
      earlier_input_point_id: pair.later_input_point_id,
    },
    {
      earlier_input_ref: pair.later_input_ref,
      earlier_input_point_id: pair.later_input_point_id,
      later_input_ref: pair.earlier_input_ref,
      later_input_point_id: pair.earlier_input_point_id,
    },
    { source_refs: [pair.earlier_input_ref, pair.write_ref] },
    { write_point_id: pair.later_input_point_id },
  ]) {
    // Deliberately violate a producer's typed contract at the admission boundary.
    const forged = { ...pair, ...patch } as GameplayInputPairLink;
    expect(() => project({ ...source, input_pair_links: [forged] })).toThrow(
      /input-pair link/u,
    );
  }
  expect(() => project({ ...source, input_pair_links: [pair, pair] })).toThrow(
    /input-pair link/u,
  );
  const uncertain = source.state_change_facts!.map((fact) => ({
    ...fact,
    writes: fact.writes.map((write) =>
      write.write_ref === pair.write_ref
        ? { ...write, certainty: "possible" as const }
        : write,
    ),
  }));
  expect(() => project({ ...source, state_change_facts: uncertain })).toThrow(
    /input-pair link/u,
  );
  const effects = report.state_changes.map((effect) => ({
    ...effect,
    write_facts: effect.write_facts.map((fact) =>
      fact.write_ref === pair.write_ref
        ? { ...fact, certainty: "possible" as const }
        : fact,
    ),
  }));
  expect(() =>
    gameplayInputPairs(source, accesses, report.input_candidates, { effects }),
  ).toThrow(/input-pair link/u);
});

it("gives a result bit exactly one identity across pair and single-input contracts", async () => {
  const { source } = await nesGameplayInputPairFixture(),
    pair = source.input_pair_links![0]!,
    report = project(source),
    accesses = new Map(
      report.memory_accesses.map((access) => [access.source_ref, access]),
    );
  if (pair.space !== "nes-ram")
    throw new Error("Expected the NES trace fixture");
  const single = {
    input_ref: pair.earlier_input_ref,
    input_point_id: pair.earlier_input_point_id,
    source_bit: pair.earlier_source_bit,
    target_bit: pair.target_bit,
    write_ref: pair.write_ref,
    write_point_id: pair.write_point_id,
    space: pair.space,
    address: pair.address,
    relation: "conditional-trace-bit-copy" as const,
    source_refs: pair.source_refs,
  };
  expect(() => project({ ...source, input_bit_links: [single] })).toThrow(
    /input-pair link/u,
  );
  const wrongNamespace: GameplaySource = {
    ...source,
    operation: "discover_nes_code",
    input_bindings: [],
    memory_flows: [],
    input_state_links: [],
  };
  expect(() => project(wrongNamespace)).toThrow(/original memory flags/u);
  expect(() =>
    gameplayInputPairs(wrongNamespace, accesses, report.input_candidates, {
      effects: report.state_changes,
    }),
  ).toThrow(/original conditional NES trace/u);
});

it("requires explicit earlier/later operands and dual source/target coordinates in pair graph contracts", async () => {
  const { report } = await queryFor(),
    graph = report.mechanic_graph,
    edge = graph.links.find((link) => link.kind === "input-pair-write")!;
  expect(gameplayMechanicGraphSchema.safeParse(graph).success).toBe(true);
  const missing = { ...edge } as Partial<typeof edge>;
  delete missing.input_pair;
  expect(
    gameplayMechanicGraphSchema.safeParse({ ...graph, links: [missing] })
      .success,
  ).toBe(false);
  for (const input_pair of [
    { operand: "source", truth_table: 2 },
    { operand: "earlier", truth_table: 3 },
  ])
    expect(
      gameplayMechanicGraphSchema.safeParse({
        ...graph,
        links: [{ ...edge, input_pair }],
      }).success,
    ).toBe(false);
  expect(
    gameplayMechanicGraphSchema.safeParse({
      ...graph,
      links: [{ ...edge, kind: "input-bit-write" }],
    }).success,
  ).toBe(false);
});

it("keeps both source reads, the physical writer, later read and selected condition inside their exact scope", async () => {
  const { report, query } = await queryFor(),
    pair = report.input_pair_links[0]!,
    flow = query.flows[0]!;
  expect(gameplayInputPairConditionStatements(query)[0]!.input_refs).toEqual([
    pair.earlier_input_ref,
    pair.later_input_ref,
  ]);
  for (const point of [
    pair.earlier_input_point_id,
    pair.later_input_point_id,
    pair.write_point_id,
    flow.read_point_id,
    query.rule.branch.id,
  ]) {
    const scope = new Set(query.scope);
    scope.delete(point);
    expect(gameplayInputPairConditionStatements({ ...query, scope })).toEqual(
      [],
    );
  }
  expect(
    gameplayInputPairConditionStatements({
      ...query,
      flows: [{ ...flow, read_ref: pair.later_input_ref }],
    }),
  ).toEqual([]);
  expect(
    gameplayInputPairConditionStatements({
      ...query,
      rule: { ...query.rule, admission: "excluded" },
    }),
  ).toEqual([]);
});

it("uses the selected zero-test polarity rather than mistaking a detection formula for a pressed-event observation", async () => {
  for (const values of [
    [0, 1],
    [0, 0],
  ] as const) {
    const { query } = await queryFor(...values),
      statement = gameplayInputPairConditionStatements(query)[0]!.statement;
    expect(statement.text).toContain("本次写入的位 0 为 1 的条件");
    expect(statement.text).toContain("按下变化候选");
    expect(statement.text).toContain(
      `本次已选条件对较早→较晚原位接受的取值对为 ${values[1] === 1 ? "0→1" : "0→0、1→0、1→1"}`,
    );
    expect(statement.text).toContain("不证明两次独立硬件采样");
    const predicate = query.rule.condition.predicate;
    if (
      predicate?.kind !== "zero-test" ||
      predicate.expression !== "masked-value"
    )
      throw new Error("Expected original masked condition");
    const multi = gameplayInputPairConditionStatements({
      ...query,
      rule: {
        ...query.rule,
        condition: {
          ...query.rule.condition,
          predicate: { ...predicate, mask: 3 },
        },
      },
    })[0]!.statement;
    expect(multi.text).toContain("未把多位判断化为单个位的触发规则");
    expect(multi.text).not.toContain("本次已选条件对较早→较晚原位接受");
  }
});
