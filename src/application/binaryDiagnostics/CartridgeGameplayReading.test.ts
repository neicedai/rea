import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { beforeAll, expect, it } from "vitest";

import { nesGameplayCallCartridge } from "../../../tests/fixtures/nesGameplayCallCartridge.js";
import {
  snesGameplayBranchCartridge,
  snesGameplayBranchGame,
} from "../../../tests/fixtures/snesGameplayBranchCartridge.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../domain/gameplay/cartridgeGameplay.js";
import { snesDraftCoverageFixture } from "../../domain/gameplay/gameplayDraftCoverage.fixture.js";
import type {
  GameplayDraft,
  GameplayGameInput,
  GameplayRuleSummary,
  GameplayRuleSummaryPart,
} from "../../domain/gameplay/gameplayExplanation.js";
import { gameplayRuleReadingText } from "../../domain/gameplay/gameplayRuleReadingText.js";
import { gameplayStateSummariesText } from "../../domain/gameplay/gameplayStateSummaryText.js";
import { gameplayVerificationTasksText } from "../../domain/gameplay/gameplayVerificationTaskText.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import {
  NES_CARTRIDGE_PROVIDER,
  SNES_CARTRIDGE_PROVIDER,
} from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

type Scenario = {
  parent: Evidence;
  report: CartridgeGameplayReport;
  game: GameplayGameInput;
  terminal_ref: string;
  late_entry: string;
  input_branch_address: number;
};
function analyze(parent: Evidence, games?: GameplayGameInput[]) {
  const result = analyzeCartridgeGameplayValidated({ source: parent, games });
  if (!result.ok) throw result.error;
  expect(result.value.evidence_links).toEqual([parent.evidence_id]);
  expect(result.value.subject).toEqual(parent.subject);
  return cartridgeGameplayReportSchema.parse(result.value.normalized_result);
}
async function nesScenario(): Promise<Scenario> {
  const fixture = nesGameplayCallCartridge(),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      { path: "/authored-gameplay-reading.nes", ...fixture.request },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored conditional calls; no physical play observed."],
    }),
    parent = createEvidence(
      {
        path: raw.artifact.path,
        sha256: raw.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: raw,
        confidence: "derived",
      },
    ),
    plain = analyze(parent),
    terminal = plain.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.threshold_branch,
    )!,
    inputs = plain.input_candidates.filter(
      (input) => input.cpu_address === 0x4016,
    ),
    increments = plain.state_changes.filter(
      (change) => change.operation === "increment",
    ),
    game: GameplayGameInput = {
      id: "polling",
      title: "Caller polling interpretation",
      entry_point_ids: [plain.entry_points[0]!.point_id!],
      controls: inputs.map((input, index) => ({
        id: `poll-${index}`,
        access_ref: input.access_ref,
        mask: 1,
        button: `Poll${index + 1}Action`,
        description: "Caller action for this original conditional sample",
      })),
      variables: [
        {
          id: "counter",
          space: "nes-ram",
          address: 0,
          at_point_ids: increments.map((change) => change.point.id),
          label: "CallerCounter",
          description: "Caller counter meaning remains unverified",
        },
      ],
      outcomes: [
        {
          id: "candidate",
          edge_ref: terminal.edge_ref,
          kind: "win",
          description: "Caller polling threshold candidate",
        },
      ],
      objective: null,
    };
  expect(inputs).toHaveLength(2);
  return {
    parent,
    report: analyze(parent, [game]),
    game,
    terminal_ref: terminal.edge_ref,
    late_entry: plain.points.find(
      (point) => point.address === fixture.addresses.threshold_read,
    )!.id,
    input_branch_address: fixture.addresses.input_branch,
  };
}
async function snesScenario(): Promise<Scenario> {
  const fixture = snesGameplayBranchCartridge(),
    { raw } = await snesDraftCoverageFixture(fixture.bytes, fixture.roots, 256),
    artifact = raw.cartridge.artifact,
    parent = createEvidence(
      {
        path: artifact.path,
        sha256: artifact.sha256,
        format: "snes",
        architecture: "65816",
      },
      SNES_CARTRIDGE_PROVIDER,
      {
        operation: "discover_snes_code",
        parameters: { path: artifact.path, ...fixture.request },
        result: raw,
        confidence: "derived",
      },
    ),
    game = snesGameplayBranchGame(raw, fixture, "Reading"),
    report = analyze(parent, [game]);
  return {
    parent,
    report,
    game,
    terminal_ref: game.outcomes[0]!.edge_ref,
    late_entry: report.points.find(
      (point) => point.address === fixture.addresses.terminal_read,
    )!.id,
    input_branch_address: fixture.addresses.input_branch,
  };
}
const basisLabels = {
  "static-derivation": "机器推导",
  "caller-interpretation": "调用者解释（待验证）",
  "hardware-layout-hypothesis": "硬件布局假设（待验证）",
};
const parts = (summary: GameplayRuleSummary) => [
  ...summary.inputs_and_guards,
  ...summary.state_changes,
  summary.condition,
  ...summary.candidate_results,
];
const occurrences = (text: string, value: string) =>
  text.split(value).length - 1;
