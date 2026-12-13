import { expect } from "vitest";

import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type {
  GameplayDraft,
  GameplayRuleSummary,
  GameplayRuleSummaryPart,
  GameplayStatement,
} from "../../src/domain/gameplay/gameplayExplanation.js";

const basisLabels = {
  "static-derivation": "机器推导",
  "caller-interpretation": "调用者解释（待验证）",
  "hardware-layout-hypothesis": "硬件布局假设（待验证）",
};

export function assertSourceReferences(
  source: unknown,
  references: readonly string[],
) {
  for (const reference of references) {
    const value = reference
      .split("/")
      .slice(1)
      .reduce<unknown>((parent, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return parent !== null &&
          typeof parent === "object" &&
          Object.hasOwn(parent, key)
          ? (parent as Record<string, unknown>)[key]
          : undefined;
      }, source);
    expect(value, reference).not.toBeUndefined();
  }
}

/** Select actual machine RAM-effect parts without dropping or rewriting their identities. */
export function machineGameplayEffects(
  report: Pick<CartridgeGameplayReport, "mechanic_graph">,
  parts: readonly GameplayRuleSummaryPart[],
): GameplayRuleSummaryPart[] {
  const effects = new Set(
    report.mechanic_graph.nodes
      .filter((node) => node.kind === "effect")
      .map((node) => node.id),
  );
  return parts.filter(
    (part) =>
      part.basis === "static-derivation" &&
      part.mechanic_node_ids.some((id) => effects.has(id)),
  );
}

function assertSummaryPart(
  draft: GameplayDraft,
  part: GameplayRuleSummaryPart,
  graphNodes: ReadonlySet<string>,
  source: unknown,
) {
  expect(part.text.length).toBeGreaterThan(0);
  expect(draft.draft_text).toContain(
    `【${basisLabels[part.basis]}】${part.text}`,
  );
  expect(part.statement_indices.length).toBeGreaterThan(0);
  expect(new Set(part.statement_indices).size).toBe(
    part.statement_indices.length,
  );
  const sourceRefs = new Set<string>(),
    annotations = new Set<string>(),
    nodes = new Set<string>();
  for (const index of part.statement_indices) {
    expect(Number.isInteger(index)).toBe(true);
    expect(index).toBeGreaterThanOrEqual(0);
    const statement = draft.statements[index];
    expect(statement).toBeDefined();
    if (statement === undefined)
      throw new Error("Summary references a missing canonical statement");
    for (const ref of statement.source_refs) sourceRefs.add(ref);
    for (const annotation of statement.annotation_ids)
      annotations.add(annotation);
    for (const node of statement.mechanic_node_ids) nodes.add(node);
  }
  const expectedLayout = part.input_layout;
  if (expectedLayout !== undefined)
    expect(
      part.statement_indices.some((index) => {
        const layout = draft.statements[index]?.input_layout;
        return (
          layout?.layout === expectedLayout.layout &&
          layout?.access_ref === expectedLayout.access_ref &&
          layout?.mask === expectedLayout.mask
        );
      }),
    ).toBe(true);
  expect(part.source_refs.length).toBeGreaterThan(0);
  for (const ref of part.source_refs) expect(sourceRefs.has(ref)).toBe(true);
  for (const annotation of part.annotation_ids)
    expect(annotations.has(annotation)).toBe(true);
  for (const node of part.mechanic_node_ids) {
    expect(nodes.has(node)).toBe(true);
    expect(graphNodes.has(node)).toBe(true);
  }
  expect(part.verification).toBe(
    part.basis === "static-derivation"
      ? "machine-evidence"
      : "unverified-meaning",
  );
  if (part.basis === "static-derivation")
    expect(part.annotation_ids).toEqual([]);
  assertSourceReferences(source, part.source_refs);
}

