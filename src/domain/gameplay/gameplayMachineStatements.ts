import { gameplayReferences } from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayJoin,
  gameplayText,
} from "./gameplayAllocationCollections.js";
import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import {
  controlDescription,
  variableLabel,
  outcomeNames,
  type Labels,
} from "./gameplayDraftLabels.js";
import {
  gameplayEffectId,
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";
import {
  gameplayFlowReadMatchesSubject,
  gameplayInputFlowMask,
  gameplayMemoryFlowQualificationText,
} from "./gameplayMemoryFlow.js";
import {
  gameplayInputContributionStatement,
  type GameplayInputWriteStatement,
} from "./gameplayInputStatements.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import {
  gameplayCallContextReferences,
  gameplayCallContextText,
} from "./gameplayCallContextProof.js";
import { gameplayStateChangeDescription } from "./gameplayStateChangeStatements.js";
import {
  buildGameplayRuleSummary,
  type PendingGameplayRuleSummary,
} from "./gameplayRuleSummaries.js";
import type {
  GameplayInputConditionIndex,
  GameplayInputConditionNarrative,
} from "./gameplayInputConditionNarrative.js";
import {
  gameplayInputUse,
  type GameplayInputUse,
} from "./gameplayInputConditionNarrative.js";
type Rule = CartridgeGameplayReport["conditional_rules"][number];
const unique = (values: readonly string[]) => [...new Set(values)];
function testedState(rule: Rule, labels: Labels) {
  const cells = rule.condition.subjects
    .filter((subject) => subject.kind === "state-variable")
    .map((subject) => ({
      ...variableLabel(
        labels,
        subject.space,
        subject.address,
        subject.at_point_id,
      ),
      node: gameplayVariableId(subject.space, subject.address),
      qualification:
        subject.relation === "value-equivalent" ? "在该分析点同值" : "实际读取",
      role:
        subject.role === "lhs"
          ? "左侧输入"
          : subject.role === "rhs"
            ? "右侧操作数"
            : "被测试的值",
    }));
  return {
    text:
      cells.length === 0
        ? ""
        : gameplayText(
            labels.allocation,
            "draft-tested-state-text",
          )`判断涉及 ${gameplayJoin(
            labels.allocation,
            "draft-tested-state-list",
            cells.map(
              (cell) =>
                gameplayText(
                  labels.allocation,
                  "draft-tested-state-cell",
                )`${cell.text}（${cell.role}；${cell.qualification}）`,
            ),
            "、",
          )}。`,
    annotations: cells.flatMap((cell) => cell.annotations),
    nodes: cells.map((cell) => cell.node),
  };
}

export function machineStatement(
  rule: Rule,
  labels: Labels,
  accesses: ReadonlyMap<string, GameplayAccess> = new Map(),
): GameplayStatement {
  const effects = rule.effects.map((effect) =>
    gameplayStateChangeDescription(effect, { labels, accesses }),
  );
  const tested = testedState(rule, labels);
  const subjects = rule.condition.subjects.filter(
    (subject) => subject.kind === "input-read",
  );
  const controls = subjects.map((subject) =>
    controlDescription(subject, labels),
  );
  const hasMeanings =
    tested.annotations.length > 0 ||
    effects.some((effect) => effect.annotations.length > 0) ||
    controls.some((control) => control.annotations.length > 0);
  return {
    topic: controls.length > 0 ? "controls" : "mechanic",
    text: gameplayText(labels.allocation, "draft-machine-text")`${
      controls.length > 0
        ? gameplayText(
            labels.allocation,
            "draft-machine-controls",
          )`${gameplayJoin(
            labels.allocation,
            "draft-machine-control-list",
            controls.map((control) => control.text),
            "、",
          )}参与此条件。`
        : ""
    }${tested.text}当 ${gameplayConditionText(rule.condition)} 时，附近路径会${
      effects.length > 0
        ? gameplayJoin(
            labels.allocation,
            "draft-machine-effects",
            effects.map((effect) => effect.text),
            "；",
          )
        : "继续执行；尚未提取到同一基本块内的 RAM 修改"
    }。${gameplayCallContextText(rule, labels.allocation)}`,
    basis: hasMeanings ? "caller-interpretation" : "static-derivation",
    verification: hasMeanings ? "unverified-meaning" : "machine-evidence",
    source_refs: gameplayReferences(
      labels.allocation,
      "draft-machine-condition",
      [rule.edge_ref, rule.branch.analysis_ref],
      rule.condition.predicate_refs,
      rule.condition.producer_refs,
      gameplayReferenceValues(controls, (control) => control.source_refs),
      gameplayReferenceValues(
        rule.condition.subjects,
        (subject) => subject.source_refs,
      ),
      gameplayReferenceValues(rule.effects, (effect) => effect.source_refs),
      gameplayCallContextReferences(rule, labels.allocation),
    ),
    annotation_ids: unique([
      ...controls.flatMap((control) => control.annotations),
      ...effects.flatMap((effect) => effect.annotations),
      ...tested.annotations,
    ]),
    mechanic_node_ids: [
      gameplayRuleId(rule.edge_ref),
      ...subjects.map((subject) => gameplayInputId(subject.access_ref)),
      ...rule.effects.map((effect) => gameplayEffectId(effect.point.id)),
      ...tested.nodes,
    ],
  };
}

