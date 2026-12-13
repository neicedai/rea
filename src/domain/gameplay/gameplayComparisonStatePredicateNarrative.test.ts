import { beforeAll, expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type {
  GameplayPlayGuideOwnerQuery,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayCandidateActionFixture } from "./gameplayCandidateAction.fixture.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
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
import { gameplayComparisonStatePredicateNarrative } from "./gameplayComparisonStatePredicateNarrative.js";
import { gameplayCandidateActionText } from "./gameplayCandidateAction.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";

/** Use the original native source and production Pending builder, never a reconstructed owner. */
function context(
  source: GameplaySource,
  game?: GameplayGameInput,
  branchAddress?: number,
) {
  const clues = projectCartridgeGameplayClues(source),
    scope = new Set(source.nodes.map((node) => node.point.id)),
    labels = labelIndex(game, new Map()),
    caller = gameplayCallerStatements(game, gameplayCallerEvidenceIndex(clues)),
    updates = gameplayUpdateChainStatements({
      index: new GameplayCausalIndex(clues),
      rules: clues.conditional_rules.filter(
        (rule) => rule.admission === "followed",
      ),
      labels,
      scope,
      game,
      outcome_supports: caller.outcome_supports,
      inputWrites: gameplayInputWriteStatements(
        clues.input_state_links,
        labels,
        scope,
      ),
    }),
    rule = clues.conditional_rules.find(
      (item) =>
        item.admission === "followed" &&
        (branchAddress === undefined || item.branch.address === branchAddress),
    )!;
  const owner = updates.summaries.find(
    (item) => item.condition_ref === rule.edge_ref,
  );
  if (owner === undefined) throw new Error("Missing native Pending owner");
  const guide: GameplayPlayGuideQuery = {
      clues,
      owners: updates.summaries,
      statements: [...updates.statements, ...caller.statements],
      game,
      scope,
      labels,
    },
    query: GameplayPlayGuideOwnerQuery = {
      owner,
      scope,
      labels,
      index: indexGameplayPlayGuideFacts(guide),
    };
  return { clues, rule, owner, guide, query };
}
let main: ReturnType<typeof context>,
  word: ReturnType<typeof context>,
  pointer: ReturnType<typeof context>;
beforeAll(async () => {
  const [first, wide, indirect] = await Promise.all([
    gameplayCandidateActionFixture("main"),
    gameplayComparisonMemoryFixture(
      [
        0xa9, 0xff, 0, 0x8d, 0, 9, 0xa9, 0, 1, 0x8d, 2, 9, 0xee, 0, 9, 0xee, 2,
        9, 0xad, 0, 9, 0xcd, 2, 9, 0xb0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    gameplayCandidateActionFixture("pointer"),
  ]);
  main = context(first.source, first.game, first.addresses.threshold);
  word = context(wide.source);
  pointer = context(
    indirect.source,
    indirect.game,
    indirect.addresses.threshold,
  );
});

it("renders the original actual-read label once per action while preserving the Pending owner and canonical indices", () => {
  const { clues, query, rule } = main,
    snapshot = structuredClone(clues),
    owned = query.owner.state_changes,
    values = query.index.values,
    packets = clues.comparison_memory_sources!,
    read = query.index.accesses.get(packets[0]!.read_ref)!;
  if (read.address === null || main.guide.game === undefined)
    throw new Error("Missing authored read label target");
  const labels = labelIndex(
      {
        ...main.guide.game,
        variables: [
          {
            id: "read",
            space: "snes-wram",
            address: read.address,
            at_point_ids: [read.point_id],
            label: "CallerReadOnly",
            description: "Original load",
          },
          {
            id: "wrong",
            space: "snes-wram",
            address: read.address,
            at_point_ids: [rule.branch.id],
            label: "CallerCurrentAlias",
            description: "Current branch is not the load",
          },
        ],
      },
      new Map(),
    ),
    scoped = { ...query, labels },
    row = gameplayComparisonStatePredicateNarrative(scoped)!;
  expect(row.text).toContain("变量条件：");
  expect(row.text).toContain("CallerReadOnly");
  expect(row.text).toContain("等于 2");
  expect(row.text).toContain("含义待验证");
  expect(row.text).toContain("沿此原分支出口继续");
  expect(row.text).not.toContain("CallerCurrentAlias");
  const action = gameplayCandidateActionText({
    ...scoped,
    controls: [],
    candidates: ["调用者候选结果仍待验证"],
  })!;
  expect(action.match(/^变量条件：/gmu)).toHaveLength(1);
  expect(action.indexOf("变量条件：")).toBeLessThan(
    action.indexOf("同视图判断："),
  );
  expect(action).toContain("尚未逐项确认哪次更新决定该判断");
  expect(action).toContain("调用者候选结果仍待验证");
  expect(query.owner.state_changes).toBe(owned);
  expect(query.index.values).toBe(values);
  expect(clues).toEqual(snapshot);
});

it("renders both native word sides in their original direction with separate low/high labels and no sample-value threshold", () => {
  const { query, clues } = word,
    packets = clues.comparison_memory_sources!,
    variables = packets.map((packet) => {
      const read = query.index.accesses.get(packet.read_ref)!;
      if (read.address === null) throw new Error("Missing native word read");
      return {
        id: `${packet.role}-${packet.operand_byte_position}`,
        space: "snes-wram" as const,
        address: read.address,
        at_point_ids: [read.point_id],
        label: `${packet.role}-${packet.operand_byte_position}`,
        description: "Byte-specific caller name",
      };
    });
  if (main.guide.game === undefined) throw new Error("Missing game fixture");
  const labels = labelIndex({ ...main.guide.game, variables }, new Map()),
    row = gameplayComparisonStatePredicateNarrative({ ...query, labels })!;
  expect(row.text.match(/同次 RAM 读取值/gu)).toHaveLength(2);
  for (const role of ["lhs", "rhs"])
    for (const position of [0, 1])
      expect(row.text).toContain(`${role}-${position}`);
  expect(row.text.indexOf("lhs-0")).toBeLessThan(row.text.indexOf("rhs-0"));
  expect(row.text).toContain("无符号");
  expect(row.text).toContain(
    word.rule.condition.predicate?.kind === "comparison" &&
      word.rule.condition.predicate.operator === "unsigned-ge"
      ? "大于或等于"
      : "小于",
  );
  expect(row.text).not.toContain("257");
  expect(row.text).not.toContain("比较时的右侧值");
});

it("leaves missing source scopes generic and does not attach a comparison variable line to a register-result owner", () => {
  const { query, clues, guide } = main,
    packet = clues.comparison_memory_sources![0]!,
    points = new Set([
      packet.read_point_id,
      packet.effect_point_id,
      ...packet.value_path.map(
        (source) =>
          query.index.values.get(gameplayValueId(source.node_id))!.point_id,
      ),
    ]);
  for (const point of points) {
    const scope = new Set(query.scope);
    scope.delete(point);
    const row = gameplayComparisonStatePredicateNarrative({
      ...query,
      scope,
      index: indexGameplayPlayGuideFacts({ ...guide, scope }),
    });
    expect(row?.text ?? "", point).not.toContain("原读取");
  }
  const noBranch = new Set(query.scope);
  noBranch.delete(main.rule.branch.id);
  expect(
    gameplayComparisonStatePredicateNarrative({ ...query, scope: noBranch }),
  ).toBeNull();
  expect(gameplayComparisonStatePredicateNarrative(pointer.query)).toBeNull();
  const flags = new Map(query.index.value_conditions!.get(main.rule.branch.id));
  flags.delete(main.rule.condition.flag);
  const roots = new Map(query.index.value_conditions);
  roots.set(main.rule.branch.id, flags);
  expect(
    gameplayComparisonStatePredicateNarrative({
      ...query,
      index: { ...query.index, value_conditions: roots },
    }),
  ).toBeNull();
});

it("admits narrative expansion before allocating output and leaves original facts and owner membership unchanged on refusal", () => {
  const { query, clues } = main,
    snapshot = structuredClone(clues),
    stateChanges = query.owner.state_changes,
    refused = new Error("state predicate narrative refused"),
    allocation: GameplayAllocation = {
      reserve(bytes, phase) {
        expect(Number.isFinite(bytes) && bytes >= 0).toBe(true);
        if (phase === "draft-comparison-state-narrative") throw refused;
      },
    };
  expect(() =>
    gameplayComparisonStatePredicateNarrative({
      ...query,
      allocation,
      labels: { ...query.labels, allocation },
    }),
  ).toThrow(refused);
  const labels = query.labels,
    phases: string[] = [],
    labelsOnly: GameplayAllocation = {
      reserve() {},
      checkString(_codeUnits, phase) {
        phases.push(phase);
        if (phase === "draft-comparison-state-narrative-text") throw refused;
      },
    },
    labelsWithPolicy = { ...labels, allocation: labelsOnly };
  expect(() =>
    gameplayComparisonStatePredicateNarrative({
      ...query,
      allocation: undefined,
      labels: labelsWithPolicy,
    }),
  ).toThrow(refused);
  expect(phases).toContain("draft-comparison-state-operand");
  expect(phases).toContain("draft-state-condition-operands");
  expect(phases.at(-1)).toBe("draft-comparison-state-narrative-text");
  expect(query.labels).toBe(labels);
  expect(labelsWithPolicy.allocation).toBe(labelsOnly);
  expect(query.owner.state_changes).toBe(stateChanges);
  expect(clues).toEqual(snapshot);
});