function assertLayoutUse(
  report: CartridgeGameplayReport,
  draft: GameplayDraft,
  value: Pick<GameplayStatement, "basis" | "input_layout" | "source_refs">,
) {
  if (value.basis !== "hardware-layout-hypothesis") {
    expect(value.input_layout).toBeUndefined();
    return;
  }
  const use = value.input_layout;
  if (use === undefined)
    throw new Error(
      "A hardware layout explanation lost its actual input identity",
    );
  const input = report.input_candidates.find(
    (candidate) => candidate.access_ref === use.access_ref,
  );
  if (input === undefined)
    throw new Error("A layout explanation names a missing input");
  expect(draft.scope_point_ids).toContain(input.point_id);
  expect(value.source_refs).toContain(use.access_ref);
  expect(input.button_mapping).toBeNull();
  const layout = input.layout_hypotheses.find(
    (layout) => layout.layout === use.layout,
  );
  if (layout === undefined)
    throw new Error("A layout explanation names a missing descriptor");
  expect(
    layout.buttons.some((button) => (button.mask & (use.mask ?? 255)) !== 0),
  ).toBe(true);
}

type StateSummary = GameplayDraft["state_summaries"][number];
function assertStateOverview(
  draft: GameplayDraft,
  state: StateSummary,
  source: unknown,
) {
  expect(state.semantic_role).toBeNull();
  const refs = new Set<string>();
  for (const index of state.statement_indices) {
    const statement = draft.statements[index]!;
    expect(statement).toMatchObject({
      topic: "state",
      basis: "static-derivation",
      verification: "machine-evidence",
      annotation_ids: [],
    });
    expect(statement.mechanic_node_ids).toContain(
      `variable:${state.space}:${state.address}`,
    );
    expect(draft.draft_text).toContain(`【机器推导】${statement.text}`);
    assertSourceReferences(source, statement.source_refs);
    for (const ref of statement.source_refs) refs.add(ref);
  }
  for (const ref of [...state.read_refs, ...state.write_refs])
    expect(refs.has(ref)).toBe(true);
  for (const use of state.condition_uses) {
    expect(draft.scope_point_ids).toContain(use.at_point_id);
    expect(refs.has(use.condition_ref)).toBe(true);
    for (const ref of use.source_refs) expect(refs.has(ref)).toBe(true);
    if (use.relation === "actual-read")
      expect(state.read_refs).toContain(use.access_ref);
    assertSourceReferences(source, use.source_refs);
  }
  for (const meaning of state.meanings) {
    const statement = draft.statements[meaning.statement_index]!;
    expect(statement).toMatchObject({
      topic: "state",
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    });
    expect(statement.annotation_ids).toContain(meaning.annotation_id);
    for (const point of meaning.at_point_ids)
      expect(draft.scope_point_ids).toContain(point);
    expect(draft.draft_text).toContain(
      `【调用者解释（待验证）】${statement.text}`,
    );
  }
  for (const related of state.related_rules) {
    const summary = draft.rule_summaries[related.rule_summary_index];
    expect(summary).toBeDefined();
    expect(related.roles.length).toBeGreaterThan(0);
    expect(new Set(related.roles).size).toBe(related.roles.length);
    expect(draft.draft_text).toContain(
      `关联视图 ${related.rule_summary_index + 1}（`,
    );
  }
  for (const boundary of state.boundaries)
    expect(draft.draft_text).toContain(boundary);
}

