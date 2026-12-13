import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesInstruction } from "./snesCpu.js";
import { snesDataOperandWidth, snesDataOperation } from "./snesOperandWidth.js";
import { snesDecimalBits } from "./snesArithmetic.js";
import {
  snesFlagSupportForBits,
  snesFlagSupportForFlags,
  snesBitOperation,
  snesCurrentFlagSupportMask,
  snesFlagSupportImage,
  snesIndependentFlagTransition,
  constrainSnesConditionSupport,
  type SnesFlagTransition,
  type SnesBitOperation,
} from "./snesConditionSupport.js";
import type { SnesZeroPredicate } from "./snesZeroPredicate.js";
import { snesRegisterImage } from "./snesRegisterImage.js";
import type { SnesRegisterResultImage } from "./snesRegisterImageData.js";
import { snesRegisterLogicalImage } from "./snesRegisterLogicalImage.js";
import { snesRegisterCompareFlags } from "./snesRegisterCompareFlags.js";
import { snesRegisterArithmeticResult } from "./snesRegisterArithmeticResult.js";
import { snesRegisterBitTestTransition } from "./snesRegisterBitTestTransition.js";
import { snesValueFlagInputTests } from "./snesValuePredicate.js";
import {
  normalizeSnesCompareOperandPartition,
  type SnesCompareOperandPartition,
} from "./snesComparePredicate.js";
import {
  commonSnesValueTranslations,
  completeSnesValueTranslation,
  knownSnesValueTranslation,
  snesHighValueTranslation,
  snesLogicalByteTranslation,
  type SnesValueTranslation,
  type SnesValueTranslations,
} from "./snesValueTranslation.js";
import {
  commonSnesConditions,
  type SnesConditionFlags,
} from "./snesConditionFlags.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import {
  snesValueBits,
  snesWordBits,
  snesSplitBits,
  snesAddBits,
  createSnesArithmeticInput,
  snesCommonBits,
  type SnesBits,
  type SnesLogicalOperation,
  type SnesQualifiedArithmeticOptions,
  type SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";

type Value = readonly [SnesBits, SnesBits];
type Outcome = {
  bits: Value;
  carry: boolean | null;
  accumulator: boolean;
  conditions: SnesConditionFlags;
  flag_transition: SnesFlagTransition;
  translations: SnesValueTranslations;
  operand_copies?: number;
  zero_test?: SnesZeroPredicate;
  zero_test_width?: false;
  comparison_partition?: SnesCompareOperandPartition;
  register_image?: SnesRegisterResultImage;
};
const logical = (mnemonic: string): mnemonic is SnesLogicalOperation =>
  ["AND", "ORA", "EOR"].includes(mnemonic);
const comparisons = new Set(["CMP", "CPX", "CPY"]);
const outcome = (
  bits: Value,
  carry: boolean | null,
  accumulator: boolean,
  conditions: SnesConditionFlags,
  flag_transition: SnesFlagTransition,
  translations: SnesValueTranslations = { value: null, high: null },
  operand_copies = 0,
  zero_test?: SnesZeroPredicate,
  comparison_partition?: SnesCompareOperandPartition,
  register_image?: SnesRegisterResultImage,
  zero_test_width?: false,
): Outcome => ({
  bits,
  carry,
  accumulator,
  conditions,
  flag_transition,
  translations,
  ...(operand_copies === 0 ? {} : { operand_copies }),
  ...(zero_test === undefined ? {} : { zero_test }),
  ...(zero_test === undefined || zero_test_width === undefined
    ? {}
    : { zero_test_width }),
  ...(comparison_partition === undefined ? {} : { comparison_partition }),
  ...(register_image === undefined ? {} : { register_image }),
});
const common = (left: Outcome, right: Outcome): Outcome =>
  outcome(
    [
      snesCommonBits(left.bits[0], right.bits[0]),
      snesCommonBits(left.bits[1], right.bits[1]),
    ],
    left.carry === right.carry ? left.carry : null,
    left.accumulator,
    commonSnesConditions([left.conditions, right.conditions]),
    left.flag_transition.map((mask, row) => mask | right.flag_transition[row]!),
    commonSnesValueTranslations(left.translations, right.translations),
    (left.operand_copies ?? 0) & (right.operand_copies ?? 0),
    left.zero_test === undefined ||
      right.zero_test === undefined ||
      left.zero_test_width !== right.zero_test_width
      ? undefined
      : JSON.stringify(left.zero_test) === JSON.stringify(right.zero_test)
        ? left.zero_test
        : undefined,
    left.comparison_partition !== undefined &&
      right.comparison_partition !== undefined &&
      left.comparison_partition.every(
        (label, position) => label === right.comparison_partition![position],
      )
      ? left.comparison_partition
      : undefined,
    undefined,
    left.zero_test_width === right.zero_test_width
      ? left.zero_test_width
      : undefined,
  );

