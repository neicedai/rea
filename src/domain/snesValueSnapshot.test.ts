import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import { snesRegisterConstraintsPossible } from "./snesRegisterBits.js";
import {
  bindSnesBitTestPredicate,
  bindSnesValuePredicate,
  copySnesRegisterValueRelations,
  invalidateSnesRegisterPredicates,
  normalizeSnesValuePredicate,
  retireSnesRegisterValuePredicates,
  snesValuePredicateKey,
  snesValuePredicateSchema,
  type SnesValuePredicate,
} from "./snesValuePredicate.js";
import { restoreSnesStatusPredicates } from "./snesStatus.js";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import type { SnesBits } from "./snesByteBits.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";
import { projectSnesZeroPredicate } from "./snesZeroPredicate.js";

const mode = { e: false, m: true, x: true, c: null };
const equality = { known_mask: 65535 as const, value: 0 as const };
type Zero = Exclude<
  NonNullable<NonNullable<SnesValuePredicate>["zero"]>,
  { kind: "bit-joint" }
>;
const source = (high: boolean) =>
  high
    ? { register: "dbr" as const, byte_swap: true as const }
    : {
        register: null,
        byte_sources: { low: "x_low" as const, high: null },
      };
const common = (values: readonly number[]) => {
  let ones = 255,
    zeros = 255;
  for (const value of values) {
    ones &= value;
    zeros &= ~value;
  }
  return { known_mask: (ones | zeros) & 255, value: ones };
};
const graphFor = (program: readonly number[]) =>
  discoverSnesCode(
    (address) => {
      const value = program[address - 0x8000];
      return value === undefined
        ? err("Outside authored source")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: false },
        stack_pointer: 0x1ff0,
        direct_page: 0,
        data_bank: 0,
        decimal_mode: false,
      },
    ],
    { maxWorkItems: 100 },
  );
const decoded = (graph: SnesCodeDiscovery, mnemonic: string) => {
  const state = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};

it("matches concrete original word bounds for inverse Z and masked BIT without qualifying replacement bytes", () => {
  let cases = 0;
  for (const high of [false, true]) {
    const snapshots = high
        ? [
            { known_mask: 0x7fff, value: 0 },
            { known_mask: 0x7fff, value: 1 },
            { known_mask: 0x7f00, value: 0 },
          ]
        : [
            { known_mask: 0xff7f, value: 0 },
            { known_mask: 0xff7f, value: 0x100 },
            { known_mask: 0x7f, value: 0 },
          ],
      tests: readonly Zero[] = [
        equality,
        { kind: "bit-test", known_mask: 65535, value: 0x8080 },
        { kind: "bit-test", known_mask: 65535, value: high ? 0x8000 : 0x80 },
        { kind: "bit-test", known_mask: 65535, value: high ? 0x8001 : 0x180 },
        {
          kind: "bit-test",
          known_mask: high ? 0xfffe : 0xfeff,
          value: high ? 0x8000 : 0x80,
        },
      ];
    for (const snapshot of snapshots)
      for (const zero of tests) {
        const operands =
            "kind" in zero
              ? Array.from({ length: 65536 }, (_, value) => value).filter(
                  (value) => (value & zero.known_mask) === zero.value,
                )
              : [0],
          rows = new Set<number>();
        for (let original = 0; original < 65536; original++) {
          if ((original & snapshot.known_mask) !== snapshot.value) continue;
          const retained = high ? original >>> 8 : original & 255;
          if ((retained & 0x7f) !== 0) continue;
          for (const operand of operands) {
            const z = ("kind" in zero ? original & operand : original) === 0;
            rows.add(retained | (z ? 256 : 0));
          }
        }
        for (const replacement of [0, 0x40, 255])
          for (const selectedZero of [null, false, true]) {
            const f: SnesFlowFacts = {
              ...initialSnesFlowFacts(),
              x_value: high ? replacement : null,
              dbr_value: high ? null : replacement,
              condition_flags: {
                negative: null,
                zero: selectedZero,
                overflow: true,
              },
              condition_value: {
                ...source(high),
                width: false,
                origin_state: 7,
                negative: false,
                zero,
                value_snapshot: snapshot,
              },
            };
            const before = structuredClone(f),
              selected = [...rows].filter(
                (row) => selectedZero === null || row >= 256 === selectedZero,
              ),
              actual = constrainSnesRegisterValue(
                high ? "dbr" : "x",
                { known_mask: 0xff7f, value: 0 },
                f,
                mode,
              );
            expect(actual.possible).toBe(selected.length > 0);
            expect(snesRegisterConstraintsPossible(f, mode)).toBe(
              selected.length > 0,
            );
            if (actual.possible) {
              const projected = common(selected.map((row) => row & 255));
              expect(actual.bits).toEqual({
                known_mask: projected.known_mask | 0xff00,
                value: projected.value,
              });
              expect(
                constrainSnesRegisterValue(
                  high ? "x" : "dbr",
                  { known_mask: 65535, value: replacement },
                  f,
                  mode,
                ),
              ).toMatchObject({
                possible: true,
                bits: { known_mask: 65535, value: replacement },
              });
            }
            expect(f).toEqual(before);
            cases++;
          }
      }
  }
  expect(cases).toBe(270);
});

