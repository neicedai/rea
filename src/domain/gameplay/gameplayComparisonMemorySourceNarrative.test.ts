import { beforeAll, expect, it } from "vitest";
import { gameplayCandidateActionFixture } from "./gameplayCandidateAction.fixture.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import {
  gameplayCallerEvidenceIndex,
  gameplayCallerStatements,
} from "./gameplayCallerStatements.js";
import { gameplayInputWriteStatements } from "./gameplayInputStatements.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayComparisonMemorySourceNarratives } from "./gameplayComparisonMemorySourceNarrative.js";
import { gameplayMemoryFlowQualificationText } from "./gameplayMemoryFlow.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import type {
  GameplayPlayGuideOwnerQuery,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

/** Native source and the same production Pending owner used by the guide; no reconstructed summary. */
async function context(kind: "main" | "pointer") {
  const sample = await gameplayCandidateActionFixture(kind),
    clues = projectCartridgeGameplayClues(sample.source),
    scope = new Set(sample.source.nodes.map((node) => node.point.id)),
    labels = labelIndex(sample.game, new Map()),
    caller = gameplayCallerStatements(
      sample.game,
      gameplayCallerEvidenceIndex(clues),
    ),
    updates = gameplayUpdateChainStatements({
      index: new GameplayCausalIndex(clues),
      rules: clues.conditional_rules.filter(
        (rule) => rule.admission === "followed",
      ),
      labels,
      scope,
      game: sample.game,
      outcome_supports: caller.outcome_supports,
      inputWrites: gameplayInputWriteStatements(
        clues.input_state_links,
        labels,
        scope,
      ),
    });
  const rule = clues.conditional_rules.find(
    (item) =>
      item.branch.address === sample.addresses.threshold &&
      item.admission === "followed",
  )!;
  const owner = updates.summaries.find(
    (item) => item.condition_ref === rule.edge_ref,
  )!;
  if (owner === undefined)
    throw new Error("Missing actual native update owner");
  const effect = clues.state_changes.find(
    (item) =>
      item.point.address ===
      sample.addresses[kind === "main" ? "increment" : "update"],
  )!;
  const guide: GameplayPlayGuideQuery = {
    clues,
    owners: updates.summaries,
    statements: [...updates.statements, ...caller.statements],
    game: sample.game,
    labels,
    scope,
  };
  const query: GameplayPlayGuideOwnerQuery = {
    owner,
    scope,
    labels,
    index: indexGameplayPlayGuideFacts(guide),
  };
  return { sample, clues, rule, owner, effect, guide, query };
}
let main: Awaited<ReturnType<typeof context>>,
  pointer: Awaited<ReturnType<typeof context>>;
beforeAll(async () => {
  [main, pointer] = await Promise.all([context("main"), context("pointer")]);
});

it("uses the exact original comparison byte certificate and leaves the earlier same-cell seed unassociated", () => {
  const { effect, query, clues, sample } = main,
    snapshot = structuredClone(clues),
    packets = clues.comparison_memory_sources!.filter(
      (packet) => packet.effect_point_id === effect.point.id,
    ),
    result = gameplayComparisonMemorySourceNarratives(effect, query)!;
  expect(packets.length).toBeGreaterThan(0);
  expect(result).toHaveLength(packets.length);
  for (const packet of packets) {
    const row = result.find((item) => item.source_refs === packet.source_refs)!;
    expect(row).toBeDefined();
    expect(row.text).toContain(`写入字节 ${packet.write_byte_position}`);
    expect(row.text).toContain(
      `${packet.role === "lhs" ? "左侧" : "右侧"}输入字节 ${packet.operand_byte_position}`,
    );
    expect(row.text).toContain(packet.read_point_id);
    expect(row.text).toContain(
      gameplayMemoryFlowQualificationText(packet.memory_qualification),
    );
    expect(row.text).toContain("局部发现的数值来源");
    expect(row.text).toContain("结构性消费");
    expect(row.text).not.toContain("$02");
  }
  const seed = clues.state_changes.find(
    (item) => item.point.address === sample.addresses.seed,
  )!;
  expect(seed.writes[0]!.address).toBe(effect.writes[0]!.address);
  expect(gameplayComparisonMemorySourceNarratives(seed, query)).toEqual([]);
  expect(clues).toEqual(snapshot);
});