/** Width is selected before the ALU; unknown carry/decimal choices preserve common bits and flags. */
export const snesDataAlu = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
  operand: readonly SnesBits[],
  endpoint_partition?: SnesArithmeticEndpointPartition,
): Outcome | null => {
  const {
    mnemonic,
    addressing_mode: mode,
    context_before: context,
  } = instruction;
  const operation = snesDataOperation(instruction);
  const arithmetic = operation.arithmetic;
  if (!operation.alu) return null;
  const accumulator =
    arithmetic || logical(mnemonic) || operation.accumulator_modify;
  const width = snesDataOperandWidth(instruction).width;
  if (width === null) return null;
  const incoming: Value = [
    operand[0] ?? snesValueBits(null),
    operand[1] ?? snesValueBits(null),
  ];
  const a: Value = [
    snesRegisterBits(facts, "a_low", context),
    snesRegisterBits(facts, "a_high", context),
  ];
  const previousMask = snesCurrentFlagSupportMask(facts, context.c);
  const evaluate = (narrow: boolean, decimal = false): Outcome => {
    const mask = narrow ? 255 : 65535,
      count = narrow ? 8 : 16;
    const value = accumulator ? a : incoming;
    const arithmeticInput = (
      register: "a" | "x" | "y" | null,
      carry_source: "old" | "argument",
    ): SnesQualifiedArithmeticOptions => ({
      input: createSnesArithmeticInput(
        register === null
          ? {
              known: { known_mask: 0, value: 0 },
              negative_mask: 0,
              negative_values: 3,
              zero: null,
            }
          : snesValueFlagInputTests(facts, register, narrow),
        previousMask,
        carry_source,
        register === null ? undefined : endpoint_partition,
      ),
    });
    let result: Value = [snesValueBits(null), snesValueBits(null)],
      carry = instruction.context_after.c;
    let conditions = { ...facts.condition_flags };
    const finish = (
      bits: Value,
      nextCarry: boolean | null,
      writesA: boolean,
      flags: SnesConditionFlags,
      translation: SnesValueTranslation | null = null,
      highTranslation: number | null = null,
      flag_support = snesFlagSupportForBits(snesWordBits(bits), narrow) &
        snesFlagSupportForFlags({ ...flags, carry: nextCarry }),
      flag_transition = snesIndependentFlagTransition(flag_support),
      operandCopies = 0,
      zeroTest?: SnesZeroPredicate,
      comparisonPartition?: SnesCompareOperandPartition,
      registerImage?: SnesRegisterResultImage,
      zeroTestWidth?: false,
    ): Outcome => {
      const known: SnesValueTranslation | null = !writesA
        ? null
        : narrow && (a[0].known_mask & bits[0].known_mask & 255) === 255
          ? { width: 16, offset: (bits[0].value - a[0].value) & 65535 }
          : knownSnesValueTranslation(snesWordBits(a), snesWordBits(bits));
      const selected = known?.width === 16 ? known : (translation ?? known);
      const high = !writesA
        ? null
        : narrow
          ? null
          : (a[1].known_mask & bits[1].known_mask & 255) === 255
            ? ((bits[1].value - a[1].value) & 255) << 8
            : (highTranslation ?? snesHighValueTranslation(selected, a[0]));
      return outcome(
        bits,
        nextCarry,
        writesA,
        flags,
        flag_transition,
        {
          value: completeSnesValueTranslation(
            selected,
            narrow ? 0 : high,
            a[0],
          ),
          high,
        },
        operandCopies,
        zeroTest,
        comparisonPartition,
        registerImage,
        zeroTestWidth,
      );
    };
    const arithmeticParameters = arithmetic
        ? arithmeticInput("a", "old")
        : null,
      finiteArithmetic = arithmetic
        ? snesRegisterArithmeticResult(facts, context, {
            narrow,
            operand: snesWordBits(incoming),
            subtract: mnemonic === "SBC",
            decimal,
            ...(arithmeticParameters?.input.endpoint_partition === undefined
              ? {}
              : {
                  partition: arithmeticParameters.input.endpoint_partition,
                }),
          })
        : null;
    if (arithmetic && decimal) {
      const calculated =
        finiteArithmetic ??
        snesDecimalBits(
          narrow ? a[0] : snesWordBits(a),
          narrow ? incoming[0] : snesWordBits(incoming),
          context.c,
          mnemonic === "SBC",
          count,
          arithmeticParameters!,
        );
      result = snesSplitBits(calculated.bits);
      if (narrow) result = [result[0], a[1]];
      return finish(
        result,
        calculated.carry,
        true,
        calculated.conditions,
        null,
        null,
        calculated.flag_support,
        calculated.flag_transition,
      );
    }
    const bitTest = ["BIT", "TSB", "TRB"].includes(mnemonic),
      binary = logical(mnemonic) || bitTest,
      shift = ["ASL", "ROL", "LSR", "ROR"].includes(mnemonic);
    if (binary || shift) {
      // A memory unary operation consumes the actually read B bytes. It must
      // neither borrow A's predicates nor meet irrelevant RHS bounds.
      const actualInput = binary ? a : value,
        inputPartition =
          binary || accumulator
            ? endpoint_partition
            : endpoint_partition === undefined
              ? undefined
              : ([endpoint_partition[2], endpoint_partition[3], 2, 3] as const),
        retainInputHigh =
          bitTest &&
          narrow &&
          inputPartition !== undefined &&
          inputPartition[1] === inputPartition[2],
        calculated = snesBitOperation(
          mnemonic as SnesBitOperation,
          narrow && !retainInputHigh
            ? actualInput[0]
            : snesWordBits(actualInput),
          narrow ? incoming[0] : snesWordBits(incoming),
          count,
          {
            tests:
              binary || accumulator
                ? snesValueFlagInputTests(
                    facts,
                    "a",
                    narrow && !retainInputHigh,
                  )
                : {
                    known: { known_mask: 0, value: 0 },
                    negative_mask: 0,
                    negative_values: 3,
                    zero: null,
                  },
            previous_mask: previousMask,
            ...(retainInputHigh ? { retain_input_high: true as const } : {}),
            ...(mnemonic === "BIT" && mode === "immediate-m"
              ? { preserve_bit_nv: true as const }
              : {}),
            ...(inputPartition === undefined
              ? {}
              : { endpoint_partition: inputPartition }),
          },
        ),
        written = bitTest
          ? mnemonic !== "BIT" || mode === "immediate-m"
            ? 2
            : 14
          : shift
            ? 7
            : 6,
        transition =
          (bitTest
            ? snesRegisterBitTestTransition(facts, context, {
                narrow,
                operand: snesWordBits(incoming),
                preserve_nv: mnemonic !== "BIT" || mode === "immediate-m",
                ...(inputPartition === undefined
                  ? {}
                  : { partition: inputPartition }),
              })
            : null) ?? calculated.flag_transition,
        produced = snesFlagSupportImage(previousMask, written, transition),
        closed = constrainSnesConditionSupport(
          { origin_state: 0, allowed_mask: produced },
          { negative: null, zero: null, overflow: null, carry: null },
        );
      result = snesSplitBits(calculated.bits);
      if (narrow && accumulator) result = [result[0], a[1]];
      const registerImage = logical(mnemonic)
        ? snesRegisterLogicalImage(facts, context, {
            narrow,
            operation: mnemonic,
            operand: snesWordBits(incoming),
            partition: endpoint_partition ?? [0, 1, 2, 3],
          })
        : shift &&
            accumulator &&
            (!["ROL", "ROR"].includes(mnemonic) || context.c !== null)
          ? snesRegisterImage(facts, context, {
              register: "a",
              narrow,
              operation: {
                kind: "shift",
                mnemonic: mnemonic as "ASL" | "LSR" | "ROL" | "ROR",
                carry: context.c ?? false,
              },
            })
          : null;
      if (registerImage !== null) result = registerImage.bits;
      let translation: SnesValueTranslation | null = null,
        highTranslation: number | null = null;
      if (logical(mnemonic)) {
        const low =
            (calculated.unchanged.input & 1) !== 0
              ? 0
              : snesLogicalByteTranslation(mnemonic, a[0], incoming[0]),
          high =
            narrow || (calculated.unchanged.input & 2) !== 0
              ? 0
              : snesLogicalByteTranslation(mnemonic, a[1], incoming[1]);
        if (low !== null) translation = { width: 8, offset: low };
        highTranslation = high === null ? null : high << 8;
      }
      return finish(
        result,
        registerImage === null
          ? closed.possible
            ? closed.carry
            : null
          : registerImage.carry,
        accumulator,
        registerImage?.conditions ??
          (closed.possible
            ? closed.flags
            : { negative: null, zero: null, overflow: null }),
        translation,
        highTranslation,
        produced,
        registerImage?.flag_transition ?? transition,
        logical(mnemonic) || mnemonic === "TSB" || mnemonic === "TRB"
          ? calculated.unchanged.operand
          : 0,
        calculated.zero_test,
        undefined,
        registerImage ?? undefined,
        calculated.zero_test_width,
      );
    }
    if (
      arithmetic ||
      comparisons.has(mnemonic) ||
      mnemonic === "INC" ||
      mnemonic === "DEC"
    ) {
      const compare = comparisons.has(mnemonic),
        index = mnemonic === "CPX" ? "x" : "y",
        leftRegister = compare
          ? mnemonic === "CMP"
            ? "a"
            : index
          : accumulator
            ? "a"
            : null;
      const lhs =
        compare && mnemonic !== "CMP"
          ? [
              snesRegisterBits(facts, `${index}_low`, context),
              snesRegisterBits(facts, `${index}_high`, context),
            ]
          : arithmetic || compare
            ? a
            : value;
      const modified = mnemonic === "INC" || mnemonic === "DEC";
      const rhs = modified ? [snesValueBits(1), snesValueBits(0)] : incoming;
      const subtract = mnemonic === "SBC" || mnemonic === "DEC" || compare;
      const qualifiedInput =
        arithmeticParameters ?? arithmeticInput(leftRegister, "argument");
      const calculated =
        finiteArithmetic ??
        snesAddBits(
          narrow ? lhs[0]! : snesWordBits(lhs),
          narrow ? rhs[0]! : snesWordBits(rhs),
          modified || compare ? subtract : context.c,
          subtract,
          count,
          qualifiedInput,
        );
      result = snesSplitBits(calculated.bits);
      if (!modified) carry = calculated.carry;
      conditions.negative = calculated.conditions.negative;
      conditions.zero = calculated.conditions.zero;
      if (arithmetic) conditions.overflow = calculated.conditions.overflow;
      if (narrow && accumulator) result = [result[0], a[1]];
      const compareFlags = compare
        ? snesRegisterCompareFlags(facts, context, {
            register: mnemonic === "CMP" ? "a" : index,
            narrow,
            operand: snesWordBits(rhs),
            ...(qualifiedInput.input.endpoint_partition === undefined
              ? {}
              : {
                  partition: qualifiedInput.input.endpoint_partition,
                }),
          })
        : null;
      if (compareFlags !== null) {
        carry = compareFlags.carry;
        conditions = compareFlags.conditions;
      }
      const registerImage =
        modified && accumulator
          ? snesRegisterImage(facts, context, {
              register: "a",
              narrow,
              operation: { kind: "step", delta: subtract ? -1 : 1 },
            })
          : null;
      if (registerImage !== null) {
        result = registerImage.bits;
        conditions = registerImage.conditions;
      }
      let translation: SnesValueTranslation | null = null;
      if (accumulator && modified)
        translation = {
          width: narrow ? 8 : 16,
          offset: (subtract ? -1 : 1) & mask,
        };
      else if (accumulator && arithmetic && context.c !== null) {
        const operandBits = snesWordBits(rhs);
        for (const width of narrow ? ([8] as const) : ([16, 8] as const)) {
          const full = width === 8 ? 255 : 65535;
          if ((operandBits.known_mask & full) !== full) continue;
          const constant = operandBits.value & full;
          translation = {
            width,
            offset:
              (subtract
                ? -constant - Number(!context.c)
                : constant + Number(context.c)) & full,
          };
          break;
        }
      }
      // Byte operations retain A.high; the internal ALU carry proves its word difference.
      if (narrow && translation !== null && calculated.carry !== null) {
        const inputCarry = modified ? subtract : context.c;
        if (inputCarry !== null) {
          const constant = modified ? 1 : rhs[0]!.value & 255;
          translation = {
            width: 16,
            offset:
              (subtract
                ? -constant -
                  Number(!inputCarry) +
                  256 * Number(!calculated.carry)
                : constant +
                  Number(inputCarry) -
                  256 * Number(calculated.carry)) & 65535,
          };
        }
      }
      return finish(
        result,
        carry,
        accumulator,
        conditions,
        translation,
        null,
        compareFlags?.flag_support ?? calculated.flag_support,
        compareFlags?.flag_transition ??
          registerImage?.flag_transition ??
          calculated.flag_transition,
        0,
        undefined,
        compare
          ? normalizeSnesCompareOperandPartition(
              qualifiedInput.input.endpoint_partition,
              narrow,
            )
          : undefined,
        registerImage ?? undefined,
      );
    }
    return finish(result, carry, accumulator, conditions);
  };
  const decimals = arithmetic
    ? facts.decimal_mode === null
      ? [false, true]
      : [facts.decimal_mode]
    : [false];
  const results = decimals.map((decimal) => evaluate(width, decimal));
  return results.slice(1).reduce(common, results[0]!);
};