function assertGameplayStateSummaries(
  report: CartridgeGameplayReport,
  source: unknown,
) {
  const accesses = new Map(
    report.memory_accesses.map((access) => [access.source_ref, access]),
  );
  for (const draft of report.game_drafts) {
    expect(draft.draft_text).toContain("状态变量速览");
    const scope = new Set(draft.scope_point_ids),
      cells = new Set(
        draft.state_summaries.map((state) => `${state.space}:${state.address}`),
      ),
      physical = report.memory_accesses.filter(
        (access) =>
          scope.has(access.point_id) &&
          access.purpose === "data" &&
          access.address !== null &&
          (access.space === "nes-ram" || access.space === "snes-wram"),
      );
    expect(cells.size).toBe(draft.state_summaries.length);
    for (const access of physical)
      expect(cells.has(`${access.space}:${access.address}`)).toBe(true);
    for (const state of draft.state_summaries) {
      const own = physical.filter(
        (access) =>
          access.space === state.space && access.address === state.address,
      );
      expect(state.read_refs).toEqual(
        own
          .filter((access) => access.kind === "read")
          .map((access) => access.source_ref),
      );
      expect(state.write_refs).toEqual(
        own
          .filter((access) => access.kind === "write")
          .map((access) => access.source_ref),
      );
      expect(state.operation_point_ids).toEqual(
        report.state_changes
          .filter(
            (change) =>
              scope.has(change.point.id) &&
              (change.writes.some((write) =>
                own.some((access) => access.source_ref === write.source_ref),
              ) ||
                (change.operand_reads ?? []).some((operand) =>
                  own.some((access) => access.source_ref === operand.read_ref),
                )),
          )
          .map((change) => change.point.id),
      );
      for (const use of state.condition_uses) {
        const rule = report.conditional_rules.find(
          (rule) => rule.edge_ref === use.condition_ref,
        )!;
        expect(rule.admission).toBe("followed");
        expect(scope.has(rule.branch.id)).toBe(true);
        expect(rule.condition.subjects).toContainEqual({
          kind: "state-variable",
          space: state.space,
          address: state.address,
          at_point_id: use.at_point_id,
          access_ref: use.access_ref,
          relation: use.relation,
          role: use.role,
          mask: use.mask,
          byte_position: use.byte_position,
          source_refs: expect.any(Array),
        });
        if (use.relation === "actual-read")
          expect(scope.has(accesses.get(use.access_ref!)!.point_id)).toBe(true);
      }
      assertStateOverview(draft, state, source);
    }
  }
}

type VerificationTask = GameplayDraft["verification_tasks"][number];
function ruleParts(summary: GameplayDraft["rule_summaries"][number]) {
  return [
    ...summary.inputs_and_guards,
    ...summary.state_changes,
    summary.condition,
    ...summary.candidate_results,
  ];
}

function assertVerificationTarget(
  report: CartridgeGameplayReport,
  draft: GameplayDraft,
  task: VerificationTask,
) {
  const target = task.target;
  switch (target.type) {
    case "control-meaning": {
      const input = report.input_candidates.find(
        (input) => input.access_ref === target.access_ref,
      )!;
      expect(input).toBeDefined();
      expect(task.source_refs).toContain(target.access_ref);
      expect(
        task.statement_indices.some((index) => {
          const statement = draft.statements[index]!;
          return (
            statement.topic === "controls" &&
            statement.basis === "caller-interpretation" &&
            statement.annotation_ids.includes(target.annotation_id) &&
            statement.mechanic_node_ids.includes(
              `input:${target.access_ref}`,
            ) &&
            statement.source_refs.includes(target.access_ref)
          );
        }),
      ).toBe(true);
      for (const index of task.rule_summary_indices)
        expect(
          ruleParts(draft.rule_summaries[index]!).some((part) =>
            part.annotation_ids.includes(target.annotation_id),
          ),
        ).toBe(true);
      break;
    }
    case "state-meaning": {
      expect(
        task.statement_indices.some((index) => {
          const statement = draft.statements[index]!;
          return (
            statement.topic === "state" &&
            statement.basis === "caller-interpretation" &&
            statement.annotation_ids.includes(target.annotation_id) &&
            statement.mechanic_node_ids.includes(
              `variable:${target.space}:${target.address}`,
            )
          );
        }),
      ).toBe(true);
      for (const point of target.at_point_ids)
        expect(draft.scope_point_ids).toContain(point);
      if (task.state_summary_indices.length === 0)
        expect(task.rule_summary_indices).toEqual([]);
      for (const index of task.state_summary_indices) {
        const state = draft.state_summaries[index]!;
        expect(state).toMatchObject({
          space: target.space,
          address: target.address,
        });
        const meaning = state.meanings.find(
          (meaning) => meaning.annotation_id === target.annotation_id,
        )!;
        expect(meaning).toBeDefined();
        expect(meaning.at_point_ids).toEqual(target.at_point_ids);
        expect(task.statement_indices).toContain(meaning.statement_index);
        for (const rule of task.rule_summary_indices)
          expect(
            state.related_rules.some(
              (related) => related.rule_summary_index === rule,
            ),
          ).toBe(true);
      }
      break;
    }
    case "outcome-meaning": {
      const rule = report.conditional_rules.find(
        (rule) => rule.edge_ref === target.edge_ref,
      )!;
      expect(rule.admission).toBe("followed");
      expect(draft.scope_point_ids).toContain(rule.branch.id);
      expect(task.source_refs).toContain(target.edge_ref);
      expect(
        task.statement_indices.some((index) => {
          const statement = draft.statements[index]!;
          return (
            statement.basis === "caller-interpretation" &&
            statement.annotation_ids.includes(target.annotation_id) &&
            statement.mechanic_node_ids.includes(
              `condition:${target.edge_ref}`,
            ) &&
            statement.source_refs.includes(target.edge_ref)
          );
        }),
      ).toBe(true);
      for (const index of task.rule_summary_indices) {
        const summary = draft.rule_summaries[index]!;
        expect(summary.condition_ref).toBe(target.edge_ref);
        expect(
          summary.candidate_results.some((part) =>
            part.annotation_ids.includes(target.annotation_id),
          ),
        ).toBe(true);
      }
      break;
    }
    case "controller-layout": {
      const statement = draft.statements[target.statement_index]!;
      expect(task.statement_indices).toContain(target.statement_index);
      expect(statement).toMatchObject({
        basis: "hardware-layout-hypothesis",
        verification: "unverified-meaning",
        annotation_ids: [],
      });
      assertLayoutUse(report, draft, statement);
      const layout = statement.input_layout!;
      expect(layout).toBeDefined();
      for (const index of task.rule_summary_indices)
        expect(
          draft.rule_summaries[index]!.inputs_and_guards.some(
            (part) =>
              part.input_layout?.access_ref === layout.access_ref &&
              part.input_layout.layout === layout.layout &&
              part.input_layout.mask === layout.mask,
          ),
        ).toBe(true);
      break;
    }
    case "rule-behavior":
      expect(task.rule_summary_indices).toContain(target.rule_summary_index);
      expect(draft.rule_summaries[target.rule_summary_index]).toBeDefined();
      break;
  }
}

