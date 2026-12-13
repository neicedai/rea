import { assertSourceReferences } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";
import { expect, it } from "vitest";
import {
  gameplayRegisterValueGame,
  type GameplayRegisterValueKind,
} from "../../../tests/fixtures/cartridgeGameplayRegisterValueCartridges.js";
import { registerValueEvidence } from "../../../tests/fixtures/cartridgeGameplayRegisterValueEvidence.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

function analyze(scenario: Awaited<ReturnType<typeof registerValueEvidence>>) {
  const plain = analyzeCartridgeGameplayValidated({ source: scenario.parent });
  if (!plain.ok) throw plain.error;
  const initial = cartridgeGameplayReportSchema.parse(
      plain.value.normalized_result,
    ),
    game = gameplayRegisterValueGame(initial, scenario.fixture),
    result = analyzeCartridgeGameplayValidated({
      source: scenario.parent,
      games: [game],
    });
  if (!result.ok) throw result.error;
  return {
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
    evidence: result.value,
    game,
  };
}

for (const platform of ["nes", "snes"] as const)
  for (const kind of ["add", "subtract", "copy", "same-value-clobber"] as const)
    it(`connects original ${platform} ${kind} register values to a scoped threshold without changing store or input-bit semantics`, async () => {
      const scenario = await registerValueEvidence(platform, kind),
        snapshot = JSON.stringify(scenario.parent),
        { report, evidence, game } = analyze(scenario),
        draft = report.game_drafts[0]!,
        terminal = draft.rule_summaries.filter(
          (summary) => summary.condition_ref === game.outcomes[0]!.edge_ref,
        ),
        chain = terminal.find(
          (summary) => summary.relation === "state-update-chain",
        ),
        store = report.state_changes.find(
          (change) => change.point.address === scenario.fixture.addresses.store,
        )!;
      expect(store.operation).toBe("store");
      expect(store.operand_reads).toBeNull();
      expect(store.write_facts.every((fact) => fact.phase === "store")).toBe(
        true,
      );
      expect(evidence.subject).toEqual(scenario.parent.subject);
      expect(evidence.evidence_links).toEqual([scenario.parent.evidence_id]);
      expect(JSON.stringify(scenario.parent)).toBe(snapshot);
      const provenance = report.value_provenance!;
      expect(provenance.qualification).toBe(
        platform === "nes"
          ? "conditional-trace-register-value"
          : "local-discovery-register-value",
      );
      expect(provenance.nodes.length).toBeGreaterThan(0);
      for (const node of provenance.nodes)
        assertSourceReferences(scenario.raw, node.source_refs);
      for (const binding of provenance.stores)
        assertSourceReferences(scenario.raw, binding.source_refs);
      if (kind === "same-value-clobber") {
        expect(chain).toBeUndefined();
        expect(
          provenance.nodes.some((node) => node.kind === "arithmetic"),
        ).toBe(false);
      } else {
        expect(chain).toBeDefined();
        expect(
          chain!.inputs_and_guards.map((part) => part.text).join(" "),
        ).toContain("CurrentAction");
        expect(chain!.candidate_results).toContainEqual(
          expect.objectContaining({
            annotation_ids: ["candidate"],
            verification: "unverified-meaning",
          }),
        );
        if (kind === "copy") {
          expect(
            chain!.state_changes.map((part) => part.text).join(" "),
          ).toContain("递增");
          expect(
            provenance.nodes.some((node) => node.kind === "arithmetic"),
          ).toBe(false);
        } else {
          const arithmetic = provenance.nodes.find(
            (node) => node.kind === "arithmetic",
          );
          expect(arithmetic).toMatchObject({
            operator: kind === "subtract" ? "SBC" : "ADC",
            width_bits: 8,
            carry_in: kind === "subtract",
            decimal_mode: false,
            before: [{ value: 2 }],
            operand: [{ value: 1 }],
            result: [{ value: scenario.fixture.expected }],
          });
          expect(report.mechanic_graph.nodes).toContainEqual(
            expect.objectContaining({
              kind: "value",
              point_id: arithmetic!.point_id,
            }),
          );
          expect(
            chain!.state_changes.map((part) => part.text).join(" "),
          ).toContain(kind === "subtract" ? "SBC" : "ADC");
        }
      }
      for (const statement of draft.statements) {
        assertSourceReferences(scenario.raw, statement.source_refs);
        if (
          statement.basis === "caller-interpretation" ||
          statement.basis === "hardware-layout-hypothesis"
        )
          expect(statement.verification).toBe("unverified-meaning");
      }
      expect(draft.meaning_verification).toBe("unverified");
      expect(draft.whole_game_rules_complete).toBe(false);
      const selected = structuredClone(game),
        rule = report.conditional_rules.find(
          (rule) => rule.edge_ref === game.outcomes[0]!.edge_ref,
        )!;
      selected.id = "terminal-only";
      selected.entry_point_ids = [rule.branch.id];
      selected.controls = [];
      selected.variables = [];
      const scoped = analyzeCartridgeGameplayValidated({
        source: scenario.parent,
        games: [selected],
      });
      if (!scoped.ok) throw scoped.error;
      const scopedDraft = cartridgeGameplayReportSchema.parse(
        scoped.value.normalized_result,
      ).game_drafts[0]!;
      expect(scopedDraft.draft_text).not.toContain("CurrentAction");
      expect(
        scopedDraft.rule_summaries.some(
          (summary) => summary.relation === "state-update-chain",
        ),
      ).toBe(false);
    });

