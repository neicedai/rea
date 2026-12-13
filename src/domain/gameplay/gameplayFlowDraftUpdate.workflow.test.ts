import { beforeAll, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectGameplayFlowDraftUpdate } from "./gameplayFlowDraftUpdate.js";
import { gameplayFlowDraftUpdateLines } from "./gameplayFlowDraftUpdateNarrative.js";
import { gameplaySymbolicRecipeQuery } from "./gameplaySymbolicRecipe.fixture.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import {
  gameplayComparisonTransitionCases,
  gameplayComparisonTransitionFixture,
} from "./gameplayComparisonStateTransition.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";
import { snesGameplayInputResultFixture } from "./snesGameplayInputResult.fixture.js";
import { gameplayFlowDraftCardsFixture } from "./gameplayFlowDraftCards.fixture.js";
import type { GameplaySource, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueRecipe,
  GameplayValueRecipeByte,
} from "./gameplayValueRecipes.js";

type Sample = { source: GameplaySource };
function inspect(sample: Sample, effect: GameplayEffect) {
  const report = projectCartridgeGameplay(
      sample.source,
      `ev_${"a".repeat(64)}`,
    ),
    query = gameplaySymbolicRecipeQuery({ ...sample, report }),
    actual = report.state_changes.find(
      (item) => item.point.id === effect.point.id,
    )!;
  return {
    report,
    query,
    actual,
    update: projectGameplayFlowDraftUpdate(
      actual,
      actual.write_facts.map((fact) => ({
        write: actual.writes.find(
          (write) => write.source_ref === fact.write_ref,
        )!,
        write_byte_position: fact.byte_position,
      })),
      query,
    )!,
  };
}
function effectAt(sample: Sample, mnemonic: string, occurrence = 0) {
  return projectCartridgeGameplay(
    sample.source,
    `ev_${"a".repeat(64)}`,
  ).state_changes.filter((effect) => effect.point.mnemonic === mnemonic)[
    occurrence
  ]!;
}
function terminal(graph: GameplayValueRecipe, output: GameplayValueRecipeByte) {
  let cursor = output;
  while (graph.nodes[cursor.node]!.kind === "transport") {
    const node = graph.nodes[cursor.node]!;
    if (node.kind !== "transport") throw new Error("Missing transport");
    cursor = node.input;
  }
  return graph.nodes[cursor.node]!;
}

async function unknownCarryStore(program: readonly number[]) {
  const rom = nesPpuFixture(program),
    path = "/synthetic/update-carry.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: null, d: false },
        max_instructions: 64,
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored conditional unknown carry, not observed gameplay.",
      ],
    });
  return { raw, source: adaptNesTraceGameplaySource(raw) };
}