function reading(draft: GameplayDraft) {
  return gameplayRuleReadingText(draft.rule_summaries, draft.statements);
}
function groups(draft: GameplayDraft) {
  const rendered = reading(draft),
    refs = [...new Set(draft.rule_summaries.map((view) => view.condition_ref))],
    sections = rendered.split(/^判断 \d+\n/gmu).slice(1);
  expect(rendered.match(/^判断 \d+$/gmu)).toHaveLength(refs.length);
  expect(sections).toHaveLength(refs.length);
  return new Map(refs.map((ref, index) => [ref, sections[index]!]));
}
function assertChainFirst(scenario: Scenario) {
  const draft = scenario.report.game_drafts[0]!,
    views = draft.rule_summaries
      .map((view, index) => ({ view, index }))
      .filter(({ view }) => view.condition_ref === scenario.terminal_ref),
    chain = views.find(({ view }) => view.relation === "state-update-chain"),
    current = views.find(({ view }) => view.relation === "condition"),
    section = groups(draft).get(scenario.terminal_ref)!;
  expect(chain).toBeDefined();
  expect(current).toBeDefined();
  expect(section.indexOf(`关联视图 ${chain!.index + 1}（`)).toBeLessThan(
    section.indexOf(`关联视图 ${current!.index + 1}（`),
  );
  for (const { index } of views)
    expect(occurrences(reading(draft), `关联视图 ${index + 1}（`)).toBe(1);
  expect(chain!.view.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  return { draft, chain: chain!.view, current: current!.view, section };
}
let nes: Scenario, snes: Scenario;
beforeAll(async () => {
  [nes, snes] = await Promise.all([nesScenario(), snesScenario()]);
});

it("leads one FC threshold reading entry with its original guarded call update chain", () => {
  const { draft, chain, current, section } = assertChainFirst(nes);
  expect(current.inputs_and_guards.some((part) => part.guard_path)).toBe(true);
  for (const id of ["poll-0", "poll-1"])
    expect(
      current.inputs_and_guards.flatMap((part) => part.annotation_ids),
    ).not.toContain(id);
  expect(chain.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "Poll1Action",
  );
  expect(chain.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "Poll2Action",
  );
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "实际操作前值 $02 → 写入值 $03",
  );
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "实际操作前值 $03 → 写入值 $04",
  );
  expect(section).toContain("候选胜利");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
});

it("leads one SFC threshold entry with the existing two-update proof without absorbing its current branch effects", () => {
  const { chain, current, section } = assertChainFirst(snes),
    chainEffects = chain.state_changes.flatMap(
      (part) => part.mechanic_node_ids,
    ),
    currentEffects = current.state_changes.flatMap(
      (part) => part.mechanic_node_ids,
    );
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "实际操作前值 $02 → 写入值 $03",
  );
  expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
    "实际操作前值 $03 → 写入值 $04",
  );
  expect(currentEffects.length).toBeGreaterThan(0);
  expect(currentEffects.some((id) => !chainEffects.includes(id))).toBe(true);
  expect(section).toContain("ReadingAction");
  expect(section).toContain("ReadingThreshold");
});

it("keeps repeated FC input judgments at the same CPU address in their distinct original-reference groups", () => {
  const draft = nes.report.game_drafts[0]!,
    original = nes.report.conditional_rules.filter(
      (rule) => rule.branch.address === nes.input_branch_address,
    ),
    sections = groups(draft);
  expect(original).toHaveLength(2);
  expect(new Set(original.map((rule) => rule.edge_ref)).size).toBe(2);
  for (const [position, rule] of original.entries()) {
    const own = draft.rule_summaries
        .map((view, index) => ({ view, index }))
        .filter(({ view }) => view.condition_ref === rule.edge_ref),
      other = draft.rule_summaries
        .map((view, index) => ({ view, index }))
        .filter(
          ({ view }) => view.condition_ref === original[1 - position]!.edge_ref,
        ),
      section = sections.get(rule.edge_ref)!;
    expect(own.length).toBeGreaterThan(0);
    for (const { index } of own)
      expect(section).toContain(`关联视图 ${index + 1}（`);
    for (const { index } of other)
      expect(section).not.toContain(`关联视图 ${index + 1}（`);
  }
});

