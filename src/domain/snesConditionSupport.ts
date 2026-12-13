import { z } from "zod";
import {
  createSnesArithmeticInput,
  snesCommonBits,
  type SnesBits,
  type SnesLogicalOperation,
  type SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import type { SnesConditionFlags } from "./snesConditionFlags.js";

import {
  normalizeSnesBitJoint,
  snesZeroInputInitial,
  snesZeroInputContribution,
  type SnesBitJoint,
  type SnesZeroPredicate,
  type SnesZeroInput,
} from "./snesZeroPredicate.js";

export const SNES_CONDITION_SUPPORT_BITS = {
  carry: 1,
  zero: 2,
  negative: 4,
  overflow: 8,
} as const;
type Flags = SnesConditionFlags & { carry: boolean | null };
const fields = Object.keys(SNES_CONDITION_SUPPORT_BITS) as (keyof Flags)[];

export const snesConditionSupportSchema = z
  .strictObject({
    origin_state: z.number().int().nonnegative(),
    allowed_mask: z.number().int().min(1).max(65535),
  })
  .describe(
    "Supported current-P C/Z/N/V combinations, independently of current value carriers. Bit C+2*Z+4*N+8*V names a supported row. The origin witnesses the last examined decoded producer or actual status-support transformation, not a common producer for every flag or any current byte, mode, saved-P or frame identity. Ordinary results establish their actual joint flag support. Logical and shift/rotate producers use a bounded old/fresh relation derived from their actual bit functions and proved pre-effect N/Z input tests, including compound zero dependencies and the actual old carry input. Actual input and operand bytes share corresponding bit variables only through the complete current copied-byte partition, independently of old N/Z ownership and never from matching snapshots, origins or value masks. One bounded bit-variable-group producer derives accepted result bits, old/fresh flag transitions and guaranteed same-position logical byte copies together. BIT and TSB/TRB test the original input AND operand for Z; TSB/TRB write a separately derived OR or reset-bit result. Unproved operand bits remain independent. Historical widths and tested masks remain fixed; lost or outside tested contributions are existential, bounded by their original known bits, and never become replacement input bits. Unknown BIT operand bits contribute possible ones rather than definite ones. The same admitted terminal paths retain original BIT/TSB/TRB zero tables and normalize exactly linear expressions to masked tests. Joint old zero tests qualify actual paired input groups even when fresh endpoints are independent. Original memory BIT N/V guards remain conditional only while owned by its Z expression; independent flag writes union the affected guard cases. Other operand bits remain existential. This equivalent expression grants no observed operand or byte identity. Canonical same-test proofs meet the same transition before its complete architectural write set is applied once. Independent writes replace only their written flags. Matching origins, snapshots or unknown masks alone prove no identity; unrepresented historical dependencies remain unknown. Scalar products are materialized into current flags and omitted. PLP or RTI may restore saved support only from its actual first pulled original owned PHP/interrupt P, without requiring register continuity or a complete PC/PBR frame. Later unavailable or changed return bytes do not erase that P fact and do not restore frame identity.",
  );
export type SnesConditionSupport = z.infer<typeof snesConditionSupportSchema>;
export type SnesConditionSupportOwner = {
  condition_support?: SnesConditionSupport;
};

export const assignSnesConditionSupport = (
  owner: SnesConditionSupportOwner,
  support: SnesConditionSupport | undefined,
): void => {
  if (support === undefined) delete owner.condition_support;
  else owner.condition_support = support;
};

/** The Cartesian product represented by four nullable scalar flags. */
export const snesFlagSupportForFlags = (flags: Flags): number => {
  let mask = 0;
  for (let row = 0; row < 16; row++)
    if (
      fields.every(
        (field) =>
          flags[field] === null ||
          flags[field] === ((row & SNES_CONDITION_SUPPORT_BITS[field]) !== 0),
      )
    )
      mask |= 1 << row;
  return mask;
};

/** Ordinary-result N/Z support, lifted with independent unconstrained C/V. */
export const snesFlagSupportForBits = (
  bits: SnesBits,
  width: boolean,
): number => {
  const full = width ? 255 : 65535,
    sign = width ? 128 : 32768,
    ones = bits.value & bits.known_mask & full,
    possible = (ones | ~bits.known_mask) & full;
  let mask = 0;
  for (let row = 0; row < 16; row++) {
    const negative = (row & 4) !== 0,
      zero = (row & 2) !== 0;
    if (
      negative
        ? !zero && (possible & sign) !== 0
        : zero
          ? ones === 0
          : (ones & sign) === 0 && (possible & (full ^ sign)) !== 0
    )
      mask |= 1 << row;
  }
  return mask;
};

/** An ephemeral actual producer relation: each old P row permits these fresh rows. */
export type SnesFlagTransition = readonly number[];
/** Actual input coordinates only. Outside tested contributions remain existential. */
export type SnesFlagInputTests = {
  equal_input_bytes?: true;
  known: SnesBits;
  negative_mask: number;
  negative_values: number;
  zero: SnesZeroInput | null;
};
export const snesIndependentFlagTransition = (
  producedMask: number,
): SnesFlagTransition => Array<number>(16).fill(producedMask);
export const snesCurrentFlagSupportMask = (
  owner: SnesConditionSupportOwner & { condition_flags: SnesConditionFlags },
  carry: boolean | null,
): number =>
  (owner.condition_support?.allowed_mask ?? 65535) &
  snesFlagSupportForFlags({ ...owner.condition_flags, carry });

export type SnesBitOperation =
  | SnesLogicalOperation
  | "ASL"
  | "ROL"
  | "LSR"
  | "ROR"
  | "BIT"
  | "TSB"
  | "TRB";
export type SnesBitOperationOptions = {
  tests: SnesFlagInputTests;
  previous_mask: number;
  endpoint_partition?: SnesArithmeticEndpointPartition;
  preserve_bit_nv?: true;
  /** Retain physical A.high as an original input/zero coordinate for byte BIT-family operations. */
  retain_input_high?: true;
};
export type SnesBitOperationResult = {
  bits: SnesBits;
  flag_transition: SnesFlagTransition;
  /** Guaranteed same-position byte copies, low=1/high=2. Unary shifts make no
   * copy claim: this is not a complete general expression-equivalence test.
   */
  unchanged: { input: number; operand: number };
  /** An original-coordinate zero expression over the actual tested input, not a
   * claim about the observed operand. Present only for BIT/TSB/TRB.
   */
  zero_test?: SnesZeroPredicate;
  /** Original tested coordinates are a physical word; the operation still uses count. */
  zero_test_width?: false;
};

/** One DP produces written bits, actual old/fresh flags, guaranteed copies and
 * original tested-zero tables. A paired group has at most four independent
 * current endpoint bits (16 choices), 32 flag/tested-zero prefixes and 16 old
 * rows. Two possible old-test contributions give at most 131072 local updates.
 * No complete unknown byte or word products are expanded. Tested word operations
 * pair their byte offsets so original products and BIT N/V guards stay together.
 */
export const snesBitOperation = (
  operation: SnesBitOperation,
  input: SnesBits,
  operand: SnesBits,
  count: 8 | 16,
  options: SnesBitOperationOptions,
): SnesBitOperationResult => {
  const qualified = createSnesArithmeticInput(
      options.tests,
      options.previous_mask,
      "old",
      options.endpoint_partition,
    ),
    tests = qualified.tests,
    partition = qualified.endpoint_partition ?? [0, 1, 2, 3],
    transition = Array<number>(16).fill(0),
    full = count === 8 ? 255 : 65535,
    binary = ["AND", "ORA", "EOR", "BIT", "TSB", "TRB"].includes(operation),
    tested = ["BIT", "TSB", "TRB"].includes(operation),
    retainInputHigh =
      options.retain_input_high === true && count === 8 && tested,
    inputFull = retainInputHigh ? 65535 : full,
    known_mask = (input.known_mask | tests.known.known_mask) & inputFull,
    value =
      ((input.value & input.known_mask) |
        (tests.known.value & tests.known.known_mask)) &
      known_mask,
    memoryBit = operation === "BIT" && !options.preserve_bit_nv,
    left = operation === "ASL" || operation === "ROL",
    active = retainInputHigh
      ? [0, 1, 2]
      : count === 8
        ? binary
          ? [0, 2]
          : [0]
        : binary
          ? [0, 1, 2, 3]
          : [0, 1],
    crossed =
      retainInputHigh ||
      (count === 16 &&
        (tested ||
          (tests.zero !== null && "kind" in tests.zero && tests.zero.paired) ||
          active.some(
            (position) =>
              position % 2 === 0 &&
              active.some(
                (other) =>
                  other % 2 === 1 && partition[position] === partition[other],
              ),
          ))),
    groups = Array.from({ length: crossed ? 8 : count }, (_, offset) => {
      const positions = crossed
          ? active
          : active.filter((position) => position % 2 === (offset < 8 ? 0 : 1)),
        labels = [
          ...new Set(positions.map((position) => partition[position]!)),
        ];
      return { offset, positions, labels };
    });
  type Prefix = {
    bits: SnesBits;
    input: number;
    operand: number;
    zero_tables?: SnesBitJoint["tables"];
  };
  const mergeTables = (
    a: SnesBitJoint["tables"],
    b: SnesBitJoint["tables"],
  ): SnesBitJoint["tables"] =>
    a.map((entry, offset) => {
      const next = b[offset]!;
      return typeof entry === "number" && typeof next === "number"
        ? entry | next
        : [
            (typeof entry === "number" ? entry : entry[0]) |
              (typeof next === "number" ? next : next[0]),
            (typeof entry === "number" ? entry : entry[1]) |
              (typeof next === "number" ? next : next[1]),
          ];
    }) as SnesBitJoint["tables"];
  const common = (a: Prefix | undefined, b: Prefix): Prefix =>
    a === undefined
      ? b
      : {
          bits: snesCommonBits(a.bits, b.bits),
          input: a.input & b.input,
          operand: a.operand & b.operand,
          ...(a.zero_tables === undefined || b.zero_tables === undefined
            ? {}
            : { zero_tables: mergeTables(a.zero_tables, b.zero_tables) }),
        };
  let result: Prefix | undefined;
  if (
    ((input.value ^ tests.known.value) &
      input.known_mask &
      tests.known.known_mask &
      inputFull) ===
    0
  )
    for (let old = 0; old < 16; old++) {
      if ((options.previous_mask & (1 << old)) === 0) continue;
      const negative = Number((old & 4) !== 0);
      if ((tests.negative_values & (1 << negative)) === 0) continue;
      const outside = snesZeroInputInitial(
          tests.zero,
          negative,
          (old & 8) !== 0,
        ),
        fill = (operation === "ROL" || operation === "ROR") && (old & 1) !== 0,
        inserted = binary ? 0 : left ? 1 : 1 << (count - 1),
        initialBits = { known_mask: inserted, value: fill ? inserted : 0 };
      let states: (Prefix | undefined)[] = Array(32);
      for (let contribution = 0; contribution < 2; contribution++)
        if ((outside & (1 << contribution)) !== 0) {
          const initial =
            (operation === "TSB" ||
            operation === "TRB" ||
            (operation === "BIT" && !memoryBit)
              ? old & 13
              : binary
                ? old & 9
                : old & 8) |
            (operation === "ROR" && fill ? 4 : 0) |
            (fill ? 0 : 2) |
            (contribution === 0 ? 16 : 0);
          states[initial] = {
            bits: initialBits,
            input: binary ? (count === 8 ? 1 : 3) : 0,
            operand: binary ? (count === 8 ? 1 : 3) : 0,
            ...(tested
              ? {
                  zero_tables: [
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    memoryBit ? [0, 0] : 0,
                    memoryBit ? [0, 0] : 0,
                  ] as SnesBitJoint["tables"],
                }
              : {}),
          };
        }
      for (const group of groups) {
        const next: (Prefix | undefined)[] = Array(32);
        for (let pattern = 0; pattern < 1 << group.labels.length; pattern++) {
          const selected = Array<number>(4).fill(0);
          let admitted = true;
          for (const position of group.positions) {
            const bit = crossed
                ? group.offset + 8 * (position % 2)
                : group.offset,
              mask = 1 << bit,
              digit =
                (pattern >>> group.labels.indexOf(partition[position]!)) & 1,
              bounds = position < 2 ? { known_mask, value } : operand;
            selected[position] = digit;
            if (
              ((bounds.known_mask & mask) !== 0 &&
                digit !== Number((bounds.value & mask) !== 0)) ||
              (position < 2 &&
                (tests.negative_mask & mask) !== 0 &&
                digit !== negative)
            ) {
              admitted = false;
              break;
            }
          }
          if (!admitted) continue;
          let clear = 31,
            set = 0,
            outputMask = 0,
            outputValue = 0,
            sameInput = count === 8 ? 1 : 3,
            sameOperand = sameInput,
            testedContribution = 0,
            groupMask = 0,
            groupValue = 0;
          for (const position of group.positions.filter(
            (position) => position < 2,
          )) {
            const bit = crossed ? group.offset + 8 * position : group.offset,
              mask = 1 << bit,
              av = selected[position]!;
            groupMask |= mask;
            groupValue |= av << bit;
            // Hidden AH qualifies old tests and the historical input pair only.
            // It has no byte result or inactive RHS-high operand.
            if (retainInputHigh && position === 1) continue;
            const bv = selected[position + 2]!,
              output = binary
                ? operation === "AND" || operation === "BIT"
                  ? av & bv
                  : operation === "ORA" || operation === "TSB"
                    ? av | bv
                    : operation === "TRB"
                      ? bv & (av ^ 1)
                      : av ^ bv
                : av,
              flagOutput = tested ? av & bv : output,
              destination = binary ? bit : left ? bit + 1 : bit - 1;
            if (destination >= 0 && destination < count) {
              outputMask |= 1 << destination;
              outputValue |= output << destination;
              if (flagOutput !== 0) clear &= ~2;
            }
            if (memoryBit) {
              if (bit === count - 1) {
                clear &= ~4;
                set |= bv << 2;
              }
              if (bit === count - 2) {
                clear &= ~8;
                set |= bv << 3;
              }
            } else if (!tested && destination === count - 1) {
              clear &= ~4;
              set |= output << 2;
            }
            if (!binary && (left ? bit === count - 1 : bit === 0)) {
              clear &= ~1;
              set |= av;
            }
            if (output !== av) sameInput &= ~(1 << position);
            if (output !== bv) sameOperand &= ~(1 << position);
            testedContribution |= flagOutput;
          }
          const contributions = snesZeroInputContribution(
            tests.zero,
            negative,
            (old & 8) !== 0,
            groupValue,
            groupMask,
          );
          let localTables: SnesBitJoint["tables"] | undefined;
          if (tested) {
            const offset = group.offset,
              row =
                selected[0]! |
                ((count === 8 && !retainInputHigh ? 0 : selected[1]!) << 1),
              packed = (1 << testedContribution) << (2 * row),
              term =
                count === 8 && !retainInputHigh
                  ? packed | (packed << 4)
                  : packed;
            localTables = [
              0,
              0,
              0,
              0,
              0,
              0,
              memoryBit ? [0, 0] : 0,
              memoryBit ? [0, 0] : 0,
            ];
            if (memoryBit && (offset === 6 || offset === 7)) {
              const flag = selected[count === 8 ? 2 : 3]!;
              localTables[offset] = flag === 0 ? [term, 0] : [0, term];
            } else localTables[offset] = term;
          }
          for (let state = 0; state < 32; state++) {
            const prefix = states[state];
            if (prefix === undefined) continue;
            const fresh = (state & clear) | set,
              payload = {
                bits: {
                  known_mask: prefix.bits.known_mask | outputMask,
                  value: prefix.bits.value | outputValue,
                },
                input: prefix.input & sameInput,
                operand: prefix.operand & sameOperand,
                ...(prefix.zero_tables === undefined ||
                localTables === undefined
                  ? {}
                  : {
                      zero_tables: mergeTables(prefix.zero_tables, localTables),
                    }),
              };
            for (let contribution = 0; contribution < 2; contribution++)
              if ((contributions & (1 << contribution)) !== 0) {
                const target = contribution === 0 ? fresh : fresh & ~16;
                next[target] = common(next[target], payload);
              }
          }
        }
        states = next;
      }
      for (let state = 0; state < 32; state++) {
        const prefix = states[state];
        if (
          prefix !== undefined &&
          (tests.zero === null || ((state & 16) !== 0) === ((old & 2) !== 0))
        ) {
          transition[old]! |= 1 << (state & 15);
          result = common(result, prefix);
        }
      }
    }
  const tables = result?.zero_tables;
  if (tables !== undefined && memoryBit) {
    const produced = transition.reduce((mask, rows) => mask | rows, 0);
    for (const offset of [6, 7] as const) {
      const entry = tables[offset];
      if (typeof entry === "number") continue;
      const flag = offset === 6 ? 8 : 4;
      let values = 0;
      for (let row = 0; row < 16; row++)
        if ((produced & (1 << row)) !== 0)
          values |= 1 << Number((row & flag) !== 0);
      if (values === 1 || values === 2)
        tables[offset] = entry[values === 1 ? 0 : 1];
    }
  }
  const normalized =
    tables === undefined
      ? undefined
      : normalizeSnesBitJoint(tables, count === 8 && !retainInputHigh);
  return {
    bits: result?.bits ?? { known_mask: 0, value: 0 },
    flag_transition: transition,
    unchanged: { input: result?.input ?? 0, operand: result?.operand ?? 0 },
    ...(normalized?.possible
      ? {
          zero_test: normalized.zero,
          ...(retainInputHigh ? { zero_test_width: false as const } : {}),
        }
      : {}),
  };
};

/** Apply the complete architectural write set to the actual old/fresh relation. */
export const snesFlagSupportImage = (
  previousMask: number,
  writtenMask: number,
  transition: SnesFlagTransition,
): number => {
  let mask = 0;
  for (let previous = 0; previous < 16; previous++) {
    if ((previousMask & (1 << previous)) === 0) continue;
    for (let produced = 0; produced < 16; produced++)
      if ((transition[previous]! & (1 << produced)) !== 0)
        mask |= 1 << ((previous & ~writtenMask) | (produced & writtenMask));
  }
  return mask;
};

/** Scalar facts remain at their owners; the common closure filters this image once. */
export const writeSnesConditionSupport = (
  owner: SnesConditionSupportOwner,
  previousMask: number,
  writtenMask: number,
  transition: SnesFlagTransition,
  origin_state: number,
): void => {
  owner.condition_support = {
    origin_state,
    allowed_mask: snesFlagSupportImage(previousMask, writtenMask, transition),
  };
};

export const constrainSnesConditionSupport = (
  support: SnesConditionSupport | undefined,
  flags: Flags,
):
  | { possible: false }
  | {
      possible: true;
      flags: SnesConditionFlags;
      carry: boolean | null;
      support: SnesConditionSupport | undefined;
    } => {
  if (support === undefined)
    return {
      possible: true,
      flags: {
        negative: flags.negative,
        zero: flags.zero,
        overflow: flags.overflow,
      },
      carry: flags.carry,
      support: undefined,
    };
  const allowed = support.allowed_mask & snesFlagSupportForFlags(flags);
  if (allowed === 0) return { possible: false };
  const common: Flags = { ...flags };
  for (const field of fields) {
    let values = 0;
    for (let row = 0; row < 16; row++)
      if ((allowed & (1 << row)) !== 0)
        values |= 1 << Number((row & SNES_CONDITION_SUPPORT_BITS[field]) !== 0);
    common[field] = values === 1 ? false : values === 2 ? true : null;
  }
  return {
    possible: true,
    flags: {
      negative: common.negative,
      zero: common.zero,
      overflow: common.overflow,
    },
    carry: common.carry,
    support:
      allowed === snesFlagSupportForFlags(common)
        ? undefined
        : { origin_state: support.origin_state, allowed_mask: allowed },
  };
};

export const snesConditionSupportKey = (
  support: SnesConditionSupport | undefined,
  provenance = false,
): unknown =>
  support === undefined
    ? null
    : provenance
      ? [support.origin_state, support.allowed_mask]
      : support.allowed_mask;
