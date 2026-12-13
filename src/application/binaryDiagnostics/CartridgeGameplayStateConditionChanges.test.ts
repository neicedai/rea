import { expect, it, vi } from "vitest";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import * as changesModule from "../../domain/gameplay/gameplayStateConditionChanges.js";
import { gameplayStateUpdateFormula } from "../../domain/gameplay/gameplayStateUpdateFormula.js";
import {
  gameplayStateConditionChangesFixture,
  gameplayStateConditionChangeGame,
  type GameplayStateConditionChangeKind,
} from "../../domain/gameplay/gameplayStateConditionChanges.fixture.js";
import { resolveComparisonMemorySource as resolve } from "../../domain/gameplay/gameplayComparisonMemorySources.fixture.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";

type Sample = Awaited<ReturnType<typeof gameplayStateConditionChangesFixture>>;
type Row = changesModule.GameplayStateConditionChange;
const evidence = `ev_${"b".repeat(64)}`,
  actual = changesModule.projectGameplayStateConditionChanges,
  samples = new Map<GameplayStateConditionChangeKind, Promise<Sample>>();
function sample(kind: GameplayStateConditionChangeKind) {
  let current = samples.get(kind);
  if (current === undefined) {
    current = gameplayStateConditionChangesFixture(kind);
    samples.set(kind, current);
  }
  return current;
}
function capture(value: Pick<Sample, "raw" | "source" | "kind">) {
  const snapshot = JSON.stringify({ raw: value.raw, source: value.source }),
    plain = projectCartridgeGameplay(value.source, evidence, []),
    game = gameplayStateConditionChangeGame(plain, value.kind),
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
function originalAssignment(row: Row, oldValue: number) {
  const result = new Map<number, boolean>(),
    { functions } = row.formula;
  for (const output of row.relation.outputs)
    expect(functions.parameterBinding(output.read)).not.toBeNull();
  for (const parameter of functions.parameters) {
    const binding = functions.parameterBinding(parameter.key),
      output = row.relation.outputs.find(
        (part) => part.read === parameter.parameter.access,
      );
    if (binding === null)
      throw new Error("Missing original state parameter binding");
    const value =
      output === undefined
        ? 0
        : (oldValue >>>
            (row.relation.width_bits === 16 ? output.slot * 8 : 0)) &
          255;
    binding.orders.forEach((order, bit) =>
      result.set(order, (value & (1 << bit)) !== 0),
    );
  }
  return result;
}
function domainPoint(row: Row, before: number, after: number) {
  const assignment = originalAssignment(row, before),
    f = row.formula.functions.f,
    beforeTruth = predicate(row, before),
    afterTruth = predicate(row, after);
  expect(vector(row, row.before, assignment)).toBe(before);
  expect(vector(row, row.after, assignment)).toBe(after);
  expect(f.evaluate(row.before_root, assignment)).toBe(beforeTruth);
  expect(f.evaluate(row.after_root, assignment)).toBe(afterTruth);
  expect(row.cases.map((item) => f.evaluate(item.root, assignment))).toEqual(
    row.cases.map(
      (item) =>
        item.before_satisfies === beforeTruth &&
        item.after_satisfies === afterTruth,
    ),
  );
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
function proof(value: Sample, row: Row, current: ReturnType<typeof capture>) {
  expect(current.entries).toContain(row.entry);
  expect(row.entry.event.relations).toContain(row.relation);
  expect(row.entry.conditions).toContain(row.condition);
  expect(row.condition.route.exit.substitutions).toContain(row.transition);
  expect(row.rule).toBe(row.condition.rule);
  expect(row.rule.admission).toBe("followed");
  expect(row.formula.relation).toBe(row.relation);
  expect(gameplayStateUpdateFormula(row.relation, current.query)).toBe(
    row.formula,
  );
  expect(row.domain).toBe(row.relation.domain);
  expect(row.assumptions).toBe(row.formula.assumptions);
  expect(
    row.cases.map((item) => [item.before_satisfies, item.after_satisfies]),
  ).toEqual([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ]);
  const { f } = row.formula.functions;
  let combined = 0;
  for (const item of row.cases) {
    const before = item.before_satisfies
        ? row.before_root
        : f.not(row.before_root),
      after = item.after_satisfies ? row.after_root : f.not(row.after_root);
    expect(item.root).toBe(f.and(before, after));
    combined = f.or(combined, item.root);
    if (item.status === "impossible") expect(item.root).toBe(0);
    if (item.status === "always") expect(item.root).toBe(1);
    if (item.status === "unknown" || item.status === "impossible")
      expect(item.witness).toBeNull();
    witness(row, item);
  }
  expect(combined).toBe(1);
  for (const ref of row.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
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
  "derives $kind changes over every unknown original byte rather than its native scalar",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      row = selected(value, current);
    proof(value, row, current);
    expect(row.domain).toBe("independent-original-reads");
    const counts = [0, 0, 0, 0];
    for (let before = 0; before < 256; before++) {
      const after = byteLaws[kind](before),
        index =
          Number(predicate(row, before)) * 2 + Number(predicate(row, after));
      counts[index] = counts[index]! + 1;
      domainPoint(row, before, after);
    }
    expect(row.cases.map((item) => item.status)).toEqual(
      counts.map((count) =>
        count === 0 ? "impossible" : count === 256 ? "always" : "conditional",
      ),
    );
    for (const item of row.cases)
      if (item.witness !== null)
        expect(item.witness.after_value).toBe(
          byteLaws[kind](item.witness.before_value),
        );
    expect(
      row.relation.outputs.every((output) => output.read.value === null),
    ).toBe(true);
    if (kind === "snes-wrapped-sign")
      expect(row.transition.state.predicate.kind).toBe(
        "wrapped-subtraction-sign",
      );
    if (kind === "snes-constant-left") expect(row.transition.role).toBe("rhs");
  },
);
it.each(["snes-inc16-unknown", "snes-dec16-unknown"] as const)(
  "keeps the complete $kind word and wrap witnesses in one assignment",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      row = selected(value, current);
    proof(value, row, current);
    expect(row.before).toHaveLength(16);
    expect(row.after).toHaveLength(16);
    expect(row.relation.outputs.map((output) => output.slot)).toEqual([0, 1]);
    expect(row.cases.map((item) => item.status)).toEqual([
      "conditional",
      "conditional",
      "conditional",
      "impossible",
    ]);
    expect(row.cases[1]!.witness?.before_value).toBe(
      kind === "snes-inc16-unknown" ? 65535 : 0,
    );
    expect(row.cases[1]!.witness?.after_value).toBe(
      kind === "snes-inc16-unknown" ? 0 : 65535,
    );
    expect(
      row.relation.outputs.every((output) => output.read.value === null),
    ).toBe(true);
    const boundaries = new Set([
      0,
      1,
      0xff,
      0x100,
      0x7fff,
      0x8000,
      0xfffe,
      0xffff,
      ...row.cases.flatMap((item) =>
        item.witness === null ? [] : [item.witness.before_value],
      ),
    ]);
    for (const before of boundaries)
      domainPoint(
        row,
        before,
        (before + (kind === "snes-inc16-unknown" ? 1 : 65535)) & 65535,
      );
  },
);
it("keeps the old IO-derived two-state domain instead of cutting its supplier to arbitrary old RAM", async () => {
  const value = await sample("snes-io-bit-inc"),
    current = capture(value),
    row = selected(value, current);
  proof(value, row, current);
  expect(row.domain).toBe("derived-original-source");
  expect(row.cases.map((item) => item.status)).toEqual([
    "impossible",
    "conditional",
    "conditional",
    "impossible",
  ]);
  expect(row.formula.functions.parameters).toHaveLength(1);
  for (const item of row.cases)
    if (item.witness !== null) {
      expect([0, 1]).toContain(item.witness.before_value);
      expect(item.witness.before_value).toBe(
        item.witness.parameters[0]!.value & 1,
      );
      expect(item.witness.after_value).toBe(item.witness.before_value + 1);
    }
  expect(row.transition.before_input_value).toBeNull();
  expect(row.transition.after_input_value).toBeNull();
  expect(row.transition.before_satisfies).toBeNull();
  expect(row.transition.after_satisfies).toBeNull();
});
it.each(["nes-known-adc-reload", "snes-known-adc16-reload"] as const)(
  "proves the single retained $kind domain without changing the old store-before DTO",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      row = selected(value, current);
    proof(value, row, current);
    expect(row.domain).toBe("derived-original-source");
    expect(row.cases.map((item) => item.status)).toEqual([
      "impossible",
      "always",
      "impossible",
      "impossible",
    ]);
    expect(row.transition.before_reason).toBe("store-has-no-before");
    expect(row.transition.before_input_value).toBeNull();
  },
);
it.each([
  "nes-copy-other-reload",
  "nes-overwrite-reload",
  "snes-partial-word-reload",
  "sfc-dynamic-rhs",
] as const)(
  "does not manufacture a complete target transition for $kind",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value);
    expect(
      current.rows.filter(
        (row) => row.rule.branch.address === value.literal.addresses.branch,
      ),
    ).toEqual([]);
    expect(current.report.state_changes.length).toBeGreaterThan(0);
  },
);
it("retains a physical call-preserved target but never turns opaque saved sources into a witness", async () => {
  const value = await sample("snes-call-cut-reload"),
    current = capture(value),
    rows = current.rows.filter(
      (row) =>
        row.entry.event.effect.point.address === value.literal.addresses.store,
    );
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    proof(value, row, current);
    expect(row.domain).toBe("independent-original-reads");
    expect(row.reasons.length).toBeGreaterThan(0);
    expect(row.cases.some((item) => item.status === "unknown")).toBe(true);
    expect(row.cases.every((item) => item.witness === null)).toBe(true);
  }
});
it("rejects copied relations and clipped original consumers without creating an independent old-value parameter", async () => {
  const value = await sample("nes-inc-unknown"),
    current = capture(value),
    row = selected(value, current),
    clipped = new Set(current.query.scope);
  clipped.delete(row.rule.branch.id);
  expect(actual({ ...current.query, scope: clipped }, current.entries)).toEqual(
    [],
  );
  expect(
    gameplayStateUpdateFormula({ ...row.relation }, current.query),
  ).toBeNull();
  const original = gameplayStateUpdateFormula(row.relation, current.query);
  expect(original).toBe(row.formula);
});
it("charges the original chosen allocation before organizing rows", async () => {
  const value = await sample("nes-inc-unknown"),
    current = capture(value),
    marker = new Error("original state-condition cancellation");
  expect(() =>
    actual(
      {
        ...current.query,
        allocation: {
          reserve() {
            throw marker;
          },
        },
      },
      current.entries,
    ),
  ).toThrow(marker);
  expect(() =>
    actual(
      {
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
      },
      current.entries,
    ),
  ).toThrow(marker);
});
function changeProperty<T, K extends keyof T>(
  target: T,
  key: K,
  value: T[K],
  check: () => void,
) {
  const original = target[key];
  target[key] = value;
  try {
    check();
  } finally {
    target[key] = original;
  }
}
it("rebuilds an authenticated parsed raw Source with fresh original owners rather than borrowed descriptors", async () => {
  const value = await sample("nes-known-adc-reload"),
    first = capture(value),
    raw = nesCodeTraceReportSchema.parse(JSON.parse(JSON.stringify(value.raw))),
    source = (
      await import("../../domain/gameplay/nesTraceGameplaySource.js")
    ).adaptNesTraceGameplaySource(raw),
    second = capture({ ...value, raw, source }),
    a = selected(value, first),
    b = selected(value, second);
  expect(b.formula).not.toBe(a.formula);
  expect(
    b.cases.map((item) => [
      item.before_satisfies,
      item.after_satisfies,
      item.status,
    ]),
  ).toEqual(
    a.cases.map((item) => [
      item.before_satisfies,
      item.after_satisfies,
      item.status,
    ]),
  );
  proof(value, b, second);
});
it("rejects participating constant, transport, read and effect semantic mutation until restored", async () => {
  const value = await sample("nes-known-adc-reload"),
    current = capture(value),
    row = selected(value, current),
    nodes = row.formula.trace.nodes.flatMap((node) =>
      node.origin.kind === "value" ? [node.origin.node] : [],
    ),
    constant = nodes.find(
      (node) => node.kind === "constant" && node.value === 1,
    ),
    transport = nodes.find((node) => node.kind === "transport"),
    read = nodes.find((node) => node.kind === "read"),
    invalid = () =>
      expect(
        gameplayStateUpdateFormula(row.relation, current.query),
      ).toBeNull();
  if (
    constant?.kind !== "constant" ||
    transport?.kind !== "transport" ||
    read?.kind !== "read"
  )
    throw new Error("Missing actual participating value nodes");
  changeProperty(constant, "value", 2, invalid);
  changeProperty(
    transport.source,
    "node_id",
    `${transport.source.node_id}:foreign`,
    invalid,
  );
  changeProperty(read, "read_ref", `${read.read_ref}/foreign`, invalid);
  changeProperty(row.entry.event.effect, "width_bits", 16, invalid);
  changeProperty(row.entry.event.effect.point, "mnemonic", "NOP", invalid);
  expect(gameplayStateUpdateFormula(row.relation, current.query)).toBe(
    row.formula,
  );
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});
it("rejects a changed participating logical operator without using its old compiled vectors", async () => {
  const value = await sample("nes-clear"),
    current = capture(value),
    row = selected(value, current),
    logical = row.formula.trace.nodes
      .flatMap((node) =>
        node.origin.kind === "value" ? [node.origin.node] : [],
      )
      .find((node) => node.kind === "logical");
  if (logical?.kind !== "logical") throw new Error("Missing original AND node");
  expect(logical.operator).toBe("AND");
  changeProperty(logical, "operator", "ORA", () =>
    expect(gameplayStateUpdateFormula(row.relation, current.query)).toBeNull(),
  );
  expect(gameplayStateUpdateFormula(row.relation, current.query)).toBe(
    row.formula,
  );
});
