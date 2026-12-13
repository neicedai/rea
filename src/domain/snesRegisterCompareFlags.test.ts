import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesArithmeticEndpointPartition } from "./snesByteBits.js";
import { snesRegisterCompareFlags } from "./snesRegisterCompareFlags.js";
import { snesValueDomainFromPredicate } from "./snesValueDomain.js";
import {
  joinSnesRegisterAliases,
  overwriteSnesRegisterAliases,
} from "./snesRegisterAliases.js";
import { snesFlagSupportImage } from "./snesConditionSupport.js";
import { decodeSnesInstruction } from "./snesCpu.js";
import { snesDataAlu } from "./snesDataAlu.js";
import { ok } from "./result.js";

const baseContext = { e: false, m: true, x: true, c: false } as const;
const compareRow = (lhs: number, rhs: number, narrow: boolean) => {
  const size = narrow ? 256 : 65536,
    difference = (lhs - rhs + size) % size;
  return (
    Number(lhs >= rhs) |
    (difference === 0 ? 2 : 0) |
    (difference >= size / 2 ? 4 : 0)
  );
};
const scalar = (support: number, bit: number): boolean | null => {
  let values = 0;
  for (let row = 0; row < 16; row++)
    if ((support & (1 << row)) !== 0) values |= (row & bit) === 0 ? 1 : 2;
  return values === 1 ? false : values === 2 ? true : null;
};
const finiteFacts = (register: "a" | "x" | "y", values: readonly number[]) => {
  const facts = initialSnesFlowFacts();
  facts.current_value_domains = [
    {
      fields: [`${register}_low`, `${register}_high`],
      domain: snesValueDomainFromPredicate(16, (input) =>
        values.includes(input),
      ),
    },
  ];
  return facts;
};
const expectImage = (
  actual: ReturnType<typeof snesRegisterCompareFlags>,
  transition: number[],
  previous: number,
  overflow: boolean | null,
) => {
  expect(actual).not.toBeNull();
  let support = 0;
  for (let old = 0; old < 16; old++)
    if ((previous & (1 << old)) !== 0)
      for (let fresh = 0; fresh < 16; fresh++)
        if ((transition[old]! & (1 << fresh)) !== 0)
          support |= 1 << ((old & 8) | (fresh & 7));
  expect(actual!.flag_transition).toEqual(transition);
  expect(actual!.flag_support).toBe(support);
  expect(actual!.carry).toBe(scalar(support, 1));
  expect(actual!.conditions).toEqual({
    negative: scalar(support, 4),
    zero: scalar(support, 2),
    overflow,
  });
};

it("produces binary compare flags for every actual register, width, incoming C, D and V", () => {
  for (const register of ["a", "x", "y"] as const)
    for (const narrow of [false, true])
      for (const carry of [false, true, null])
        for (const decimal of [false, true, null])
          for (const overflow of [false, true, null]) {
            const size = narrow ? 256 : 65536,
              active = narrow
                ? [0, 1, 0x7f, 0x80, 0xff]
                : [0, 1, 0x7fff, 0x8000, 0xffff],
              physical = active.map(
                (value) => value | (narrow && register === "a" ? 0xa500 : 0),
              ),
              facts = finiteFacts(register, physical),
              context = { e: false, m: narrow, x: narrow, c: carry },
              transition = Array<number>(16).fill(0);
            facts.decimal_mode = decimal;
            facts.condition_flags.overflow = overflow;
            let previous = 0,
              image = 0;
            for (const lhs of active)
              for (const rhs of [size / 2, size / 2 + 1])
                image |= 1 << compareRow(lhs, rhs, narrow);
            for (let row = 0; row < 16; row++) {
              if (
                (carry !== null && ((row & 1) !== 0) !== carry) ||
                (overflow !== null && ((row & 8) !== 0) !== overflow)
              )
                continue;
              previous |= 1 << row;
              transition[row] = (row & 8) === 0 ? image : image << 8;
            }
            const original = structuredClone(facts),
              originalContext = structuredClone(context);
            expectImage(
              snesRegisterCompareFlags(facts, context, {
                register,
                narrow,
                operand: { known_mask: size - 2, value: size / 2 },
              }),
              transition,
              previous,
              overflow,
            );
            expect(facts).toEqual(original);
            expect(context).toEqual(originalContext);
          }
});

