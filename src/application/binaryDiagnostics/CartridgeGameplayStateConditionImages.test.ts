import { expect, it, vi } from "vitest";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import * as changesModule from "../../domain/gameplay/gameplayStateConditionChanges.js";
import { gameplayStateUpdateFormula } from "../../domain/gameplay/gameplayStateUpdateFormula.js";
import {
  gameplayStateConditionImagesFixture,
  gameplayStateConditionImageGame,
  type GameplayStateConditionImageKind,
} from "../../domain/gameplay/gameplayStateConditionImages.fixture.js";
import { resolveComparisonMemorySource as resolve } from "../../domain/gameplay/gameplayComparisonMemorySources.fixture.js";

type Sample = Awaited<ReturnType<typeof gameplayStateConditionImagesFixture>>;
type Row = changesModule.GameplayStateConditionChange;
const evidence = `ev_${"b".repeat(64)}`,
  actual = changesModule.projectGameplayStateConditionChanges,
  samples = new Map<GameplayStateConditionImageKind, Promise<Sample>>();
function sample(kind: GameplayStateConditionImageKind) {
  let current = samples.get(kind);
  if (current === undefined) {
    current = gameplayStateConditionImagesFixture(kind);
    samples.set(kind, current);
  }
  return current;
}
function capture(value: Pick<Sample, "raw" | "source" | "kind">) {
  const snapshot = JSON.stringify({ raw: value.raw, source: value.source }),
    plain = projectCartridgeGameplay(value.source, evidence, []),
    game = gameplayStateConditionImageGame(plain, value.kind),
    spy = vi.spyOn(changesModule, "projectGameplayStateConditionChanges");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]),
      call = spy.mock.calls[0],
      result = spy.mock.results[0];
    expect(spy).toHaveBeenCalledTimes(1);
    if (call === undefined || result?.type !== "return")
      throw new Error("Missing original state-condition preparation");
    expect(JSON.stringify({ raw: value.raw, source: value.source })).toBe(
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
    expect(
      report.game_drafts[0]?.state_summaries.every(
        (item) => item.semantic_role === null,
      ),
    ).toBe(true);
    return { report, query: call[0], entries: call[1], rows: result.value };
  } finally {
    spy.mockRestore();
  }
}
function selected(value: Sample, current: ReturnType<typeof capture>) {
  const rows = current.rows.filter(
    (row) =>
      row.entry.event.effect.point.address === value.literal.addresses.store &&
      row.rule.branch.address === value.literal.addresses.branch &&
      row.rule.condition.value,
  );
  expect(rows).toHaveLength(1);
  return rows[0]!;
}
function predicate(row: Row, value: number) {
  const condition = row.transition.state.predicate,
    literal =
      row.transition.role === "lhs"
        ? row.transition.state.rhs
        : row.transition.state.lhs;
  if (literal.kind !== "constant")
    throw new Error("Expected actual original literal side");
  const left = row.transition.role === "lhs" ? value : literal.value,
    right = row.transition.role === "rhs" ? value : literal.value;
  if (condition.kind === "wrapped-subtraction-sign")
    return (
      (left - right + 2 ** condition.width_bits) % 2 ** condition.width_bits >=
        2 ** (condition.width_bits - 1) ===
      condition.is_set
    );
  if (condition.operator === "eq") return left === right;
  if (condition.operator === "ne") return left !== right;
  if (condition.operator === "unsigned-ge") return left >= right;
  return left < right;
}
function vector(
  row: Row,
  terms: readonly number[],
  assignment: ReadonlyMap<number, boolean>,
) {
  let value = 0;
  for (const [bit, term] of terms.entries()) {
    const evaluated = row.formula.functions.f.evaluate(term, assignment);
    if (evaluated === null)
      throw new Error("Coherent witness omitted an original formal coordinate");
    value += Number(evaluated) * 2 ** bit;
  }
  return value;
}
function witness(row: Row, current: Row["cases"][number]) {
  const example = current.witness;
  if (example === null) return;
  const { functions } = row.formula,
    assignment = new Map<number, boolean>(),
    seen = new Set<object>();
  expect(example.parameters).toHaveLength(functions.parameters.length);
  for (const parameter of functions.parameters) {
    const values = example.parameters.filter(
      (value) => value.access === parameter.parameter.access,
    );
    expect(values).toHaveLength(1);
    const value = values[0]!,
      binding = functions.parameterBinding(parameter.key);
    if (binding === null) throw new Error("Missing original witness parameter");
    expect(seen.has(value.access)).toBe(false);
    seen.add(value.access);
    expect(value.value).toBeGreaterThanOrEqual(0);
    expect(value.value).toBeLessThanOrEqual(255);
    binding.orders.forEach((order, bit) =>
      assignment.set(order, (value.value & (1 << bit)) !== 0),
    );
  }
  expect(vector(row, row.before, assignment)).toBe(example.before_value);
  expect(vector(row, row.after, assignment)).toBe(example.after_value);
  expect(functions.f.evaluate(row.before_root, assignment)).toBe(
    current.before_satisfies,
  );
  expect(functions.f.evaluate(row.after_root, assignment)).toBe(
    current.after_satisfies,
  );
  expect(functions.f.evaluate(current.root, assignment)).toBe(true);
  expect(predicate(row, example.before_value)).toBe(current.before_satisfies);
  expect(predicate(row, example.after_value)).toBe(current.after_satisfies);
}

