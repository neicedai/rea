import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesArithmeticEndpointPartition } from "./snesByteBits.js";
import { snesRegisterBitTestTransition } from "./snesRegisterBitTestTransition.js";
import { snesValueDomainFromPredicate } from "./snesValueDomain.js";

type Spec = Parameters<typeof snesRegisterBitTestTransition>[2];
const context: SnesCpuDecodeContext = { e: false, m: true, x: false, c: null };
const required = (facts: SnesFlowFacts, spec: Spec, mode = context) => {
  const result = snesRegisterBitTestTransition(facts, mode, spec);
  expect(result).not.toBeNull();
  if (result === null) throw new Error("Missing finite BIT-family transition");
  return result;
};
const finite = (words: readonly number[]) => {
  const facts = initialSnesFlowFacts(),
    admitted = new Set(words);
  facts.current_value_domains = [
    {
      fields: ["a_low", "a_high"],
      domain: snesValueDomainFromPredicate(16, (word) => admitted.has(word)),
    },
  ];
  return facts;
};
const partitions: SnesArithmeticEndpointPartition[] = [
  [0, 0, 0, 0],
  [0, 0, 0, 1],
  [0, 0, 1, 0],
  [0, 0, 1, 1],
  [0, 0, 1, 2],
  [0, 1, 0, 0],
  [0, 1, 0, 1],
  [0, 1, 0, 2],
  [0, 1, 1, 0],
  [0, 1, 1, 1],
  [0, 1, 1, 2],
  [0, 1, 2, 0],
  [0, 1, 2, 1],
  [0, 1, 2, 2],
  [0, 1, 2, 3],
];
const rows = Array.from({ length: 16 }, (_, row) => row);
const equalEndpoints = (a: number, b: number, spec: Spec) => {
  const partition = spec.partition;
  if (partition === undefined) return true;
  const bytes = [a & 255, a >>> 8, b & 255, b >>> 8],
    active = spec.narrow ? 3 : 4;
  for (let left = 0; left < active; left++)
    for (let right = 0; right < left; right++)
      if (partition[left] === partition[right] && bytes[left] !== bytes[right])
        return false;
  return true;
};
const literal = (
  words: readonly number[],
  rhs: readonly number[],
  spec: Spec,
  oldRows: (word: number) => readonly number[],
) => {
  const transition = Array<number>(16).fill(0),
    full = spec.narrow ? 255 : 65535,
    sign = (full + 1) / 2;
  let tuples = 0;
  for (const word of words)
    for (const b of rhs) {
      if (!equalEndpoints(word, b, spec)) continue;
      const zero = (word & b & full) === 0,
        operandFlags =
          4 * Number(Boolean(b & sign)) + 8 * Number(Boolean(b & (sign >>> 1)));
      for (const old of oldRows(word)) {
        const next =
          (old & (spec.preserve_nv ? 13 : 1)) |
          (spec.preserve_nv ? 0 : operandFlags) |
          (2 * Number(zero));
        transition[old]! |= 1 << next;
        tuples++;
      }
    }
  return { transition, tuples };
};

it("joins original AND-zero and same-RHS N/V choices for all fifteen physical partitions at both widths", () => {
  const words = [0, 1, 0x100, 0x101, 0x4040, 0x8080, 0xc1c1, 0xff01],
    facts = finite(words),
    bytes = [1, 0x41, 0x81, 0xc1];
  let models = 0,
    tuples = 0;
  for (const narrow of [false, true])
    for (const preserve_nv of [false, true])
      for (const partition of partitions) {
        const rhs = narrow
            ? bytes
            : bytes.flatMap((low) => bytes.map((high) => low | (high << 8))),
          spec: Spec = {
            narrow,
            preserve_nv,
            partition,
            operand: { known_mask: 0x3f3f, value: 0x101 },
          },
          expected = literal(words, rhs, spec, () => rows);
        expect(required(facts, spec, { ...context, m: narrow })).toEqual(
          expected.transition,
        );
        models++;
        tuples += expected.tuples;
      }
  expect(models).toBe(60);
  expect(tuples).toBeGreaterThan(10000);
});

