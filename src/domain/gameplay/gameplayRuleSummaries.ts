import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayRuleSummary,
  GameplayRuleSummaryPart,
  GameplayStatement,
} from "./gameplayExplanation.js";
import {
  gameplayRuleSummaryIdentity,
  type GameplayRuleSummaryIdentity,
} from "./gameplayRuleSummaryIdentity.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  gameplayJoin,
  gameplayReferenceValues,
  gameplayText,
} from "./gameplayAllocationCollections.js";
import {
  outcomeNames,
  technicalName,
  type Labels,
} from "./gameplayDraftLabels.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import {
  gameplayCallContextReferences,
  gameplayCallContextText,
} from "./gameplayCallContextProof.js";
import { gameplayInputId, gameplayRuleId } from "./gameplayMechanicGraph.js";
import type { GameplayInputUse } from "./gameplayInputConditionNarrative.js";
import { gameplayRuleSummaryDirectInputs } from "./gameplayRuleSummaryDirectInputs.js";
import {
  gameplayRuleSummaryStateUses,
  type GameplayRuleStateUse,
} from "./gameplayRuleSummaryStateUses.js";
import { gameplayRuleSummaryStateParts } from "./gameplayRuleSummaryStateParts.js";
import { gameplayRuleSummaryContextRules } from "./gameplayRuleSummaryContextOwners.js";
import type {
  GameplayValueNode,
  GameplayValueCondition,
} from "./gameplayValueProvenance.js";

import type { GameplayEffectControl } from "./gameplayEffectControl.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type PendingGameplayRuleSummaryPart = Omit<
  GameplayRuleSummaryPart,
  "statement_indices"
> & { statement: GameplayStatement };
export type PendingGameplayRuleSummary = Omit<
  GameplayRuleSummary,
  "inputs_and_guards" | "state_changes" | "condition" | "candidate_results"
> & {
  inputs_and_guards: PendingGameplayRuleSummaryPart[];
  state_changes: PendingGameplayRuleSummaryPart[];
  condition: PendingGameplayRuleSummaryPart;
  candidate_results: PendingGameplayRuleSummaryPart[];
  input_uses: readonly GameplayInputUse[];
  state_uses: readonly GameplayRuleStateUse[];
  context_rules: readonly Rule[];
  effect_controls?: readonly GameplayEffectControl[];
};
type Query = {
  rule: Rule;
  relation: GameplayRuleSummary["relation"];
  qualification: GameplayRuleSummary["qualification"];
  labels: Labels;
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  support: GameplayStatement;
  inputs: readonly GameplayStatement[];
  input_refs: readonly string[];
  input_uses?: readonly GameplayInputUse[];
  guards: readonly Rule[];
  changes: readonly GameplayEffect[];
  value_nodes?: readonly GameplayValueNode[];
  address_node_ids?: ReadonlySet<string>;
  address_reads?: readonly GameplayAccess[];
  data_node_ids?: ReadonlySet<string>;
  value_conditions?: readonly GameplayValueCondition[];
  values?: readonly GameplayStatement[];
  outcomes: readonly GameplayGameInput["outcomes"][number][];
  boundaries: readonly string[];
  input_supports?: ReadonlyMap<GameplayStatement, GameplayStatement>;
  outcome_supports?: ReadonlyMap<string, GameplayStatement>;
};
export type GameplayRuleSummaryPartFacts = GameplayRuleSummaryIdentity & {
  text: string;
  basis?: GameplayStatement["basis"];
  verification?: GameplayStatement["verification"];
  source_refs: Iterable<string>;
  annotation_ids?: Iterable<string>;
  mechanic_node_ids: Iterable<string>;
};

/** A summary can shorten its owner, but cannot acquire another fact or meaning. */
class SummaryParts {
  private readonly supports: Map<
    GameplayStatement,
    {
      source_refs: ReadonlySet<string>;
      annotation_ids: ReadonlySet<string>;
      mechanic_node_ids: ReadonlySet<string>;
    }
  >;
  constructor(
    private readonly owner: {
      support: GameplayStatement;
      allocation?: GameplayAllocation | undefined;
    },
  ) {
    owner.allocation?.reserve(128, "draft-rule-summary-supports");
    this.supports = new Map();
  }

