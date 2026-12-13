import type {
  GameplayGameInput,
  GameplayRuleSummary,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayInputLayoutUseMatches } from "./gameplayExplanation.js";
import type { GameplayStateSummary } from "./gameplayStateSummaryContract.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayText,
} from "./gameplayAllocationCollections.js";
import { outcomeNames } from "./gameplayDraftLabels.js";

type Query = {
  game: GameplayGameInput | undefined;
  statements: readonly GameplayStatement[];
  summaries: readonly PendingGameplayRuleSummary[];
  rule_summaries: readonly GameplayRuleSummary[];
  state_summaries: readonly GameplayStateSummary[];
  control_supports: ReadonlyMap<string, GameplayStatement>;
  variable_supports: ReadonlyMap<string, GameplayStatement>;
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
  allocation?: GameplayAllocation | undefined;
};

function* ruleStatementIndices(rule: GameplayRuleSummary) {
  for (const part of rule.inputs_and_guards) yield* part.statement_indices;
  for (const part of rule.state_changes) yield* part.statement_indices;
  yield* rule.condition.statement_indices;
  for (const part of rule.candidate_results) yield* part.statement_indices;
}

type Owner = {
  query: Query;
  statementIndices: ReadonlyMap<GameplayStatement, number>;
  result: GameplayVerificationTask[];
  text: ReturnType<typeof gameplayText>;
};
type TaskInput = Pick<
  GameplayVerificationTask,
  "target" | "question" | "suggested_check"
> & {
  rules: Iterable<number>;
  support?: GameplayStatement;
  states?: Iterable<number>;
};

function indices(owner: Owner, values: Iterable<number>) {
  const { allocation } = owner.query;
  allocation?.reserve(256, "draft-verification-indices");
  const seen = new Set<number>(),
    collected: number[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    allocation?.reserve(128, "draft-verification-index");
    seen.add(value);
    collected.push(value);
  }
  return collected;
}
function* rulesMatching(
  owner: Owner,
  predicate: (rule: PendingGameplayRuleSummary) => boolean,
) {
  for (const [index, rule] of owner.query.summaries.entries())
    if (predicate(rule)) yield index;
}
function* statesForRules(owner: Owner, rules: readonly number[]) {
  for (const [index, state] of owner.query.state_summaries.entries())
    if (
      state.related_rules.some((use) => rules.includes(use.rule_summary_index))
    )
      yield index;
}
function* supportIndices(
  owner: Owner,
  rules: readonly number[],
  support: GameplayStatement | undefined,
) {
  if (support !== undefined) {
    const index = owner.statementIndices.get(support);
    if (index === undefined)
      throw new TypeError(
        "Verification support is absent from canonical statements",
      );
    yield index;
  }
  for (const index of rules)
    yield* ruleStatementIndices(owner.query.rule_summaries[index]!);
}
function add(owner: Owner, input: TaskInput) {
  const { allocation } = owner.query;
  allocation?.reserve(512, "draft-verification-task");
  const rule_summary_indices = indices(owner, input.rules),
    state_summary_indices = indices(
      owner,
      input.states ?? statesForRules(owner, rule_summary_indices),
    ),
    statement_indices = indices(
      owner,
      supportIndices(owner, rule_summary_indices, input.support),
    );
  if (statement_indices.length === 0)
    throw new TypeError("Verification tasks require canonical evidence");
  owner.result.push({
    target: input.target,
    status: "unverified",
    question: input.question,
    suggested_check: input.suggested_check,
    statement_indices,
    rule_summary_indices,
    state_summary_indices,
    source_refs: gameplayReferences(
      allocation,
      "draft-verification-task-proof",
      gameplayReferenceValues(
        statement_indices,
        (index) => owner.query.statements[index]!.source_refs,
      ),
    ),
  });
}