it("preserves original C/N/V for immediate BIT and TSB/TRB but replaces N/V from the actual memory BIT operand", () => {
  const words = Array.from({ length: 14 }, (_, n) => 0x8001 + n),
    facts = finite(words),
    old = 9,
    expected = 1 << old;
  facts.condition_flags = { negative: false, zero: false, overflow: true };
  for (const preserve_nv of [false, true]) {
    const spec: Spec = {
        narrow: true,
        preserve_nv,
        operand: { known_mask: 0xff3f, value: 0xff0f },
      },
      actual = required(facts, spec, { ...context, c: true }),
      oracle = literal(words, [0x0f, 0x4f, 0x8f, 0xcf], spec, () => [old]);
    expect(actual).toEqual(oracle.transition);
    expect(actual[old]).toBe(preserve_nv ? expected : 0x2222);
    expect(actual.filter((mask) => mask !== 0)).toHaveLength(1);
  }
});

it("qualifies old comparison input and carry before changing BIT-family flags", () => {
  const facts = initialSnesFlowFacts(),
    words = Array.from({ length: 256 }, (_, a) => a),
    oldRow = (a: number) => {
      const difference = (a - 128) & 255;
      return (
        Number(a >= 128) +
        2 * Number(difference === 0) +
        4 * Number(difference >= 128) +
        8 * Number(difference >= 128)
      );
    };
  facts.a_high = 0;
  facts.condition_compare = {
    register: "a",
    width: true,
    origin_state: 1,
    operand: { known_mask: 65535, value: 128 },
    active_flags: { negative: true, zero: true, carry: true },
  };
  facts.condition_support = {
    origin_state: 1,
    allowed_mask: words.reduce((mask, a) => mask | (1 << oldRow(a)), 0),
  };
  for (const preserve_nv of [false, true]) {
    const spec: Spec = {
        narrow: true,
        preserve_nv,
        operand: { known_mask: 0, value: 0 },
        partition: [0, 1, 0, 2],
      },
      expected = literal(words, words, spec, (a) => [oldRow(a)]),
      actual = required(facts, spec);
    expect(actual).toEqual(expected.transition);
    expect(expected.tuples).toBe(256);
    if (preserve_nv) expect(actual[12]! & 0x0f0f).toBe(0);
    else expect(actual[12]! & 0xf0f0).toBe(0);
  }
});

it("meets hidden AH shared with active byte RHS and ignores inactive RHS-high bounds and aliases", () => {
  const words = [0x8001, 0x8101, 0xc102, 0xc203],
    facts = finite(words);
  for (const high of [0, 255]) {
    const spec: Spec = {
        narrow: true,
        preserve_nv: false,
        operand: { known_mask: 0xff3f, value: (high << 8) | 1 },
        partition: [0, 1, 1, 0],
      },
      expected = literal(words, [1, 0x41, 0x81, 0xc1], spec, () => rows);
    expect(expected.tuples).toBe(32);
    expect(required(facts, spec)).toEqual(expected.transition);
    expect(expected.transition[0]).toBe((1 << 4) | (1 << 14));
  }
});

it("keeps empty aliases empty without mutating input classes, P authority, or frame state", () => {
  const facts = finite([0x101, 0x202, 0x303]);
  facts.register_aliases = { x_low: "a_low", x_high: "a_high" };
  facts.frame_index = 7;
  const before = structuredClone(facts),
    mode = { ...context, m: false, c: true },
    spec: Spec = {
      narrow: false,
      preserve_nv: false,
      partition: [0, 1, 0, 1],
      operand: { known_mask: 65535, value: 0x404 },
    },
    originalMode = structuredClone(mode),
    originalSpec = structuredClone(spec);
  expect(required(facts, spec, mode)).toEqual(Array<number>(16).fill(0));
  expect(facts).toEqual(before);
  expect(mode).toEqual(originalMode);
  expect(spec).toEqual(originalSpec);
  expect(
    snesRegisterBitTestTransition(initialSnesFlowFacts(), context, {
      narrow: true,
      preserve_nv: true,
      operand: { known_mask: 255, value: 15 },
    }),
  ).toBeNull();
});
