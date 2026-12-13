import { createHash } from "node:crypto";
import { beforeAll, expect, it } from "vitest";

import { nesGameplayTimelineCartridge } from "../../../tests/fixtures/nesGameplayTimelineCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../domain/gameplay/cartridgeGameplay.js";
import { cartridgeGameplayComparisonReportSchema } from "../../domain/gameplay/gameplayComparison.js";
import type {
  GameplayDraft,
  GameplayGameInput,
} from "../../domain/gameplay/gameplayExplanation.js";
import { deriveNesMapperEvents } from "../../domain/nesMapperEventsDerivation.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function scenario(
  middle: number | null = 1,
  kind: "timeline" | "overwrite-middle" = "timeline",
) {
  const fixture = nesGameplayTimelineCartridge(kind),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      {
        ...fixture.request,
        path: `/literal-gameplay-timeline-${kind}.nes`,
        controller_updates: fixture.request.controller_updates.map(
          (update, index) => ({ ...update, buttons: index === 0 ? middle : 0 }),
        ),
        branch_choices:
          middle === null
            ? [
                { address: fixture.addresses.press_guard, taken: false },
                { address: fixture.addresses.release_guard, taken: false },
              ]
            : [],
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Caller-anchored controller assumptions; no physical play or victory was observed.",
      ],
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
        limitations: raw.limitations,
      },
    );
  return { fixture, ...derived, raw, parent };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;