function exact(view: Row["before_values"]["domain"]) {
  expect(view.status).toBe("exact");
  if (view.status !== "exact")
    throw new Error("Expected a certified numeric image");
  expect(view.reasons).toEqual([]);
  return view.set;
}
function proof(value: Sample, row: Row, current: ReturnType<typeof capture>) {
  expect(current.entries).toContain(row.entry);
  expect(row.entry.event.relations).toContain(row.relation);
  expect(row.entry.conditions).toContain(row.condition);
  expect(row.condition.route.exit.substitutions).toContain(row.transition);
  expect(gameplayStateUpdateFormula(row.relation, current.query)).toBe(
    row.formula,
  );
  expect(row.before_values.coordinate).toBe("retained-comparison-operand");
  expect(row.before_values.width_bits).toBe(row.transition.input_width_bits);
  expect(row.rule).toBe(row.condition.rule);
  expect(row.rule.admission).toBe("followed");
  expect(row.assumptions).toBe(row.formula.assumptions);
  for (const item of row.cases) witness(row, item);
  for (const ref of row.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
}

/** Independent integer truth-table oracle; no expansion of a production set into ranges. */
function allImages(
  row: Row,
  afters: (old: number) => readonly number[] | null,
) {
  const owner = row.before_values.owner,
    domain = exact(row.before_values.domain),
    possible = row.cases.map((item) => exact(item.before_values.possible)),
    guaranteed = row.cases.map((item) => exact(item.before_values.guaranteed)),
    counts = row.cases.map(() => ({ possible: 0, guaranteed: 0 }));
  let cardinality = 0;
  for (let old = 0; old < 2 ** row.before_values.width_bits; old++) {
    const values = afters(old),
      supported = values !== null;
    if (owner.contains(domain, old) !== supported)
      throw new Error(`Original domain differs at ${old}`);
    if (supported) cardinality++;
    for (const [index, item] of row.cases.entries()) {
      const truths = values?.map(
          (value) =>
            predicate(row, old) === item.before_satisfies &&
            predicate(row, value) === item.after_satisfies,
        ),
        may = truths?.some(Boolean) ?? false,
        must = truths?.every(Boolean) ?? false;
      if (
        owner.contains(possible[index]!, old) !== may ||
        owner.contains(guaranteed[index]!, old) !== must
      )
        throw new Error(
          `Possible/guaranteed image differs for case ${index}, old ${old}`,
        );
      counts[index]!.possible += Number(may);
      counts[index]!.guaranteed += Number(must);
    }
  }
  expect(domain.cardinality).toBe(cardinality);
  for (const [index, count] of counts.entries()) {
    expect(possible[index]!.cardinality).toBe(count.possible);
    expect(guaranteed[index]!.cardinality).toBe(count.guaranteed);
  }
}
function ambiguity(row: Row, item: Row["cases"][number]) {
  const pair = item.before_values.ambiguity;
  if (pair === null) return;
  const roots = row.formula.functions,
    evaluate = (example: typeof pair.matching) => {
      expect(example.parameters).toHaveLength(roots.parameters.length);
      const assignment = new Map<number, boolean>();
      for (const parameter of roots.parameters) {
        const parts = example.parameters.filter(
            (part) => part.access === parameter.parameter.access,
          ),
          binding = roots.parameterBinding(parameter.key);
        expect(parts).toHaveLength(1);
        if (binding === null)
          throw new Error("Missing original ambiguity binding");
        for (const [bit, order] of binding.orders.entries())
          assignment.set(order, (parts[0]!.value & (1 << bit)) !== 0);
      }
      expect(vector(row, row.before, assignment)).toBe(pair.before_value);
      expect(example.before_value).toBe(pair.before_value);
      expect(vector(row, row.after, assignment)).toBe(example.after_value);
      expect(roots.f.evaluate(row.before_root, assignment)).toBe(
        predicate(row, example.before_value),
      );
      expect(roots.f.evaluate(row.after_root, assignment)).toBe(
        predicate(row, example.after_value),
      );
      return roots.f.evaluate(item.root, assignment);
    };
  expect(evaluate(pair.matching)).toBe(true);
  expect(evaluate(pair.alternative)).toBe(false);
  expect(
    row.before_values.owner.contains(
      exact(item.before_values.possible),
      pair.before_value,
    ),
  ).toBe(true);
  expect(
    row.before_values.owner.contains(
      exact(item.before_values.guaranteed),
      pair.before_value,
    ),
  ).toBe(false);
}

const byteLaws = {
  "nes-inc-unknown": (value: number) => (value + 1) & 255,
  "nes-dec-unknown": (value: number) => (value + 255) & 255,
  "nes-clear": (_value: number) => 0,
  "nes-toggle": (value: number) => value ^ 1,
  "nes-identity": (value: number) => value,
  "snes-wrapped-sign": (value: number) => (value + 1) & 255,
  "snes-constant-left": (value: number) => (value + 1) & 255,
} as const;
it.each(Object.keys(byteLaws) as (keyof typeof byteLaws)[])(
  "certifies every old byte's possible and guaranteed classes for %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      row = selected(value, current);
    proof(value, row, current);
    expect(row.domain).toBe("independent-original-reads");
    allImages(row, (old) => [byteLaws[kind](old)]);
    for (const item of row.cases)
      expect(item.before_values.ambiguity).toBeNull();
  },
);
it.each(["snes-inc16-unknown", "snes-dec16-unknown"] as const)(
  "checks the complete 65536-value integer oracle and wrap singleton for %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      row = selected(value, current);
    proof(value, row, current);
    expect(row.relation.outputs.map((output) => output.slot)).toEqual([0, 1]);
    const increment = kind === "snes-inc16-unknown";
    allImages(row, (old) => [(old + (increment ? 1 : 65535)) & 65535]);
    const enter = exact(row.cases[1]!.before_values.possible);
    expect([enter.cardinality, enter.min, enter.max]).toEqual([
      1,
      increment ? 65535 : 0,
      increment ? 65535 : 0,
    ]);
  },
);
it("keeps IO&1's attainable old domain at two values, without vacuous guarantees elsewhere", async () => {
  const value = await sample("snes-io-bit-inc"),
    current = capture(value),
    row = selected(value, current);
  proof(value, row, current);
  expect(row.domain).toBe("derived-original-source");
  expect(row.formula.functions.parameters).toHaveLength(1);
  expect(
    row.formula.functions.parameters[0]!.parameter.access.cpu_address,
  ).toBe(0x4218);
  allImages(row, (old) => (old < 2 ? [old + 1] : null));
  expect(exact(row.before_values.domain).cardinality).toBe(2);
});
it.each(["nes-known-adc-reload", "snes-known-adc16-reload"] as const)(
  "keeps the original initialized domain singleton for %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      row = selected(value, current),
      old = kind === "nes-known-adc-reload" ? 1 : 0x1ff;
    proof(value, row, current);
    expect(row.domain).toBe("derived-original-source");
    allImages(row, (candidate) => (candidate === old ? [old + 1] : null));
    expect(exact(row.before_values.domain).cardinality).toBe(1);
  },
);
it("distinguishes possible from guaranteed using two complete assignments with the same actual old value", async () => {
  const value = await sample("snes-io-bit-delta"),
    current = capture(value),
    row = selected(value, current);
  proof(value, row, current);
  expect(row.domain).toBe("independent-original-reads");
  const input = row.formula.functions.parameters.find(
      (parameter) => parameter.parameter.access.cpu_address === 0x4218,
    ),
    before = row.relation.outputs[0]!.read;
  expect(input).toBeDefined();
  expect(before.cpu_address).toBe(0x900);
  expect(before).not.toBe(input?.parameter.access);
  expect(row.formula.functions.parameters).toHaveLength(2);
  expect(
    current.report.memory_flows?.some(
      (flow) =>
        flow.address === 0x901 &&
        flow.read_point_id === row.assumptions[0]?.operation.point_id,
    ),
  ).toBe(true);
  allImages(row, (old) => [old, (old + 1) & 255]);
  for (const item of row.cases) ambiguity(row, item);
  expect(row.cases[1]!.before_values.ambiguity?.before_value).toBe(1);
  expect(row.cases[2]!.before_values.ambiguity?.before_value).toBe(2);
  expect(exact(row.cases[1]!.before_values.guaranteed).cardinality).toBe(0);
  expect(exact(row.cases[2]!.before_values.guaranteed).cardinality).toBe(0);
});
it.each([
  "nes-copy-other-reload",
  "nes-overwrite-reload",
  "snes-partial-word-reload",
  "sfc-dynamic-rhs",
] as const)(
  "does not infer an old-value condition without a complete original mapping in %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value);
    expect(
      current.rows.filter(
        (row) =>
          row.entry.event.effect.point.address ===
            value.literal.addresses.store &&
          row.rule.branch.address === value.literal.addresses.branch,
      ),
    ).toEqual([]);
    expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  },
);
it("keeps opaque after-source images unknown rather than calling their old-value set empty", async () => {
  const value = await sample("snes-call-cut-reload"),
    current = capture(value),
    row = selected(value, current);
  proof(value, row, current);
  expect(row.domain).toBe("independent-original-reads");
  expect(exact(row.before_values.domain).cardinality).toBe(256);
  const unknown = row.cases.filter(
    (item) => item.before_values.possible.status === "unknown",
  );
  expect(unknown.length).toBeGreaterThan(0);
  for (const item of unknown) {
    expect(item.before_values.possible.set).toBeNull();
    expect(item.before_values.ambiguity).toBeNull();
    expect(item.witness).toBeNull();
  }
});

it("rejects a clipped current context and stale participating semantics without inventing a fresh old-value domain", async () => {
  const value = await sample("snes-io-bit-delta"),
    current = capture(value),
    row = selected(value, current),
    scope = new Set(current.query.scope);
  scope.delete(row.rule.branch.id);
  expect(actual({ ...current.query, scope }, current.entries)).toEqual([]);
  const constant = current.query.clues.value_provenance?.nodes.find(
    (node) => node.kind === "constant" && node.value === 1,
  );
  if (constant?.kind !== "constant")
    throw new Error("Missing original input mask literal");
  const original = constant.value;
  try {
    constant.value = 2;
    expect(gameplayStateUpdateFormula(row.relation, current.query)).toBeNull();
    expect(
      actual(current.query, current.entries).filter(
        (item) => item.relation === row.relation,
      ),
    ).toEqual([]);
  } finally {
    constant.value = original;
  }
  expect(gameplayStateUpdateFormula(row.relation, current.query)).toBe(
    row.formula,
  );
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});
