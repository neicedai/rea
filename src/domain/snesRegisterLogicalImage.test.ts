import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import { snesRegisterLogicalImage } from "./snesRegisterLogicalImage.js";
import type { SnesLogicalRegisterImageSpec } from "./snesLogicalImageProjection.js";
import {
  snesValueDomainFromPredicate,
  snesValueDomainContains,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import { snesFlagSupportImage } from "./snesConditionSupport.js";

const context: SnesCpuDecodeContext = { e: false, m: true, x: true, c: null };
const required = (
  facts: SnesFlowFacts,
  mode: SnesCpuDecodeContext,
  spec: SnesLogicalRegisterImageSpec,
) => {
  const image = snesRegisterLogicalImage(facts, mode, spec);
  expect(image).not.toBeNull();
  if (image === null) throw new Error("Missing actual logical image");
  return image;
};
const parity = (domain: SnesValueDomain, expected: Set<number>) => {
  for (let word = 0; word < 65536; word++)
    if (snesValueDomainContains(domain, word) !== expected.has(word))
      throw new Error(`Factory domain mismatch at ${word}`);
};
const bits = (values: Set<number>) => {
  let ones = 65535,
    zeros = 65535;
  for (const value of values) {
    ones &= value;
    zeros &= ~value;
  }
  return values.size === 0
    ? { known_mask: 0, value: 0 }
    : { known_mask: (ones | zeros) & 65535, value: ones };
};
const literal = (
  operation: "AND" | "ORA" | "EOR",
  a: number,
  b: number,
  narrow: boolean,
) => {
  const mask = narrow ? 255 : 65535,
    result =
      (operation === "AND" ? a & b : operation === "ORA" ? a | b : a ^ b) &
      mask;
  return {
    word: result | (narrow ? a & 65280 : 0),
    nz: 2 * Number(result === 0) + 4 * Number(result >= (mask + 1) / 2),
  };
};

it("maps finite partial-RHS AND/ORA/EOR domains and complete fresh flag rows from admitted physical tuples", () => {
  let models = 0,
    tuples = 0;
  for (const narrow of [false, true])
    for (const operation of ["AND", "ORA", "EOR"] as const) {
      const words = narrow
          ? Array.from({ length: 14 }, (_, i) => 0x8001 + i)
          : [0, 1, 0x7f, 0x80, 0x101, 0x8000, 0xffff],
        facts = initialSnesFlowFacts(),
        operand = narrow
          ? { known_mask: 0xff7f, value: 0xff00 }
          : { known_mask: 0xff7f, value: 0x100 },
        expected = new Set<number>();
      facts.current_value_domains = [
        {
          fields: ["a_low", "a_high"],
          domain: snesValueDomainFromPredicate(16, (word) =>
            words.includes(word),
          ),
        },
      ];
      let fresh = 0;
      for (const a of words)
        for (const b of narrow ? [0, 128] : [0x100, 0x180]) {
          const result = literal(operation, a, b, narrow);
          expected.add(result.word);
          fresh |= 1 << result.nz;
          tuples++;
        }
      const image = required(
        facts,
        { ...context, m: narrow },
        { narrow, operation, operand, partition: [0, 1, 2, 3] },
      );
      parity(image.input_domain, new Set(words));
      parity(image.output_domain, expected);
      const known = bits(expected);
      expect(image.bits).toEqual([
        { known_mask: known.known_mask & 255, value: known.value & 255 },
        { known_mask: known.known_mask >>> 8, value: known.value >>> 8 },
      ]);
      for (let old = 0; old < 16; old++) {
        let supported = 0;
        for (let nz = 0; nz < 8; nz++)
          if (fresh & (1 << nz)) supported |= 1 << ((old & 9) | nz);
        expect(image.flag_transition[old]).toBe(supported);
      }
      expect(image.carry).toBeNull();
      expect(image.conditions.overflow).toBeNull();
      models++;
    }
  expect({ models, tuples }).toEqual({ models: 6, tuples: 126 });
});

it("qualifies historical comparison rows before logical images and preserves their original C/V in every fresh row", () => {
  const facts = initialSnesFlowFacts();
  facts.a_high = 0;
  facts.condition_compare = {
    register: "a",
    width: true,
    origin_state: 1,
    operand: { known_mask: 65535, value: 0x80 },
    active_flags: { negative: true, zero: true, carry: true },
  };
  const expectedTransition = Array<number>(16).fill(0);
  let previous = 0,
    expectedSupport = 0;
  for (let a = 0; a < 256; a++) {
    const difference = (a - 0x80) & 255,
      old =
        Number(a >= 128) +
        2 * Number(difference === 0) +
        4 * Number(difference >= 128) +
        8 * Number(difference >= 128),
      result = a ^ 1,
      next = (old & 9) + 2 * Number(result === 0) + 4 * Number(result >= 128);
    previous |= 1 << old;
    expectedTransition[old]! |= 1 << next;
    expectedSupport |= 1 << next;
  }
  facts.condition_support = { origin_state: 1, allowed_mask: previous };
  const image = required(facts, context, {
    narrow: true,
    operation: "EOR",
    operand: { known_mask: 65535, value: 1 },
    partition: [0, 1, 2, 3],
  });
  expect(previous).toBe(0x100a);
  expect(expectedSupport).toBe(0x520);
  expect(image.flag_transition).toEqual(expectedTransition);
  expect(snesFlagSupportImage(previous, 6, image.flag_transition)).toBe(
    expectedSupport,
  );
  parity(
    image.input_domain,
    new Set(Array.from({ length: 256 }, (_, word) => word)),
  );
  parity(
    image.output_domain,
    new Set(Array.from({ length: 256 }, (_, word) => word)),
  );
  expect(image.carry).toBeNull();
  expect(image.conditions).toEqual({
    negative: null,
    zero: null,
    overflow: null,
  });
});

it("does not fast-skip concrete A when the two unknown RHS bytes are a real repeated-byte class", () => {
  const facts = initialSnesFlowFacts();
  facts.a_low = 0;
  facts.a_high = 1;
  facts.condition_flags.overflow = false;
  const image = required(
      facts,
      { ...context, m: false, c: false },
      {
        narrow: false,
        operation: "EOR",
        operand: { known_mask: 0, value: 0 },
        partition: [0, 1, 2, 2],
      },
    ),
    expected = new Set<number>();
  for (let byte = 0; byte < 256; byte++) expected.add(byte | ((byte ^ 1) << 8));
  parity(image.input_domain, new Set([0x100]));
  parity(image.output_domain, expected);
  for (let old = 0; old < 16; old++)
    expect(image.flag_transition[old]).toBe((old & 9) === 0 ? 0x11 : 0);
  expect(image.conditions).toEqual({
    negative: null,
    zero: false,
    overflow: false,
  });
  expect(image.carry).toBe(false);
});

it("meets hidden AH shared with byte RHS while ignoring all inactive RHS-high evidence", () => {
  const facts = initialSnesFlowFacts(),
    words = [0x8001, 0x8002, 0x8003, 0x8101, 0x8102, 0x8103];
  facts.condition_flags.overflow = false;
  facts.current_value_domains = [
    {
      fields: ["a_low", "a_high"],
      domain: snesValueDomainFromPredicate(16, (word) => words.includes(word)),
    },
  ];
  const image = required(
    facts,
    { ...context, c: false },
    {
      narrow: true,
      operation: "ORA",
      operand: { known_mask: 0xff7f, value: 0xff00 },
      partition: [0, 1, 1, 0],
    },
  );
  parity(image.input_domain, new Set([0x8001, 0x8002, 0x8003]));
  parity(image.output_domain, new Set([0x8081, 0x8082, 0x8083]));
  expect(image.bits).toEqual([
    { known_mask: 0xfc, value: 0x80 },
    { known_mask: 255, value: 0x80 },
  ]);
  expect(image.conditions).toEqual({
    negative: true,
    zero: false,
    overflow: false,
  });
  for (let old = 0; old < 16; old++)
    expect(image.flag_transition[old]).toBe((old & 9) === 0 ? 0x10 : 0);
});

it("restricts viable original inputs with operand aliases and keeps incompatible inputs empty", () => {
  const facts = initialSnesFlowFacts();
  facts.a_high = 0;
  facts.condition_flags.overflow = true;
  facts.current_value_domains = [
    {
      fields: ["a_low"],
      domain: snesValueDomainFromPredicate(8, (byte) => byte >= 1 && byte <= 3),
    },
  ];
  for (const operand of [2, 4]) {
    const image = required(
      facts,
      { ...context, c: false },
      {
        narrow: true,
        operation: "EOR",
        operand: { known_mask: 255, value: operand },
        partition: [0, 1, 0, 2],
      },
    );
    parity(image.input_domain, new Set(operand === 2 ? [2] : []));
    parity(image.output_domain, new Set(operand === 2 ? [0] : []));
    for (let old = 0; old < 16; old++)
      expect(image.flag_transition[old]).toBe(
        operand === 2 && (old & 9) === 8 ? 0x400 : 0,
      );
    if (operand === 2)
      expect(image.conditions).toEqual({
        negative: false,
        zero: true,
        overflow: true,
      });
  }
});
