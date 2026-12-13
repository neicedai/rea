import { expect, it } from "vitest";
import { registerValueEvidence } from "../../../tests/fixtures/cartridgeGameplayRegisterValueEvidence.js";
import { gameplayRegisterValueGame } from "../../../tests/fixtures/cartridgeGameplayRegisterValueCartridges.js";
import { assertSourceReferences } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

for (const platform of ["nes", "snes"] as const)
  for (const kind of [
    "compare-add",
    "compare-shift",
    "compare-x",
    "compare-y",
  ] as const)
    it(`connects original ${platform} ${kind} values to a threshold and candidate without an intermediate result store`, async () => {
      const scenario = await registerValueEvidence(platform, kind),
        snapshot = JSON.stringify(scenario.parent),
        plain = analyzeCartridgeGameplayValidated({ source: scenario.parent });
      if (!plain.ok) throw plain.error;
      const initial = cartridgeGameplayReportSchema.parse(
          plain.value.normalized_result,
        ),
        game = gameplayRegisterValueGame(initial, scenario.fixture),
        rule = initial.conditional_rules.find(
          (rule) => rule.edge_ref === game.outcomes[0]!.edge_ref,
        )!,
        late = {
          ...game,
          id: "terminal-only",
          controls: [],
          variables: [],
          entry_point_ids: [rule.branch.id],
        },
        result = analyzeCartridgeGameplayValidated({
          source: scenario.parent,
          games: [game, late],
        });
      if (!result.ok) throw result.error;
      const report = cartridgeGameplayReportSchema.parse(
          result.value.normalized_result,
        ),
        provenance = report.value_provenance!,
        comparison = provenance.comparisons!.find(
          (comparison) =>
            report.points.find((point) => point.id === comparison.point_id)
              ?.address === scenario.fixture.addresses.compare,
        )!,
        draft = report.game_drafts[0]!,
        chain = draft.rule_summaries.find(
          (summary) =>
            summary.condition_ref === rule.edge_ref &&
            summary.relation === "state-update-chain",
        )!,
        root = provenance.conditions!.find(
          (root) => root.point_id === rule.branch.id && root.flag === "c",
        )!,
        spec = scenario.fixture.comparison_test!;
      expect(comparison).toMatchObject({
        operator: spec.operator,
        register: spec.register,
        width_bits: 8,
        before: [{ value: spec.expected }],
        operand: [{ value: spec.expected }],
        flags_after: {
          c: { value: true },
          z: { value: true },
          n: { value: false },
        },
      });
      expect(comparison).not.toHaveProperty("result");
      expect(root).toMatchObject({ comparison_id: comparison.id });
      expect(rule.condition.predicate).toMatchObject({
        kind: "comparison",
        width_bits: 8,
        operator: "unsigned-ge",
        operand: { origin: "immediate", known_mask: 255, value: spec.expected },
      });
      expect(rule.condition.subjects).toEqual([]);
      expect(scenario.fixture.addresses.store).toBeUndefined();
      expect(scenario.fixture.addresses.read).toBeUndefined();
      expect(
        report.state_changes.some(
          (change) => change.point.id === comparison.point_id,
        ),
      ).toBe(false);
      expect(
        chain.inputs_and_guards.map((part) => part.text).join(" "),
      ).toContain("CurrentAction");
      expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
        "递增",
      );
      expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
        `比较（${spec.operator}）`,
      );
      expect(chain.candidate_results).toContainEqual(
        expect.objectContaining({
          annotation_ids: ["candidate"],
          verification: "unverified-meaning",
        }),
      );
      expect(report.mechanic_graph.links).toContainEqual(
        expect.objectContaining({
          kind: "value-condition",
          from: `comparison:${comparison.id}`,
          to: `condition:${rule.edge_ref}`,
          flag: "c",
          byte_position: null,
        }),
      );
      expect(
        report.mechanic_graph.links.filter(
          (link) =>
            link.kind === "comparison-operand" &&
            link.to === `comparison:${comparison.id}`,
        ),
      ).toHaveLength(2);
      expect(
        draft.state_summaries.some(
          (state) =>
            state.address === scenario.fixture.counter &&
            state.related_rules.some((related) =>
              related.roles.includes("value-source"),
            ),
        ),
      ).toBe(true);
      assertSourceReferences(scenario.raw, comparison.source_refs);
      assertSourceReferences(
        scenario.raw,
        Object.values(comparison.flags_after).map((flag) => flag.source_ref),
      );
      assertSourceReferences(scenario.raw, root.source_refs);
      for (const statement of draft.statements)
        assertSourceReferences(scenario.raw, statement.source_refs);
      expect(draft.meaning_verification).toBe("unverified");
      expect(draft.whole_game_rules_complete).toBe(false);
      expect(
        draft.state_summaries.every((state) => state.semantic_role === null),
      ).toBe(true);
      expect(
        report.game_drafts[1]!.rule_summaries.some(
          (summary) => summary.relation === "state-update-chain",
        ),
      ).toBe(false);
      expect(report.game_drafts[1]!.draft_text).not.toContain("CurrentAction");
      expect(result.value.subject).toEqual(scenario.parent.subject);
      expect(result.value.evidence_links).toEqual([
        scenario.parent.evidence_id,
      ]);
      expect(JSON.stringify(scenario.parent)).toBe(snapshot);
    });
