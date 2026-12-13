import type {
  CartridgeGameplayReport,
  GameplayInputLayoutHypothesis,
} from "./cartridgeGameplay.js";
import type { GameplayStatement } from "./gameplayExplanation.js";
import type { GameplayInputUse } from "./gameplayInputConditionNarrative.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import {
  gameplayInputFlowMask,
  gameplayFlowReadMatchesSubject,
} from "./gameplayMemoryFlow.js";
import {
  gameplayInputId,
  gameplayEffectId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
} from "./gameplayMechanicGraph.js";

import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayJoin,
  gameplayText,
} from "./gameplayAllocationCollections.js";

type Clues = Pick<
  CartridgeGameplayReport,
  | "input_candidates"
  | "input_state_links"
  | "conditional_rules"
  | "memory_flows"
  | "state_changes"
>;
const hex = (value: number) => `$${value.toString(16).toUpperCase()}`;

function directInputUses(
  clues: Clues,
  scope: ReadonlySet<string>,
  allocation?: GameplayAllocation,
): GameplayInputUse[] {
  const result: GameplayInputUse[] = [];
  for (const link of clues.input_state_links)
    if (scope.has(link.input_point_id) && scope.has(link.write_point_id))
      result.push({
        access_ref: link.input_ref,
        mask: link.mask,
        source_refs: gameplayReferences(
          allocation,
          "draft-layout-input",
          [link.input_ref, link.write_ref],
          link.source_refs,
        ),
        mechanic_node_ids: [gameplayMemoryWriteId(link.write_ref)],
      });
  for (const effect of clues.state_changes) {
    if (!scope.has(effect.point.id)) continue;
    for (const input of effect.register_inputs)
      if (scope.has(input.input_point_id))
        result.push({
          access_ref: input.input_ref,
          mask: input.mask,
          source_refs: input.source_refs,
          mechanic_node_ids: [gameplayEffectId(effect.point.id)],
        });
  }
  return result;
}

function uses(
  clues: Clues,
  scope: ReadonlySet<string>,
  allocation?: GameplayAllocation,
): GameplayInputUse[] {
  const result: GameplayInputUse[] = [],
    links = new Map(
      clues.input_state_links.map((link) => [link.write_ref, link]),
    ),
    flows = new Map(clues.memory_flows.map((flow) => [flow.read_ref, flow]));
  result.push(...directInputUses(clues, scope, allocation));
  for (const rule of clues.conditional_rules) {
    if (rule.admission !== "followed" || !scope.has(rule.branch.id)) continue;
    const common = [
      rule.edge_ref,
      ...rule.condition.producer_refs,
      ...rule.condition.predicate_refs,
    ];
    for (const subject of rule.condition.subjects)
      if (subject.kind === "input-read" && scope.has(subject.at_point_id))
        result.push({
          access_ref: subject.access_ref,
          mask: subject.mask,
          source_refs: gameplayReferences(
            allocation,
            "draft-layout-subject",
            common,
            subject.source_refs,
          ),
          mechanic_node_ids: [gameplayRuleId(rule.edge_ref)],
        });
    const readRefs = new Set(
      rule.condition.subjects.flatMap((subject) =>
        subject.kind === "state-variable" &&
        subject.relation === "actual-read" &&
        subject.access_ref !== null
          ? [subject.access_ref]
          : [],
      ),
    );
    for (const readRef of readRefs) {
      const flow = flows.get(readRef);
      if (flow === undefined) continue;
      const link = links.get(flow.write_ref);
      if (
        link === undefined ||
        !scope.has(link.input_point_id) ||
        !scope.has(flow.write_point_id) ||
        !scope.has(flow.read_point_id)
      )
        continue;
      const subjects = rule.condition.subjects.filter((subject) =>
        gameplayFlowReadMatchesSubject(flow, subject),
      );
      const contribution = gameplayInputFlowMask(link, flow, subjects);
      if (contribution !== null)
        result.push({
          access_ref: link.input_ref,
          mask: contribution.mask,
          source_refs: gameplayReferences(
            allocation,
            "draft-layout-flow",
            common,
            link.source_refs,
            flow.source_refs,
            gameplayReferenceValues(subjects, (subject) => subject.source_refs),
          ),
          mechanic_node_ids: [
            gameplayMemoryWriteId(flow.write_ref),
            gameplayMemoryReadId(flow.read_ref),
            gameplayRuleId(rule.edge_ref),
          ],
        });
    }
  }
  return result;
}

