import { createHash } from "node:crypto";
import { beforeAll, expect, it } from "vitest";

import {
  nesTraceGameplayCartridge,
  type NesTraceGameplayFixtureKind,
} from "../../../tests/fixtures/nesTraceGameplayCartridge.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
} from "../../domain/gameplay/gameplayComparison.js";
import type { GameplayGameInput } from "../../domain/gameplay/gameplayExplanation.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

type Side = Omit<GameplayGameInput, "id" | "title">;
type Pair = { id: string; title: string; left: Side; right: Side };

async function source(
  kind: NesTraceGameplayFixtureKind,
  buttons: number | null,
  choices: { address: number; taken: boolean }[] = [],
) {
  const fixture = nesTraceGameplayCartridge(kind),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      {
        ...fixture.request,
        path: `/comparison-games-${kind}.nes`,
        branch_choices: choices,
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [buttons, null],
        },
      },
    ),
    report = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal conditional gameplay fixture; caller names remain unverified.",
      ],
    }),
    parent = createEvidence(
      {
        path: report.artifact.path,
        sha256: report.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: report,
        confidence: "derived",
        limitations: report.limitations,
      },
    );
  return { parent, fixture, trace: derived.trace };
}
type Scenario = Awaited<ReturnType<typeof source>>;
let held: Scenario, released: Scenario;
beforeAll(async () => {
  [held, released] = await Promise.all([
    source("held-a", 1),
    source("held-a", 0),
  ]);
});
function at(scenario: Scenario, address: number) {
  const instruction = scenario.trace.instructions.find(
    (item) => item.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing original instruction ${address}`);
  return instruction;
}
const point = (index: number) => `nes-trace:${index}`;
const inputRef = (index: number) =>
  `/code_trace/instructions/${index}/data_reads/0`;
const edgeRef = (index: number) => `/code_trace/instructions/${index}`;

function side(scenario: Scenario, name: string): Side {
  const input = at(scenario, scenario.fixture.addresses.input_read),
    initial = at(scenario, scenario.fixture.addresses.counter_initialization),
    branch = at(scenario, scenario.fixture.addresses.input_branch);
  return {
    entry_point_ids: [point(scenario.trace.instructions[0]!.index)],
    controls: [
      {
        id: "action",
        access_ref: inputRef(input.index),
        mask: 1,
        button: `${name}Action`,
        description: `${name} caller action description`,
      },
    ],
    variables: [
      {
        id: "state",
        space: "nes-ram",
        address: 0,
        label: `${name}Counter`,
        description: `${name} caller state description`,
        at_point_ids: [point(initial.index)],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: edgeRef(branch.index),
        kind: name === "Left" ? "win" : "loss",
        description: `${name} caller result description`,
      },
    ],
    objective: null,
  };
}
function game(left: Scenario = held, right: Scenario = released): Pair {
  return {
    id: "same-local-game-id",
    title: "Explicit caller pairing",
    left: side(left, "Left"),
    right: side(right, "Right"),
  };
}
function compare(left: Evidence, right: Evidence, games?: Pair[]) {
  const result = compareCartridgeGameplayValidated({
    left,
    right,
    ...(games === undefined ? {} : { games }),
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayComparisonReportSchema.parse(
      result.value.normalized_result,
    ),
  };
}
function canonical(parent: Evidence, selected: Pair, which: "left" | "right") {
  const result = analyzeCartridgeGameplayValidated({
    source: parent,
    games: [{ id: selected.id, title: selected.title, ...selected[which] }],
  });
  if (!result.ok) throw result.error;
  return cartridgeGameplayReportSchema.parse(result.value.normalized_result)
    .game_drafts[0]!;
}
function assertSelectors(report: CartridgeGameplayComparisonReport) {
  for (const row of report.game_drafts ?? [])
    for (const which of ["left", "right"] as const) {
      const selected = row[which],
        scope = new Set(selected.draft.scope_point_ids),
        suffix = report.suffixes[which];
      expect(selected.comparison.paired_event_indices).toEqual(
        report.paired_events.flatMap((event, index) => {
          const ref = which === "left" ? event.left_ref : event.right_ref;
          return scope.has(point(Number(ref.split("/").at(-1)))) ? [index] : [];
        }),
      );
      expect(selected.comparison.suffix_point_indices).toEqual(
        suffix.point_ids.flatMap((id, index) => (scope.has(id) ? [index] : [])),
      );
      expect(selected.comparison.suffix_effect_indices).toEqual(
        suffix.effects.flatMap((effect, index) =>
          scope.has(effect.point.id) ? [index] : [],
        ),
      );
      expect(selected.comparison.suffix_input_indices).toEqual(
        suffix.inputs.flatMap((input, index) =>
          scope.has(input.access.point_id) ? [index] : [],
        ),
      );
      expect(selected.comparison.suffix_branch_indices).toEqual(
        suffix.branches.flatMap((branch, index) =>
          scope.has(branch.from) ? [index] : [],
        ),
      );
    }
}

it("preserves omitted versus empty game pairing without changing global machine facts or source assumptions", () => {
  const original = compare(held.parent, released.parent),
    empty = compare(held.parent, released.parent, []);
  expect(Object.hasOwn(original.report, "game_drafts")).toBe(false);
  expect(Object.hasOwn(original.evidence.parameters, "games")).toBe(false);
  expect(empty.report.game_drafts).toEqual([]);
  expect(empty.evidence.parameters.games).toEqual([]);
  expect(empty.evidence.confidence).toBe("derived");
  const { game_drafts: _drafts, ...machine } = empty.report;
  expect(machine).toEqual(original.report);
});

it("keeps reused caller IDs and the same local point10 separate across genuine held and released scenarios", () => {
  const selected = game(),
    increment = at(held, held.fixture.addresses.increment),
    threshold = at(held, held.fixture.addresses.threshold_branch);
  selected.left.variables[0]!.at_point_ids.push(point(increment.index));
  selected.left.outcomes.push({
    id: "threshold",
    edge_ref: edgeRef(threshold.index),
    kind: "win",
    description: "LeftThreshold candidate only",
  });
  const { evidence, report } = compare(held.parent, released.parent, [
      selected,
    ]),
    row = report.game_drafts![0]!;
  expect(evidence.confidence).toBe("inferred");
  expect(evidence.parameters.games).toEqual([selected]);
  expect(row).toMatchObject({
    game_id: selected.id,
    title: selected.title,
    identity: "caller-defined",
    meaning_verification: "unverified",
    whole_game_rules_complete: false,
    physical_gameplay_observed: false,
  });
  expect(row.left.source_evidence_id).toBe(held.parent.evidence_id);
  expect(row.right.source_evidence_id).toBe(released.parent.evidence_id);
  expect(row.left.draft).toEqual(canonical(held.parent, selected, "left"));
  expect(row.right.draft).toEqual(
    canonical(released.parent, selected, "right"),
  );
  expect(increment.index).toBe(10);
  expect(released.trace.instructions[10]).toMatchObject({
    address: released.fixture.addresses.return,
    mnemonic: "RTS",
  });
  expect(row.left.draft.draft_text).toContain("LeftAction");
  expect(row.left.draft.draft_text).not.toContain("RightAction");
  expect(row.right.draft.draft_text).toContain("RightAction");
  expect(row.right.draft.draft_text).not.toContain("LeftAction");
  expect(row.right.draft.draft_text).not.toContain("LeftThreshold");
  expect(
    row.left.draft.state_summaries.find((state) => state.address === 0)!
      .operation_point_ids,
  ).toContain(point(10));
  expect(
    row.right.draft.state_summaries.find((state) => state.address === 0)!
      .operation_point_ids,
  ).not.toContain(point(10));
  expect(row.left.comparison.suffix_effect_indices).toContain(
    report.suffixes.left.effects.findIndex(
      (effect) => effect.point.id === point(10),
    ),
  );
  expect(row.right.comparison.suffix_effect_indices).toEqual([]);
  expect(row.draft_text).toContain("LeftAction");
  expect(row.draft_text).toContain("RightAction");
  assertSelectors(report);
});

it("retains different caller descriptions even when both sides explicitly select the exact same authenticated source", () => {
  const selected = game(held, held),
    { report } = compare(held.parent, held.parent, [selected]),
    row = report.game_drafts![0]!;
  expect(row.left.source_evidence_id).toBe(row.right.source_evidence_id);
  expect(report.assumptions.basis).toBe("same-assumptions");
  expect(row.left.draft.draft_text).toContain("LeftCounter");
  expect(row.left.draft.draft_text).not.toContain("RightCounter");
  expect(row.right.draft.draft_text).toContain("RightCounter");
  expect(row.right.draft.draft_text).not.toContain("LeftCounter");
  expect(row.left.draft).toEqual(canonical(held.parent, selected, "left"));
  expect(row.right.draft).toEqual(canonical(held.parent, selected, "right"));
});

it("selects only each side's suffix scope and never realigns their later shared return address", () => {
  const selected = game();
  for (const [which, scenario] of [
    ["left", held],
    ["right", released],
  ] as const)
    selected[which] = {
      entry_point_ids: [
        point(at(scenario, scenario.fixture.addresses.return).index),
      ],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    };
  const { report } = compare(held.parent, released.parent, [selected]),
    row = report.game_drafts![0]!;
  expect(report.alignment.paired_instruction_count).toBe(10);
  expect(report.alignment.boundary.reason).toBe("continuation-divergence");
  expect(row.left.comparison.paired_event_indices).toEqual([]);
  expect(row.right.comparison.paired_event_indices).toEqual([]);
  expect(row.left.comparison.suffix_effect_indices).toEqual([]);
  expect(row.right.comparison.suffix_effect_indices).toEqual([]);
  expect(row.left.comparison.suffix_point_indices.length).toBeGreaterThan(0);
  expect(row.right.comparison.suffix_point_indices.length).toBeGreaterThan(0);
  assertSelectors(report);
});

it("rejects right-side RAM, input and candidate-result anchors that only the left scenario or an earlier scope can supply", () => {
  const variable = game(),
    outcome = game(),
    input = game();
  variable.right.variables[0]!.at_point_ids = [
    point(at(held, held.fixture.addresses.increment).index),
  ];
  outcome.right.outcomes[0]!.edge_ref = edgeRef(
    at(held, held.fixture.addresses.threshold_branch).index,
  );
  input.right.entry_point_ids = [
    point(at(released, released.fixture.addresses.input_branch).index),
  ];
  input.right.variables = [];
  input.right.outcomes = [];
  for (const [selected, field] of [
    [variable, ["variables", 0, "at_point_ids", 0]],
    [outcome, ["outcomes", 0, "edge_ref"]],
    [input, ["controls", 0, "access_ref"]],
  ] as const) {
    expect(
      compareCartridgeGameplayValidated({
        left: held.parent,
        right: released.parent,
        games: [selected],
      }),
    ).toMatchObject({
      ok: false,
      error: {
        _tag: "AnalysisInputError",
        issues: expect.arrayContaining([
          expect.objectContaining({ path: ["games", 0, "right", ...field] }),
        ]),
      },
    });
  }
});

it("keeps a retired input name out of the later constant overwrite and current-state rule on both sides", async () => {
  const [left, right] = await Promise.all([
      source("stored-input-overwritten", 1),
      source("stored-input-overwritten", 0),
    ]),
    selected = game(left, right);
  for (const [which, scenario] of [
    ["left", left],
    ["right", right],
  ] as const) {
    const coordinates = scenario.fixture.stored_input_condition!;
    selected[which].entry_point_ids = [
      point(at(scenario, scenario.fixture.addresses.input_read).index),
    ];
    selected[which].variables = [
      {
        id: "state",
        space: "nes-ram",
        address: 2,
        label: `${which}CurrentState`,
        description: "Caller names only the overwrite and later reload",
        at_point_ids: [
          point(at(scenario, coordinates.overwrite!).index),
          point(at(scenario, coordinates.reload).index),
        ],
      },
    ];
    selected[which].outcomes[0]!.edge_ref = edgeRef(
      at(scenario, coordinates.branch).index,
    );
  }
  const { report } = compare(left.parent, right.parent, [selected]);
  for (const which of ["left", "right"] as const) {
    const draft = report.game_drafts![0]![which].draft,
      control = draft.verification_tasks.find(
        (task) =>
          task.target.type === "control-meaning" &&
          task.target.annotation_id === "action",
      )!;
    expect(control.rule_summary_indices).toEqual([]);
    expect(control.state_summary_indices).toEqual([]);
    expect(
      draft.rule_summaries.some((rule) => rule.relation === "memory-flow"),
    ).toBe(true);
    for (const rule of draft.rule_summaries.filter(
      (rule) => rule.relation === "memory-flow",
    ))
      expect(
        rule.inputs_and_guards.flatMap((part) => part.annotation_ids),
      ).not.toContain("action");
    expect(
      draft.state_summaries.find((state) => state.address === 2)!.semantic_role,
    ).toBeNull();
  }
  const coordinate = left.fixture.stored_input_condition!,
    copy = report.paired_events.find(
      (event) => event.address === coordinate.input_store,
    )!,
    overwrite = report.paired_events.find(
      (event) => event.address === coordinate.overwrite,
    )!;
  expect(
    copy.accesses.find((access) => access.left?.kind === "write")!
      .differing_known_mask,
  ).toBe(1);
  expect(
    overwrite.accesses.find((access) => access.left?.kind === "write")!
      .differing_known_mask,
  ).toBe(0);
  assertSelectors(report);
});

it("preserves mixed source assumptions and caller-branch qualification after adding the same action and candidate-result labels", async () => {
  const right = await source("held-a", null, [
      { address: held.fixture.addresses.input_branch, taken: false },
    ]),
    selected = game(held, right),
    original = compare(held.parent, right.parent).report;
  const { report } = compare(held.parent, right.parent, [selected]),
    row = report.game_drafts![0]!;
  expect(report.assumptions).toEqual(original.assumptions);
  expect(report.assumptions.basis).toBe("mixed-assumptions");
  expect(report.paired_events).toEqual(original.paired_events);
  expect(row.right.draft).toEqual(canonical(right.parent, selected, "right"));
  expect(
    row.right.draft.statements
      .flatMap((statement) => statement.source_refs)
      .some((ref) => ref.endsWith("/branch_assumption")),
  ).toBe(true);
  expect(row.right.draft.meaning_verification).toBe("unverified");
  expect(
    row.right.draft.rule_summaries.some(
      (rule) => rule.qualification === "conditional-trace-last-writer",
    ),
  ).toBe(true);
  for (const result of row.right.draft.rule_summaries.flatMap(
    (rule) => rule.candidate_results,
  ))
    expect(result).toMatchObject({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    });
});