it("keeps the same threshold reference local to each caller game scope and cannot import earlier action labels", () => {
  const late: GameplayGameInput = {
      ...nes.game,
      id: "late-reading",
      title: "Caller late reading scope",
      entry_point_ids: [nes.late_entry],
      controls: [],
      variables: [],
    },
    report = analyze(nes.parent, [nes.game, late]),
    [full, tail] = report.game_drafts;
  expect(groups(full!).has(nes.terminal_ref)).toBe(true);
  expect(groups(tail!).has(nes.terminal_ref)).toBe(true);
  expect(reading(full!)).toContain("Poll1Action");
  expect(reading(tail!)).not.toMatch(/Poll[12]Action/u);
  expect(tail!.scope_point_ids).not.toContain(nes.game.entry_point_ids[0]);
  expect(
    tail!.rule_summaries.some((view) => view.relation === "state-update-chain"),
  ).toBe(false);
  expect(
    tail!.rule_summaries.flatMap((view) => view.candidate_results),
  ).toContainEqual(expect.objectContaining({ annotation_ids: ["candidate"] }));
});

it("retains every original canonical statement once in the evidence chapters and navigates there from state and verification text", () => {
  for (const scenario of [nes, snes]) {
    const draft = scenario.report.game_drafts[0]!,
      evidenceStart = draft.draft_text.indexOf("\n\n目标\n"),
      evidence = draft.draft_text.slice(evidenceStart),
      stateText = gameplayStateSummariesText(draft.state_summaries),
      checklist = gameplayVerificationTasksText(draft.verification_tasks);
    expect(evidenceStart).toBeGreaterThan(0);
    for (const [index, statement] of draft.statements.entries()) {
      const marker = `原始说明 ${index + 1}【${basisLabels[statement.basis]}】${statement.text}`;
      expect(occurrences(draft.draft_text, `原始说明 ${index + 1}【`)).toBe(1);
      expect(occurrences(draft.draft_text, marker), marker).toBe(1);
      expect(evidence).toContain(marker);
      expect(stateText).not.toContain(statement.text);
      expect(checklist).not.toContain(statement.text);
    }
    expect(stateText).toContain("原始说明 ");
    expect(stateText).toContain("关联视图 ");
    expect(checklist).toContain("原始说明 ");
    expect(checklist).toContain("关联视图 ");
  }
});

it("renders the authentic report without mutating structured facts or replacing distinct machine, caller and hardware parts with a mixed owner", () => {
  const draft = snes.report.game_drafts[0]!,
    original = JSON.stringify(snes.report),
    parent = JSON.stringify(snes.parent),
    rendered = reading(draft),
    all = draft.rule_summaries.flatMap(parts),
    matchingOwners = (part: GameplayRuleSummaryPart) => {
      const { statement_indices, ...record } = part;
      return statement_indices.filter((index) => {
        const { topic: _topic, ...statement } = draft.statements[index]!;
        return isDeepStrictEqual(record, statement);
      });
    },
    mixedMachine = all.filter(
      (part) =>
        part.basis === "static-derivation" &&
        part.statement_indices.some(
          (index) => draft.statements[index]!.basis === "caller-interpretation",
        ),
    );
  expect(mixedMachine.length).toBeGreaterThan(0);
  for (const basis of Object.keys(
    basisLabels,
  ) as (keyof typeof basisLabels)[]) {
    const own = all.filter((part) => part.basis === basis);
    expect(own.length).toBeGreaterThan(0);
    for (const part of own) {
      const owners = matchingOwners(part);
      if (owners.length === 0)
        expect(rendered).toContain(`【${basisLabels[basis]}】${part.text}`);
      else
        expect(rendered).toContain(
          `【${basisLabels[basis]}】见原始说明 ${owners[0]! + 1}`,
        );
    }
  }
  gameplayStateSummariesText(draft.state_summaries);
  gameplayVerificationTasksText(draft.verification_tasks);
  expect(JSON.stringify(snes.report)).toBe(original);
  expect(JSON.stringify(snes.parent)).toBe(parent);
});
