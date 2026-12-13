import { expect, it } from "vitest";
import {
  gameplayComparisonMemoryFixture,
  resolveComparisonMemorySource,
} from "./gameplayComparisonMemorySources.fixture.js";
import { gameplayStoredGateConnectionFixture } from "./gameplayStoredGateConnection.fixture.js";
import { gameplayComparisonStoredDependencyFixture } from "./gameplayComparisonStoredDependencies.fixture.js";
import {
  gameplaySymbolicRecipeFixture,
  gameplaySymbolicRecipeQuery,
} from "./gameplaySymbolicRecipe.fixture.js";
import { gameplayScopedStoredComparisonBindings } from "./gameplayStoredComparisonBindings.js";
import { gameplayStoredComparisonRecipes } from "./gameplayStoredComparisonRecipes.js";
import { gameplayStoredConditionSensitivity } from "./gameplayStoredConditionSensitivity.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";

type Sample = Awaited<ReturnType<typeof gameplayComparisonMemoryFixture>>;
type Sensitivity = ReturnType<typeof gameplayStoredConditionSensitivity>;

function contexts(sample: Sample, omitted?: string) {
  const original = gameplaySymbolicRecipeQuery(sample),
    query = { ...original, scope: new Set(original.scope) };
  if (omitted !== undefined) query.scope.delete(omitted);
  return sample.report.conditional_rules
    .filter((rule) => rule.admission === "followed")
    .flatMap((rule) => {
      const bindings = gameplayScopedStoredComparisonBindings(rule, query);
      return gameplayStoredComparisonRecipes(bindings, query).map((recipe) => ({
        rule,
        query,
        recipe,
        result: gameplayStoredConditionSensitivity(recipe),
      }));
    });
}

function immutable(sample: Sample, run: () => void) {
  const source = structuredClone(sample.source),
    report = structuredClone(sample.report);
  run();
  expect(sample.source).toEqual(source);
  expect(sample.report).toEqual(report);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
}

function masks(
  result: Sensitivity,
  expected: readonly (readonly [number, number, number])[],
) {
  expect(result.bytes).toHaveLength(expected.length);
  const bytes = [...result.bytes].sort(
    (left, right) =>
      left.bindings[0]!.packet.write_byte_position -
      right.bindings[0]!.packet.write_byte_position,
  );
  for (const [position, byte] of bytes.entries()) {
    expect([
      byte.sensitive_mask,
      byte.insensitive_mask,
      byte.unknown_mask,
    ]).toEqual(expected[position]);
    expect(byte.sensitive_mask & byte.insensitive_mask).toBe(0);
    expect(byte.sensitive_mask & byte.unknown_mask).toBe(0);
    expect(byte.insensitive_mask & byte.unknown_mask).toBe(0);
    expect(
      byte.sensitive_mask | byte.insensitive_mask | byte.unknown_mask,
    ).toBe(255);
    expect(byte.witnesses.map((witness) => witness.bit).sort()).toEqual(
      Array.from({ length: 8 }, (_, bit) => bit).filter(
        (bit) => (byte.sensitive_mask & (1 << bit)) !== 0,
      ),
    );
    for (const witness of byte.witnesses) {
      expect(witness.zero.value ^ witness.one.value).toBe(1 << witness.bit);
      expect(witness.zero.value & (1 << witness.bit)).toBe(0);
      expect(witness.one.value & (1 << witness.bit)).not.toBe(0);
      expect(witness.zero.truth).not.toBe(witness.one.truth);
    }
  }
}

function originalRefs(sample: Sample, result: Sensitivity) {
  for (const ref of result.source_refs)
    expect(resolveComparisonMemorySource(sample.raw, ref)).toBeDefined();
  for (const byte of result.bytes) {
    expect(byte.bindings.length).toBeGreaterThan(0);
    for (const binding of byte.bindings) {
      expect(byte.source).toEqual(binding.packet.shared_source);
      expect(sample.report.state_changes).toContain(binding.effect);
      expect(sample.report.conditional_rules).toContain(binding.rule);
    }
  }
}

function wordWitnesses(result: Sensitivity, truth: (value: number) => boolean) {
  for (const byte of result.bytes) {
    const position = byte.bindings[0]!.packet.write_byte_position;
    for (const witness of byte.witnesses) {
      const other = witness.other_values.find(
        ({ parameter }) =>
          "bindings" in parameter &&
          parameter.bindings[0]!.packet.write_byte_position !== position,
      );
      expect(other).toBeDefined();
      for (const input of [witness.zero, witness.one]) {
        const value =
          position === 0
            ? input.value | (other!.value << 8)
            : other!.value | (input.value << 8);
        expect(input.truth).toBe(truth(value));
      }
    }
  }
}