it.each([
  { mnemonic: "INC", opcode: 0xe6, result: 0x82 },
  { mnemonic: "DEC", opcode: 0xc6, result: 0x80 },
  { mnemonic: "ASL", opcode: 0x06, result: 2 },
  { mnemonic: "LSR", opcode: 0x46, result: 0x40 },
  { mnemonic: "ROL", opcode: 0x26, result: 2 },
  { mnemonic: "ROR", opcode: 0x66, result: 0x40 },
] as const)(
  "retains the original $mnemonic memory operand and final result while keeping its dummy write separate",
  async ({ mnemonic, opcode, result }) => {
    // One authored byte layout through the existing native fixture, without new binary files.
    const sample = await gameplayComparisonMemoryFixture(
        [0xa9, 0x81, 0x85, 0x10, 0x18, opcode, 0x10, 0xd0, 1, 2, 2],
        { platform: "nes" },
      ),
      sourceBefore = JSON.stringify(sample.source),
      { update, actual, query } = inspect(sample, effectAt(sample, mnemonic));
    expect(update.effect).toBe(actual);
    expect(update.width_bits).toBe(8);
    expect(update.saves).toEqual([]);
    expect(update.writes.map((write) => write.phase)).toEqual([
      "rmw-dummy",
      "rmw-result",
    ]);
    expect(update.writes[0]!.before.kind).toBe("unknown");
    const final = update.writes[1]!;
    expect(final.before.kind).toBe("same-cell");
    if (final.before.kind !== "same-cell")
      throw new Error("Missing actual operand");
    expect(final.before.read.value).toBe(0x81);
    expect(final.write.value).toBe(result);
    expect(final.before.read.source_ref).toBe(
      actual.operand_reads![0]!.read_ref,
    );
    const text = gameplayFlowDraftUpdateLines(update, query.labels).join("\n");
    expect(text).toContain(`（${mnemonic}）`);
    expect(text).toContain(
      `原操作前值 $81 → 原结果写值 $${result.toString(16).toUpperCase().padStart(2, "0")}`,
    );
    const current = gameplayFlowDraftCardsFixture(sample.source),
      card = current.cards.find(
        (card) => card.effect.point.id === actual.point.id,
      )!;
    expect(card.update!.writes).toHaveLength(1);
    expect(card.update!.writes[0]!.phase).toBe("rmw-result");
    expect(JSON.stringify(sample.source)).toBe(sourceBefore);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it("maps word RMW before/result bytes by their logical slots despite high-first physical writes", async () => {
  const sample = await gameplayComparisonTransitionFixture(
      gameplayComparisonTransitionCases[2]!,
    ),
    { update, actual, query } = inspect(sample, effectAt(sample, "DEC"));
  expect(actual.write_facts.map((fact) => fact.byte_position)).toEqual([1, 0]);
  expect(update.width_bits).toBe(16);
  for (const slot of update.writes) {
    expect(slot.before.kind).toBe("same-cell");
    if (slot.before.kind !== "same-cell")
      throw new Error("Missing word operand");
    expect(slot.before.read.address).toBe(0x900 + slot.byte_position!);
    expect(slot.before.read.value).toBe(0);
    expect(slot.write.value).toBe(255);
  }
  expect(
    gameplayFlowDraftUpdateLines(update, query.labels).join("\n"),
  ).toContain("不把各字节算作独立更新");
  const selected = projectGameplayFlowDraftUpdate(
    actual,
    [{ write: actual.writes[0]!, write_byte_position: 1 }],
    query,
  )!;
  expect(selected.width_bits).toBe(16);
  expect(selected.writes).toHaveLength(1);
  expect(selected.writes[0]!.byte_position).toBe(1);
});

it.each(["tsb-byte", "trb-word-xba"] as const)(
  "retains actual %s RMW bytes without inventing a register store or Boolean influence",
  async (kind) => {
    const sample = await snesGameplayRegisterInputFixture(kind),
      rawBefore = JSON.stringify(sample.raw),
      { update, actual } = inspect(
        sample,
        effectAt(sample, kind.startsWith("tsb") ? "TSB" : "TRB"),
      );
    expect(update.saves).toEqual([]);
    expect(update.writes).toHaveLength(actual.width_bits! / 8);
    for (const slot of update.writes) {
      expect(slot.phase).toBe("rmw-result");
      expect(slot.before.kind).toBe("same-cell");
      if (slot.before.kind !== "same-cell")
        throw new Error("Missing original TSB/TRB operand");
      expect(slot.before.read.address).toBe(slot.write.address);
      expect(actual.operand_reads).toContainEqual({
        read_ref: slot.before.read.source_ref,
        byte_position: slot.byte_position,
      });
    }
    expect(JSON.stringify(sample.raw)).toBe(rawBefore);
  },
);

let stores: Awaited<ReturnType<typeof gameplayComparisonMemoryFixture>>;
beforeAll(async () => {
  stores = await gameplayComparisonMemoryFixture(
    [
      0xd8, 0xa9, 1, 0x85, 0x10, 0xa5, 0x10, 0xaa, 0x86, 0x11, 0xa5, 0x10, 0x18,
      0x69, 1, 0x29, 15, 0x09, 0x80, 0x49, 3, 0x0a, 0x4a, 0x2a, 0x6a, 0x38,
      0xe9, 1, 0xaa, 0x86, 0x20, 0x86, 0x21, 0xa9, 0, 0x85, 0x10, 2,
    ],
    { platform: "nes" },
  );
});

it("retains literal, copy and full arithmetic/logical/unary pre-store graphs without borrowing the target's old value", () => {
  const report = stores.report,
    before = JSON.stringify(stores.source),
    byAddress = (address: number) =>
      report.state_changes.find(
        (effect) => effect.writes[0]!.address === address,
      )!,
    seed = inspect(stores, byAddress(0x10)),
    copy = inspect(stores, byAddress(0x11)),
    computed = inspect(stores, byAddress(0x20)),
    repeated = inspect(stores, byAddress(0x21));
  expect(
    seed.update.saves[0]!.recipe.nodes.some(
      (node) => node.kind === "constant" && node.value === 1,
    ),
  ).toBe(true);
  expect(
    copy.update.saves[0]!.recipe.nodes.some(
      (node) => node.kind === "read" && node.access?.value === 1,
    ),
  ).toBe(true);
  expect(
    copy.update.saves[0]!.recipe.nodes.some(
      (node) => node.kind === "operation",
    ),
  ).toBe(false);
  const recipe = computed.update.saves[0]!.recipe,
    operations = recipe.nodes.filter((node) => node.kind === "operation");
  expect(operations.map((node) => node.source.operator).sort()).toEqual(
    ["ADC", "SBC", "AND", "ORA", "EOR", "ASL", "LSR", "ROL", "ROR"].sort(),
  );
  expect(
    repeated.update.saves[0]!.recipe.nodes.filter(
      (node) => node.kind === "operation",
    ).map((node) => node.source.id),
  ).toEqual(operations.map((node) => node.source.id));
  for (const context of [seed, copy, computed, repeated]) {
    expect(context.update.writes[0]!.before).toEqual({
      kind: "unknown",
      reason: "store-target-before-unknown",
    });
    expect(context.update.saves[0]!.store).toBe(
      context.query.index.value_stores!.get(context.actual.point.id)![0],
    );
    expect(
      gameplayFlowDraftUpdateLines(context.update, context.query.labels).join(
        "\n",
      ),
    ).toContain("目标原前值仍未知");
  }
  expect(
    recipe.nodes.some(
      (node) =>
        node.kind === "read" &&
        node.access?.address === 0x10 &&
        node.access.value === 1,
    ),
  ).toBe(true);
  expect(report.state_changes.at(-1)!.writes[0]!.value).toBe(0);
  expect(JSON.stringify(stores.source)).toBe(before);
  expect(JSON.stringify(stores.raw)).toBe(stores.rawSnapshot);
});

it("keeps XBA's pre-store logical high and low source identities instead of the store target's before value", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xc2, 0x20, 0xa9, 0x34, 0x12, 0xeb, 0x8d, 0, 9, 0xdb,
    ]),
    { update } = inspect(sample, effectAt(sample, "STA")),
    save = update.saves[0]!;
  expect(update.width_bits).toBe(16);
  expect(save.mappings.map((mapping) => mapping.byte_position)).toEqual([0, 1]);
  expect(save.mappings.map((mapping) => mapping.write.value)).toEqual([
    0x12, 0x34,
  ]);
  for (const mapping of save.mappings) {
    const leaf = terminal(save.recipe, mapping.output);
    expect(leaf).toMatchObject({
      kind: "constant",
      value: mapping.write.value,
    });
  }
  expect(update.writes.every((write) => write.before.kind === "unknown")).toBe(
    true,
  );
});