function ruleTasks(owner: Owner) {
  const { query, text } = owner,
    { allocation } = query;
  for (const [index] of query.rule_summaries.entries()) {
    allocation?.reserve(128, "draft-verification-rule-target");
    add(owner, {
      target: { type: "rule-behavior", rule_summary_index: index },
      question: text`核查关联视图 ${index + 1} 中保留的输入、状态变化和判断，在游戏中对应什么操作与反馈。`,
      suggested_check:
        "在对应入口和已保留路径条件下，对照规则中的实际读取、写入数值和判断，记录画面或模式反馈；尚无输入关联、未知值和覆盖边界继续保留为未知，不能由这条路径推定其他按键的响应。",
      rules: [index],
    });
  }
}
function controlTasks(owner: Owner) {
  const { query, text } = owner,
    { allocation } = query;
  for (const control of query.game?.controls ?? []) {
    const support = query.control_supports.get(control.id);
    if (support === undefined)
      throw new TypeError("Missing caller control support");
    allocation?.reserve(256, "draft-verification-control-target");
    add(owner, {
      target: {
        type: "control-meaning",
        annotation_id: control.id,
        access_ref: control.access_ref,
        mask: control.mask,
      },
      question: text`核查调用者所称“${control.button}”的作用：${control.description}。读取 ${control.access_ref}，掩码 ${control.mask === null ? "整项读取（未指定掩码）" : control.mask}。`,
      suggested_check:
        "对照该次读取及精确掩码所关联的规则，核查候选动作与状态变化、游戏反馈的对应关系；没有关联规则时先补对应路径，不能借用其他读取或其他掩码的结果。",
      rules: rulesMatching(owner, (rule) =>
        rule.input_uses.some(
          (use) =>
            use.access_ref === control.access_ref && use.mask === control.mask,
        ),
      ),
      support,
    });
  }
}
function* statesForVariable(
  owner: Owner,
  variable: GameplayGameInput["variables"][number],
  support: GameplayStatement,
) {
  for (const [index, state] of owner.query.state_summaries.entries())
    if (
      state.space === variable.space &&
      state.address === variable.address &&
      state.meanings.some(
        (meaning) =>
          meaning.annotation_id === variable.id &&
          owner.query.statements[meaning.statement_index] === support,
      )
    )
      yield index;
}
function stateTasks(owner: Owner) {
  const { query, text } = owner,
    { allocation } = query;
  for (const variable of query.game?.variables ?? []) {
    const support = query.variable_supports.get(variable.id);
    if (support === undefined)
      throw new TypeError("Missing caller variable support");
    allocation?.reserve(
      256 + variable.at_point_ids.length * 64,
      "draft-verification-state-target",
    );
    add(owner, {
      target: {
        type: "state-meaning",
        annotation_id: variable.id,
        space: variable.space,
        address: variable.address,
        at_point_ids: [...variable.at_point_ids],
      },
      question: text`核查调用者所称“${variable.label}”在指定分析点的状态用途：${variable.description}。`,
      suggested_check:
        "对照指定分析点的读取、写入数值和相关判断，再与游戏中的计数、资源或模式反馈比较；同一地址在其他分析点的用途需要另行核查。",
      rules: rulesMatching(owner, (rule) =>
        rule.state_uses.some(
          (use) =>
            use.space === variable.space &&
            use.address === variable.address &&
            variable.at_point_ids.includes(use.at_point_id),
        ),
      ),
      support,
      states: statesForVariable(owner, variable, support),
    });
  }
}
function outcomeTasks(owner: Owner) {
  const { query, text } = owner,
    { allocation } = query;
  for (const outcome of query.game?.outcomes ?? []) {
    const support = query.outcome_supports.get(outcome.id);
    if (support === undefined)
      throw new TypeError("Missing caller outcome support");
    allocation?.reserve(256, "draft-verification-outcome-target");
    add(owner, {
      target: {
        type: "outcome-meaning",
        annotation_id: outcome.id,
        edge_ref: outcome.edge_ref,
        kind: outcome.kind,
      },
      question: text`核查候选${outcomeNames[outcome.kind]}解释：${outcome.description}。`,
      suggested_check:
        "对照原始目标判断及已保留的数值、状态变化，记录是否出现对应的胜负、阶段或重开反馈；程序分支或写入本身不能确认这一游戏含义。",
      rules: rulesMatching(
        owner,
        (rule) =>
          rule.condition_ref === outcome.edge_ref &&
          rule.candidate_results.some((part) => part.statement === support),
      ),
      support,
    });
  }
}
function layoutTasks(owner: Owner) {
  const { query } = owner,
    { allocation } = query;
  for (const [index, statement] of query.statements.entries()) {
    const layout = statement.input_layout;
    if (layout === undefined) continue;
    allocation?.reserve(128, "draft-verification-layout-target");
    add(owner, {
      target: { type: "controller-layout", statement_index: index },
      question: "核查此读取的标准手柄布局，以及设备、采样完成和协议前提。",
      suggested_check:
        "对照该条硬件布局说明的实际读取和掩码，确认设备类型及采样前提；较早和较晚读取分别核查，不能仅凭读取顺序推定按下、松开或独立帧。",
      rules: rulesMatching(owner, (rule) =>
        rule.inputs_and_guards.some(
          (part) =>
            part.statement === statement &&
            gameplayInputLayoutUseMatches(part.input_layout, layout),
        ),
      ),
      support: statement,
    });
  }
}

/** Retain exact producer associations before private uses are removed from the report. */
export function buildGameplayVerificationTasks(
  query: Query,
): GameplayVerificationTask[] {
  query.allocation?.reserve(
    256 + query.statements.length * 128,
    "draft-verification-statement-index",
  );
  const owner: Owner = {
    query,
    statementIndices: new Map(
      query.statements.map((statement, index) => [statement, index]),
    ),
    result: [],
    text: gameplayText(query.allocation, "draft-verification-task-text"),
  };
  ruleTasks(owner);
  controlTasks(owner);
  stateTasks(owner);
  outcomeTasks(owner);
  layoutTasks(owner);
  return owner.result;
}
