import { beforeAll, expect, it } from "vitest";
import {
  snesGameplayStatusValueFixture,
  snesGameplayStatusValueProgram,
} from "./snesGameplayStatusValue.fixture.js";
import { gameplayComparisonStateFixture } from "./gameplayComparisonStatePredicate.fixture.js";
import { gameplayComparisonStatePredicate } from "./gameplayComparisonStatePredicate.js";
import { gameplayComparisonStateTransitions } from "./gameplayComparisonStateTransition.js";
import { gameplayComparisonStatePredicateNarrative } from "./gameplayComparisonStatePredicateNarrative.js";
import { gameplayComparisonStateTransitionNarratives } from "./gameplayComparisonStateTransitionNarrative.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import { resolveComparisonMemorySource } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonStateFixture>>;
function selected(sample: Sample) {
  for (const query of sample.queries) {
    const state = gameplayComparisonStatePredicate(query);
    if (state !== null) return { query, state };
  }
  throw new Error("Missing actual status-preserved numeric condition");
}
let extended: Awaited<ReturnType<typeof snesGameplayStatusValueFixture>>,
  initial: Awaited<ReturnType<typeof snesGameplayStatusValueFixture>>,
  opaque: Awaited<ReturnType<typeof snesGameplayStatusValueFixture>>,
  unequal: Sample;
beforeAll(async () => {
  const literal = snesGameplayStatusValueProgram("hidden-high"),
    program = [...literal.program];
  // Literal negative: retain A's native A5 high byte but compare it with $0002.
  program[literal.addresses.compare! - literal.root + 2] = 0;
  [extended, initial, opaque, unequal] = await Promise.all([
    snesGameplayStatusValueFixture("after-extension"),
    snesGameplayStatusValueFixture("initial-extension"),
    snesGameplayStatusValueFixture("opaque-high"),
    gameplayComparisonStateFixture(program, { word: !literal.initial_m }),
  ]);
});

it("connects restored byte identity to the original 8-bit update and 16-bit comparison without changing Pending indices", () => {
  for (const sample of [extended, initial]) {
    const { query, state } = selected(sample),
      owners = sample.guide.owners,
      statements = sample.guide.statements,
      changes = query.owner.state_changes,
      source = structuredClone(sample.source),
      transitions = gameplayComparisonStateTransitions(query);
    expect(sample.clues.comparison_memory_sources).toHaveLength(1);
    expect(state.lhs.kind).toBe("byte-tuple");
    expect(transitions).toContainEqual(
      expect.objectContaining({
        input_width_bits: 16,
        operation_width_bits: 8,
        before_input_value: 1,
        after_input_value: 2,
        before_satisfies: false,
        after_satisfies: true,
      }),
    );
    expect(gameplayComparisonStatePredicateNarrative(query)?.text).toContain(
      "低高字节组合值",
    );
    const rows = gameplayComparisonStateTransitionNarratives(query);
    expect([...rows.values()].flat()[0]!.text).toContain(
      "按保留比较输入排列代入同一条件",
    );
    expect(sample.guide.owners).toBe(owners);
    expect(sample.guide.statements).toBe(statements);
    expect(query.owner.state_changes).toBe(changes);
    expect(sample.source).toEqual(source);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  }
});