function nativeComparison(report: CartridgeGameplayReport) {
  const comparison = report.value_provenance?.comparisons?.[0];
  if (comparison === undefined) throw new Error("Missing original native CMP");
  return comparison;
}

it("proves only the low nibble can change either actual AND15 condition, while native unknown flags and exact gate events remain unchanged", async () => {
  const sample = await gameplayStoredGateConnectionFixture("main"),
    comparison = nativeComparison(sample.report),
    selected = contexts(sample).filter(
      (item) => item.recipe.binding.comparison === comparison,
    );
  expect(selected).toHaveLength(2);
  expect(comparison.flags_after.z.value).toBeNull();
  immutable(sample, () => {
    for (const { rule, result, recipe } of selected) {
      masks(result, [[15, 240, 0]]);
      expect(result.recipe).toBe(recipe);
      originalRefs(sample, result);
      for (const witness of result.bytes[0]!.witnesses) {
        expect(witness.zero.truth).toBe(
          ((witness.zero.value & 15) === 2) === rule.condition.value,
        );
        expect(witness.one.truth).toBe(
          ((witness.one.value & 15) === 2) === rule.condition.value,
        );
      }
    }
    expect(sample.report.guard_effect_controls?.length ?? 0).toBeGreaterThan(0);
    expect(new Set(selected.map((item) => item.rule.condition.value))).toEqual(
      new Set([true, false]),
    );
    const text = sample.report.game_drafts
      .map((draft) => draft.draft_text)
      .join("\n");
    expect(text).toContain("原条件筛选分析：");
    expect(text).toContain("数学敏感位 $0F");
    expect(text).toContain("数学不敏感位 $F0");
    expect(text).toContain("当前出口选择和原生标志不约束形式参数");
    expect(text).toContain("算例不是实机观察");
  });
});

it.each(["nes", "snes"] as const)(
  "keeps structural %s AND0 certificates but proves every historical source bit irrelevant to the retained constant condition",
  async (platform) => {
    const sample = await gameplayComparisonStoredDependencyFixture(
        platform,
        "logical",
      ),
      selected = contexts(sample);
    expect(selected).toHaveLength(1);
    expect(sample.report.comparison_stored_dependencies).toHaveLength(1);
    expect(nativeComparison(sample.report).flags_after.z.value).toBe(true);
    immutable(sample, () => {
      masks(selected[0]!.result, [[0, 255, 0]]);
      originalRefs(sample, selected[0]!.result);
      expect(
        selected[0]!.recipe.nodes.filter(
          (node) => node.kind === "operation" && node.source.operator === "AND",
        ),
      ).toHaveLength(2);
      expect(sample.report.game_drafts[0]!.draft_text).toContain(
        "数学敏感位 $00；数学不敏感位 $FF；未知位 $00",
      );
    });
  },
);

it("recognizes a real ORff annihilator without replacing the sampled historical byte by a literal", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xa9, 0x12, 0x8d, 0, 9, 0x09, 255, 0xc9, 255, 0xf0, 1, 0xdb, 0xdb,
    ]),
    selected = contexts(sample);
  expect(selected).toHaveLength(1);
  immutable(sample, () => {
    masks(selected[0]!.result, [[0, 255, 0]]);
    expect(
      selected[0]!.recipe.nodes.some((node) => node.kind === "stored"),
    ).toBe(true);
    originalRefs(sample, selected[0]!.result);
  });
});

it.each(["EOR", "CMP"] as const)(
  "keeps two same-cell, same-value actual reads distinct in a native %s expression",
  async (operator) => {
    const sample = await gameplayComparisonMemoryFixture([
        0xa9,
        0x12,
        0x8d,
        0,
        9,
        0xad,
        0,
        9,
        0x8d,
        1,
        9,
        ...(operator === "EOR" ? [0x4d, 0, 9, 0xc9, 0] : [0xcd, 0, 9]),
        0xf0,
        1,
        0xdb,
        0xdb,
      ]),
      selected = contexts(sample).find(
        (item) => item.recipe.binding.write.address === 0x901,
      );
    expect(selected).toBeDefined();
    const reads = sample.report.memory_accesses.filter(
      (access) => access.kind === "read" && access.address === 0x900,
    );
    expect(reads).toHaveLength(2);
    expect(reads.map((read) => read.value)).toEqual([0x12, 0x12]);
    expect(reads[0]!.source_ref).not.toBe(reads[1]!.source_ref);
    immutable(sample, () => {
      masks(selected!.result, [[255, 0, 0]]);
      expect(
        selected!.recipe.nodes.filter((node) => node.kind === "read"),
      ).toHaveLength(1);
      for (const witness of selected!.result.bytes[0]!.witnesses)
        expect(witness.other_values.length).toBeGreaterThan(0);
      originalRefs(sample, selected!.result);
    });
  },
);