const point = (index: number) => `nes-trace:${index}`;
const ref = (index: number) => `/code_trace/instructions/${index}`;
const readRef = (index: number) => `${ref(index)}/data_reads/0`;
function at(source: Scenario, address: number) {
  const instruction = source.trace.instructions.find(
    (item) => item.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing actual timeline instruction ${address}`);
  return instruction;
}
function game(source: Scenario, name = "Timeline"): GameplayGameInput {
  const updates = source.trace.instructions.filter(
    (instruction) => instruction.mnemonic === "INC",
  );
  return {
    id: "timeline-game",
    title: "Caller-described ordered input sequence",
    entry_point_ids: [point(0)],
    objective: null,
    controls: source.fixture.addresses.samples.map((address, index) => ({
      id: `sample-${index}`,
      access_ref: readRef(at(source, address).index),
      mask: 1,
      button: `${name}${["Earlier", "Middle", "Later"][index]}Action`,
      description: `${name} interpretation of original sample ${index}`,
    })),
    variables: [
      {
        id: "counter",
        space: "nes-ram",
        address: 0x10,
        label: `${name}Counter`,
        description: `${name} caller variable meaning`,
        at_point_ids:
          updates.length === 0
            ? [point(1)]
            : updates.map((instruction) => point(instruction.index)),
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: ref(at(source, source.fixture.addresses.threshold).index),
        kind: "win",
        description: `${name}Threshold remains a caller candidate`,
      },
    ],
  };
}
function analyze(source: Scenario, selected = game(source)) {
  const result = analyzeCartridgeGameplayValidated({
    source: source.parent,
    games: [selected],
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
  };
}
function chain(report: CartridgeGameplayReport, source: Scenario) {
  const result = report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref ===
        ref(at(source, source.fixture.addresses.threshold).index),
  );
  expect(result).toBeDefined();
  return result!;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      expect(current !== null && typeof current === "object", reference).toBe(
        true,
      );
      const value = Reflect.get(
        current as object,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function canonical(draft: GameplayDraft, raw: unknown) {
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  for (const summary of draft.rule_summaries)
    for (const part of [
      summary.condition,
      ...summary.inputs_and_guards,
      ...summary.state_changes,
      ...summary.candidate_results,
    ])
      for (const index of part.statement_indices) {
        expect(draft.statements[index]!.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
        expect(draft.statements[index]!.annotation_ids).toEqual(
          expect.arrayContaining(part.annotation_ids),
        );
      }
}
let timeline: Scenario, stable: Scenario;
beforeAll(async () => {
  [timeline, stable] = await Promise.all([scenario(), scenario(0)]);
});

it("retains three genuine D0 reads and two committed button-event origins with an exact replayable update ledger", async () => {
  const coverage = timeline.trace.controller_updates!,
    mapped = timeline.trace.mapper_trace;
  expect(coverage).toMatchObject({
    applied: [
      { update_index: 0, before_instruction_index: 5 },
      { update_index: 1, before_instruction_index: 8 },
    ],
    frontier: [],
    pending: { start: 2, count: 0 },
  });
  if (
    mapped.status !== "derived" ||
    !("steps" in mapped) ||
    !("controller_trace" in mapped) ||
    mapped.controller_trace === null
  )
    throw new Error("Missing actual controller event replay");
  const reads = timeline.fixture.addresses.samples.map(
    (address) => at(timeline, address).data_reads[0]!,
  );
  expect(reads).toMatchObject([
    {
      value: null,
      known_bits: { mask: 1, value: 0 },
      mapper_origins: [
        {
          strobe: true,
          live: { value: 0, origin: { kind: "initial-buttons", port: 1 } },
        },
      ],
    },
    {
      value: null,
      known_bits: { mask: 1, value: 1 },
      mapper_origins: [
        {
          strobe: true,
          live: { value: 1, origin: { kind: "buttons-event", port: 1 } },
        },
      ],
    },
    {
      value: null,
      known_bits: { mask: 1, value: 0 },
      mapper_origins: [
        {
          strobe: true,
          live: { value: 0, origin: { kind: "buttons-event", port: 1 } },
        },
      ],
    },
  ]);
  for (const applied of coverage.applied) {
    const step = mapped.steps[applied.mapper_event_index]!;
    expect(step.event).toEqual({
      kind: "controller-buttons",
      port: 1,
      buttons: applied.update_index === 0 ? 1 : 0,
    });
    expect(reads[applied.update_index + 1]!.mapper_origins).toContainEqual(
      expect.objectContaining({
        live: {
          value: applied.update_index === 0 ? 1 : 0,
          origin: {
            kind: "buttons-event",
            port: 1,
            index: 1000 + applied.mapper_event_index,
          },
        },
      }),
    );
  }
  expect(
    await deriveNesMapperEvents(
      timeline.header,
      timeline.input.initial,
      mapped.steps.map((step) => step.event),
      {
        prg: timeline.prg,
        initialControllers: timeline.input.initial_controllers,
      },
    ),
  ).toEqual(mapped);
  expect(timeline.parent.parameters.controller_updates).toEqual(
    timeline.input.controller_updates,
  );
});

it("links the press and release Boolean functions to separate guarded updates and a qualified candidate threshold", () => {
  const original = JSON.stringify(timeline.parent),
    { report, evidence } = analyze(timeline),
    draft = report.game_drafts[0]!,
    summary = chain(report, timeline),
    pairs = report.input_pair_links.filter((link) =>
      [0x23, 0x24].includes(link.address),
    );
  expect(pairs).toMatchObject([
    {
      earlier_input_ref: readRef(2),
      later_input_ref: readRef(5),
      write_ref: `${ref(14)}/writes/0`,
      address: 0x23,
      truth_table: 2,
      target_bit: 0,
      relation: "conditional-trace-bit-function",
    },
    {
      earlier_input_ref: readRef(5),
      later_input_ref: readRef(8),
      write_ref: `${ref(18)}/writes/0`,
      address: 0x24,
      truth_table: 4,
      target_bit: 0,
      relation: "conditional-trace-bit-function",
    },
  ]);
  expect(
    report.state_changes
      .filter((effect) => effect.operation === "increment")
      .map((effect) => ({
        id: effect.point.id,
        values: effect.writes.map((write) => write.value),
      })),
  ).toEqual([
    { id: point(21), values: [0, 1] },
    { id: point(24), values: [1, 2] },
  ]);
  for (const [address, expected] of [
    [timeline.fixture.addresses.press_guard, point(21)],
    [timeline.fixture.addresses.release_guard, point(24)],
  ] as const)
    expect(
      report.conditional_rules
        .find((rule) => rule.branch.address === address)!
        .effects.map((effect) => effect.point.id),
    ).toEqual([expected]);
  const inputs = summary.inputs_and_guards.map((part) => part.text).join(" ");
  for (const name of ["Earlier", "Middle", "Later"])
    expect(inputs).toContain(`Timeline${name}Action`);
  expect(inputs).toContain("按下变化候选");
  expect(inputs).toContain("松开变化候选");
  expect(summary.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining([
      readRef(2),
      readRef(5),
      readRef(8),
      ref(20),
      ref(23),
    ]),
  );
  expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
    "实际操作前值 $00 → 写入值 $01",
  );
  expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
    "实际操作前值 $01 → 写入值 $02",
  );
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    }),
  );
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
  expect(evidence.subject).toEqual(timeline.parent.subject);
  expect(evidence.evidence_links).toEqual([timeline.parent.evidence_id]);
  expect(JSON.stringify(timeline.parent)).toBe(original);
  canonical(draft, timeline.raw);
});

it("keeps identical ROM/read identities separate across a timeline and stable controller assumptions and canonical comparison drafts", () => {
  const timelineGame = game(timeline),
    stableGame = game(stable, "Stable"),
    { id: _timelineId, title: _timelineTitle, ...left } = timelineGame,
    { id: _stableId, title: _stableTitle, ...right } = stableGame,
    result = compareCartridgeGameplayValidated({
      left: timeline.parent,
      right: stable.parent,
      games: [{ id: timelineGame.id, title: timelineGame.title, left, right }],
    });
  if (!result.ok) throw result.error;
  const report = cartridgeGameplayComparisonReportSchema.parse(
      result.value.normalized_result,
    ),
    row = report.game_drafts![0]!,
    stableReport = analyze(stable, stableGame).report;
  expect(timeline.parent.evidence_id).not.toBe(stable.parent.evidence_id);
  expect(timeline.raw.artifact.sha256).toBe(stable.raw.artifact.sha256);
  expect(timeline.input.initial_controllers).toEqual(
    stable.input.initial_controllers,
  );
  expect(report.assumptions.basis).toBe("controller-buttons-only");
  expect(report.assumptions.differences).toEqual([
    {
      path: "/controller_updates/0/buttons",
      left: { present: true, value: 1 },
      right: { present: true, value: 0 },
    },
  ]);
  expect(row.left.draft).toEqual(
    analyze(timeline, timelineGame).report.game_drafts[0],
  );
  expect(row.right.draft).toEqual(stableReport.game_drafts[0]);
  expect(row.left.source_evidence_id).toBe(timeline.parent.evidence_id);
  expect(row.right.source_evidence_id).toBe(stable.parent.evidence_id);
  expect(row.right.draft.draft_text).not.toContain("TimelineEarlierAction");
  expect(
    stableReport.input_pair_links.filter((link) =>
      [0x23, 0x24].includes(link.address),
    ),
  ).toHaveLength(2);
  expect(
    stableReport.state_changes.filter(
      (effect) => effect.operation === "increment",
    ),
  ).toEqual([]);
  expect(
    stableReport.game_drafts[0]!.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  expect(
    stable.trace.instructions.some(
      (instruction) =>
        instruction.address === stable.fixture.addresses.candidate_write,
    ),
  ).toBe(false);
  expect(report.physical_gameplay_observed).toBe(false);
  expect(result.value.subject).toBeNull();
  canonical(row.right.draft, stable.raw);
});

it("does not borrow the first source sample into a game scope beginning at the middle poll", () => {
  const selected = game(timeline);
  selected.entry_point_ids = [point(5)];
  selected.controls.shift();
  const { report } = analyze(timeline, selected),
    draft = report.game_drafts[0]!,
    summary = chain(report, timeline),
    inputParts = summary.inputs_and_guards.filter((part) =>
      part.mechanic_node_ids.some((id) => id.startsWith("input:")),
    );
  expect(
    report.input_pair_links.filter((link) =>
      [0x23, 0x24].includes(link.address),
    ),
  ).toHaveLength(2);
  expect(draft.scope_point_ids).not.toContain(point(2));
  expect(inputParts.flatMap((part) => part.mechanic_node_ids)).not.toContain(
    `input:${readRef(2)}`,
  );
  expect(inputParts.flatMap((part) => part.mechanic_node_ids)).toEqual(
    expect.arrayContaining([`input:${readRef(5)}`, `input:${readRef(8)}`]),
  );
  expect(
    summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
  ).not.toContain("sample-0");
  expect(
    draft.verification_tasks.some(
      (task) =>
        task.target.type === "control-meaning" &&
        task.target.annotation_id === "sample-0",
    ),
  ).toBe(false);
  const inputs = summary.inputs_and_guards.map((part) => part.text).join(" ");
  expect(inputs).not.toContain("TimelineEarlierAction");
  expect(inputs).not.toContain("按下变化候选");
  expect(inputs).toContain("松开变化候选");
  canonical(draft, timeline.raw);
});

it("rejects a candidate copied from an unexecuted local ordinal in the other authenticated scenario", () => {
  const selected = game(stable, "Stable");
  selected.outcomes[0]!.edge_ref = ref(
    at(timeline, timeline.fixture.addresses.threshold).index,
  );
  const result = analyzeCartridgeGameplayValidated({
    source: stable.parent,
    games: [selected],
  });
  expect(result).toMatchObject({
    ok: false,
    error: {
      _tag: "AnalysisInputError",
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ["games", 0, "outcomes", 0, "edge_ref"],
        }),
      ]),
    },
  });
});

it("does not resurrect the middle input atom after a same-value constant replaces its RAM copy", async () => {
  const source = await scenario(1, "overwrite-middle"),
    { report } = analyze(source),
    summary = chain(report, source),
    overwrite = at(source, source.fixture.addresses.overwrite!),
    original = at(source, source.fixture.addresses.sample_stores[1]);
  expect(overwrite.writes[0]!.value).toBe(original.writes[0]!.value);
  expect(report.input_candidates.map((input) => input.access_ref)).toEqual([
    readRef(2),
    readRef(5),
    readRef(8),
  ]);
  expect(
    report.input_pair_links.filter((link) =>
      [0x23, 0x24].includes(link.address),
    ),
  ).toEqual([]);
  expect(
    summary.inputs_and_guards.flatMap((part) => part.source_refs),
  ).not.toContain(readRef(5));
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).not.toContain("TimelineMiddleAction");
  expect(
    report.memory_flows
      .filter(
        (flow) =>
          flow.address === 0x21 &&
          Number(flow.read_point_id.split(":").at(-1)) > overwrite.index,
      )
      .every((flow) => flow.write_ref === `${ref(overwrite.index)}/writes/0`),
  ).toBe(true);
  expect(
    report.state_changes.filter((effect) => effect.operation === "increment"),
  ).toHaveLength(2);
});

it("retains unknown event input and caller branch choices without turning conditional pair functions into observed actions", async () => {
  const source = await scenario(null),
    { report } = analyze(source),
    summary = chain(report, source),
    read = at(source, source.fixture.addresses.samples[1]).data_reads[0]!;
  expect(read.value).toBeNull();
  expect("known_bits" in read).toBe(false);
  expect(read.mapper_origins).toContainEqual(
    expect.objectContaining({
      live: {
        value: null,
        origin: expect.objectContaining({ kind: "buttons-event" }),
      },
    }),
  );
  expect(source.trace.branch_choices_used).toBe(2);
  expect(
    report.conditional_rules
      .filter((rule) =>
        [
          source.fixture.addresses.press_guard,
          source.fixture.addresses.release_guard,
        ].includes(rule.branch.address!),
      )
      .map((rule) => rule.condition.outcome_basis),
  ).toEqual(["caller-branch-choice", "caller-branch-choice"]);
  expect(
    report.input_pair_links
      .filter((link) => [0x23, 0x24].includes(link.address))
      .map((link) => link.truth_table),
  ).toEqual([2, 4]);
  expect(summary.inputs_and_guards.map((part) => part.text).join(" ")).toMatch(
    /调用者.*分支|分支.*调用者/u,
  );
  expect(
    summary.candidate_results.every(
      (part) => part.verification === "unverified-meaning",
    ),
  ).toBe(true);
  canonical(report.game_drafts[0]!, source.raw);
});