  add(facts: GameplayRuleSummaryPartFacts, statement = this.owner.support) {
    const allocation = this.owner.allocation;
    let support = this.supports.get(statement);
    if (support === undefined) {
      allocation?.reserve(
        512 +
          (statement.source_refs.length +
            statement.annotation_ids.length +
            statement.mechanic_node_ids.length) *
            128,
        "draft-rule-summary-support-index",
      );
      support = {
        source_refs: new Set(statement.source_refs),
        annotation_ids: new Set(statement.annotation_ids),
        mechanic_node_ids: new Set(statement.mechanic_node_ids),
      };
      this.supports.set(statement, support);
    }
    allocation?.reserve(256, "draft-rule-summary-part");
    const source_refs = gameplayReferences(
        allocation,
        "draft-rule-summary-part-sources",
        facts.source_refs,
      ),
      annotation_ids = gameplayReferences(
        allocation,
        "draft-rule-summary-part-annotations",
        facts.annotation_ids ?? [],
      ),
      mechanic_node_ids = gameplayReferences(
        allocation,
        "draft-rule-summary-part-nodes",
        facts.mechanic_node_ids,
      );
    for (const [kind, values] of [
      ["source_refs", source_refs],
      ["annotation_ids", annotation_ids],
      ["mechanic_node_ids", mechanic_node_ids],
    ] as const)
      for (const value of values)
        if (!support[kind].has(value))
          throw new TypeError(
            gameplayText(
              allocation,
              "draft-rule-summary-support-error",
            )`Rule summary ${kind} is absent from its canonical statement: ${value}`,
          );
    const basis = facts.basis ?? "static-derivation",
      verification =
        facts.verification ??
        (basis === "static-derivation"
          ? ("machine-evidence" as const)
          : ("unverified-meaning" as const));
    return {
      text: facts.text,
      basis,
      verification,
      source_refs,
      annotation_ids,
      mechanic_node_ids,
      ...gameplayRuleSummaryIdentity(facts, statement, {
        basis,
        verification,
        source_refs,
        allocation,
      }),
      statement,
    };
  }
}

/** Attach one independently qualified excerpt without borrowing its support's other facts. */
export function attachGameplayRuleSummaryInput(
  summary: PendingGameplayRuleSummary,
  input: GameplayStatement,
  support: GameplayStatement,
  allocation?: GameplayAllocation,
): void {
  const { topic: _topic, ...facts } = input;
  const part = new SummaryParts({ support, allocation }).add(facts);
  allocation?.reserve(64, "draft-rule-summary-attached-input");
  summary.inputs_and_guards.push(part);
}

function* ruleReferences(rule: Rule) {
  yield rule.edge_ref;
  yield rule.branch.analysis_ref;
  yield* rule.condition.producer_refs;
  yield* rule.condition.predicate_refs;
  for (const subject of rule.condition.subjects) yield* subject.source_refs;
}

function conditionDescription(rule: Rule, allocation?: GameplayAllocation) {
  allocation?.reserve(
    128 + rule.condition.subjects.length * 128,
    "draft-rule-summary-subjects",
  );
  const cells: string[] = [];
  for (const subject of rule.condition.subjects) {
    if (subject.kind !== "state-variable") continue;
    cells.push(
      gameplayText(
        allocation,
        "draft-rule-summary-subject",
      )`${technicalName(subject.space, subject.address)}（${subject.relation === "actual-read" ? "实际读取" : "该分析点同值"}，${subject.role === "lhs" ? "左侧输入" : subject.role === "rhs" ? "右侧操作数" : "被测试的值"}）`,
    );
  }
  return gameplayText(
    allocation,
    "draft-rule-summary-condition-text",
  )`${cells.length === 0 ? "" : gameplayText(allocation, "draft-rule-summary-tested-state")`涉及 ${gameplayJoin(allocation, "draft-rule-summary-subject-list", cells, "、")}；`}${gameplayConditionText(rule.condition)}。`;
}

function inputParts(query: Query, parts: SummaryParts) {
  const allocation = query.labels.allocation;
  allocation?.reserve(
    256 + (query.guards.length + query.inputs.length + 1) * 128,
    "draft-rule-summary-input-parts",
  );
  const result: PendingGameplayRuleSummaryPart[] = [],
    uses: GameplayInputUse[] = [];
  for (const direct of gameplayRuleSummaryDirectInputs(query)) {
    result.push(parts.add(direct.statement));
    uses.push(direct.use);
  }
  if (
    query.input_refs.length > 0 &&
    query.inputs.length === 0 &&
    result.length === 0
  ) {
    const refs = gameplayReferences(
      allocation,
      "draft-rule-summary-input-refs",
      query.input_refs,
    );
    result.push(
      parts.add({
        text: gameplayText(
          allocation,
          "draft-rule-summary-input-text",
        )`本条关联保留 ${refs.length} 个实际输入读取来源；参与关系限于所列证据，尚不确定完整按键作用。`,
        source_refs: refs,
        mechanic_node_ids: gameplayReferenceValues(refs, function* (ref) {
          yield gameplayInputId(ref);
        }),
      }),
    );
  }
  for (const input of query.inputs)
    result.push(
      parts.add(
        {
          text: input.text,
          basis: input.basis,
          verification: input.verification,
          source_refs: input.source_refs,
          annotation_ids: input.annotation_ids,
          mechanic_node_ids: input.mechanic_node_ids,
          input_layout: input.input_layout,
          guard_path: input.guard_path,
          effect_control: input.effect_control,
        },
        query.input_supports?.get(input) ?? query.support,
      ),
    );
  for (const guard of query.guards)
    result.push(
      parts.add({
        text: gameplayText(
          allocation,
          "draft-rule-summary-guard-text",
        )`已保留的路径条件：${conditionDescription(guard, allocation)}此项单独保留，不表示所有路径条件同时成立。${gameplayCallContextText(guard, allocation)}`,
        source_refs: gameplayReferences(
          allocation,
          "draft-rule-summary-guard-proof",
          ruleReferences(guard),
          gameplayCallContextReferences(guard, allocation),
        ),
        mechanic_node_ids: [gameplayRuleId(guard.edge_ref)],
      }),
    );
  return { parts: result, uses };
}

