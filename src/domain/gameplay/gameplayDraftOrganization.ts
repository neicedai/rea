import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type {
  GameplayDraft,
  GameplayGameInput,
  GameplayRuleSummary,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type { GameplayCausalStop } from "./gameplayCausalSlice.js";
import { gameplayStateSummariesText } from "./gameplayStateSummaryText.js";
import { gameplayVerificationTasksText } from "./gameplayVerificationTaskText.js";
import { gameplayRuleReadingText } from "./gameplayRuleReadingText.js";

type Topic = GameplayStatement["topic"];
type Rule = CartridgeGameplayReport["conditional_rules"][number];
export interface GameplayDraftFacts {
  input_reads: number;
  input_writes: number;
  unlinked_input_reads: number;
  unlinked_input_writes: number;
  direct_input_conditions: boolean;
  copied_input_conditions: boolean;
  updated_input_conditions: boolean;
  result_bit_relations: number;
  trusted_samples: number;
  layout_statements: number;
  state_accesses: number;
  retained_nonstack_ram_accesses: number;
  rule_count: number;
  update_boundaries: readonly GameplayCausalStop[];
}
type Clues = Pick<
  CartridgeGameplayReport,
  | "input_candidates"
  | "memory_accesses"
  | "input_result_links"
  | "input_bit_links"
  | "input_pair_links"
>;

/** Count already admitted owners; this never repeats a flow or arithmetic traversal. */
export function gameplayScopedDraftFacts(query: {
  clues: Clues;
  rules: readonly Rule[];
  scope: ReadonlySet<string>;
  input_write_refs: readonly string[];
  copied_input_refs: readonly string[];
  updated_input_refs: readonly string[];
  layout_statements: number;
  update_boundaries: readonly GameplayCausalStop[];
}): GameplayDraftFacts {
  const inputs = new Map(
    query.clues.input_candidates
      .filter((input) => query.scope.has(input.point_id))
      .map((input) => [input.access_ref, input]),
  );
  const direct = new Set(
    query.rules.flatMap((rule) =>
      rule.condition.subjects.flatMap((subject) =>
        subject.kind === "input-read" &&
        subject.mask !== 0 &&
        query.scope.has(subject.at_point_id) &&
        inputs.has(subject.access_ref)
          ? [subject.access_ref]
          : [],
      ),
    ),
  );
  const linked = new Set([
    ...direct,
    ...query.copied_input_refs,
    ...query.updated_input_refs,
  ]);
  const ramAccesses = query.clues.memory_accesses.filter(
    (access) =>
      query.scope.has(access.point_id) &&
      access.purpose !== "stack" &&
      (access.space === "nes-ram" || access.space === "snes-wram"),
  );
  return {
    input_reads: inputs.size,
    input_writes: query.input_write_refs.length,
    unlinked_input_reads: [...inputs.keys()].filter((ref) => !linked.has(ref))
      .length,
    unlinked_input_writes: new Set(
      query.input_write_refs.filter((ref) => !linked.has(ref)),
    ).size,
    direct_input_conditions: direct.size > 0,
    copied_input_conditions: query.copied_input_refs.length > 0,
    updated_input_conditions: query.updated_input_refs.length > 0,
    result_bit_relations:
      [
        ...query.clues.input_result_links,
        ...query.clues.input_bit_links,
      ].filter(
        (link) =>
          query.scope.has(link.input_point_id) &&
          query.scope.has(link.write_point_id),
      ).length +
      query.clues.input_pair_links.filter(
        (link) =>
          query.scope.has(link.earlier_input_point_id) &&
          query.scope.has(link.later_input_point_id) &&
          query.scope.has(link.write_point_id),
      ).length,
    trusted_samples: [...inputs.values()].filter(
      (input) => input.button_mapping !== null,
    ).length,
    layout_statements: query.layout_statements,
    state_accesses: ramAccesses.filter((access) => access.purpose === "data")
      .length,
    retained_nonstack_ram_accesses: ramAccesses.length,
    rule_count: query.rules.length,
    update_boundaries: query.update_boundaries,
  };
}

type Question = { topic: Topic; text: string };
function meaningQuestions(
  game: GameplayGameInput | undefined,
  facts: GameplayDraftFacts,
): Question[] {
  return [
    {
      topic: "objective",
      text:
        game === undefined
          ? "游戏或模式归属尚未确认；入口数量不代表游戏数量。"
          : "游戏名称与归属来自调用者，尚未独立确认。",
    },
    {
      topic: "objective",
      text:
        game?.objective == null
          ? "本范围尚无可确认的目标说明。"
          : "需验证调用者给出的目标解释与实际条件、状态变化之间的关系。",
    },
    {
      topic: "state",
      text: game?.variables.length
        ? "调用者的状态标签仅适用于指定分析点，其游戏用途仍待独立验证。"
        : facts.state_accesses > 0
          ? "已保留的 RAM 单元及变化尚未被确认为得分、生命、资源或阶段变量。"
          : facts.retained_nonstack_ram_accesses > 0
            ? "已保留非栈 RAM 访问记录；这不单独确定其游戏状态用途或 CPU 指令效果。"
            : "本范围尚无可解释为游戏状态的 RAM 读取或变化证据。",
    },
    {
      topic: "progression",
      text: game?.outcomes.some(
        (outcome) =>
          outcome.kind === "progression" || outcome.kind === "restart",
      )
        ? "推进或重开含义来自调用者，仍需验证真实阶段变化或模式切换。"
        : "本范围哪些状态变化构成阶段或关卡推进，尚无已确认解释。",
    },
    {
      topic: "mechanic",
      text: "哪些输入动作和状态变化构成玩家反复进行的核心操作，尚待验证。共享变量节点本身不证明跨版本因果关系。",
    },
    {
      topic: "win-loss",
      text: game?.outcomes.some(
        (outcome) => outcome.kind === "win" || outcome.kind === "loss",
      )
        ? "胜负解释是调用者候选；条件成立或写入值本身尚未验证胜负语义。"
        : "尚无具体胜负解释；状态写入或程序停止本身不能确定胜负。",
    },
  ];
}
function inputQuestions(facts: GameplayDraftFacts): Question[] {
  const questions: Question[] = [];
  if (facts.input_reads === 0)
    questions.push({
      topic: "controls",
      text: "本范围尚未保留输入读取证据，需要核查相关入口与路径。",
    });
  else
    questions.push({
      topic: "controls",
      text:
        facts.trusted_samples > 0
          ? "已知按键身份仅适用于原手柄模型下的条件化追踪样本；游戏动作及其他输入时序仍待验证。"
          : facts.layout_statements > 0
            ? "标准布局的设备、采样完成和协议前提尚未验证，候选位不能视为已确认动作。"
            : "输入读取尚未对应已确认的按键或游戏动作。",
    });
  if (facts.unlinked_input_writes > 0)
    questions.push({
      topic: "mechanic",
      text: "已证明输入写入状态，但尚未保留该来源被后续判断使用的实际读写链。",
    });
  else if (facts.unlinked_input_reads > 0)
    questions.push({
      topic: "mechanic",
      text: "尚未证明输入读取与本范围后续判断之间的局部来源链。",
    });
  if (facts.updated_input_conditions || facts.result_bit_relations > 0)
    questions.push({
      topic: "mechanic",
      text:
        facts.result_bit_relations > 0
          ? "已保留部分结果位方程；其余位关系、尚未保留的运算输入及整个判断对不同按键的响应仍待验证。"
          : "已串联保留的更新操作数来源；更新后的具体位贡献、尚未保留的其他运算输入及反事实按键作用仍未证明。",
    });
  return questions;
}
function coverageQuestions(
  coverage: GameplayDraft["coverage"],
  facts: GameplayDraftFacts,
): Question[] {
  const result: Question[] = [];
  if (coverage.source_status === "unavailable")
    result.push({
      topic: "mechanic",
      text: "源分析不可用，无法据此确定本范围的实际执行规则。",
    });
  else if (
    facts.input_reads === 0 &&
    facts.retained_nonstack_ram_accesses === 0 &&
    facts.rule_count === 0
  )
    result.push({
      topic: "mechanic",
      text: "本范围尚无输入、RAM 状态变化或条件规则等独立机器线索；调用者目标或解释不能补足此证据。",
    });
  if (coverage.frontier_refs.length > 0)
    result.push({
      topic: "mechanic",
      text: `本范围保留 ${coverage.frontier_refs.length} 项停止或边界记录，需核对原因及其对玩法说明的影响；不能据此判定玩法已完整覆盖或已达成胜负。`,
    });
  if (
    coverage.pending_refs.length + coverage.unresolved_transfer_refs.length >
    0
  )
    result.push({
      topic: "mechanic",
      text: `本范围保留 ${coverage.pending_refs.length} 项待处理记录和 ${coverage.unresolved_transfer_refs.length} 项未解析转移，需继续覆盖这些相关路径。`,
    });
  if (
    coverage.unassigned_frontier_refs.length +
      coverage.unassigned_pending_refs.length >
    0
  )
    result.push({
      topic: "mechanic",
      text: "源分析另有归属未确定的边界或待处理记录；目前不能判断其是否影响本范围。",
    });
  const stops = new Set(facts.update_boundaries.map((stop) => stop.reason));
  if (stops.has("missing-flow") || stops.has("missing-operands"))
    result.push({
      topic: "mechanic",
      text: "部分更新操作数的来源证明未完整保留，不能跨越缺失的读写关系补链。",
    });
  if (stops.has("uncertain-write"))
    result.push({
      topic: "state",
      text: "部分上游写入是否发生尚未确定，不能当作必然状态变化。",
    });
  if (stops.has("cycle"))
    result.push({
      topic: "mechanic",
      text: "部分上游来源形成循环，循环更新顺序尚未展开。",
    });
  return result;
}

const titles: Record<Topic, string> = {
  objective: "目标",
  controls: "按键与输入",
  state: "状态变量与变化",
  mechanic: "关联规则",
  progression: "推进与重开",
  "win-loss": "胜负",
};
const basisLabels: Record<GameplayStatement["basis"], string> = {
  "static-derivation": "机器推导",
  "caller-interpretation": "调用者解释（待验证）",
  "hardware-layout-hypothesis": "硬件布局假设（待验证）",
};

type GameplayDraftOrganizationQuery = {
  title: string;
  game: GameplayGameInput | undefined;
  statements: readonly GameplayStatement[];
  play_guide?: string;
  rule_summaries?: readonly GameplayRuleSummary[];
  state_summaries?: readonly GameplayDraft["state_summaries"][number][];
  verification_tasks?: readonly GameplayDraft["verification_tasks"][number][];
  coverage: GameplayDraft["coverage"];
  facts: GameplayDraftFacts;
  allocation?: GameplayAllocation | undefined;
};

function gameplayDraftSectionsText(
  query: Pick<GameplayDraftOrganizationQuery, "statements" | "allocation">,
  sections: GameplayDraft["sections"],
  questions: readonly Question[],
): string {
  query.allocation?.reserve(
    256 +
      sections.reduce(
        (bytes, section) =>
          bytes +
          128 +
          (section.statement_indices.length + section.question_indices.length) *
            128,
        0,
      ),
    "draft-section-text-items",
  );
  return gameplayJoin(
    query.allocation,
    "draft-sections-text",
    sections.map((section) => {
      return gameplayJoin(
        query.allocation,
        "draft-section-text",
        [
          section.title,
          "\n",
          section.statement_indices.length === 0
            ? "本章尚无已保留说明；不代表对应玩法不存在。"
            : gameplayJoin(
                query.allocation,
                "draft-statements-text",
                section.statement_indices.map((index) => {
                  const statement = query.statements[index]!;
                  return gameplayJoin(
                    query.allocation,
                    "draft-statement-text",
                    [
                      gameplayText(
                        query.allocation,
                        "draft-statement-number",
                      )`原始说明 ${index + 1}【${basisLabels[statement.basis]}】`,
                      statement.text,
                    ],
                    "",
                  );
                }),
                "\n",
              ),
          "\n待确认：",
          gameplayJoin(
            query.allocation,
            "draft-questions-text",
            section.question_indices.map((index) => questions[index]!.text),
            "；",
          ),
        ],
        "",
      );
    }),
    "\n\n",
  );
}

/** Sections reference the unchanged canonical lists; organization never discards a fact. */
export function organizeGameplayDraft(query: GameplayDraftOrganizationQuery) {
  const questions = [
    ...meaningQuestions(query.game, query.facts),
    ...inputQuestions(query.facts),
    ...coverageQuestions(query.coverage, query.facts),
  ];
  const section = <T extends Topic>(topic: T) => ({
    topic,
    title: titles[topic],
    statement_indices: query.statements.flatMap((statement, index) =>
      statement.topic === topic ? [index] : [],
    ),
    question_indices: questions.flatMap((question, index) =>
      question.topic === topic ? [index] : [],
    ),
  });
  const sections: GameplayDraft["sections"] = [
    section("objective"),
    section("controls"),
    section("state"),
    section("mechanic"),
    section("progression"),
    section("win-loss"),
  ];
  const body = gameplayDraftSectionsText(query, sections, questions);

  return {
    sections,
    unresolved_questions: questions.map((question) => question.text),
    draft_text: gameplayJoin(
      query.allocation,
      "draft-text",
      [
        ...(query.play_guide === undefined ? [] : [query.play_guide, "\n\n"]),
        query.title,
        `\n玩法说明草稿：${query.game === undefined ? "游戏归属尚未确认。" : "名称、归属及玩法含义由调用者提供，仍待验证。"}\n`,
        gameplayRuleReadingText(
          query.rule_summaries ?? [],
          query.statements,
          query.allocation,
        ),
        "\n\n",
        gameplayStateSummariesText(
          query.state_summaries ?? [],
          query.allocation,
        ),
        "\n\n",
        gameplayVerificationTasksText(
          query.verification_tasks ?? [],
          query.allocation,
        ),
        "\n\n",
        body,
      ],
      "",
    ),
  };
}
