import { describe, expect, it } from "vitest";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import {
  projectCurrentValueDomains,
  snesValueRelationDomain,
} from "./snesCurrentValueProjection.js";
import type { SnesValueRelation } from "./snesValuePredicate.js";
import type { SnesBitJoint } from "./snesZeroPredicate.js";
import {
  readCurrentDomain,
  retainSnesCurrentValueDomains,
} from "./snesCurrentValueDomains.js";
import { snesValueDomainContains } from "./snesValueDomain.js";
import {
  snesCompareBits,
  snesCompareInputDomain,
} from "./snesComparePredicate.js";

const context = { e: false, m: true, x: true, c: false };
const unknown = { known_mask: 0, value: 0 };
const maskedInput = () => {
  const facts = initialSnesFlowFacts(null);
  facts.condition_flags.zero = false;
  facts.condition_value = {
    register: "a",
    width: true,
    origin_state: 0,
    negative: false,
    zero: { kind: "bit-test", known_mask: 255, value: 15 },
  };
  return facts;
};

describe("current SFC input knowledge independent of P", () => {
  it("keeps all 240 masked-nonzero inputs after an unrelated P producer", () => {
    const facts = maskedInput();
    expect(
      retainSnesCurrentValueDomains(
        facts,
        projectCurrentValueDomains(facts, context),
      ),
    ).toBe(true);
    facts.condition_value = null;
    facts.condition_flags = { negative: null, zero: null, overflow: null };
    const domain = readCurrentDomain(facts, ["a_low"]);
    for (let input = 0; input < 256; input++)
      expect(snesValueDomainContains(domain, input)).toBe((input & 15) !== 0);
  });

  it("retains the exact 1..15 set through two comparison flag owners", () => {
    const facts = maskedInput();
    retainSnesCurrentValueDomains(
      facts,
      projectCurrentValueDomains(facts, context),
    );
    facts.condition_value = null;
    facts.condition_compare = {
      register: "a",
      width: true,
      origin_state: 1,
      operand: { known_mask: 65535, value: 16 },
      active_flags: { negative: true, zero: true, carry: true },
    };
    facts.condition_flags = { negative: null, zero: null, overflow: null };
    retainSnesCurrentValueDomains(
      facts,
      projectCurrentValueDomains(facts, context),
    );
    const domain = readCurrentDomain(facts, ["a_low"]);
    for (let input = 0; input < 256; input++)
      expect(snesValueDomainContains(domain, input)).toBe(
        input > 0 && input < 16,
      );
    const comparison = {
      register: "a",
      width: true,
      origin_state: 2,
      input_domain: domain,
      operand: { known_mask: 65535, value: 0 },
      active_flags: { negative: true, zero: true, carry: true },
    } as const;
    expect(
      snesCompareBits(unknown, comparison, {
        negative: null,
        zero: true,
        overflow: null,
        carry: null,
      }),
    ).toEqual({ possible: false });
    const legal = snesCompareInputDomain(
      unknown,
      { ...comparison, operand: { known_mask: 65535, value: 1 } },
      { negative: null, zero: true, overflow: null, carry: null },
    );
    for (let input = 0; input < 256; input++)
      expect(snesValueDomainContains(legal, input)).toBe(input === 1);
  });

  it("unions unknown P choices and does not turn a P snapshot into a current value", () => {
    const facts = maskedInput();
    facts.condition_flags.zero = null;
    expect(projectCurrentValueDomains(facts, context)).toEqual([]);
    expect(facts.current_value_domains).toBeUndefined();
  });
});