it("requires the same branch and flag binding and adds no comparison row to a real register-result view", () => {
  const { query, rule, effect } = main,
    roots = new Map(query.index.value_conditions),
    flags = new Map(roots.get(rule.branch.id));
  flags.delete(rule.condition.flag);
  roots.set(rule.branch.id, flags);
  expect(
    gameplayComparisonMemorySourceNarratives(effect, {
      ...query,
      index: { ...query.index, value_conditions: roots },
    }),
  ).toBeNull();
  const moved = new Map(query.index.value_conditions);
  moved.delete(rule.branch.id);
  expect(
    gameplayComparisonMemorySourceNarratives(effect, {
      ...query,
      index: { ...query.index, value_conditions: moved },
    }),
  ).toBeNull();
  const actual = pointer.query.index
    .value_conditions!.get(pointer.rule.branch.id)!
    .get(pointer.rule.condition.flag)!;
  expect(actual).toHaveProperty("register_result_id");
  expect(
    gameplayComparisonMemorySourceNarratives(pointer.effect, pointer.query),
  ).toBeNull();
  const unrelated = main.clues.state_changes.find(
    (item) =>
      !query.owner.state_changes.some((part) =>
        part.mechanic_node_ids.includes(gameplayEffectId(item.point.id)),
      ),
  )!;
  expect(unrelated).toBeDefined();
  expect(gameplayComparisonMemorySourceNarratives(unrelated, query)).toBeNull();
});

it("stops at partial source scopes and absent packets without guessing address-only from missing data", () => {
  const { effect, clues, query, guide } = main,
    packet = clues.comparison_memory_sources!.find(
      (item) => item.effect_point_id === effect.point.id,
    )!;
  const points = new Set([
    packet.read_point_id,
    packet.effect_point_id,
    main.rule.branch.id,
  ]);
  for (const source of packet.value_path)
    points.add(
      query.index.values.get(gameplayValueId(source.node_id))!.point_id,
    );
  const comparison = clues.value_provenance!.comparisons!.find(
    (item) => item.id === packet.comparison_id,
  )!;
  points.add(comparison.point_id);
  for (const point of points) {
    const scope = new Set(query.scope);
    scope.delete(point);
    const scoped = {
      ...query,
      scope,
      index: indexGameplayPlayGuideFacts({ ...guide, scope }),
    };
    expect(
      gameplayComparisonMemorySourceNarratives(effect, scoped) ?? [],
      point,
    ).toEqual([]);
  }
  const missing = {
    ...query,
    index: { ...query.index, comparison_memory_sources: new Map() },
  };
  expect(gameplayComparisonMemorySourceNarratives(effect, missing)).toEqual([]);
  const owned = query.owner.state_changes;
  expect(
    gameplayComparisonMemorySourceNarratives(effect, query)!.length,
  ).toBeGreaterThan(0);
  expect(query.owner.state_changes).toBe(owned);
});

it("preserves point-specific labels and original proof references and admits new index/text allocation before growth", () => {
  const { sample, clues, query, guide, effect, rule } = main,
    packet = clues.comparison_memory_sources!.find(
      (item) => item.effect_point_id === effect.point.id,
    )!,
    read = query.index.accesses.get(packet.read_ref)!;
  if (sample.game === undefined || read.address === null)
    throw new Error("Missing actual RAM label target");
  const game = {
      ...sample.game,
      variables: [
        ...sample.game.variables,
        {
          id: "read",
          space: "snes-wram" as const,
          address: read.address,
          at_point_ids: [read.point_id],
          label: "CallerReadAtReload",
          description: "Original read only",
        },
        {
          id: "wrong",
          space: "snes-wram" as const,
          address: read.address,
          at_point_ids: [rule.branch.id],
          label: "CallerWrongAtBranch",
          description: "Not the read/write point",
        },
      ],
    },
    rows = gameplayComparisonMemorySourceNarratives(effect, {
      ...query,
      labels: labelIndex(game, new Map()),
    })!;
  expect(rows[0]!.text).toContain("CallerCounter");
  expect(rows[0]!.text).toContain("CallerReadAtReload");
  expect(rows[0]!.text).toContain("含义待验证");
  expect(rows[0]!.text).not.toContain("CallerWrongAtBranch");
  expect(rows.some((row) => row.source_refs === packet.source_refs)).toBe(true);
  const snapshot = structuredClone(clues),
    stopped = new Error("comparison view admission refused");
  for (const phase of [
    "draft-play-guide-comparison-source-index",
    "draft-comparison-source-narratives",
  ]) {
    const allocation: GameplayAllocation = {
      reserve(bytes, at) {
        expect(Number.isFinite(bytes) && bytes >= 0).toBe(true);
        if (at === phase) throw stopped;
      },
    };
    expect(() =>
      phase === "draft-play-guide-comparison-source-index"
        ? indexGameplayPlayGuideFacts({ ...guide, allocation })
        : gameplayComparisonMemorySourceNarratives(effect, {
            ...query,
            allocation,
            labels: { ...query.labels, allocation },
          }),
    ).toThrow(stopped);
  }
  expect(clues).toEqual(snapshot);
});