it.each([
  {
    name: "unknown carry",
    program: [0xa9, 0x40, 0x2a, 0x85, 0x10, 2],
    operator: "ROL",
    carry: null,
    decimal: undefined,
  },
  {
    name: "decimal ADC",
    program: [0xf8, 0xa9, 9, 0x18, 0x69, 1, 0x8d, 0, 9, 0xdb],
    operator: "ADC",
    carry: false,
    decimal: true,
  },
] as const)(
  "retains $name in a true pre-store operation",
  async ({ program, operator, carry, decimal }) => {
    const sample =
        carry === null
          ? await unknownCarryStore(program)
          : await gameplayComparisonMemoryFixture(program),
      { update, query } = inspect(sample, effectAt(sample, "STA")),
      operation = update.saves[0]!.recipe.nodes.find(
        (node) =>
          node.kind === "operation" && node.source.operator === operator,
      )!;
    if (operation.kind !== "operation")
      throw new Error("Missing native operation");
    if (operation.source.kind === "logical")
      throw new Error("Expected arithmetic or unary carry source");
    expect(operation.source.carry_in).toBe(carry);
    if (decimal !== undefined) {
      expect(operation.source.kind).toBe("arithmetic");
      if (operation.source.kind !== "arithmetic")
        throw new Error("Missing ADC");
      expect(operation.source.decimal_mode).toBe(decimal);
    }
    if (carry === null) expect(update.writes[0]!.write.value).toBeNull();
    const text = gameplayFlowDraftUpdateLines(update, query.labels).join("\n");
    expect(text).toContain(carry === null ? "C=未知" : "D=开启");
  },
);