/** Retain a real controlling edge without repeating its nearby effects as new updates. */
export function machineConditionContext(
  rule: Rule,
  labels: Labels,
): GameplayStatement {
  const context = machineStatement({ ...rule, effects: [] }, labels);
  const controls = rule.condition.subjects
    .filter((subject) => subject.kind === "input-read")
    .map((subject) => controlDescription(subject, labels).text);
  return {
    ...context,
    text: gameplayText(
      labels.allocation,
      "draft-machine-context",
    )`所处路径条件：${controls.length === 0 ? "" : gameplayText(labels.allocation, "draft-machine-context-controls")`${gameplayJoin(labels.allocation, "draft-machine-context-list", controls, "、")}参与；`}${testedState(rule, labels).text}${gameplayConditionText(rule.condition)}。${gameplayCallContextText(rule, labels.allocation)}`,
  };
}

function flowRuleIndex(rules: readonly Rule[]) {
  const readers = new Map<string, Map<string, Rule>>();
  const writers = new Map<string, Rule>();
  for (const rule of rules) {
    for (const subject of rule.condition.subjects) {
      if (
        subject.kind !== "state-variable" ||
        subject.relation !== "actual-read" ||
        subject.access_ref === null
      )
        continue;
      const conditions =
        readers.get(subject.access_ref) ?? new Map<string, Rule>();
      conditions.set(rule.edge_ref, rule);
      readers.set(subject.access_ref, conditions);
    }
    for (const effect of rule.effects)
      for (const write of effect.writes) writers.set(write.source_ref, rule);
  }
  return { readers, writers };
}