async function unaryWorkflow(
  platform: "nes" | "snes",
  kind: GameplayRegisterValueKind,
) {
  const scenario = await registerValueEvidence(platform, kind),
    original = JSON.stringify(scenario.parent),
    { report, game } = analyze(scenario),
    draft = report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === game.outcomes[0]!.edge_ref &&
        summary.relation === "state-update-chain",
    ),
    nodes = report.value_provenance!.nodes,
    unary = nodes.find((node) => node.kind === "unary");
  expect(JSON.stringify(scenario.parent)).toBe(original);
  if (kind === "unary-clobber") {
    expect(unary).toBeUndefined();
    expect(chain).toBeUndefined();
    expect(nodes.some((node) => node.kind === "arithmetic")).toBe(false);
    return;
  }
  if (unary?.kind !== "unary")
    throw new Error("Missing original unary operation");
  expect(unary).toMatchObject({
    kind: "unary",
    operator:
      kind === "rotate"
        ? "ROL"
        : kind === "index"
          ? "INX"
          : kind === "accumulator-increment"
            ? "INC"
            : "ASL",
    register: kind === "index" ? "x" : "a",
    width_bits: 8,
    model: platform === "nes" ? "nes-2a03" : "snes-65c816",
    before: [{ value: 3 }],
    result: [{ value: scenario.fixture.expected - 1 }],
    carry_in: kind === "rotate" ? false : null,
  });
  expect(chain).toBeDefined();
  const stateText = chain!.state_changes.map((part) => part.text).join(" ");
  expect(stateText).toContain(unary.operator);
  expect(stateText).toContain("递增");
  expect(chain!.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "CurrentAction",
  );
  expect(chain!.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(
    report.memory_flows.some(
      (flow) =>
        report.points.find((point) => point.id === flow.read_point_id)
          ?.address === scenario.fixture.addresses.operand &&
        report.points.find((point) => point.id === flow.write_point_id)
          ?.address === scenario.fixture.addresses.increment,
    ),
  ).toBe(true);
  for (const node of nodes)
    assertSourceReferences(scenario.raw, node.source_refs);
  const store = report.state_changes.find(
    (change) => change.point.address === scenario.fixture.addresses.store,
  )!;
  expect(store).toMatchObject({ operation: "store", operand_reads: null });
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
}
for (const platform of ["nes", "snes"] as const)
  for (const kind of ["shift", "rotate", "index", "unary-clobber"] as const)
    it(`keeps the original ${platform} ${kind} source through register unary computation into its gameplay threshold`, () =>
      unaryWorkflow(platform, kind));
it("keeps SFC accumulator increment distinct from its source RAM RMW and target store", () =>
  unaryWorkflow("snes", "accumulator-increment"));