it("keeps an actual port operand distinct from the destination's old byte", async () => {
  const sample = await snesGameplayInputResultFixture("port"),
    rawBefore = JSON.stringify(sample.raw),
    { update, query } = inspect(sample, effectAt(sample, "TSB")),
    write = update.writes[0]!;
  expect(write.before.kind).toBe("operand");
  if (write.before.kind !== "operand")
    throw new Error("Missing independent actual operand");
  expect(write.before.read.address).toBe(0x900);
  expect(write.write.address).toBe(0x901);
  expect(
    gameplayFlowDraftUpdateLines(update, query.labels).join("\n"),
  ).toContain("不将该操作数当作目标旧值");
  expect(JSON.stringify(sample.raw)).toBe(rawBefore);
});

it("keeps both actual native decimal-checkpoint stores separate instead of inventing one D-unknown operation", async () => {
  const sample = await gameplayComparisonMemoryFixture([
      0xa9, 9, 0x18, 0x69, 1, 0x8d, 0, 9, 0xdb,
    ]),
    sourceBefore = JSON.stringify(sample.source),
    effects = sample.report.state_changes.filter(
      (effect) => effect.point.mnemonic === "STA",
    ),
    modes = new Set<boolean | null>(),
    values: (number | null)[] = [];
  expect(effects).toHaveLength(2);
  expect(new Set(effects.map((effect) => effect.point.id)).size).toBe(2);
  for (const effect of effects) {
    const { update } = inspect(sample, effect),
      operation = update.saves[0]!.recipe.nodes.find(
        (node) => node.kind === "operation" && node.source.operator === "ADC",
      )!;
    if (
      operation.kind !== "operation" ||
      operation.source.kind !== "arithmetic"
    )
      throw new Error("Missing original decimal checkpoint operation");
    modes.add(operation.source.decimal_mode);
    values.push(update.writes[0]!.write.value);
    expect(update.writes[0]!.before).toEqual({
      kind: "unknown",
      reason: "store-target-before-unknown",
    });
  }
  expect(modes).toEqual(new Set([false, true]));
  expect(values.sort((left, right) => left! - right!)).toEqual([10, 16]);
  expect(JSON.stringify(sample.source)).toBe(sourceBefore);
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});

it("retains explicit unknown source scope and refuses update expansion before capacity allocation", () => {
  const context = inspect(
      stores,
      stores.report.state_changes.find(
        (effect) => effect.writes[0]!.address === 0x20,
      )!,
    ),
    read = context.update.saves[0]!.recipe.nodes.find(
      (node) => node.kind === "read",
    )!,
    scope = new Set(context.query.scope),
    before = JSON.stringify(stores.source);
  if (read.kind !== "read") throw new Error("Missing original pre-store read");
  scope.delete(read.source.point_id);
  const input = context.actual.write_facts.map((fact) => ({
      write: context.actual.writes.find(
        (write) => write.source_ref === fact.write_ref,
      )!,
      write_byte_position: fact.byte_position,
    })),
    cut = projectGameplayFlowDraftUpdate(context.actual, input, {
      ...context.query,
      scope,
    })!;
  expect(
    cut.saves[0]!.recipe.nodes.some(
      (node) =>
        node.kind === "unknown" && node.reason === "missing-or-unscoped",
    ),
  ).toBe(true);
  const refused = new Error("Update allocation refused");
  for (const phase of [
    "flow-update",
    "flow-update-write",
    "flow-update-save-recipe",
  ]) {
    const allocation: GameplayAllocation = {
      reserve(_bytes, current) {
        if (current === phase) throw refused;
      },
    };
    expect(() =>
      projectGameplayFlowDraftUpdate(context.actual, input, {
        ...context.query,
        allocation,
      }),
    ).toThrow(refused);
  }
  expect(JSON.stringify(stores.source)).toBe(before);
});