type FlowStatementQuery = {
  flow: GameplayMemoryFlow;
  owner: Rule | undefined;
  rule: Rule;
  labels: Labels;
  outcomes: readonly GameplayGameInput["outcomes"][number][];
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
  input: GameplayStatement | undefined;
  accesses: ReadonlyMap<string, GameplayAccess>;
  writer: CartridgeGameplayReport["state_changes"][number] | undefined;
  scope: ReadonlySet<string>;
};
function memoryFlowStatement(query: FlowStatementQuery): GameplayStatement {
  const { flow, owner, rule, labels, outcomes, input } = query;
  const writeName = variableLabel(
    labels,
    flow.space,
    flow.address,
    flow.write_point_id,
  );
  const target = machineStatement(rule, labels, query.accesses);
  const previous =
    owner === undefined
      ? null
      : machineStatement(owner, labels, query.accesses);
  const concrete =
    query.writer === undefined
      ? null
      : gameplayStateChangeDescription(query.writer, {
          labels,
          accesses: query.accesses,
        });
  const components = [input, previous, target].filter(
    (statement): statement is GameplayStatement => statement != null,
  );
  const annotations = unique([
    ...writeName.annotations,
    ...(concrete?.annotations ?? []),
    ...components.flatMap((statement) => statement.annotation_ids),
    ...outcomes.map((outcome) => outcome.id),
  ]);
  const beginning =
    gameplayJoin(
      labels.allocation,
      "draft-flow-beginning",
      [input?.text ?? "", previous?.text ?? ""],
      "",
    ) ||
    (concrete === null
      ? gameplayText(
          labels.allocation,
          "draft-flow-writer",
        )`前序指令写入 ${writeName.text}。`
      : gameplayText(
          labels.allocation,
          "draft-flow-concrete",
        )`前序写入：${concrete.text}。`);
  const ending = gameplayJoin(
    labels.allocation,
    "draft-flow-outcomes",
    outcomes.map(
      (outcome) =>
        gameplayText(
          labels.allocation,
          "draft-flow-outcome",
        )`调用者将后续条件解释为候选${outcomeNames[outcome.kind]}：${outcome.description}（待验证）。`,
    ),
    "",
  );
  const qualification = gameplayMemoryFlowQualificationText(flow.qualification);

  return {
    topic: "mechanic",
    text: gameplayText(
      labels.allocation,
      "draft-flow-text",
    )`${input === undefined ? "状态传递链" : "输入状态传递链"}（${qualification}）：${beginning}${writeName.text} 的这次写入被后续指令实际读取，实际写入顺序与读取位置均匹配；读取值参与后续判断。${target.text}${ending}`,
    basis:
      annotations.length === 0 ? "static-derivation" : "caller-interpretation",
    verification:
      annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: gameplayReferences(
      labels.allocation,
      "draft-memory-flow",
      flow.source_refs,
      query.writer?.source_refs ?? [],
      gameplayReferenceValues(components, (statement) => statement.source_refs),
    ),
    annotation_ids: annotations,
    mechanic_node_ids: unique([
      gameplayMemoryWriteId(flow.write_ref),
      gameplayMemoryReadId(flow.read_ref),
      gameplayVariableId(flow.space, flow.address),
      ...components.flatMap((statement) => statement.mechanic_node_ids),
      ...(query.writer === undefined
        ? []
        : [gameplayEffectId(query.writer.point.id)]),
    ]),
  };
}

function memoryFlowNarrative(
  query: FlowStatementQuery,
  inputUse: GameplayInputUse | undefined,
  packed: readonly GameplayInputConditionNarrative[],
) {
  const statement = memoryFlowStatement(query);
  query.labels.allocation?.reserve(
    256 +
      packed.reduce(
        (bytes, input) => bytes + 256 + input.input_refs.length * 32,
        0,
      ),
    "draft-flow-summary-inputs",
  );
  return {
    statement,
    summary: buildGameplayRuleSummary({
      rule: query.rule,
      relation: "memory-flow",
      qualification: query.flow.qualification,
      labels: query.labels,
      scope: query.scope,
      accesses: query.accesses,
      support: statement,
      inputs: [
        ...(query.input === undefined ? [] : [query.input]),
        ...packed.map((input) => input.summary),
      ],
      input_refs: unique([
        ...(inputUse === undefined ? [] : [inputUse.access_ref]),
        ...packed.flatMap((input) => input.input_refs),
      ]),
      input_uses: [
        ...(inputUse === undefined ? [] : [inputUse]),
        ...packed.flatMap((input) => input.input_uses),
      ],
      input_supports: new Map(
        packed.map((input) => [input.summary, input.statement]),
      ),
      guards: query.owner === undefined ? [] : [query.owner],
      changes: query.writer === undefined ? [] : [query.writer],
      outcomes: query.outcomes,
      outcome_supports: query.outcome_supports,
      boundaries: [],
    }),
  };
}

