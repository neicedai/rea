import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import {
  gameplayInputId,
  gameplayMemoryWriteId,
} from "./gameplayMechanicGraph.js";
import {
  nesGameplayInputPairFixture,
  type NesGameplayInputPairKind,
} from "./nesGameplayInputPair.fixture.js";

const evidence = `ev_${"d".repeat(64)}`,
  ref = (index: number, field: string) =>
    `/code_trace/instructions/${index}/${field}`;
const project = (
  source: GameplaySource,
  games?: readonly GameplayGameInput[],
) =>
  cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
type Fixture = Awaited<ReturnType<typeof nesGameplayInputPairFixture>>;
function trace(fixture: Fixture) {
  if (fixture.raw.code_trace.status !== "derived")
    throw new Error("Expected actual conditional trace");
  return fixture.raw.code_trace;
}
function at(fixture: Fixture, address: number) {
  const instruction = trace(fixture).instructions.find(
    (entry) => entry.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing actual instruction ${address}`);
  return instruction;
}
function linksAt(fixture: Fixture, address = fixture.addresses.result_write) {
  return fixture.source.input_pair_links!.filter(
    (link) => link.write_ref === ref(at(fixture, address).index, "writes/0"),
  );
}
function references(raw: unknown, values: readonly string[]) {
  for (const reference of values) {
    let value: unknown = raw;
    for (const part of reference.slice(1).split("/"))
      value = (value as Record<string, unknown>)[part];
    expect(value, reference).not.toBeUndefined();
  }
}
const functions = [
  { kind: "press", truth: 2, integer: (p: number, c: number) => (p ^ c) & c },
  { kind: "release", truth: 4, integer: (p: number, c: number) => (p ^ c) & p },
  { kind: "both", truth: 8, integer: (p: number, c: number) => p & c },
  { kind: "changed", truth: 6, integer: (p: number, c: number) => p ^ c },
  {
    kind: "complement",
    truth: 9,
    integer: (p: number, c: number) => p ^ c ^ 1,
  },
] as const;

it("derives each two-sample Boolean table from four real frozen-report/live-value rows with distinct qualified A reads", async () => {
  for (const operation of functions) {
    let actualTable = 0;
    for (const p of [0, 1] as const)
      for (const c of [0, 1] as const) {
        const fixture = await nesGameplayInputPairFixture(operation.kind, {
            earlier: p,
            later: c,
          }),
          earlier = at(fixture, fixture.addresses.earlier_input),
          later = at(fixture, fixture.addresses.later_input),
          written = at(fixture, fixture.addresses.result_write),
          links = linksAt(fixture),
          value = written.writes[0]!.value;
        expect(earlier.index).toBeLessThan(later.index);
        expect(earlier.data_reads[0]).toMatchObject({
          value: null,
          known_bits: { mask: 1, value: p },
          mapper_origins: [
            {
              kind: "standard-controller",
              strobe: false,
              serial_reports: [{ position: 0, buttons: p }],
            },
          ],
        });
        expect(later.data_reads[0]).toMatchObject({
          value: null,
          known_bits: { mask: 1, value: c },
          mapper_origins: [
            { kind: "standard-controller", strobe: true, live: { value: c } },
          ],
        });
        expect(
          fixture.source.input_bindings!.map((binding) => [
            binding.port,
            binding.button,
            binding.mask,
          ]),
        ).toEqual([
          [1, "A", 1],
          [1, "A", 1],
        ]);
        expect(value).toBe(operation.integer(p, c));
        actualTable |= value! << (p * 2 + c);
        expect(links).toMatchObject([
          {
            earlier_input_ref: ref(earlier.index, "data_reads/0"),
            earlier_input_point_id: `nes-trace:${earlier.index}`,
            earlier_source_bit: 0,
            later_input_ref: ref(later.index, "data_reads/0"),
            later_input_point_id: `nes-trace:${later.index}`,
            later_source_bit: 0,
            write_point_id: `nes-trace:${written.index}`,
            space: "nes-ram",
            address: 0x22,
            target_bit: 0,
            truth_table: operation.truth,
            relation: "conditional-trace-bit-function",
          },
        ]);
        references(fixture.raw, links[0]!.source_refs);
        expect(links[0]!.source_refs).toEqual(
          expect.arrayContaining([
            ref(earlier.index, "data_reads/0"),
            ref(later.index, "data_reads/0"),
            ref(written.index, "writes/0"),
          ]),
        );
        expect(trace(fixture).branch_choices_used).toBe(0);
        if (operation.kind === "both" && p === 1 && c === 1)
          expect(project(fixture.source).game_drafts[0]!.draft_text).toContain(
            "两次读取样本均为按下态",
          );
      }
    expect(actualTable).toBe(operation.truth);
  }
});

it("keeps the pair's two source coordinates in graph evidence and joins its guard to the actual counter/threshold path", async () => {
  const fixture = await nesGameplayInputPairFixture(),
    report = project(fixture.source),
    pair = report.input_pair_links[0]!,
    edges = report.mechanic_graph.links.filter(
      (link) => link.kind === "input-pair-write",
    ),
    guard = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    )!,
    threshold = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.threshold_branch,
    )!;
  expect(edges).toHaveLength(2);
  for (const [operand, source] of [
    ["earlier", pair.earlier_input_ref],
    ["later", pair.later_input_ref],
  ] as const)
    expect(edges).toContainEqual(
      expect.objectContaining({
        from: gameplayInputId(source),
        to: gameplayMemoryWriteId(pair.write_ref),
        kind: "input-pair-write",
        relation: "conditional-trace-bit-function",
        mask: 1,
        bit_mapping: { source_bit: 0, target_bit: 0 },
        input_pair: { operand, truth_table: 2 },
      }),
    );
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: pair.write_ref,
      read_ref: ref(
        at(fixture, fixture.addresses.result_read).index,
        "data_reads/0",
      ),
    }),
  );
  expect(guard.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      address: 0x22,
      relation: "actual-read",
      access_ref: ref(
        at(fixture, fixture.addresses.result_read).index,
        "data_reads/0",
      ),
    }),
  );
  expect(
    guard.effects.some(
      (effect) => effect.point.address === fixture.addresses.increment,
    ),
  ).toBe(true);
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: ref(
        at(fixture, fixture.addresses.increment).index,
        "writes/1",
      ),
      read_ref: ref(
        at(fixture, fixture.addresses.threshold_read).index,
        "data_reads/0",
      ),
    }),
  );
  expect(threshold.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
    operand: { known_mask: 255, value: 1 },
  });
  const chain = report.game_drafts[0]!.statements.find(
    (statement) =>
      statement.text.startsWith("输入来源与状态更新链") &&
      statement.source_refs.includes(threshold.edge_ref),
  )!;
  expect(chain).toBeDefined();
  expect(chain.text).toContain("输入采样比较：");
  expect(chain.text).toContain("按下变化候选");
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([
      pair.earlier_input_ref,
      pair.later_input_ref,
      pair.write_ref,
      guard.edge_ref,
    ]),
  );
  const game: GameplayGameInput = {
      id: "pair",
      title: "Caller candidate",
      objective: null,
      entry_point_ids: [report.entry_points[0]!.point_id!],
      controls: [],
      variables: [],
      outcomes: [
        {
          id: "win",
          kind: "win",
          edge_ref: threshold.edge_ref,
          description: "Caller win candidate",
        },
        {
          id: "next",
          kind: "progression",
          edge_ref: threshold.edge_ref,
          description: "Caller progression candidate",
        },
      ],
    },
    explained = project(fixture.source, [game]),
    interpreted = explained.game_drafts[0]!.statements.find(
      (statement) =>
        statement.text.startsWith("输入来源与状态更新链") &&
        statement.source_refs.includes(threshold.edge_ref),
    )!;
  expect(interpreted.annotation_ids).toEqual(
    expect.arrayContaining(["win", "next"]),
  );
  expect(interpreted.verification).toBe("unverified-meaning");
});

it("does not turn same-read cancellation, constant replacements or an opaque RAM predecessor into a two-input pair", async () => {
  for (const kind of [
    "same-read",
    "overwrite-current",
    "overwrite-previous",
    "ram-previous",
  ] as const) {
    const fixture = await nesGameplayInputPairFixture(kind);
    expect(fixture.source.input_bindings).toHaveLength(2);
    expect(linksAt(fixture)).toEqual([]);
    if (kind === "same-read")
      expect(at(fixture, fixture.addresses.result_write).writes[0]!.value).toBe(
        0,
      );
    else {
      const overwrite = at(fixture, fixture.addresses.overwrite!),
        readAddress = kind === "overwrite-current" ? 0x21 : 0x20,
        operand = trace(fixture).instructions.find(
          (instruction) =>
            instruction.address >= fixture.addresses.formula &&
            instruction.data_reads.some((read) => read.address === readAddress),
        )!,
        data = operand.data_reads.find((read) => read.address === readAddress)!;
      if (kind === "ram-previous") expect(data.value).toBeNull();
      else {
        const original = at(
          fixture,
          kind === "overwrite-current"
            ? fixture.addresses.later_store
            : fixture.addresses.earlier_store,
        );
        expect(overwrite.writes[0]!.value).toBe(original.writes[0]!.value);
        expect(data.ram_origins).toMatchObject([
          { instruction_index: overwrite.index, write_index: 0 },
        ]);
      }
    }
  }
});

it("retains formula identity for unknown sample values while requiring an explicit branch assumption", async () => {
  for (const kind of ["unknown-earlier", "unknown-later"] as const) {
    const fixture = await nesGameplayInputPairFixture(kind),
      pair = linksAt(fixture)[0]!,
      report = project(fixture.source);
    expect(pair).toMatchObject({
      truth_table: 2,
      earlier_source_bit: 0,
      later_source_bit: 0,
      target_bit: 0,
    });
    const unknown = at(
      fixture,
      kind === "unknown-earlier"
        ? fixture.addresses.earlier_input
        : fixture.addresses.later_input,
    ).data_reads[0]!;
    expect(unknown.value).toBeNull();
    expect("known_bits" in unknown).toBe(false);
    expect(at(fixture, fixture.addresses.result_write).writes[0]).toMatchObject(
      { value: null, known_bits: { mask: 254, value: 0 } },
    );
    expect(trace(fixture).branch_choices_used).toBe(1);
    expect(
      report.conditional_rules.find(
        (rule) => rule.branch.address === fixture.addresses.input_branch,
      )!.condition.outcome_basis,
    ).toBe("caller-branch-choice");
    expect(
      report.input_candidates.every(
        (candidate) => candidate.button_mapping?.button === "A",
      ),
    ).toBe(true);
  }
});

it("keeps cross-port sample pairs distinct from one button's candidate transition", async () => {
  const fixture = await nesGameplayInputPairFixture("port-mismatch"),
    report = project(fixture.source);
  expect(
    fixture.source.input_bindings!.map((binding) => [
      binding.port,
      binding.button,
    ]),
  ).toEqual([
    [1, "A"],
    [2, "A"],
  ]);
  expect(linksAt(fixture)).toHaveLength(1);
  expect(report.input_pair_links[0]!.truth_table).toBe(2);
  expect(
    report.mechanic_graph.links.filter(
      (link) => link.kind === "input-pair-write",
    ),
  ).toHaveLength(2);
  const comparisons = report.game_drafts[0]!.statements.filter((statement) =>
    statement.text.includes("输入采样比较："),
  );
  expect(comparisons.length).toBeGreaterThan(0);
  for (const comparison of comparisons) {
    expect(comparison.text).not.toContain("按下变化候选");
    expect(comparison.text).not.toContain("松开变化候选");
    expect(comparison.text).toContain("原始位取值对");
  }
});

it("provides one portable public trace with four formulas, a cross-port pair and a same-value replacement within budget", async () => {
  const fixture = await nesGameplayInputPairFixture("public"),
    report = project(fixture.source),
    expected = new Map<NesGameplayInputPairKind, number>([
      ["press", 2],
      ["release", 4],
      ["both", 8],
      ["changed", 6],
      ["port-mismatch", 2],
    ]);
  expect(fixture.profiles.map((profile) => profile.kind)).toEqual([
    "press",
    "release",
    "both",
    "changed",
    "port-mismatch",
    "overwrite-current",
  ]);
  for (const profile of fixture.profiles) {
    const pairs = linksAt(fixture, profile.write_address),
      table = expected.get(profile.kind);
    expect(pairs.map((pair) => pair.truth_table)).toEqual(
      table === undefined ? [] : [table],
    );
    if (pairs[0] !== undefined) references(fixture.raw, pairs[0].source_refs);
  }
  expect(report.input_pair_links).toHaveLength(5);
  expect(trace(fixture).instructions.length).toBeLessThan(128);
  expect(trace(fixture).branch_choices_used).toBe(0);
  expect(at(fixture, fixture.addresses.outcome_write).writes[0]).toMatchObject({
    address: 0x11,
    value: 1,
  });
});