function assertFlagSource(
  scenario: Awaited<ReturnType<typeof registerValueEvidence>>,
  report: ReturnType<typeof cartridgeGameplayReportSchema.parse>,
  edgeRef: string,
) {
  const spec = scenario.fixture.flag_test!;
  const at = (name: string) =>
    report.points.find(
      (point) => point.address === scenario.fixture.addresses[name],
    )!;
  const provenance = report.value_provenance!,
    rule = report.conditional_rules.find((rule) => rule.edge_ref === edgeRef)!,
    operation = provenance.nodes.find(
      (node) =>
        node.kind === "arithmetic" && node.point_id === at("arithmetic").id,
    ),
    root = provenance.conditions!.find(
      (root) => root.point_id === rule.branch.id && root.flag === spec.flag,
    )!;
  if (operation?.kind !== "arithmetic")
    throw new Error("Missing original flag-producing arithmetic operation");
  expect(rule.branch.mnemonic).toBe(spec.mnemonic);
  expect(rule.outcome).toBe("branch-taken");
  expect(rule.condition).toMatchObject({
    flag: spec.flag,
    value: spec.is_set,
    outcome_basis: "source-condition",
    subjects: [],
  });
  expect(operation).toMatchObject({
    operator: spec.operator,
    width_bits: 8,
    carry_in: spec.operator === "SBC",
    decimal_mode: false,
    before: [{ value: spec.seed + 1 }],
    operand: [{ value: 1 }],
    result: [{ value: scenario.fixture.expected }],
  });
  expect(operation.flags_after![spec.flag].value).toBe(spec.is_set);
  expect("operation_id" in root && root.operation_id).toBe(operation.id);
  expect(root.source_refs).toContain(
    operation.flags_after![spec.flag].source_ref,
  );
  expect(provenance.nodes).toContainEqual(
    expect.objectContaining({ kind: "read", point_id: at("operand").id }),
  );
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      read_point_id: at("operand").id,
      write_point_id: at("increment").id,
    }),
  );
  expect(scenario.fixture.addresses.store).toBeUndefined();
  expect(scenario.fixture.addresses.read).toBeUndefined();
  expect(scenario.fixture.addresses.compare).toBeUndefined();
  expect(provenance.stores.map((store) => store.point_id).sort()).toEqual(
    [at("seed").id, at("candidate").id].sort(),
  );
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-condition",
      from: `value:${operation.id}`,
      to: `condition:${rule.edge_ref}`,
      flag: spec.flag,
    }),
  );
  for (const node of provenance.nodes) {
    assertSourceReferences(scenario.raw, node.source_refs);
    if (node.kind === "arithmetic" && node.flags_after !== undefined)
      assertSourceReferences(
        scenario.raw,
        Object.values(node.flags_after).map((flag) => flag.source_ref),
      );
  }
  for (const condition of provenance.conditions!)
    assertSourceReferences(scenario.raw, condition.source_refs);
  return { rule, spec };
}

async function arithmeticFlagWorkflow(
  platform: "nes" | "snes",
  kind: GameplayRegisterValueKind,
) {
  const scenario = await registerValueEvidence(platform, kind),
    original = JSON.stringify(scenario.parent),
    { report, evidence, game } = analyze(scenario),
    { rule, spec } = assertFlagSource(
      scenario,
      report,
      game.outcomes[0]!.edge_ref,
    ),
    draft = report.game_drafts[0]!,
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.condition_ref === rule.edge_ref &&
        summary.relation === "state-update-chain",
    );
  expect(evidence.subject).toEqual(scenario.parent.subject);
  expect(evidence.evidence_links).toEqual([scenario.parent.evidence_id]);
  expect(JSON.stringify(scenario.parent)).toBe(original);
  if (chain === undefined)
    throw new Error("Missing input/update/arithmetic-flag candidate chain");
  expect(chain.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "CurrentAction",
  );
  expect(chain.inputs_and_guards).toContainEqual(
    expect.objectContaining({
      guard_path: expect.objectContaining({ to_edge_ref: rule.edge_ref }),
    }),
  );
  const stateText = chain.state_changes.map((part) => part.text).join(" ");
  expect(stateText).toContain("递增");
  expect(stateText).toContain(spec.operator);
  expect(stateText).toContain(`产生的 ${spec.flag.toUpperCase()} 标志`);
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    }),
  );
  for (const statement of draft.statements) {
    assertSourceReferences(scenario.raw, statement.source_refs);
    if (
      statement.basis === "caller-interpretation" ||
      statement.basis === "hardware-layout-hypothesis"
    )
      expect(statement.verification).toBe("unverified-meaning");
  }
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  const selected = {
      ...structuredClone(game),
      id: "flag-terminal-only",
      entry_point_ids: [rule.branch.id],
      controls: [],
      variables: [],
    },
    scoped = analyzeCartridgeGameplayValidated({
      source: scenario.parent,
      games: [selected],
    });
  if (!scoped.ok) throw scoped.error;
  const scopedDraft = cartridgeGameplayReportSchema.parse(
    scoped.value.normalized_result,
  ).game_drafts[0]!;
  expect(scopedDraft.draft_text).not.toContain("CurrentAction");
  expect(
    scopedDraft.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
}
for (const platform of ["nes", "snes"] as const)
  for (const kind of [
    "flag-carry",
    "flag-overflow",
    "flag-zero",
    "flag-negative",
  ] as const)
    it(`connects original ${platform} ${kind} directly from a guarded RAM update to an unverified candidate`, () =>
      arithmeticFlagWorkflow(platform, kind));