it("keeps an omitted lost-byte bound unknown and rejects a contradictory known original zero", () => {
  for (const high of [false, true]) {
    const f: SnesFlowFacts = {
      ...initialSnesFlowFacts(),
      condition_flags: { negative: null, zero: false, overflow: null },
      condition_value: {
        ...source(high),
        width: false,
        origin_state: 7,
        negative: false,
        zero: equality,
      },
    };
    expect(
      constrainSnesRegisterValue(
        high ? "dbr" : "x",
        { known_mask: 0xff7f, value: 0 },
        f,
        mode,
      ),
    ).toMatchObject({
      possible: true,
      bits: { known_mask: 0xff7f, value: 0 },
    });
    f.condition_value!.value_snapshot = { known_mask: 65535, value: 0 };
    expect(snesRegisterConstraintsPossible(f, mode)).toBe(false);
  }
});

it("does not apply an N-only scalar snapshot to an unrelated current byte", () => {
  for (const replacement of [0x40, 255]) {
    const predicate = {
        register: "a" as const,
        width: false,
        origin_state: 7,
        negative: true,
        zero: null,
        value_snapshot: { known_mask: 65535, value: 0x8000 },
      },
      f: SnesFlowFacts = {
        ...initialSnesFlowFacts(),
        a_low: replacement,
        a_high: 0x80,
        condition_flags: { negative: true, zero: null, overflow: null },
        condition_value: predicate,
      };
    expect(
      constrainSnesRegisterValue(
        "a",
        { known_mask: 65535, value: 0x8000 | replacement },
        f,
        mode,
      ),
    ).toMatchObject({
      possible: true,
      bits: { known_mask: 65535, value: 0x8000 | replacement },
    });
    expect(
      normalizeSnesValuePredicate(
        () => ({ known_mask: 65535, value: 0x8000 | replacement }),
        predicate,
        f.condition_flags,
      ),
    ).toMatchObject({ possible: true, predicate: null });
  }
});

it("keeps BIT snapshots out of untested current bytes and retains a Z owner that still adds physical knowledge", () => {
  for (const zero of [false, true]) {
    const predicate = {
        register: "a" as const,
        width: false,
        origin_state: 7,
        negative: false,
        zero: { kind: "bit-test" as const, known_mask: 65535, value: 0x8000 },
        value_snapshot: { known_mask: 0x7fff, value: 0 },
      },
      f: SnesFlowFacts = {
        ...initialSnesFlowFacts(),
        a_low: 0x40,
        condition_flags: { negative: null, zero, overflow: null },
        condition_value: predicate,
      };
    expect(
      constrainSnesRegisterValue(
        "a",
        { known_mask: 0x7fff, value: 0x40 },
        f,
        mode,
      ),
    ).toMatchObject({
      possible: true,
      bits: { known_mask: 65535, value: zero ? 0x40 : 0x8040 },
    });
    expect(
      normalizeSnesValuePredicate(
        () => ({ known_mask: 0x7fff, value: 0x40 }),
        predicate,
        f.condition_flags,
      ),
    ).toMatchObject({ possible: true, predicate });
  }
  const predicate = {
    register: null,
    width: false as const,
    origin_state: 7,
    byte_sources: { low: "x_low" as const, high: null },
    negative: false,
    zero: equality,
    value_snapshot: { known_mask: 65535, value: 0x80 },
  };
  expect(
    normalizeSnesValuePredicate(
      () => ({ known_mask: 0x7f, value: 0 }),
      predicate,
      { negative: null, zero: false, overflow: null },
    ),
  ).toMatchObject({ possible: true, predicate });
});

