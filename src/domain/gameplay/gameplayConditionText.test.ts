import { expect, it } from "vitest";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import { gameplayConditionText } from "./gameplayConditionText.js";
import {
  gameplayPredicateSchema,
  type GameplayPredicate,
} from "./gameplayPredicate.js";

function condition(predicate: GameplayPredicate | null): GameplayCondition {
  return {
    flag: "c",
    value: true,
    predicate,
    outcome_basis: "source-condition",
    summary: "This diagnostic prose is not a gameplay rule.",
    predicate_refs: ["/source/predicate"],
    producer_refs: [],
    subjects: [],
  };
}

it("renders typed thresholds without parsing diagnostic prose or promoting partial operands", () => {
  const predicate: GameplayPredicate = {
    kind: "comparison",
    width_bits: 8,
    operator: "unsigned-ge",
    operand: { origin: "immediate", known_mask: 255, value: 3 },
  };
  const full = gameplayConditionText(condition(predicate));
  expect(full).toBe("比较用值（8 位，无符号）大于或等于 3");
  expect(full).not.toContain("diagnostic");
  expect(
    gameplayConditionText(
      condition({
        ...predicate,
        operand: { origin: "evaluated-operand", known_mask: 255, value: 3 },
      }),
    ),
  ).toContain("3（比较时的右侧值）");
  const partial = gameplayConditionText(
    condition({
      ...predicate,
      operand: { origin: "evaluated-operand", known_mask: 15, value: 3 },
    }),
  );
  expect(partial).toContain("掩码 $F 对应位为 $3");
  expect(partial).toContain("其余位未知");
  expect(partial).not.toContain("大于或等于 3");
  expect(
    gameplayConditionText(condition({ ...predicate, operand: null })),
  ).toContain("未知的右侧值");
});

it("keeps wrapped subtraction, result bits and retained expression widths semantically distinct", () => {
  const wrapped = gameplayConditionText(
    condition({
      kind: "wrapped-subtraction-sign",
      width_bits: 16,
      operand: { origin: "immediate", known_mask: 65535, value: 32768 },
      is_set: true,
    }),
  );
  expect(wrapped).toContain("按 16 位回绕后的第 15 位为 1");
  expect(wrapped).not.toMatch(/小于|大于/);
  const result = gameplayConditionText(
    condition({
      kind: "bit-test",
      width_bits: 8,
      expression: "result",
      bit_index: 7,
      is_set: true,
    }),
  );
  expect(result).toContain("结果的第 7 位");
  expect(result).not.toContain("操作数");
  const carry = gameplayConditionText({
    ...condition({
      kind: "shift-carry",
      width_bits: 16,
      operator: "ROR",
      is_set: true,
    }),
    outcome_basis: "caller-branch-choice",
  });
  expect(carry).toContain("16 位 ROR 运算产生的进位标志 C 为 1");
  expect(carry).not.toContain("结果的第");
  expect(carry).toContain("此分支由调用者显式选择");
  const retained = gameplayConditionText(
    condition({
      kind: "zero-test",
      width_bits: 16,
      operation_width_bits: 8,
      expression: "retained-expression",
      mask: null,
      equals_zero: true,
    }),
  );
  expect(retained).toContain("16 位表达式结果为零");
  expect(retained).toContain("8 位操作");
  expect(retained).not.toContain("掩码");
});

it("retains explicit branch assumptions and unknown value relations independently of summary wording", () => {
  const unknown = condition(null);
  expect(gameplayConditionText(unknown)).toBe(
    "标志 C 为 1（数值关系尚未解析）",
  );
  expect(
    gameplayConditionText({
      ...unknown,
      outcome_basis: "caller-branch-choice",
    }),
  ).toContain("此分支由调用者显式选择");
  expect(
    gameplayConditionText({
      ...unknown,
      summary: "explicit caller branch assumption",
    }),
  ).not.toContain("显式选择");
});

it("rejects impossible widths and mask claims in the portable predicate contract", () => {
  expect(
    gameplayPredicateSchema.safeParse({
      kind: "comparison",
      width_bits: 8,
      operator: "eq",
      operand: { origin: "immediate", known_mask: 255, value: 256 },
    }).success,
  ).toBe(false);
  expect(
    gameplayPredicateSchema.safeParse({
      kind: "bit-test",
      width_bits: 8,
      expression: "result",
      bit_index: 8,
      is_set: false,
    }).success,
  ).toBe(false);
  expect(
    gameplayPredicateSchema.safeParse({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "result",
      mask: 1,
      equals_zero: true,
    }).success,
  ).toBe(false);
});

it("keeps the original operand mask distinct from a masked accumulator or a result slice", () => {
  const predicate = {
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "masked-operand",
    mask: 1,
    equals_zero: false,
  } as const;
  expect(gameplayPredicateSchema.parse(predicate)).toEqual(predicate);
  expect(gameplayConditionText(condition(predicate))).toBe(
    "原操作数中按掩码 $1 提取的位不为零",
  );
  const word = {
    ...predicate,
    width_bits: 16,
    operation_width_bits: 16,
    mask: 32768,
  } as const;
  expect(gameplayPredicateSchema.parse(word)).toEqual(word);
  expect(gameplayConditionText(condition(word))).toContain(
    "原操作数中按掩码 $8000",
  );
  expect(
    gameplayPredicateSchema.safeParse({ ...predicate, mask: 256 }).success,
  ).toBe(false);
  expect(
    gameplayPredicateSchema.safeParse({ ...word, operation_width_bits: 8 })
      .success,
  ).toBe(false);
  expect(
    gameplayPredicateSchema.safeParse({ ...predicate, mask: null }).success,
  ).toBe(false);
  expect(
    gameplayConditionText(
      condition({ ...predicate, expression: "masked-value" }),
    ),
  ).not.toContain("原操作数");
  expect(
    gameplayConditionText(
      condition({ ...predicate, expression: "masked-result" }),
    ),
  ).toContain("结果中");
});

it("checks the combined operand text and appended caller assumption against string capacity", () => {
  const original = condition({
      kind: "comparison",
      width_bits: 8,
      operator: "eq",
      operand: { origin: "immediate", known_mask: 255, value: 2 },
    }),
    short = { left: "原读取值", right: "2" },
    baseLength = gameplayConditionText(original, short).length,
    refused = new Error("combined condition string capacity refused");
  for (const sample of [
    {
      condition: original,
      left: "L".repeat(40),
      right: "R".repeat(40),
      limit: 60,
    },
    {
      condition: {
        ...original,
        outcome_basis: "caller-branch-choice" as const,
      },
      ...short,
      limit: baseLength,
    },
  ]) {
    const lengths: number[] = [];
    expect(() =>
      gameplayConditionText(sample.condition, {
        left: sample.left,
        right: sample.right,
        allocation: {
          reserve(bytes) {
            expect(Number.isFinite(bytes) && bytes >= 0).toBe(true);
          },
          checkString(length) {
            lengths.push(length);
            if (length > sample.limit) throw refused;
          },
        },
      }),
    ).toThrow(refused);
    expect(lengths.at(-1)).toBeGreaterThan(sample.limit);
    if (sample.condition.outcome_basis === "caller-branch-choice")
      expect(lengths[0]).toBe(baseLength);
  }
});