function verificationSupportReferences(
  draft: GameplayDraft,
  task: VerificationTask,
) {
  const refs = new Set<string>();
  for (const index of task.statement_indices) {
    expect(draft.statements[index]).toBeDefined();
    for (const ref of draft.statements[index]!.source_refs) refs.add(ref);
  }
  for (const index of task.rule_summary_indices)
    expect(draft.rule_summaries[index]).toBeDefined();
  for (const index of task.state_summary_indices)
    expect(draft.state_summaries[index]).toBeDefined();
  return refs;
}

function assertGameplayVerificationTasks(
  report: CartridgeGameplayReport,
  source: unknown,
) {
  for (const draft of report.game_drafts) {
    expect(draft.draft_text).toContain("待核查清单");
    for (const [index] of draft.rule_summaries.entries())
      expect(
        draft.verification_tasks.some(
          (task) =>
            task.target.type === "rule-behavior" &&
            task.target.rule_summary_index === index,
        ),
      ).toBe(true);
    for (const task of draft.verification_tasks) {
      expect(task.status).toBe("unverified");
      expect(task.question.length).toBeGreaterThan(0);
      expect(task.suggested_check.length).toBeGreaterThan(0);
      expect(draft.draft_text).toContain(task.question);
      expect(draft.draft_text).toContain(task.suggested_check);
      expect(task.statement_indices.length).toBeGreaterThan(0);
      const refs = verificationSupportReferences(draft, task);
      for (const indices of [
        task.statement_indices,
        task.rule_summary_indices,
        task.state_summary_indices,
      ]) {
        expect(new Set(indices).size).toBe(indices.length);
        for (const index of indices)
          expect(Number.isInteger(index) && index >= 0).toBe(true);
      }
      expect(task.source_refs.length).toBeGreaterThan(0);
      expect(new Set(task.source_refs).size).toBe(task.source_refs.length);
      expect(new Set(task.source_refs)).toEqual(refs);
      assertSourceReferences(source, task.source_refs);
      assertVerificationTarget(report, draft, task);
    }
  }
}

