import { expect, it, vi } from "vitest";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import * as patternsModule from "../../domain/gameplay/gameplayInputConditionPatterns.js";
import {
  gameplayInputConditionPatternsFixture,
  gameplayInputConditionPatternGame,
  type GameplayInputConditionPatternKind,
} from "../../domain/gameplay/gameplayInputConditionPatterns.fixture.js";
import { resolveComparisonMemorySource as resolve } from "../../domain/gameplay/gameplayComparisonMemorySources.fixture.js";

type Sample = Awaited<ReturnType<typeof gameplayInputConditionPatternsFixture>>;
type Pattern = patternsModule.GameplayInputConditionPattern;
const actual = patternsModule.projectGameplayInputConditionPatterns,
  evidence = `ev_${"c".repeat(64)}`,
  samples = new Map<GameplayInputConditionPatternKind, Promise<Sample>>();
function sample(kind: GameplayInputConditionPatternKind) {
  let value = samples.get(kind);
  if (value === undefined) {
    value = gameplayInputConditionPatternsFixture(kind);
    samples.set(kind, value);
  }
  return value;
}
function capture(value: Sample) {
  const snapshot = JSON.stringify({ source: value.source, raw: value.raw }),
    plain = projectCartridgeGameplay(value.source, evidence, []),
    game = gameplayInputConditionPatternGame(plain, value.kind),
    spy = vi.spyOn(patternsModule, "projectGameplayInputConditionPatterns");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]),
      call = spy.mock.calls[0],
      result = spy.mock.results[0];
    expect(spy).toHaveBeenCalledTimes(1);
    if (call === undefined || result?.type !== "return")
      throw new Error("Missing original condition preparation");
    expect(JSON.stringify({ source: value.source, raw: value.raw })).toBe(
      snapshot,
    );
    expect({ ...report, game_drafts: [] }).toEqual({
      ...plain,
      game_drafts: [],
    });
    expect([game.controls, game.variables, game.outcomes]).toEqual([
      [],
      [],
      [],
    ]);
    expect(report.game_drafts[0]?.meaning_verification).toBe("unverified");
    return { report, patterns: result.value, query: call[0] };
  } finally {
    spy.mockRestore();
  }
}
function proof(
  value: Sample,
  pattern: Pattern,
  query: ReturnType<typeof capture>["query"],
) {
  const { formula } = pattern.analysis,
    functions = formula.functions,
    f = functions.f,
    count = functions.parameters.length;
  expect(query.input_conditions).toContain(pattern.analysis);
  expect(query.clues.conditional_rules).toContain(pattern.rule);
  expect(query.index.rules.get(pattern.rule.edge_ref)).toBe(pattern.rule);
  expect(pattern.rule.admission).toBe("followed");
  expect(pattern.root).toBe(formula.root);
  expect(pattern.assumptions).toBe(functions.assumptions);
  expect(pattern.status).toBe("unverified-game-meaning");
  expect(functions.parameterBinding({})).toBeNull();
  expect(functions.parameters).toHaveLength(count);
  for (const [role, literals] of [
    ["necessary", pattern.necessary],
    ["sufficient", pattern.sufficient],
  ] as const) {
    for (const literal of literals) {
      const binding = functions.parameterBinding(literal.read);
      expect(binding).not.toBeNull();
      expect(binding?.orders[literal.bit]).toBe(literal.coordinate.order);
      expect(binding?.bits[literal.bit]).toBe(literal.coordinate.term);
      expect(query.index.accesses.get(literal.read.source_ref)).toBe(
        literal.read,
      );
      expect(query.clues.input_candidates).toContain(literal.input);
      expect(literal.input.access_ref).toBe(literal.read.source_ref);
      expect(literal.cofactors).toEqual({
        zero: f.restrict(pattern.root, literal.coordinate.order, false),
        one: f.restrict(pattern.root, literal.coordinate.order, true),
      });
      if (role === "necessary")
        expect(
          literal.value === 0 ? literal.cofactors.one : literal.cofactors.zero,
        ).toBe(0);
      else
        expect(
          literal.value === 0 ? literal.cofactors.zero : literal.cofactors.one,
        ).toBe(1);
    }
  }
  if (pattern.all !== null)
    expect(pattern.all.equivalent).toBe(pattern.all.root === pattern.root);
  if (pattern.any !== null)
    expect(pattern.any.equivalent).toBe(pattern.any.root === pattern.root);
  for (const ref of pattern.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
}
function selected(
  value: Sample,
  current: ReturnType<typeof capture>,
  accepted: boolean,
) {
  const matches = current.patterns.filter(
    (pattern) =>
      pattern.rule.branch.address === value.literal.addresses.branch &&
      pattern.rule.condition.value === accepted,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function assignments(pattern: Pattern, values: ReadonlyMap<string, number>) {
  const result = new Map<number, boolean>();
  for (const parameter of pattern.analysis.formula.functions.parameters) {
    const binding = pattern.analysis.formula.functions.parameterBinding(
      parameter.key,
    );
    if (binding === null) throw new Error("Missing original formal binding");
    const value = values.get(parameter.parameter.access.source_ref);
    if (value === undefined)
      throw new Error("Independent oracle omitted an original formal read");
    binding.orders.forEach((order, bit) =>
      result.set(order, (value & (1 << bit)) !== 0),
    );
  }
  return result;
}

it.each(["sfc-all3", "sfc-any3", "sfc-partial3"] as const)(
  "certifies $kind over all original source-bit rows without sample constraints",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      pattern = selected(value, current, kind !== "sfc-any3");
    proof(value, pattern, current.query);
    expect(pattern.kind).toBe(
      kind === "sfc-all3" ? "all" : kind === "sfc-any3" ? "any" : "partial",
    );
    expect(
      pattern.necessary
        .map((literal) => [literal.read.address, literal.bit, literal.value])
        .sort((left, right) => (left[0] ?? Infinity) - (right[0] ?? Infinity)),
    ).toEqual(
      kind === "sfc-any3"
        ? []
        : kind === "sfc-partial3"
          ? [
              [0x4218, 0, 1],
              [0x4219, 1, 1],
            ]
          : [
              [0x4218, 0, 1],
              [0x4219, 1, 1],
              [0x421a, 2, 1],
            ],
    );
    expect(pattern.sufficient).toHaveLength(kind === "sfc-any3" ? 3 : 0);
    expect(pattern.all?.equivalent ?? false).toBe(kind === "sfc-all3");
    expect(pattern.any?.equivalent ?? false).toBe(kind === "sfc-any3");
    const parameters = pattern.analysis.formula.functions.parameters;
    expect(parameters).toHaveLength(3);
    expect(
      parameters.every(
        (parameter) => parameter.parameter.access.value === null,
      ),
    ).toBe(true);
    const other = selected(value, current, kind === "sfc-any3");
    proof(value, other, current.query);
    expect(other.rule.branch).toBe(pattern.rule.branch);
    expect(other.rule.edge_ref).not.toBe(pattern.rule.edge_ref);
    for (let row = 0; row < 8; row++) {
      const inputs = new Map(
        parameters.map((parameter) => {
          const address = parameter.parameter.access.address,
            position = address === 0x4218 ? 0 : address === 0x4219 ? 1 : 2;
          return [
            parameter.parameter.access.source_ref,
            (row & (1 << position)) !== 0 ? 1 << position : 0,
          ] as const;
        }),
      );
      expect(
        pattern.analysis.formula.functions.f.evaluate(
          pattern.root,
          assignments(pattern, inputs),
        ),
      ).toBe(kind === "sfc-any3" ? row !== 0 : row === 7);
      expect(
        other.analysis.formula.functions.f.evaluate(
          other.root,
          assignments(other, inputs),
        ),
      ).toBe(kind === "sfc-any3" ? row === 0 : row !== 7);
    }
    expect(current.report.input_candidates).toHaveLength(
      kind === "sfc-partial3" ? 2 : 3,
    );
    expect(
      current.report.state_changes.some(
        (effect) => effect.point.address === value.literal.addresses.increment,
      ),
    ).toBe(true);
    expect(
      current.report.game_drafts[0]?.rule_summaries.every(
        (summary) => summary.candidate_results.length === 0,
      ),
    ).toBe(true);
  },
);

it.each([
  ["nes-press", "all"],
  ["nes-press-zero", "any"],
  ["nes-release", "any"],
  ["nes-both", "any"],
  ["nes-unknown-earlier", "all"],
  ["nes-port-mismatch", "all"],
] as const)(
  "keeps $kind literals and the native selected branch in separate domains",
  async (kind, expected) => {
    const value = await sample(kind),
      current = capture(value),
      pattern = current.patterns.find(
        (item) => item.rule.branch.address === value.literal.addresses.branch,
      );
    expect(pattern).toBeDefined();
    if (pattern === undefined) throw new Error("Missing actual pair condition");
    proof(value, pattern, current.query);
    expect(pattern.kind).toBe(expected);
    expect(
      expected === "all" ? pattern.necessary : pattern.sufficient,
    ).toHaveLength(2);
    const pair = current.report.input_pair_links[0]!;
    expect([pair.earlier_input_ref, pair.later_input_ref]).not.toEqual([
      pair.earlier_input_ref,
      pair.earlier_input_ref,
    ]);
    expect(
      new Set(
        [...pattern.necessary, ...pattern.sufficient].map(
          (literal) => literal.read.source_ref,
        ),
      ),
    ).toEqual(new Set([pair.earlier_input_ref, pair.later_input_ref]));
    if (kind === "nes-unknown-earlier")
      expect(pattern.rule.condition.outcome_basis).toBe("caller-branch-choice");
    if (kind === "nes-port-mismatch")
      expect(
        current.report.input_candidates.map(
          (input) => input.button_mapping?.port,
        ),
      ).toEqual([1, 2]);
  },
);

it.each(["nes-changed", "nes-complement"] as const)(
  "does not turn $kind into an ALL or ANY of fixed input literals",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value);
    expect(
      current.query.input_conditions.some(
        (analysis) =>
          analysis.formula.decision.rule.branch.address ===
          value.literal.addresses.branch,
      ),
    ).toBe(true);
    expect(
      current.patterns.filter(
        (pattern) =>
          pattern.rule.branch.address === value.literal.addresses.branch,
      ),
    ).toEqual([]);
    expect(current.report.input_pair_links[0]?.truth_table).toBe(
      kind === "nes-changed" ? 6 : 9,
    );
  },
);
it("retains same-read cancellation as a constant without vacuous required or sufficient literals", async () => {
  const value = await sample("nes-same-read"),
    current = capture(value),
    pattern = current.patterns.find(
      (item) => item.rule.branch.address === value.literal.addresses.branch,
    );
  expect(pattern).toMatchObject({
    kind: "constant",
    constant: true,
    necessary: [],
    sufficient: [],
    all: null,
    any: null,
  });
  expect(current.report.input_pair_links).toEqual([]);
});
it.each([
  "sfc-game-mode",
  "sfc-chain",
  "sfc-chain-and0",
  "sfc-overwrite",
  "sfc-unknown-both",
] as const)(
  "preserves existing $kind source and qualified mode domains",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value);
    for (const pattern of current.patterns)
      proof(value, pattern, current.query);
    if (kind === "sfc-chain-and0")
      expect(
        current.patterns.some((pattern) => pattern.kind === "constant"),
      ).toBe(true);
    expect(
      current.patterns.every(
        (pattern) => pattern.rule.admission === "followed",
      ),
    ).toBe(true);
  },
);
it("rejects a foreign formula or clipped original consumer scope without inventing a new root", async () => {
  const value = await sample("sfc-all3"),
    current = capture(value),
    pattern = selected(value, current, true),
    clipped = new Set(current.query.scope);
  clipped.delete(pattern.rule.branch.id);
  expect(actual({ ...current.query, scope: clipped })).toEqual([]);
  expect(
    actual({
      ...current.query,
      input_conditions: [
        { ...pattern.analysis, formula: { ...pattern.analysis.formula } },
      ],
    }),
  ).toEqual([]);
  const duplicates = actual({
    ...current.query,
    input_conditions: [pattern.analysis, pattern.analysis],
  });
  expect(duplicates).toHaveLength(1);
});
it("charges the chosen allocation before organizing condition pattern results", async () => {
  const value = await sample("sfc-all3"),
    current = capture(value),
    marker = new Error("original pattern cancellation");
  expect(() =>
    actual({
      ...current.query,
      allocation: {
        reserve() {
          throw marker;
        },
      },
    }),
  ).toThrow(marker);
  expect(() =>
    actual({
      ...current.query,
      allocation: undefined,
      labels: {
        ...current.query.labels,
        allocation: {
          reserve() {
            throw marker;
          },
        },
      },
    }),
  ).toThrow(marker);
});