it("uses word-ASL carry between logical byte slots before selecting the high result byte", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xc2, 0x20, 0xa9, 0x40, 0, 0x8d, 0, 9, 0x0a, 0xe2, 0x20, 0xeb, 0xc9, 1,
      0xd0, 1, 0xdb, 0xdb,
    ]),
    selected = contexts(sample);
  expect(selected).toHaveLength(1);
  expect(nativeComparison(sample.report).width_bits).toBe(8);
  immutable(sample, () => {
    const bytes = [...selected[0]!.result.bytes].sort(
      (left, right) =>
        left.bindings[0]!.packet.write_byte_position -
        right.bindings[0]!.packet.write_byte_position,
    );
    expect(
      bytes.map((byte) => byte.bindings[0]!.packet.write_byte_position),
    ).toEqual([0, 1]);
    masks(selected[0]!.result, [
      [128, 127, 0],
      [127, 128, 0],
    ]);
    for (const byte of bytes)
      expect(byte.source).toEqual(byte.bindings[0]!.packet.shared_source);
    wordWitnesses(
      selected[0]!.result,
      (value) => ((value << 1) & 65535) >>> 8 !== 1,
    );
    originalRefs(sample, selected[0]!.result);
  });
});

it("preserves XBA slot permutation and the one original word bit discarded by ASL", async () => {
  const sample = await gameplayComparisonStoredDependencyFixture(
      "snes",
      "word-xba-mix",
    ),
    selected = contexts(sample);
  expect(selected).toHaveLength(1);
  immutable(sample, () => {
    masks(selected[0]!.result, [
      [127, 128, 0],
      [255, 0, 0],
    ]);
    wordWitnesses(
      selected[0]!.result,
      (value) =>
        (((((value & 255) << 8) | (value >>> 8)) << 1) & 65535) === 0x0402,
    );
    originalRefs(sample, selected[0]!.result);
    expect(
      selected[0]!.recipe.nodes.filter(
        (node) => node.kind === "operation" && node.source.operator === "ASL",
      ),
    ).toHaveLength(1);
  });
});

it.each([
  ["ASL", 0x0a, 0x24, [127, 128, 0]],
  ["LSR", 0x4a, 0x09, [254, 1, 0]],
  ["ROL", 0x2a, 0x25, [127, 128, 0]],
  ["ROR", 0x6a, 0x89, [254, 1, 0]],
] as const)(
  "uses the actual 8-bit %s recipe and preserves the discarded source bit",
  async (operator, opcode, threshold, expected) => {
    const sample = await gameplayComparisonMemoryFixture([
        0xa9,
        0x12,
        0x8d,
        0,
        9,
        0x38,
        opcode,
        0xc9,
        threshold,
        0xf0,
        1,
        0xdb,
        0xdb,
      ]),
      selected = contexts(sample);
    expect(selected).toHaveLength(1);
    immutable(sample, () => {
      masks(selected[0]!.result, [expected]);
      expect(
        sample.report.value_provenance!.nodes.find(
          (node) => node.kind === "unary" && node.operator === operator,
        ),
      ).toMatchObject({
        width_bits: 8,
        carry_in: operator === "ROL" || operator === "ROR" ? true : null,
      });
      for (const witness of selected[0]!.result.bytes[0]!.witnesses)
        for (const input of [witness.zero, witness.one]) {
          const result =
            operator === "ASL"
              ? (input.value << 1) & 255
              : operator === "LSR"
                ? input.value >>> 1
                : operator === "ROL"
                  ? ((input.value << 1) | 1) & 255
                  : (input.value >>> 1) | 128;
          expect(input.truth).toBe(result === threshold);
        }
      originalRefs(sample, selected[0]!.result);
    });
  },
);

it("retains both complete original word bytes through binary ADC and SBC, rather than treating native sampled bytes as constants", async () => {
  const sample = await gameplayComparisonStoredDependencyFixture(
      "snes",
      "word-carry-borrow",
    ),
    selected = contexts(sample);
  expect(selected).toHaveLength(1);
  immutable(sample, () => {
    masks(selected[0]!.result, [
      [255, 0, 0],
      [255, 0, 0],
    ]);
    wordWitnesses(
      selected[0]!.result,
      (value) => ((value + 254) & 65535) === 0x01ff,
    );
    for (const operator of ["ADC", "SBC"])
      expect(
        selected[0]!.recipe.nodes.filter(
          (node) =>
            node.kind === "operation" && node.source.operator === operator,
        ),
      ).toHaveLength(1);
    originalRefs(sample, selected[0]!.result);
  });
});