it("preserves original snapshots through loss, simultaneous byte exchange and status rebinding", () => {
  const snapshot = { known_mask: 0xff7f, value: 0 },
    f = initialSnesFlowFacts();
  f.condition_value = {
    register: "a",
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
    value_snapshot: snapshot,
  };
  const saved = structuredClone(f);
  retireSnesRegisterValuePredicates(f, ["a_high"]);
  expect(f.condition_value).toMatchObject({
    width: false,
    origin_state: 7,
    negative: true,
    byte_sources: { low: "a_low", high: null },
    value_snapshot: snapshot,
  });
  copySnesRegisterValueRelations(
    f,
    structuredClone(f),
    [
      ["a_low", "a_high"],
      ["a_high", "a_low"],
    ],
    ["a_low", "a_high"],
  );
  expect(f.condition_value).toMatchObject({
    negative: true,
    byte_sources: { low: "a_high", high: null },
    value_snapshot: snapshot,
  });
  expect(
    restoreSnesStatusPredicates(
      saved,
      {
        register_continuity: {
          head: 9,
          floor: 9,
          dbr: { save_index: 9, register_byte: "a_low" },
        },
      },
      9,
    ).condition_value,
  ).toEqual({
    register: "dbr",
    width: false,
    origin_state: 7,
    negative: true,
    zero: equality,
    value_snapshot: snapshot,
  });
  retireSnesRegisterValuePredicates(f, ["a_high"]);
  expect(f.condition_value).toBe(null);
});

