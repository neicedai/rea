import { describe, expect, it } from "vitest";
import { GameplayNumericValueSets } from "./gameplayNumericValueSets.js";
import { gameplayNumericValueLines } from "./gameplayNumericValueText.js";

describe("compact old-value descriptions", () => {
  it("renders a sparse word as one complete mask condition", () => {
    const owner = new GameplayNumericValueSets(16),
      even = owner.branch(0, owner.full(), owner.empty());
    expect(even.cardinality).toBe(32768);
    expect(gameplayNumericValueLines("旧值", even, { owner })).toEqual([
      "旧值：旧值 & $0001 = $0000（共 32768 个值）。",
    ]);
  });

  it("keeps word parity compact and its shared conditions exact for every word", () => {
    let originalCharges = 0;
    const owner = new GameplayNumericValueSets(16, {
      reserve() {
        originalCharges++;
      },
    });
    let even = owner.full(),
      odd = owner.empty();
    for (let bit = 0; bit < 16; bit++) {
      const nextEven = owner.branch(bit, even, odd),
        nextOdd = owner.branch(bit, odd, even);
      even = nextEven;
      odd = nextOdd;
    }
    originalCharges = 0;
    const phases: string[] = [],
      lines = gameplayNumericValueLines("旧值", even, {
        owner,
        allocation: {
          reserve(_bytes, phase) {
            phases.push(phase);
          },
        },
      });
    expect(originalCharges).toBe(0);
    expect(phases).toContain("numeric-value-set-intervals");
    expect(lines).toHaveLength(32);
    expect(lines[0]).toContain("共 32768 个值，从旧值的子条件 1检查");
    const rules = new Map<number, { bit: number; zero: string; one: string }>();
    for (const line of lines.slice(1)) {
      const match =
        /^旧值的子条件 (\d+)：旧值第 (\d+) 位为 0 时(.+)，为 1 时(.+)。$/.exec(
          line,
        );
      if (match === null)
        throw new Error("Missing complete shared numeric condition");
      rules.set(Number(match[1]), {
        bit: Number(match[2]),
        zero: match[3]!,
        one: match[4]!,
      });
    }
    for (let value = 0; value < 65536; value++) {
      let current = "旧值的子条件 1",
        steps = 0,
        parity = 0;
      for (let bit = 0; bit < 16; bit++) parity ^= (value >>> bit) & 1;
      while (current.startsWith("旧值的子条件 ")) {
        const rule = rules.get(Number(current.slice("旧值的子条件 ".length)));
        if (rule === undefined) throw new Error("Dangling numeric condition");
        if (++steps > 16) throw new Error("Cyclic numeric description");
        current = value & (1 << rule.bit) ? rule.one : rule.zero;
      }
      if (current !== "属于该集合" && current !== "不属于该集合")
        throw new Error("Unknown numeric membership result");
      if ((current === "属于该集合") !== (parity === 0))
        throw new Error(
          "Word parity description changed membership at " + value,
        );
    }
  });

  it("refuses foreign sets and admits the chosen reader allocation before rendering", () => {
    const owner = new GameplayNumericValueSets(8),
      other = new GameplayNumericValueSets(8),
      marker = new Error("chosen old-value reading allocation");
    expect(() =>
      gameplayNumericValueLines("旧值", other.full(), { owner }),
    ).toThrow("Numeric set does not belong to this owner");
    expect(() =>
      gameplayNumericValueLines("旧值", owner.full(), {
        owner,
        allocation: {
          reserve() {
            throw marker;
          },
        },
      }),
    ).toThrow(marker);
  });
});