const oldComparison = (
  register: "a" | "x" | "y",
  narrow: boolean,
): SnesFlowFacts => {
  const facts = initialSnesFlowFacts();
  if (narrow) facts.a_high = 0;
  facts.condition_support = { origin_state: 7, allowed_mask: 0x100a };
  facts.condition_compare = {
    register,
    width: narrow,
    origin_state: 7,
    operand: { known_mask: 65535, value: narrow ? 128 : 32768 },
    active_flags: { carry: true, negative: true, zero: true },
  };
  return facts;
};

it("qualifies each old comparison row before preserving its correlated V in fresh C/N/Z", () => {
  for (const register of ["a", "x", "y"] as const)
    for (const narrow of [true, false]) {
      const facts = oldComparison(register, narrow),
        size = narrow ? 256 : 65536,
        transition = Array<number>(16).fill(0);
      for (let lhs = 0; lhs < size; lhs++) {
        const old = compareRow(lhs, size / 2, narrow),
          row = old | ((old & 4) !== 0 ? 8 : 0),
          fresh = compareRow(lhs, 1, narrow) | (row & 8);
        transition[row] = transition[row]! | (1 << fresh);
      }
      const original = structuredClone(facts);
      expectImage(
        snesRegisterCompareFlags(
          facts,
          { e: false, m: narrow, x: narrow, c: null },
          {
            register,
            narrow,
            operand: { known_mask: 65535, value: 1 },
          },
        ),
        transition,
        0x100a,
        null,
      );
      expect(facts).toEqual(original);
    }
});

const partitions: SnesArithmeticEndpointPartition[] = [];
const buildPartitions = (prefix: number[]) => {
  if (prefix.length === 4) {
    partitions.push(prefix as unknown as SnesArithmeticEndpointPartition);
    return;
  }
  for (let label = 0; label <= Math.max(...prefix) + 1; label++)
    buildPartitions([...prefix, label]);
};
buildPartitions([0]);
const matchesPartition = (
  lhs: number,
  rhs: number,
  partition: SnesArithmeticEndpointPartition,
  narrow: boolean,
) => {
  const bytes = [lhs & 255, lhs >>> 8, rhs & 255, rhs >>> 8],
    active = narrow ? [0, 2] : [0, 1, 2, 3];
  return active.every((a) =>
    active.every((b) => partition[a] !== partition[b] || bytes[a] === bytes[b]),
  );
};

it("meets all fifteen actual endpoint partitions and prunes hidden high endpoints for byte compares", () => {
  expect(partitions).toHaveLength(15);
  for (const narrow of [true, false])
    for (const partition of partitions) {
      const active = narrow ? [0, 1, 128] : [0, 1, 256],
        values = active.map((value) => (narrow ? value | 0xa500 : value)),
        facts = finiteFacts("a", values),
        transition = Array<number>(16).fill(0);
      facts.condition_flags.overflow = false;
      let image = 0;
      for (const lhs of active)
        for (let low = 0; low < 4; low++)
          for (let high = 0; high < (narrow ? 1 : 4); high++) {
            const rhs = low | (high << 8);
            if (matchesPartition(lhs, rhs, partition, narrow))
              image |= 1 << compareRow(lhs, rhs, narrow);
          }
      for (const row of [0, 2, 4, 6]) transition[row] = image;
      expectImage(
        snesRegisterCompareFlags(
          facts,
          { ...baseContext, m: narrow, x: narrow },
          {
            register: "a",
            narrow,
            operand: { known_mask: narrow ? 252 : 0xfcfc, value: 0 },
            partition,
          },
        ),
        transition,
        0x55,
        false,
      );
    }
});