function statement(
  use: GameplayInputUse,
  layout: GameplayInputLayoutHypothesis,
  allocation?: GameplayAllocation,
): GameplayStatement | null {
  allocation?.reserve(256 + layout.buttons.length * 128, "draft-layout-use");
  const relevant = layout.buttons.filter(
    (button) => (button.mask & (use.mask ?? 255)) !== 0,
  );
  if (relevant.length === 0) return null;
  const mapped = relevant.reduce((mask, button) => mask | button.mask, 0),
    other = (use.mask ?? 255) & ~mapped,
    names = gameplayJoin(
      allocation,
      "draft-layout-button-list",
      relevant.map(
        (button) =>
          gameplayText(
            allocation,
            "draft-layout-button",
          )`${button.button}（${hex(button.mask)}）`,
      ),
      "、",
    );
  allocation?.reserve(128, "draft-layout-identity");
  return {
    topic: "controls",
    input_layout: {
      layout: layout.layout,
      access_ref: layout.access_ref,
      mask: use.mask,
    },
    text: gameplayText(
      allocation,
      "draft-layout-text",
    )`硬件布局假设（自动读取通道 ${layout.channel} ${layout.byte === "low" ? "低字节" : "高字节"}，${use.mask === null ? "整字节" : gameplayText(allocation, "draft-layout-mask")`掩码 ${hex(use.mask)}`}）：若采用标准手柄格式、自动读取已完成且串行协议有效，相关候选位可能对应 ${names}。${other === 0 ? "" : gameplayText(allocation, "draft-layout-unmapped")`掩码 ${hex(other)} 未映射到标准按键。`}这里只列相关位，不表示这些键同时被按下或任何键已按下；设备、读取完成情况和协议时机未验证。`,
    basis: "hardware-layout-hypothesis",
    verification: "unverified-meaning",
    source_refs: gameplayReferences(
      allocation,
      "draft-layout",
      [layout.access_ref],
      layout.source_refs,
      use.source_refs,
    ),
    annotation_ids: [],
    mechanic_node_ids: gameplayReferences(
      allocation,
      "draft-layout-nodes",
      [gameplayInputId(layout.access_ref)],
      use.mechanic_node_ids,
    ),
  };
}

/** Interpret only qualified uses; layouts never extend machine causal edges. */
export function gameplayInputLayoutNarratives(
  clues: Clues,
  scope: ReadonlySet<string>,
  rule_uses: readonly {
    owner: PendingGameplayRuleSummary;
    use: GameplayInputUse;
  }[],
  allocation?: GameplayAllocation,
): {
  statements: GameplayStatement[];
  rule_inputs: {
    owner: PendingGameplayRuleSummary;
    summary: GameplayStatement;
    support: GameplayStatement;
  }[];
} {
  allocation?.reserve(3 * 128, "draft-layout-narratives");
  const layouts = new Map<string, readonly GameplayInputLayoutHypothesis[]>(),
    statements = new Map<string, GameplayStatement>(),
    pending: {
      owner: PendingGameplayRuleSummary;
      summary: GameplayStatement;
      key: string;
    }[] = [];
  for (const input of clues.input_candidates) {
    if (!scope.has(input.point_id)) continue;
    allocation?.reserve(128, "draft-layout-candidate-index");
    layouts.set(input.access_ref, input.layout_hypotheses);
  }
  const add = (use: GameplayInputUse, owner?: PendingGameplayRuleSummary) => {
    for (const layout of layouts.get(use.access_ref) ?? []) {
      const candidate = statement(use, layout, allocation);
      if (candidate === null) continue;
      // JSON preserves the exact input/mask identity, independently of its text.
      const keyCapacity = use.access_ref.length * 6 + 32;
      allocation?.checkString?.(keyCapacity, "draft-layout-key");
      allocation?.reserve(64 + keyCapacity * 2, "draft-layout-key");
      const key = JSON.stringify([use.access_ref, use.mask]),
        previous = statements.get(key);
      allocation?.reserve(256, "draft-layout-canonical");
      statements.set(
        key,
        previous === undefined
          ? candidate
          : {
              ...previous,
              source_refs: gameplayReferences(
                allocation,
                "draft-layout-merge",
                previous.source_refs,
                candidate.source_refs,
              ),
              mechanic_node_ids: gameplayReferences(
                allocation,
                "draft-layout-node-merge",
                previous.mechanic_node_ids,
                candidate.mechanic_node_ids,
              ),
            },
      );
      if (owner !== undefined) {
        allocation?.reserve(256, "draft-layout-rule-input");
        pending.push({ owner, summary: candidate, key });
      }
    }
  };
  // Keep legacy note ordering before adding the independently admitted owners.
  for (const use of uses(clues, scope, allocation)) add(use);
  for (const { owner, use } of rule_uses) add(use, owner);
  allocation?.reserve(
    256 + statements.size * 64 + pending.length * 256,
    "draft-layout-results",
  );
  return {
    statements: [...statements.values()],
    rule_inputs: pending.map(({ owner, summary, key }) => {
      const support = statements.get(key);
      if (support === undefined)
        throw new TypeError("Missing canonical gameplay input layout support");
      return { owner, summary, support };
    }),
  };
}