/** Only shorten admitted facts supplied by the original condition/flow/slice owner. */
export function buildGameplayRuleSummary(
  query: Query,
): PendingGameplayRuleSummary {
  const allocation = query.labels.allocation;
  allocation?.reserve(512, "draft-rule-summary");
  const parts = new SummaryParts({ support: query.support, allocation }),
    inputs = inputParts(query, parts),
    state_changes = gameplayRuleSummaryStateParts(query, parts),
    condition = parts.add({
      text: conditionDescription(query.rule, allocation),
      source_refs: ruleReferences(query.rule),
      mechanic_node_ids: [gameplayRuleId(query.rule.edge_ref)],
    });
  allocation?.reserve(
    128 + query.outcomes.length * 128,
    "draft-rule-summary-outcomes",
  );
  const candidate_results: PendingGameplayRuleSummaryPart[] = [];
  for (const outcome of query.outcomes) {
    if (outcome.edge_ref !== query.rule.edge_ref)
      throw new TypeError("Rule summary outcome names another condition");
    const support = query.outcome_supports?.get(outcome.id) ?? query.support;
    candidate_results.push(
      parts.add(
        {
          text: gameplayText(
            allocation,
            "draft-rule-summary-outcome-text",
          )`调用者将此条件解释为候选${outcomeNames[outcome.kind]}：${outcome.description}（待验证）。`,
          basis: "caller-interpretation",
          source_refs: [outcome.edge_ref],
          annotation_ids: [outcome.id],
          mechanic_node_ids: [gameplayRuleId(outcome.edge_ref)],
        },
        support,
      ),
    );
  }
  allocation?.reserve(
    128 + ((query.input_uses?.length ?? 0) + inputs.uses.length) * 64,
    "draft-rule-summary-input-uses",
  );
  const input_uses = [...(query.input_uses ?? []), ...inputs.uses];
  const boundaries = gameplayReferences(
    allocation,
    "draft-rule-summary-boundaries",
    query.boundaries,
    query.input_refs.length === 0 && input_uses.length === 0
      ? []
      : [
          "输入来源参与更新或判断，不单独证明按键对整个条件或游戏结果的反事实影响；具体位关系限于另列证明。",
        ],
  );
  return {
    condition_ref: query.rule.edge_ref,
    relation: query.relation,
    qualification: query.qualification,
    inputs_and_guards: inputs.parts,
    state_changes,
    condition,
    candidate_results,
    boundaries,
    input_uses,
    state_uses: gameplayRuleSummaryStateUses(query, allocation),
    context_rules: gameplayRuleSummaryContextRules(query, allocation),
  };
}

/** Map actual object identities once; display text and graph aliases never select support. */
export function finalizeGameplayRuleSummaries(
  pending: readonly PendingGameplayRuleSummary[],
  statements: readonly GameplayStatement[],
  allocation?: GameplayAllocation,
): GameplayRuleSummary[] {
  allocation?.reserve(
    256 + statements.length * 192,
    "draft-rule-summary-statement-index",
  );
  const indices = new Map<GameplayStatement, number[]>();
  for (const [index, statement] of statements.entries()) {
    const positions = indices.get(statement) ?? [];
    positions.push(index);
    indices.set(statement, positions);
  }
  const finalize = (
    part: PendingGameplayRuleSummaryPart,
  ): GameplayRuleSummaryPart => {
    const positions = indices.get(part.statement);
    if (positions === undefined)
      throw new TypeError("Rule summary canonical statement is missing");
    allocation?.reserve(
      256 + positions.length * 64,
      "draft-rule-summary-final-part",
    );
    const { statement: _statement, ...facts } = part;
    return { ...facts, statement_indices: [...positions] };
  };
  allocation?.reserve(
    128 + pending.length * 256,
    "draft-rule-summary-final-list",
  );
  return pending.map((summary) => {
    allocation?.reserve(
      512 +
        (summary.inputs_and_guards.length +
          summary.state_changes.length +
          summary.candidate_results.length) *
          64,
      "draft-rule-summary-final-groups",
    );
    return {
      condition_ref: summary.condition_ref,
      relation: summary.relation,
      qualification: summary.qualification,
      inputs_and_guards: summary.inputs_and_guards.map(finalize),
      state_changes: summary.state_changes.map(finalize),
      condition: finalize(summary.condition),
      candidate_results: summary.candidate_results.map(finalize),
      boundaries: summary.boundaries,
    };
  });
}