it("keeps original read-point caller labels in a real game scope and omits upstream update substitutions from a late game", () => {
  const { state } = selected(extended),
    packet = extended.clues.comparison_memory_sources![0]!,
    read = extended.clues.memory_accesses.find(
      (access) => access.source_ref === packet.read_ref,
    )!,
    seed = extended.report.points.find(
      (point) => point.address === extended.literal.addresses.seed,
    )!,
    full: GameplayGameInput = {
      id: "full",
      title: "Caller status-value scope",
      entry_point_ids: [extended.source.entries[0]!.point_id!],
      controls: [],
      variables: [
        {
          id: "read",
          space: "snes-wram",
          address: read.address!,
          at_point_ids: [read.point_id],
          label: "CallerOriginalReload",
          description: "Read-specific meaning remains a candidate",
        },
        {
          id: "seed",
          space: "snes-wram",
          address: read.address!,
          at_point_ids: [seed.id],
          label: "CallerEarlierSeed",
          description: "A different original point at the same cell",
        },
      ],
      outcomes: [
        {
          id: "candidate",
          edge_ref: state.rule.edge_ref,
          kind: "progression",
          description: "Caller threshold candidate",
        },
      ],
      objective: null,
    },
    late: GameplayGameInput = {
      ...full,
      id: "late",
      title: "Caller late scope",
      entry_point_ids: [state.comparison.point_id],
      variables: [],
    },
    source = structuredClone(extended.source),
    report = projectCartridgeGameplay(extended.source, `ev_${"d".repeat(64)}`, [
      full,
      late,
    ]),
    first = report.game_drafts.find((draft) => draft.game_id === full.id)!,
    last = report.game_drafts.find((draft) => draft.game_id === late.id)!,
    lines = first.draft_text
      .split("\n")
      .filter((line) => line.startsWith("变量条件："));
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.join(" ")).toContain("CallerOriginalReload");
  expect(lines.join(" ")).not.toContain("CallerEarlierSeed");
  expect(first.draft_text).toContain("条件代入：");
  expect(first.meaning_verification).toBe("unverified");
  expect(last.scope_point_ids).not.toContain(packet.effect_point_id);
  expect(last.draft_text).not.toContain("条件代入：");
  expect(last.draft_text).not.toContain("变量条件：");
  expect(last.meaning_verification).toBe("unverified");
  expect(extended.source).toEqual(source);
});

it("retains the native false word equality and Boolean subjects when only the low byte equals two", () => {
  const { query, state } = selected(unequal),
    comparison = state.comparison,
    original = unequal.source.transfers.find(
      (edge) => edge.source_ref === state.rule.edge_ref,
    )!;
  expect(comparison.before.map((fact) => fact.value)).toEqual([2, 0xa5]);
  expect(comparison.flags_after.z.value).toBe(false);
  expect(state.predicate).toMatchObject({ kind: "comparison", operator: "ne" });
  expect(state.rule.condition.value).toBe(false);
  expect(state.rule.condition.subjects).toEqual(original.condition!.subjects);
  expect(gameplayComparisonStateTransitions(query)).toContainEqual(
    expect.objectContaining({
      before_input_value: 0xa501,
      after_input_value: 0xa502,
      before_satisfies: true,
      after_satisfies: true,
    }),
  );
  expect(gameplayComparisonStatePredicateNarrative(query)?.text).toContain(
    "不等于 2",
  );
  expect(unequal.clues.input_bit_links).toEqual(
    unequal.source.input_bit_links ?? [],
  );
  expect(unequal.clues.input_pair_links).toEqual(
    unequal.source.input_pair_links ?? [],
  );
  if (
    !("discovery" in unequal.raw) ||
    unequal.raw.discovery.status !== "derived"
  )
    throw new Error("Missing actual native status discovery");
  const graph = unequal.raw.discovery,
    point = unequal.report.points.find(
      (candidate) => candidate.id === comparison.point_id,
    )!,
    current = graph.states.find(
      (candidate) => candidate.address === point.address,
    );
  if (current?.status !== "decoded")
    throw new Error("Missing original CMP state");
  expect(
    resolveComparisonMemorySource(
      unequal.raw,
      comparison.flags_after.z.source_ref,
    ),
  ).toBe(false);
  const trace = new SnesGameplayInputTrace(graph);
  expect(
    trace.register({
      state: current,
      field: "a_low",
      role: "lhs",
      byte_position: 0,
      mask: 255,
      after: false,
    }),
  ).toEqual([]);
  expect(JSON.stringify(unequal.raw)).toBe(unequal.rawSnapshot);
});

it("cuts a missing original status point and does not turn a known opaque high scalar into a complete variable condition", () => {
  const { query } = selected(extended),
    wide = extended.report.points.find(
      (point) => point.address === extended.literal.addresses.wide,
    )!,
    scope = new Set(query.scope);
  scope.delete(wide.id);
  const local = {
    ...query,
    scope,
    index: indexGameplayPlayGuideFacts({ ...extended.guide, scope }),
  };
  expect(gameplayComparisonStatePredicateNarrative(local)).toBeNull();
  expect(gameplayComparisonStateTransitionNarratives(local).size).toBe(0);
  expect(
    opaque.clues.value_provenance!.comparisons![0]!.before.map(
      (fact) => fact.value,
    ),
  ).toEqual([2, 0x1f]);
  for (const candidate of opaque.queries) {
    expect(gameplayComparisonStatePredicateNarrative(candidate)).toBeNull();
    expect(gameplayComparisonStateTransitionNarratives(candidate).size).toBe(0);
  }
});