it("compiles whole-word literal input truth across snapshots, optional BIT operands and original N/V guards", () => {
  const allRows = Array.from({ length: 16 }, (_, row) => row),
    rowSets = [allRows, allRows.filter((row) => (row & 2) !== 0), [0, 7], [10]],
    base = { register: "a", width: false, origin_state: 0 } as const,
    guarded = (mask: number): SnesBitJoint => {
      const tables: SnesBitJoint["tables"] = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let bit = 0; bit < 8; bit++) {
        const encode = (guard: number | null) => {
          let table = 0;
          for (let pair = 0; pair < 4; pair++) {
            const low = pair & 1,
              high = pair >>> 1,
              a = (low << bit) | (high << (bit + 8));
            if ((a & ~mask & 65535) !== 0 || (guard !== null && low !== guard))
              continue;
            const b = ((a & 255) << 8) | (a >>> 8);
            table |= 1 << (2 * pair + Number((a & b) !== 0));
          }
          return table;
        };
        tables[bit] = bit >= 6 ? [encode(0), encode(1)] : encode(null);
      }
      return { kind: "bit-joint", tables };
    },
    literalSwap = (a: number, row: number, mask: number) => {
      const b = ((a & 255) << 8) | (a >>> 8);
      return (
        (a & ~mask & 65535) === 0 &&
        Boolean(b & 32768) === Boolean(row & 4) &&
        Boolean(b & 16384) === Boolean(row & 8) &&
        ((a & b) === 0) === Boolean(row & 2)
      );
    },
    models: {
      relation: SnesValueRelation;
      expected: (input: number, row: number) => boolean;
    }[] = [
      {
        relation: {
          ...base,
          negative: true,
          zero: { known_mask: 65535, value: 0 },
          value_snapshot: { known_mask: 0xff00, value: 0x0100 },
        },
        expected: (a, row) =>
          (a & 0xff00) === 0x0100 &&
          Boolean(a & 32768) === Boolean(row & 4) &&
          (a === 0) === Boolean(row & 2),
      },
      {
        relation: {
          ...base,
          negative: true,
          zero: null,
          value_snapshot: { known_mask: 65535, value: 0xa501 },
        },
        expected: (a, row) => (a & 32768) !== 0 && Boolean(row & 4),
      },
      {
        relation: {
          ...base,
          negative: false,
          zero: { kind: "bit-test", known_mask: 65535, value: 15 },
          value_snapshot: { known_mask: 16, value: 16 },
        },
        expected: (a, row) => ((a & 15) === 0) === Boolean(row & 2),
      },
      {
        relation: {
          ...base,
          negative: false,
          zero: { kind: "bit-test", known_mask: 65535 & ~0x0102, value: 1 },
          value_snapshot: { known_mask: 2, value: 0 },
        },
        expected: (a, row) =>
          (a & 2) === 0 &&
          [1, 3, 0x101, 0x103].some(
            (b) => ((a & b) === 0) === Boolean(row & 2),
          ),
      },
      {
        relation: { ...base, negative: false, zero: guarded(65535) },
        expected: (a, row) => literalSwap(a, row, 65535),
      },
      {
        relation: {
          ...base,
          negative: false,
          zero: guarded(0xc1c1),
          value_snapshot: { known_mask: 0xff00, value: 0x0100 },
        },
        expected: (a, row) =>
          (a & 0xff00) === 0x0100 && literalSwap(a, row, 0xc1c1),
      },
    ];
  let examined = 0,
    queries = 0;
  for (const [modelIndex, model] of models.entries())
    for (const rows of rowSets) {
      const domain = snesValueRelationDomain(model.relation, rows);
      let accepted = 0,
        expectedCount = 0;
      for (let original = 0; original < 65536; original++) {
        const expected = rows.some((row) => model.expected(original, row)),
          actual = snesValueDomainContains(domain, original);
        if (actual !== expected)
          throw new Error(
            `Literal value domain mismatch model ${modelIndex}, P rows ${rows}, input ${original}`,
          );
        accepted += Number(actual);
        expectedCount += Number(expected);
        examined++;
      }
      expect(accepted).toBe(expectedCount);
      queries++;
    }
  expect({ examined, queries }).toEqual({ examined: 1572864, queries: 24 });
});