function summaryMemoryQualification(
  report: CartridgeGameplayReport,
  draft: GameplayDraft,
  summary: GameplayRuleSummary,
): GameplayRuleSummary["qualification"] {
  if (summary.relation === "condition") return null;
  const ids = new Set<string>(),
    refs = new Set<string>();
  for (const index of summary.condition.statement_indices) {
    const statement = draft.statements[index];
    expect(statement).toBeDefined();
    if (statement === undefined) throw new Error("Missing summary owner");
    for (const id of statement.mechanic_node_ids) ids.add(id);
    for (const ref of statement.source_refs) refs.add(ref);
  }
  const nodes = new Map(
      report.mechanic_graph.nodes.map((node) => [node.id, node]),
    ),
    flows = [
      ...report.memory_flows,
      ...(report.value_provenance?.address_selections ?? []).flatMap(
        (selection) =>
          selection.addressing_mode === "indirect"
            ? selection.pointer.reads.flatMap((slot) =>
                slot.flow === null ? [] : [slot.flow],
              )
            : [],
      ),
    ],
    qualifications = new Set<
      NonNullable<GameplayRuleSummary["qualification"]>
    >();
  for (const link of report.mechanic_graph.links) {
    if (
      link.kind !== "reaching-write" ||
      !ids.has(link.from) ||
      !ids.has(link.to)
    )
      continue;
    const writer = nodes.get(link.from),
      reader = nodes.get(link.to),
      flow = flows.find(
        (candidate) =>
          writer?.kind === "memory-write" &&
          reader?.kind === "memory-read" &&
          writer.point_id === candidate.write_point_id &&
          reader.point_id === candidate.read_point_id &&
          writer.space === candidate.space &&
          reader.space === candidate.space &&
          writer.address === candidate.address &&
          reader.address === candidate.address &&
          writer.source_refs.includes(candidate.write_ref) &&
          reader.source_refs.includes(candidate.read_ref),
      );
    expect(flow).toBeDefined();
    if (flow === undefined) throw new Error("Missing original summary flow");
    expect(refs.has(flow.write_ref)).toBe(true);
    expect(refs.has(flow.read_ref)).toBe(true);
    expect(link.relation).toBe(flow.qualification);
    qualifications.add(flow.qualification);
  }
  if (summary.relation === "memory-flow")
    expect(qualifications.size).toBeGreaterThan(0);
  if (qualifications.size === 0) return null;
  if (qualifications.size === 1) return [...qualifications][0]!;
  expect(qualifications.has("conditional-trace-last-writer")).toBe(false);
  return "local-join-last-writer";
}

/** Every association stays scoped and backed by the unchanged canonical facts. */
function assertGameplayRuleSummaries(
  report: CartridgeGameplayReport,
  source: unknown,
) {
  const graphNodes = new Set(
    report.mechanic_graph.nodes.map((node) => node.id),
  );
  for (const draft of report.game_drafts) {
    for (const statement of draft.statements)
      assertLayoutUse(report, draft, statement);
    const rules = report.conditional_rules.filter(
      (rule) =>
        rule.admission === "followed" &&
        draft.scope_point_ids.includes(rule.branch.id),
    );
    for (const rule of rules)
      if (rule.effects.length > 0 || rule.condition.subjects.length > 0)
        expect(
          draft.rule_summaries.filter(
            (summary) =>
              summary.relation === "condition" &&
              summary.condition_ref === rule.edge_ref,
          ),
        ).toHaveLength(1);
    for (const summary of draft.rule_summaries) {
      const rule = rules.find(
        (rule) => rule.edge_ref === summary.condition_ref,
      );
      expect(rule, summary.condition_ref).toBeDefined();
      expect(summary.condition.source_refs).toContain(summary.condition_ref);
      expect(summary.qualification).toBe(
        summaryMemoryQualification(report, draft, summary),
      );
      expect(new Set(summary.boundaries).size).toBe(summary.boundaries.length);
      for (const boundary of summary.boundaries) {
        expect(boundary.length).toBeGreaterThan(0);
        expect(draft.draft_text).toContain(boundary);
      }
      for (const part of [
        ...summary.inputs_and_guards,
        ...summary.state_changes,
        summary.condition,
        ...summary.candidate_results,
      ]) {
        assertSummaryPart(draft, part, graphNodes, source);
        assertLayoutUse(report, draft, part);
      }
      for (const candidate of summary.candidate_results) {
        expect(candidate.basis).toBe("caller-interpretation");
        expect(candidate.verification).toBe("unverified-meaning");
        expect(candidate.annotation_ids.length).toBeGreaterThan(0);
        expect(candidate.source_refs).toContain(summary.condition_ref);
      }
    }
  }
}