it("does not fill an unknown native carry from a requested BNE exit", async () => {
  const sample = await gameplaySymbolicRecipeFixture("unknown-carry"),
    selected = contexts(sample);
  expect(selected).toHaveLength(1);
  expect(nativeComparison(sample.report).flags_after.z.value).toBeNull();
  immutable(sample, () => {
    masks(selected[0]!.result, [[0, 0, 255]]);
    expect(selected[0]!.rule.condition.value).toBe(false);
    expect(
      sample.report.value_provenance!.nodes.find(
        (node) => node.kind === "unary" && node.operator === "ROL",
      ),
    ).toMatchObject({ carry_in: null });
    originalRefs(sample, selected[0]!.result);
  });
});

it("can eliminate an unknown original carry through a later native AND0 without filling that carry", async () => {
  const sample = await gameplayComparisonMemoryFixture(
      [0xa9, 0x40, 0x85, 0x10, 0x2a, 0x29, 0, 0xc9, 0, 0xf0, 1, 2, 2],
      { platform: "nes" },
    ),
    selected = contexts(sample);
  expect(selected).toHaveLength(1);
  immutable(sample, () => {
    masks(selected[0]!.result, [[0, 255, 0]]);
    expect(
      sample.report.value_provenance!.nodes.find(
        (node) => node.kind === "unary" && node.operator === "ROL",
      ),
    ).toMatchObject({ carry_in: null });
    originalRefs(sample, selected[0]!.result);
  });
});

it("keeps an opaque historical word sibling unknown rather than substituting its scalar sample", async () => {
  const sample = await gameplaySymbolicRecipeFixture("opaque-high-sibling"),
    selected = contexts(sample);
  expect(selected).toHaveLength(2);
  immutable(sample, () => {
    for (const { result, recipe } of selected) {
      masks(result, [[0, 0, 255]]);
      expect(recipe.nodes.some((node) => node.kind === "unknown")).toBe(true);
      originalRefs(sample, result);
    }
  });
});

it("retains a partial known read as a correlated formal byte, with explicit sibling values in witnesses", async () => {
  const sample = await gameplaySymbolicRecipeFixture("partial-read-sibling"),
    selected = contexts(sample).find(
      (item) => item.recipe.binding.write.address === 0x900,
    );
  expect(selected).toBeDefined();
  immutable(sample, () => {
    masks(selected!.result, [[255, 0, 0]]);
    expect(selected!.recipe.nodes.some((node) => node.kind === "read")).toBe(
      true,
    );
    for (const witness of selected!.result.bytes[0]!.witnesses)
      expect(witness.other_values.length).toBeGreaterThan(0);
    originalRefs(sample, selected!.result);
  });
});

it("uses the original SFC decimal ADC formula for every mathematical witness and freezes its known parameters explicitly", async () => {
  const sample = await gameplaySymbolicRecipeFixture("decimal-true"),
    selected = contexts(sample);
  expect(selected).toHaveLength(1);
  immutable(sample, () => {
    const { result } = selected[0]!;
    masks(result, [[255, 0, 0]]);
    expect(result.assumptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ parameter: "decimal_mode", value: true }),
        expect.objectContaining({ parameter: "carry_in", value: false }),
      ]),
    );
    for (const witness of result.bytes[0]!.witnesses)
      for (const input of [witness.zero, witness.one]) {
        let low = (input.value & 15) + 1;
        if (low > 9) low += 6;
        let high = (input.value >>> 4) + (low > 15 ? 1 : 0);
        if (high > 9) high += 6;
        expect(input.truth).toBe((((high << 4) | (low & 15)) & 255) === 16);
      }
    originalRefs(sample, result);
  });
});

it("keeps actual unknown-D native forks separate and does not invent a unique stored-history proof", async () => {
  const sample = await gameplaySymbolicRecipeFixture(
      "unknown-decimal-checkpoint",
    ),
    operations = sample.report.value_provenance!.nodes.filter(
      (node) => node.kind === "arithmetic",
    );
  immutable(sample, () => {
    expect(operations.map((node) => node.decimal_mode).sort()).toEqual([
      false,
      true,
    ]);
    expect(operations.map((node) => node.result[0].value).sort()).toEqual([
      10, 16,
    ]);
    expect(contexts(sample)).toHaveLength(0);
  });
});

it("does not recover a relation from an actual reload, a new independent value, a branch, call or phase, nor from a scope missing the original CMP", async () => {
  for (const kind of [
    "reload",
    "independent",
    "branch",
    "call",
    "phase",
  ] as const) {
    const sample = await gameplayComparisonStoredDependencyFixture("nes", kind);
    expect(contexts(sample)).toHaveLength(0);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  }
  const sample = await gameplayStoredGateConnectionFixture("main"),
    comparison = nativeComparison(sample.report);
  immutable(sample, () => {
    expect(contexts(sample, comparison.point_id)).toHaveLength(0);
  });
});