function inputFlowCondition(
  rule: Rule,
  flow: GameplayMemoryFlow,
  input: GameplayInputWriteStatement | undefined,
  contribution: ReturnType<typeof gameplayInputFlowMask>,
) {
  if (input === undefined || contribution === null) return [];
  return [
    {
      edge_ref: rule.edge_ref,
      input_ref: input.link.input_ref,
      write_ref: flow.write_ref,
      read_ref: flow.read_ref,
      mask: contribution.mask,
    },
  ];
}

function memoryFlowInput(query: {
  rule: Rule;
  flow: GameplayMemoryFlow;
  input: GameplayInputWriteStatement | undefined;
  labels: Labels;
}) {
  const { rule, flow, input, labels } = query;
  const subjects = rule.condition.subjects.filter((subject) =>
    gameplayFlowReadMatchesSubject(flow, subject),
  );
  if (subjects.length === 0) return null;
  const contribution =
    input === undefined
      ? null
      : gameplayInputFlowMask(input.link, flow, subjects);
  const admitted = input !== undefined && contribution !== null;
  const statement = admitted
    ? gameplayInputContributionStatement(input, contribution.mask, labels)
    : undefined;
  return {
    conditions: inputFlowCondition(rule, flow, input, contribution),
    statement,
    use:
      statement === undefined || !admitted
        ? undefined
        : gameplayInputUse(
            { access_ref: input.link.input_ref, mask: contribution.mask },
            statement,
            labels.allocation,
          ),
  };
}

/** Join exact write/read events, never two uses of the same physical cell. */
export function memoryFlowStatements(query: {
  clues: Pick<
    CartridgeGameplayReport,
    "memory_flows" | "memory_accesses" | "state_changes"
  >;
  rules: readonly Rule[];
  labels: Labels;
  scope: ReadonlySet<string>;
  game: GameplayGameInput | undefined;
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
  inputWrites: ReadonlyMap<string, GameplayInputWriteStatement>;
  skipReads?: ReadonlyMap<string, ReadonlySet<string>>;
  input_conditions?: GameplayInputConditionIndex;
}) {
  const { clues, rules, labels, scope, game, inputWrites } = query;
  const { readers, writers } = flowRuleIndex(rules);
  const accesses = new Map(
    clues.memory_accesses.map((access) => [access.source_ref, access]),
  );
  const outcomes = new Map<string, GameplayGameInput["outcomes"]>();
  const changes = new Map(
    clues.state_changes.flatMap((change) =>
      change.writes.map((write) => [write.source_ref, change] as const),
    ),
  );
  for (const outcome of game?.outcomes ?? []) {
    const group = outcomes.get(outcome.edge_ref) ?? [];
    group.push(outcome);
    outcomes.set(outcome.edge_ref, group);
  }
  const statements: GameplayStatement[] = [],
    summaries: PendingGameplayRuleSummary[] = [];
  const inputConditions: {
    edge_ref: string;
    input_ref: string;
    write_ref: string;
    read_ref: string;
    mask: number | null;
  }[] = [];
  for (const flow of clues.memory_flows) {
    if (!scope.has(flow.write_point_id) || !scope.has(flow.read_point_id))
      continue;
    const owner = writers.get(flow.write_ref);
    const input = inputWrites.get(flow.write_ref);
    for (const rule of readers.get(flow.read_ref)?.values() ?? []) {
      if (query.skipReads?.get(rule.edge_ref)?.has(flow.read_ref)) continue;
      const inputUse = memoryFlowInput({ rule, flow, input, labels });
      if (inputUse === null) continue;
      inputConditions.push(...inputUse.conditions);
      const narrative = memoryFlowNarrative(
        {
          flow,
          owner,
          rule,
          labels,
          accesses,
          writer: changes.get(flow.write_ref),
          scope,
          outcomes: outcomes.get(rule.edge_ref) ?? [],
          outcome_supports: query.outcome_supports,
          input: inputUse.statement,
        },
        inputUse.use,
        query.input_conditions?.get(rule.edge_ref)?.get(flow.read_ref) ?? [],
      );
      statements.push(narrative.statement);
      summaries.push(narrative.summary);
    }
  }
  return { statements, summaries, inputConditions };
}