/** Verify the chapter view without replacing its canonical facts or evidence. */
export function assertGameplayDraftSections(
  report: CartridgeGameplayReport,
  source: unknown,
) {
  assertGameplayRuleSummaries(report, source);
  assertGameplayStateSummaries(report, source);
  assertGameplayVerificationTasks(report, source);
  const basisLabels = {
    "static-derivation": "机器推导",
    "caller-interpretation": "调用者解释（待验证）",
    "hardware-layout-hypothesis": "硬件布局假设（待验证）",
  };
  for (const draft of report.game_drafts) {
    expect(draft.sections.map((section) => section.topic)).toEqual([
      "objective",
      "controls",
      "state",
      "mechanic",
      "progression",
      "win-loss",
    ]);
    const statements: number[] = [],
      questions: number[] = [];
    let previousHeading = -1;
    for (const section of draft.sections) {
      expect(section.title.length).toBeGreaterThan(0);
      const heading = draft.draft_text.indexOf(
        `\n${section.title}\n`,
        previousHeading + 1,
      );
      expect(heading).toBeGreaterThan(previousHeading);
      previousHeading = heading;
      for (const index of section.statement_indices) {
        expect(Number.isInteger(index)).toBe(true);
        expect(index).toBeGreaterThanOrEqual(0);
        const statement = draft.statements[index];
        expect(statement?.topic).toBe(section.topic);
        if (statement === undefined)
          throw new Error("Missing canonical statement");
        expect(draft.draft_text).toContain(
          `【${basisLabels[statement.basis]}】${statement.text}`,
        );
        expect(statement.verification).toBe(
          statement.basis === "static-derivation"
            ? "machine-evidence"
            : "unverified-meaning",
        );
        statements.push(index);
      }
      for (const index of section.question_indices) {
        expect(Number.isInteger(index)).toBe(true);
        expect(index).toBeGreaterThanOrEqual(0);
        const question = draft.unresolved_questions[index];
        expect(question).toBeDefined();
        if (question !== undefined)
          expect(draft.draft_text).toContain(question);
        questions.push(index);
      }
    }
    expect(statements.toSorted((a, b) => a - b)).toEqual(
      draft.statements.map((_, index) => index),
    );
    expect(questions.toSorted((a, b) => a - b)).toEqual(
      draft.unresolved_questions.map((_, index) => index),
    );
    expect(draft.coverage.source_status).toBe(report.coverage.source_status);
    for (const field of [
      "frontier_refs",
      "pending_refs",
      "unassigned_frontier_refs",
      "unassigned_pending_refs",
    ] as const) {
      expect(new Set(draft.coverage[field]).size).toBe(
        draft.coverage[field].length,
      );
      const original = field.includes("frontier")
        ? report.coverage.frontier_refs
        : report.coverage.pending_refs;
      for (const ref of draft.coverage[field]) expect(original).toContain(ref);
    }
    expect(
      draft.coverage.frontier_refs.some((ref) =>
        draft.coverage.unassigned_frontier_refs.includes(ref),
      ),
    ).toBe(false);
    expect(
      draft.coverage.pending_refs.some((ref) =>
        draft.coverage.unassigned_pending_refs.includes(ref),
      ),
    ).toBe(false);
    const references = [
      ...draft.coverage.frontier_refs,
      ...draft.coverage.pending_refs,
      ...draft.coverage.unresolved_transfer_refs,
      ...draft.coverage.unassigned_frontier_refs,
      ...draft.coverage.unassigned_pending_refs,
    ];
    for (const reference of references) {
      const value = reference
        .split("/")
        .slice(1)
        .reduce<unknown>((parent, part) => {
          const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
          return parent !== null &&
            typeof parent === "object" &&
            Object.hasOwn(parent, key)
            ? (parent as Record<string, unknown>)[key]
            : undefined;
        }, source);
      expect(value, reference).not.toBeUndefined();
    }
    expect(draft.whole_game_rules_complete).toBe(false);
    expect(draft.meaning_verification).toBe("unverified");
  }
}