it("captures independent N and BIT snapshots at their own widths and keeps N's bound when Z retires", () => {
  const f = initialSnesFlowFacts();
  f.a_high = 0x40;
  f.register_byte_facts = {
    a_low: { known_mask: 0x7f, value: 1, origin_state: 0, origin_byte: 0 },
    a_high: null,
    x_low: null,
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: null,
  };
  bindSnesValuePredicate(
    f,
    "a",
    true,
    7,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  bindSnesBitTestPredicate(
    f,
    { known_mask: 65535, value: 0x8080 },
    false,
    8,
    true,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  expect(f.condition_value).toMatchObject({
    width: false,
    origin_state: 8,
    value_snapshot: { known_mask: 0xff7f, value: 0x4001 },
    negative_source: {
      register: "a",
      width: true,
      origin_state: 7,
      value_snapshot: { known_mask: 0x7f, value: 1 },
    },
  });
  invalidateSnesRegisterPredicates(f, undefined, ["zero"]);
  expect(f.condition_value).toEqual({
    register: "a",
    width: true,
    origin_state: 7,
    negative: true,
    zero: null,
    value_snapshot: { known_mask: 0x7f, value: 1 },
  });
});

it("validates original snapshot widths and placeholders and separates semantic bounds from full provenance", () => {
  const word = {
    register: null,
    width: false as const,
    origin_state: 7,
    byte_sources: { low: "x_low" as const, high: null },
    negative: false,
    zero: equality,
    value_snapshot: { known_mask: 0xff7f, value: 0 },
  };
  expect(snesValuePredicateSchema.safeParse(word).success).toBe(true);
  for (const value_snapshot of [
    { known_mask: 0, value: 0 },
    { known_mask: 0x7f, value: 0x80 },
  ])
    expect(
      snesValuePredicateSchema.safeParse({ ...word, value_snapshot }).success,
    ).toBe(false);
  const byte = { ...word, register: "a", byte_sources: undefined, width: true };
  expect(
    snesValuePredicateSchema.safeParse({
      ...byte,
      value_snapshot: { known_mask: 0x100, value: 0 },
    }).success,
  ).toBe(false);
  expect(
    snesValuePredicateSchema.safeParse({
      ...word,
      negative_source: {
        register: "a",
        width: true,
        origin_state: 6,
        value_snapshot: { known_mask: 0x100, value: 0 },
      },
    }).success,
  ).toBe(false);
  expect(snesValuePredicateKey(word)).not.toEqual(
    snesValuePredicateKey({
      ...word,
      value_snapshot: { known_mask: 0xff7f, value: 0x100 },
    }),
  );
  const n = {
      register: "a" as const,
      width: false,
      origin_state: 7,
      negative: true,
      zero: null,
      value_snapshot: { known_mask: 65535, value: 0x8000 },
    },
    changed = { ...n, value_snapshot: { known_mask: 65535, value: 0x8040 } };
  expect(snesValuePredicateKey(n)).toEqual(snesValuePredicateKey(changed));
  expect(snesValuePredicateKey(n, true)).not.toEqual(
    snesValuePredicateKey(changed, true),
  );
});

it("captures raw physical D/DBR and word-index bounds without assuming an index high zero", () => {
  const f = initialSnesFlowFacts();
  f.d_value = 0x1234;
  f.dbr_value = 0x56;
  bindSnesValuePredicate(
    f,
    "d",
    true,
    1,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  expect(f.condition_value).toMatchObject({
    width: false,
    value_snapshot: { known_mask: 65535, value: 0x1234 },
  });
  bindSnesValuePredicate(
    f,
    "dbr",
    false,
    2,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  expect(f.condition_value).toMatchObject({
    width: true,
    value_snapshot: { known_mask: 255, value: 0x56 },
  });
  f.register_byte_facts = {
    a_low: null,
    a_high: null,
    x_low: { known_mask: 0x7f, value: 0, origin_state: 0, origin_byte: 0 },
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: null,
  };
  bindSnesValuePredicate(
    f,
    "x",
    false,
    3,
    snesCurrentFlagSupportMask(f, mode.c),
  );
  expect(f.condition_value).toMatchObject({
    width: false,
    value_snapshot: { known_mask: 0x7f, value: 0 },
  });
});

it("captures actual ALU results and tested A rather than input values or TSB/TRB memory results", async () => {
  for (const [program, snapshot] of [
    [
      [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x18, 0x69, 1, 0xdb],
      { known_mask: 0x7f, value: 1 },
    ],
    [
      [
        0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x80, 0x18, 0x69, 0, 1,
        0xdb,
      ],
      { known_mask: 0x7f7f, value: 0x100 },
    ],
  ] as const) {
    const graph = snesCodeDiscoverySchema.parse(await graphFor(program)),
      adc = decoded(graph, "ADC");
    expect(adc.facts_after.condition_value?.value_snapshot).toEqual(snapshot);
    const forged = structuredClone(graph);
    decoded(forged, "ADC").facts_after.condition_value!.value_snapshot!.value =
      0;
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
  for (const opcode of [0x0c, 0x1c]) {
    const graph = snesCodeDiscoverySchema.parse(
        await graphFor([
          0xa9,
          0x80,
          0x8f,
          0,
          9,
          0x7e,
          0xaf,
          0x40,
          0x21,
          0,
          0x29,
          0x80,
          0x09,
          1,
          opcode,
          0,
          9,
          0xdb,
        ]),
      ),
      state = decoded(graph, opcode === 0x0c ? "TSB" : "TRB");
    expect(state.facts_after.condition_value).toMatchObject({
      width: true,
      value_snapshot: { known_mask: 0x7f, value: 1 },
    });
    const zero = state.facts_after.condition_value?.zero;
    if (zero == null)
      throw new Error("Original tested-A expression must survive");
    for (const original of [1, 0x81]) {
      const expected = (original & 0x80) === 0;
      expect(
        projectSnesZeroPredicate(
          { known_mask: 255, value: original },
          zero,
          true,
          { negative: null, overflow: null, zero: null },
        ),
      ).toMatchObject({
        possible: true,
        bits: { known_mask: 255, value: original },
        flags: { zero: expected },
      });
      expect(
        projectSnesZeroPredicate(
          { known_mask: 255, value: original },
          zero,
          true,
          { negative: null, overflow: null, zero: !expected },
        ),
      ).toEqual({ possible: false });
    }
    expect(state.data_reads[0]?.value).toBe(0x80);
  }
});

it("captures actual pull widths and XBA's new byte result without hidden high bytes", async () => {
  for (const [mnemonic, program, width, snapshot] of [
    [
      "PLA",
      [
        0xc2, 0x20, 0xa9, 0, 0x5a, 0xe2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0x80,
        0x48, 0xa9, 0x40, 0x68, 0xdb,
      ],
      true,
      { known_mask: 0x7f, value: 0 },
    ],
    [
      "PLX",
      [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x48, 0xa2, 0x40, 0xfa, 0xdb],
      true,
      { known_mask: 0x7f, value: 0 },
    ],
    [
      "PLD",
      [
        0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0, 0x48, 0xe2, 0x20, 0xa9,
        0x40, 0x2b, 0xdb,
      ],
      false,
      { known_mask: 0xff7f, value: 0 },
    ],
    [
      "PLB",
      [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x48, 0xa9, 0x40, 0xab, 0xdb],
      true,
      { known_mask: 0x7f, value: 0 },
    ],
    [
      "XBA",
      [0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 255, 0x80, 0xeb, 0xdb],
      true,
      { known_mask: 0x7f, value: 0 },
    ],
    [
      "TCD",
      [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0xeb, 0xa9, 1, 0x5b, 0xdb],
      false,
      { known_mask: 0x7fff, value: 1 },
    ],
  ] as const) {
    const graph = snesCodeDiscoverySchema.parse(await graphFor(program));
    expect(decoded(graph, mnemonic).facts_after.condition_value).toMatchObject({
      width,
      value_snapshot: snapshot,
    });
  }
});
