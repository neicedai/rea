import { expect, it } from "vitest";
import { registerValueEvidence } from "../../../tests/fixtures/cartridgeGameplayRegisterValueEvidence.js";
import { gameplayRegisterValueGame } from "../../../tests/fixtures/cartridgeGameplayRegisterValueCartridges.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import { gameplayRuleReadingText } from "../../domain/gameplay/gameplayRuleReadingText.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

for (const platform of ["nes", "snes"] as const)
  for (const kind of ["compare-add", "compare-shift"] as const)
    it(`puts the ${platform} ${kind} input, RAM update and threshold guide ahead of complete evidence without borrowing late-scope meanings`, async () => {
      const scenario = await registerValueEvidence(platform, kind),
        original = JSON.stringify(scenario.parent),
        plain = analyzeCartridgeGameplayValidated({ source: scenario.parent });
      if (!plain.ok) throw plain.error;
      const initial = cartridgeGameplayReportSchema.parse(
          plain.value.normalized_result,
        ),
        game = gameplayRegisterValueGame(initial, scenario.fixture, "Guide"),
        rule = initial.conditional_rules.find(
          (rule) => rule.edge_ref === game.outcomes[0]!.edge_ref,
        )!,
        late = {
          ...game,
          id: "late",
          title: "Terminal-only scope",
          controls: [],
          variables: [],
          entry_point_ids: [rule.branch.id],
        };
      game.objective = {
        text: "Reach the caller-proposed threshold",
        source_refs: [rule.edge_ref],
      };
      const result = analyzeCartridgeGameplayValidated({
        source: scenario.parent,
        games: [game, late],
      });
      if (!result.ok) throw result.error;
      const report = cartridgeGameplayReportSchema.parse(
          result.value.normalized_result,
        ),
        draft = report.game_drafts[0]!,
        rulesText = gameplayRuleReadingText(
          draft.rule_summaries,
          draft.statements,
        ),
        ruleStart = draft.draft_text.indexOf(rulesText),
        guide = draft.draft_text.slice(0, ruleStart),
        chainIndex = draft.rule_summaries.findIndex(
          (summary) =>
            summary.relation === "state-update-chain" &&
            summary.condition_ref === rule.edge_ref,
        );
      expect(ruleStart).toBeGreaterThan(0);
      expect(guide).toContain("玩法导读");
      expect(guide).toContain("GuideAction");
      expect(guide).toContain("Guideincrement");
      expect(guide).toContain("递增");
      expect(guide).toContain(kind === "compare-add" ? "ADC" : "ASL");
      expect(guide).toContain("CMP");
      expect(guide).toContain(`大于或等于 ${scenario.fixture.expected}`);
      expect(guide).toContain("调用者候选胜利");
      expect(guide).toContain("待验证");
      expect(guide).toContain(`关联视图 ${chainIndex + 1}`);
      expect(guide).toContain(game.objective.text);
      for (const statement of draft.statements)
        expect(draft.draft_text).toContain(statement.text);
      expect(draft.meaning_verification).toBe("unverified");
      expect(draft.whole_game_rules_complete).toBe(false);
      expect(
        draft.state_summaries.every((state) => state.semantic_role === null),
      ).toBe(true);
      const later = report.game_drafts[1]!,
        laterRules = gameplayRuleReadingText(
          later.rule_summaries,
          later.statements,
        ),
        laterGuide = later.draft_text.slice(
          0,
          later.draft_text.indexOf(laterRules),
        );
      expect(laterGuide).toContain("玩法导读");
      expect(laterGuide).not.toContain("GuideAction");
      expect(laterGuide).not.toContain("Guideincrement");
      expect(laterGuide).not.toContain(game.objective.text);
      expect(
        later.rule_summaries.some(
          (summary) => summary.relation === "state-update-chain",
        ),
      ).toBe(false);
      expect(result.value.evidence_links).toEqual([
        scenario.parent.evidence_id,
      ]);
      expect(result.value.subject).toEqual(scenario.parent.subject);
      expect(JSON.stringify(scenario.parent)).toBe(original);
    });