it("uses a historical comparison through actual copied bytes and retires that link on replacement", () => {
  const facts = oldComparison("x", true);
  joinSnesRegisterAliases(facts, [["a_low", "x_low"]]);
  const context = { ...baseContext, c: null },
    transition = Array<number>(16).fill(0);
  for (let lhs = 0; lhs < 256; lhs++) {
    const old = compareRow(lhs, 128, true),
      row = old | ((old & 4) !== 0 ? 8 : 0);
    transition[row] =
      transition[row]! | (1 << (compareRow(lhs, 0, true) | (row & 8)));
  }
  expectImage(
    snesRegisterCompareFlags(facts, context, {
      register: "a",
      narrow: true,
      operand: { known_mask: 65535, value: 0 },
    }),
    transition,
    0x100a,
    null,
  );
  overwriteSnesRegisterAliases(facts, ["a_low"]);
  expect(
    snesRegisterCompareFlags(facts, context, {
      register: "a",
      narrow: true,
      operand: { known_mask: 65535, value: 0 },
    }),
  ).toBeNull();
});

it("returns an empty support for actual class conflicts without changing identities or inventing flags", () => {
  const facts = finiteFacts("a", [0x80, 0x81]);
  facts.condition_flags.overflow = true;
  facts.register_ram_aliases = { a_low: 0x900 };
  const before = structuredClone(facts),
    transition = Array<number>(16).fill(0);
  expectImage(
    snesRegisterCompareFlags(facts, baseContext, {
      register: "a",
      narrow: true,
      operand: { known_mask: 65535, value: 0 },
      partition: [0, 1, 0, 2],
    }),
    transition,
    0x5500,
    true,
  );
  expect(facts).toEqual(before);
});

it("qualifies a word input before projecting the active byte", () => {
  const facts = finiteFacts("a", [0x0000, 0x0101, 0x0202]);
  facts.condition_compare = {
    register: "a",
    width: false,
    origin_state: 2,
    operand: { known_mask: 65535, value: 0x100 },
    active_flags: { carry: true, negative: true, zero: true },
  };
  facts.condition_flags = { negative: true, zero: false, overflow: false };
  const transition = Array<number>(16).fill(0);
  transition[4] = 8;
  expectImage(
    snesRegisterCompareFlags(facts, baseContext, {
      register: "a",
      narrow: true,
      operand: { known_mask: 65535, value: 0 },
    }),
    transition,
    16,
    false,
  );
});

it("keeps the cube fast path only where the existing bit producer retains old V correlation", () => {
  const facts = initialSnesFlowFacts();
  facts.a_high = 0;
  facts.condition_value = {
    register: "a",
    width: true,
    origin_state: 2,
    negative: true,
    zero: { known_mask: 65535, value: 0 },
  };
  facts.condition_support = { origin_state: 2, allowed_mask: 0x1005 };
  expect(
    snesRegisterCompareFlags(facts, baseContext, {
      register: "a",
      narrow: true,
      operand: { known_mask: 65535, value: 1 },
    }),
  ).toBeNull();
  const decoded = decodeSnesInstruction(
    (address) =>
      ok({ value: [0xc9, 1][address - 0x8000]!, file_offset: address }),
    0x8000,
    baseContext,
  );
  if (!decoded.ok) throw new Error("Missing authored comparison");
  const actual = snesDataAlu(decoded.value, facts, [
    { known_mask: 255, value: 1 },
    { known_mask: 255, value: 0 },
  ]);
  expect(actual).not.toBeNull();
  let expected = 0;
  for (let lhs = 0; lhs < 256; lhs++)
    expected |= 1 << (compareRow(lhs, 1, true) | (lhs >= 128 ? 8 : 0));
  expect(snesFlagSupportImage(0x1005, 7, actual!.flag_transition)).toBe(
    expected,
  );
});
