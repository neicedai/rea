import {
  snesValueDomainCursor,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import { z } from "zod";
import type { SnesConditionFlags } from "./snesConditionFlags.js";
import type {
  SnesFlagInputTests,
  SnesFlagTransition,
} from "./snesConditionSupport.js";
import {
  snesZeroInputInitial,
  snesZeroInputContribution,
} from "./snesZeroPredicate.js";

/** Per-byte facts identify the examined instruction output or logical qualification establishing their known bits. */
export const snesByteFactsSchema = z
  .strictObject({
    known_mask: z.number().int().min(1).max(255),
    value: z.number().int().min(0).max(255),
    origin_state: z.number().int().nonnegative(),
    origin_byte: z.number().int().min(0).max(1),
  })
  .superRefine((facts, ctx) => {
    if ((facts.value & ~facts.known_mask) !== 0)
      ctx.addIssue({
        code: "custom",
        message: "Unknown byte bits must have zero placeholders.",
      });
  });
export type SnesByteFacts = z.infer<typeof snesByteFactsSchema>;
export type SnesBits = {
  known_mask: number;
  value: number;
  origin_state?: number;
  origin_byte?: number;
};
export const snesUnknownBits = (): SnesBits => ({ known_mask: 0, value: 0 });
export const snesValueBits = (
  value: number | null,
  facts?: SnesByteFacts | null,
): SnesBits =>
  value === null ? (facts ?? snesUnknownBits()) : { known_mask: 255, value };
export const snesBitsValue = (bits: SnesBits): number | null =>
  bits.known_mask === 255 ? bits.value : null;
export const snesByteFacts = (
  bits: SnesBits,
  state: number,
  byte: number,
): SnesByteFacts | null =>
  bits.known_mask === 0
    ? null
    : {
        known_mask: bits.known_mask & 255,
        value: bits.value & bits.known_mask & 255,
        origin_state: bits.origin_state ?? state,
        origin_byte: bits.origin_byte ?? byte,
      };
/** Copies may retain an existing witness; they never choose a missing producer. */
export const copySnesByteFacts = (bits: SnesBits): SnesByteFacts | null =>
  bits.origin_state === undefined || bits.origin_byte === undefined
    ? null
    : snesByteFacts(bits, bits.origin_state, bits.origin_byte);
export const snesBitsFlag = (bits: SnesBits, mask: number): boolean | null =>
  (bits.known_mask & mask) === 0 ? null : (bits.value & mask) !== 0;
export const snesCommonBits = (left: SnesBits, right: SnesBits): SnesBits => {
  const known_mask =
    left.known_mask & right.known_mask & ~(left.value ^ right.value);
  return { known_mask, value: left.value & known_mask };
};
export type SnesLogicalOperation = "AND" | "ORA" | "EOR";
export const snesLogicalBits = (
  operation: SnesLogicalOperation,
  left: SnesBits,
  right: SnesBits,
): SnesBits => {
  const zeros =
    operation === "AND"
      ? (left.known_mask & ~left.value) | (right.known_mask & ~right.value)
      : left.known_mask & ~left.value & (right.known_mask & ~right.value);
  const ones =
    operation === "AND" ? left.value & right.value : left.value | right.value;
  if (operation === "EOR") {
    const known_mask = left.known_mask & right.known_mask;
    return { known_mask, value: (left.value ^ right.value) & known_mask };
  }
  const known_mask = (zeros | ones) & 255;
  return { known_mask, value: ones & known_mask & 255 };
};
export const snesInvertBits = (bits: SnesBits): SnesBits => ({
  known_mask: bits.known_mask,
  value: ~bits.value & bits.known_mask,
});
export const snesWordBits = (bytes: readonly SnesBits[]): SnesBits => ({
  known_mask: (bytes[0]?.known_mask ?? 0) | ((bytes[1]?.known_mask ?? 0) << 8),
  value: (bytes[0]?.value ?? 0) | ((bytes[1]?.value ?? 0) << 8),
});
export const snesSplitBits = (bits: SnesBits): [SnesBits, SnesBits] => [
  { known_mask: bits.known_mask & 255, value: bits.value & 255 },
  {
    known_mask: (bits.known_mask >>> 8) & 255,
    value: (bits.value >>> 8) & 255,
  },
];
export const snesBitsNz = (
  bytes: readonly SnesBits[],
  width: boolean | null,
): { negative: boolean | null; zero: boolean | null } => {
  const evaluate = (narrow: boolean) => {
    const bits = narrow ? (bytes[0] ?? snesUnknownBits()) : snesWordBits(bytes);
    const full = narrow ? 255 : 65535;
    return {
      negative: snesBitsFlag(bits, narrow ? 128 : 32768),
      zero: bits.value !== 0 ? false : bits.known_mask === full ? true : null,
    };
  };
  if (width !== null) return evaluate(width);
  const a = evaluate(true),
    b = evaluate(false);
  return {
    negative: a.negative === b.negative ? a.negative : null,
    zero: a.zero === b.zero ? a.zero : null,
  };
};

export type SnesArithmeticEndpointClass = 0 | 1 | 2 | 3;
export type SnesArithmeticEndpointPartition = readonly [
  SnesArithmeticEndpointClass,
  SnesArithmeticEndpointClass,
  SnesArithmeticEndpointClass,
  SnesArithmeticEndpointClass,
];
export type SnesArithmeticOptions = {
  equal_input_bytes?: true;
  decimal?: true;
  input?: never;
};
export type SnesArithmeticInput = {
  tests: Omit<SnesFlagInputTests, "equal_input_bytes">;
  previous_mask: number;
  carry_source: "old" | "argument";
  /** Admitted actual LHS values at this operation width, independent of P/frame identity. */
  value_domain?: SnesValueDomain;
  endpoint_partition?: SnesArithmeticEndpointPartition;
};
/** Lowers current lhs equality once; the engine consumes only the endpoint partition.
 * Explicit endpoints come from the complete actual operand owner. Joining the
 * already proved lhs equality preserves it without giving class labels authority.
 */
export const createSnesArithmeticInput = (
  tests: SnesFlagInputTests,
  previous_mask: number,
  carry_source: SnesArithmeticInput["carry_source"],
  endpoint_partition?: SnesArithmeticEndpointPartition,
): SnesArithmeticInput => {
  const { equal_input_bytes, ...qualified } = tests;
  let partition = endpoint_partition;
  if (equal_input_bytes) {
    if (partition === undefined) partition = [0, 0, 1, 2];
    else {
      const from = partition[1],
        to = partition[0];
      const labels = partition.map((label) => (label === from ? to : label));
      const first = new Map<number, SnesArithmeticEndpointClass>();
      const canonical = labels.map((label) => {
        let value = first.get(label);
        if (value === undefined) {
          value =
            first.size === 0
              ? 0
              : first.size === 1
                ? 1
                : first.size === 2
                  ? 2
                  : 3;
          first.set(label, value);
        }
        return value;
      });
      partition = [canonical[0]!, canonical[1]!, canonical[2]!, canonical[3]!];
    }
  }
  return {
    tests: qualified,
    previous_mask,
    carry_source,
    ...(partition === undefined ? {} : { endpoint_partition: partition }),
  };
};
export type SnesQualifiedArithmeticOptions = {
  input: SnesArithmeticInput;
  decimal?: true;
  equal_input_bytes?: never;
};
export type SnesArithmeticResult = {
  bits: SnesBits;
  carry: boolean | null;
  conditions: SnesConditionFlags;
  flag_support: number;
};
export type SnesQualifiedArithmeticResult = SnesArithmeticResult & {
  flag_transition: SnesFlagTransition;
};

/** Canonical input endpoints are lhs.low/lhs.high/rhs.low/rhs.high.
 * Old-P qualification precedes endpoint known-bit meets. Cross-byte classes
 * choose two carry lanes; no cross-byte class uses ordinary serial digits.
 * A finite word input forces paired lanes in its eight paired-bit cursor order.
 * Prefixes merge only at the same cursor/carry/zero state. Partial decimal RHS
 * transitions share local summaries across cursors; scalar operand products are
 * never enumerated. Result payload/support share terminal cursor/c8/old-Z admission.
 */
export function snesAddBits(
  left: SnesBits,
  right: SnesBits,
  carry: boolean | null,
  subtract: boolean,
  count: 8 | 16,
  options: SnesQualifiedArithmeticOptions,
): SnesQualifiedArithmeticResult;
export function snesAddBits(
  left: SnesBits,
  right: SnesBits,
  carry: boolean | null,
  subtract: boolean,
  count: 8 | 16,
  options?: SnesArithmeticOptions,
): SnesArithmeticResult;
export function snesAddBits(
  left: SnesBits,
  right: SnesBits,
  carry: boolean | null,
  subtract: boolean,
  count: 8 | 16,
  options: SnesArithmeticOptions | SnesQualifiedArithmeticOptions = {},
): SnesArithmeticResult | SnesQualifiedArithmeticResult {
  const valueDomain = options.input?.value_domain;
  if (valueDomain !== undefined && valueDomain.width !== count)
    throw new RangeError(
      "Arithmetic value domain width must match the operation",
    );
  const input = options.input,
    tests = input?.tests,
    full = count === 8 ? 255 : 65535,
    known_mask = (left.known_mask | (tests?.known.known_mask ?? 0)) & full,
    value =
      ((left.value & left.known_mask) |
        ((tests?.known.value ?? 0) & (tests?.known.known_mask ?? 0))) &
      known_mask,
    conflict =
      valueDomain?.root === 0 ||
      ((left.value ^ (tests?.known.value ?? 0)) &
        left.known_mask &
        (tests?.known.known_mask ?? 0) &
        full) !==
        0,
    // The legacy option is lowered once; qualified tests never own equality.
    endpointPartition =
      input?.endpoint_partition ??
      (input === undefined && options.equal_input_bytes
        ? ([0, 0, 1, 2] as const)
        : ([0, 1, 2, 3] as const)),
    active = count === 8 ? [0, 2] : [0, 1, 2, 3],
    crossed =
      count === 16 &&
      (valueDomain !== undefined ||
        (tests?.zero != null && "kind" in tests.zero && tests.zero.paired) ||
        active.some(
          (position) =>
            position % 2 === 0 &&
            active.some(
              (other) =>
                other % 2 === 1 &&
                endpointPartition[position] === endpointPartition[other],
            ),
        )),
    lanes = crossed ? 2 : 1,
    digitWidth = options.decimal ? 4 : 1,
    digitMask = (1 << digitWidth) - 1,
    digitSign = 1 << (digitWidth - 1),
    zeroBit = 1 << lanes,
    testedZeroBit = tests?.zero == null ? 0 : zeroBit << 1,
    stateCount = zeroBit * (testedZeroBit === 0 ? 2 : 4),
    limit = lanes === 2 ? 8 : count,
    join = (a: SnesBits | undefined, b: SnesBits) =>
      a === undefined ? b : snesCommonBits(a, b),
    transition = input === undefined ? undefined : Array<number>(16).fill(0);
  type Domain = {
    left: SnesBits;
    right: SnesBits;
    carry: boolean | null;
    zero: boolean | null;
    outside: number;
    negative: number;
    overflow: number;
    rows: number[];
  };
  // Meet every active occurrence of a class after old-row N/known qualification.
  const closeEndpoints = (
    lhs: SnesBits,
  ): readonly [SnesBits, SnesBits] | null => {
    const bounds = [
      { known_mask: lhs.known_mask & 255, value: lhs.value & 255 },
      {
        known_mask: (lhs.known_mask >>> 8) & 255,
        value: (lhs.value >>> 8) & 255,
      },
      { known_mask: right.known_mask & 255, value: right.value & 255 },
      {
        known_mask: (right.known_mask >>> 8) & 255,
        value: (right.value >>> 8) & 255,
      },
    ];
    const classes = new Map<number, SnesBits>();
    for (const position of active) {
      const label = endpointPartition[position]!,
        bound = bounds[position]!,
        previous = classes.get(label) ?? { known_mask: 0, value: 0 };
      if (
        ((previous.value ^ bound.value) &
          previous.known_mask &
          bound.known_mask) !==
        0
      )
        return null;
      const mask = previous.known_mask | bound.known_mask;
      classes.set(label, {
        known_mask: mask,
        value:
          ((previous.value & previous.known_mask) |
            (bound.value & bound.known_mask)) &
          mask,
      });
    }
    const closed = bounds.map((bound, position) =>
      active.includes(position)
        ? classes.get(endpointPartition[position]!)!
        : bound,
    );
    return [
      {
        known_mask:
          (closed[0]!.known_mask | (closed[1]!.known_mask << 8)) & full,
        value: (closed[0]!.value | (closed[1]!.value << 8)) & full,
      },
      {
        known_mask:
          (closed[2]!.known_mask | (closed[3]!.known_mask << 8)) & full,
        value: (closed[2]!.value | (closed[3]!.value << 8)) & full,
      },
    ];
  };
  const domains = new Map<string, Domain>();
  if (!conflict)
    for (let old = 0; old < (input === undefined ? 1 : 16); old++) {
      if (input !== undefined && (input.previous_mask & (1 << old)) === 0)
        continue;
      const negative = Number((old & 4) !== 0),
        inputCarry = input?.carry_source === "old" ? (old & 1) !== 0 : carry,
        negativeMask = (tests?.negative_mask ?? 0) & full,
        signValue = negative === 0 ? 0 : negativeMask;
      if (
        (tests !== undefined &&
          (tests.negative_values & (1 << negative)) === 0) ||
        (input?.carry_source === "old" &&
          carry !== null &&
          inputCarry !== carry) ||
        ((value ^ signValue) & known_mask & negativeMask) !== 0
      )
        continue;
      const closed = closeEndpoints({
        known_mask: known_mask | negativeMask,
        value: (value & ~negativeMask) | signValue,
      });
      if (closed === null) continue;
      const zero = tests?.zero == null ? null : (old & 2) !== 0,
        overflow = Number((old & 8) !== 0),
        outside = snesZeroInputInitial(tests?.zero, negative, overflow),
        zeroSignature =
          tests?.zero != null && "kind" in tests.zero
            ? tests.zero.tables[negative + 2 * overflow]!.join(":")
            : "",
        key = `${closed[0].known_mask}:${closed[0].value}:${closed[1].known_mask}:${closed[1].value}:${inputCarry}:${zero}:${outside}:${zeroSignature}`,
        domain = domains.get(key);
      if (domain === undefined)
        domains.set(key, {
          left: closed[0],
          right: closed[1],
          carry: inputCarry,
          zero,
          outside,
          negative,
          overflow,
          rows: [old],
        });
      else domain.rows.push(old);
    }
  let bits: SnesBits | undefined,
    flag_support = 0;
  type LocalOutput = { bits: SnesBits; support: number };
  type LocalGroup = { value: number; states: Map<number, LocalOutput>[] };
  for (const domain of domains.values()) {
    const localTables = new Map<number, Map<number, LocalGroup>>();
    let support = 0;
    for (let guessed = 0; guessed < (lanes === 2 ? 2 : 1); guessed++) {
      let states = new Map<number, (SnesBits | undefined)[]>();
      const initial: (SnesBits | undefined)[] = Array(stateCount);
      for (const inputCarry of domain.carry === null
        ? [0, 1]
        : [Number(domain.carry)])
        for (let contribution = 0; contribution < 2; contribution++)
          if ((domain.outside & (1 << contribution)) !== 0)
            initial[
              inputCarry +
                (lanes === 2 ? 2 * guessed : 0) +
                zeroBit +
                (contribution === 0 ? testedZeroBit : 0)
            ] = { known_mask: 0, value: 0 };
      states.set(valueDomain?.root ?? 1, initial);
      for (let offset = 0; offset < limit; offset += digitWidth) {
        const positions =
            lanes === 2 ? [0, 1, 2, 3] : offset < 8 ? [0, 2] : [1, 3],
          labels = [
            ...new Set(
              positions.map((position) => endpointPartition[position]!),
            ),
          ],
          shiftOf = (position: number) =>
            lanes === 2 ? offset + 8 * (position % 2) : offset,
          sourceOf = (position: number) =>
            position < 2 ? domain.left : domain.right,
          choices = labels.map((label) =>
            Array.from({ length: digitMask + 1 }, (_, digit) => digit).filter(
              (digit) =>
                positions
                  .filter((position) => endpointPartition[position] === label)
                  .every((position) => {
                    const source = sourceOf(position),
                      shift = shiftOf(position),
                      mask = (source.known_mask >>> shift) & digitMask;
                    return (digit & mask) === ((source.value >>> shift) & mask);
                  }),
            ),
          ),
          selected = Array<number>(4).fill(0);
        const next = new Map<number, (SnesBits | undefined)[]>(),
          cachedLocal = localTables.get(offset),
          groups =
            valueDomain === undefined ||
            !options.decimal ||
            domain.right.known_mask === full
              ? null
              : (cachedLocal ?? new Map<number, LocalGroup>()),
          localPrefixes =
            groups === null
              ? states
              : new Map<number, (SnesBits | undefined)[]>([
                  [
                    1,
                    Array.from({ length: stateCount }, () => ({
                      known_mask: 0,
                      value: 0,
                    })),
                  ],
                ]);
        const consume = (digits: readonly number[]): void => {
          const leftPositions = positions.filter((position) => position < 2),
            groupValue = leftPositions.reduce(
              (value, position) =>
                value | (digits[position]! << shiftOf(position)),
              0,
            ),
            groupMask = leftPositions.reduce(
              (mask, position) => mask | (digitMask << shiftOf(position)),
              0,
            ),
            contributions = snesZeroInputContribution(
              tests?.zero,
              domain.negative,
              domain.overflow,
              groupValue,
              groupMask,
            );
          let group = groups?.get(groupValue);
          if (groups !== null && group === undefined) {
            group = {
              value: groupValue,
              states: Array.from({ length: stateCount }, () => new Map()),
            };
            groups.set(groupValue, group);
          }
          for (const [reference, prefixes] of groups === null
            ? states
            : localPrefixes) {
            let cursor = reference;
            if (groups === null && valueDomain !== undefined)
              for (let bit = 0; bit < digitWidth && cursor !== 0; bit++)
                cursor = snesValueDomainCursor(
                  valueDomain,
                  cursor,
                  offset + bit,
                  ((digits[0]! >>> bit) & 1) |
                    (lanes === 2 ? ((digits[1]! >>> bit) & 1) << 1 : 0),
                );
            if (cursor === 0) continue;
            let outputs = next.get(cursor);
            if (outputs === undefined) {
              outputs = Array(stateCount);
              next.set(cursor, outputs);
            }
            for (let state = 0; state < prefixes.length; state++) {
              const previous = prefixes[state];
              if (previous === undefined) continue;
              let destination = state & testedZeroBit,
                zero = (state & zeroBit) !== 0,
                known_mask = previous.known_mask,
                value = previous.value,
                topOutput = 0,
                topOverflow = false;
              for (let lane = 0; lane < lanes; lane++) {
                const position = lanes === 2 ? lane : offset < 8 ? 0 : 1,
                  shift = shiftOf(position),
                  a = digits[position]!,
                  operand = digits[position + 2]!,
                  b = subtract ? operand ^ digitMask : operand,
                  raw = a + b + ((state >>> lane) & 1),
                  adjusted = options.decimal
                    ? raw + (subtract ? (raw <= 15 ? -6 : 0) : raw > 9 ? 6 : 0)
                    : raw,
                  digit = adjusted & digitMask;
                destination |= Number(adjusted > digitMask) << lane;
                zero &&= digit === 0;
                known_mask |= digitMask << shift;
                value |= digit << shift;
                if (lane === lanes - 1) {
                  topOutput = digit;
                  topOverflow = (~(a ^ b) & (a ^ raw) & digitSign) !== 0;
                }
              }
              destination |= zero ? zeroBit : 0;
              for (let contribution = 0; contribution < 2; contribution++)
                if ((contributions & (1 << contribution)) !== 0) {
                  const fresh =
                    contribution === 0
                      ? destination
                      : destination & ~testedZeroBit;
                  const localSupport =
                    1 <<
                    (((fresh >>> (lanes - 1)) & 1) |
                      (zero ? 2 : 0) |
                      ((topOutput & digitSign) !== 0 ? 4 : 0) |
                      (topOverflow ? 8 : 0));
                  if (group === undefined)
                    outputs[fresh] = join(outputs[fresh], {
                      known_mask,
                      value,
                    });
                  else {
                    const previous = group.states[state]!.get(fresh);
                    group.states[state]!.set(fresh, {
                      bits: join(previous?.bits, { known_mask, value }),
                      support: (previous?.support ?? 0) | localSupport,
                    });
                  }
                  if (
                    groups === null &&
                    offset === limit - digitWidth &&
                    (lanes === 1 || (fresh & 1) === guessed) &&
                    (domain.zero === null ||
                      ((fresh & testedZeroBit) !== 0) === domain.zero)
                  )
                    support |=
                      1 <<
                      (((fresh >>> (lanes - 1)) & 1) |
                        (zero ? 2 : 0) |
                        ((topOutput & digitSign) !== 0 ? 4 : 0) |
                        (topOverflow ? 8 : 0));
                }
            }
          }
        };
        // At most four nibble variables: stream all admitted local choices,
        // never allocate their (up to 65536-entry) Cartesian product.
        const enumerate = (index: number): void => {
          if (index === labels.length) {
            consume(selected);
            return;
          }
          for (const digit of choices[index]!) {
            for (const position of positions)
              if (endpointPartition[position] === labels[index])
                selected[position] = digit;
            enumerate(index + 1);
          }
        };
        if (groups === null || cachedLocal === undefined) enumerate(0);
        if (groups !== null) {
          localTables.set(offset, groups);
          next.clear();
          for (const [reference, prefixes] of states)
            for (const group of groups.values()) {
              let cursor = reference;
              for (let bit = 0; bit < digitWidth && cursor !== 0; bit++)
                cursor = snesValueDomainCursor(
                  valueDomain!,
                  cursor,
                  offset + bit,
                  ((group.value >>> (offset + bit)) & 1) |
                    (lanes === 2
                      ? ((group.value >>> (offset + 8 + bit)) & 1) << 1
                      : 0),
                );
              if (cursor === 0) continue;
              let outputs = next.get(cursor);
              if (outputs === undefined) {
                outputs = Array(stateCount);
                next.set(cursor, outputs);
              }
              for (let state = 0; state < prefixes.length; state++) {
                const previous = prefixes[state];
                if (previous === undefined) continue;
                for (const [fresh, local] of group.states[state]!) {
                  outputs[fresh] = join(outputs[fresh], {
                    known_mask: previous.known_mask | local.bits.known_mask,
                    value: previous.value | local.bits.value,
                  });
                  if (
                    offset === limit - digitWidth &&
                    (lanes === 1 || (fresh & 1) === guessed) &&
                    (domain.zero === null ||
                      ((fresh & testedZeroBit) !== 0) === domain.zero)
                  )
                    support |= local.support;
                }
              }
            }
        }
        states = next;
      }
      for (const [reference, prefixes] of states)
        for (let state = 0; state < prefixes.length; state++)
          if (
            reference !== 0 &&
            (lanes === 1 || (state & 1) === guessed) &&
            (domain.zero === null ||
              ((state & testedZeroBit) !== 0) === domain.zero) &&
            prefixes[state] !== undefined
          )
            bits = join(bits, prefixes[state]!);
    }
    flag_support |= support;
    if (transition !== undefined)
      for (const row of domain.rows) transition[row] = support;
  }
  const flag = (mask: number): boolean | null => {
    let possibilities = 0;
    for (let row = 0; row < 16; row++)
      if ((flag_support & (1 << row)) !== 0)
        possibilities |= 1 << Number((row & mask) !== 0);
    return possibilities === 1 ? false : possibilities === 2 ? true : null;
  };
  const result = {
    bits: bits ?? { known_mask: 0, value: 0 },
    flag_support,
    carry: flag(1),
    conditions: { negative: flag(4), zero: flag(2), overflow: flag(8) },
  };
  return transition === undefined
    ? result
    : { ...result, flag_transition: transition };
}
