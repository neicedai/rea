import type { SnesReadPosition } from "./snesWramPort.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesInstruction } from "./snesCpu.js";
import type { SnesDataByte, SnesDataPointer, SnesRamWrite } from "./snesRam.js";
import type { SnesRamValueRead } from "./snesRamValueAliases.js";
import type { SnesRegisterByte } from "./snesRegisterByte.js";
import type { SnesRamTransaction } from "./snesDiscoveryRam.js";
import { snesBlockMoveStep } from "./snesBlockMove.js";
import { snesDataAlu } from "./snesDataAlu.js";
import {
  projectCurrentValueDomains,
  snesCurrentValueSourceDomain,
} from "./snesCurrentValueProjection.js";
import {
  retainSnesCurrentValueDomains,
  bindSnesCurrentRegisterImage,
} from "./snesCurrentValueDomains.js";
import { snesRegisterImage } from "./snesRegisterImage.js";
import {
  snesRestrictValueDomain,
  snesValueDomainFromBits,
  snesValueDomainKey,
} from "./snesValueDomain.js";
import {
  writeSnesConditionSupport,
  snesCurrentFlagSupportMask,
  type SnesFlagTransition,
} from "./snesConditionSupport.js";
import {
  snesRegisterConditions,
  snesRegisterConditionTarget,
  type SnesConditionFlags,
} from "./snesConditionFlags.js";
import { snesDataAccess } from "./snesDataAddress.js";
import { snesDataOperandWidth, snesDataOperation } from "./snesOperandWidth.js";
import {
  normalizeSnesRegisterBits,
  snesRegisterBits,
  snesRegisterValueBytes,
  retainSnesPredicateBits,
  setSnesRegisterBits,
  setSnesWordRegisterBits,
} from "./snesRegisterBits.js";
import { snesStackPointerBits } from "./snesStackPointer.js";
import { copySnesRegisterContinuity } from "./snesRegisterContinuity.js";
import {
  setSnesStackPointerCopy,
  narrowSnesStackPointerCopy,
  applySnesStackCopyTranslation,
  exchangeSnesStackPointerCopies,
  type SnesStackCopyRegister,
} from "./snesStackPointerCopy.js";
import {
  snesHighValueTranslation,
  type SnesValueTranslation,
} from "./snesValueTranslation.js";
import {
  snesValueBits,
  snesBitsValue,
  snesAddBits,
  createSnesArithmeticInput,
  snesSplitBits,
  snesWordBits,
  type SnesBits,
  type SnesArithmeticInput,
} from "./snesByteBits.js";
import {
  copySnesRegisterValueRelations,
  bindSnesValuePredicate,
  bindSnesBitTestPredicate,
  invalidateSnesRegisterPredicates,
  snesValueFlagInputTests,
} from "./snesValuePredicate.js";

const stackCopyTransfers: Partial<
  Record<string, readonly [SnesStackCopyRegister, SnesStackCopyRegister]>
> = {
  TAX: ["a", "x"],
  TAY: ["a", "y"],
  TXY: ["x", "y"],
  TYX: ["y", "x"],
  TXA: ["x", "a"],
  TYA: ["y", "a"],
  TCD: ["a", "d"],
  TDC: ["d", "a"],
};
/** Byte dataflow shares the same known-bit values for registers, ALU, RAM and stack consumers. */
export const applySnesDiscoveryData = (
  instruction: SnesInstruction,
  incomingFacts: SnesFlowFacts,
  memory: Pick<
    SnesRamTransaction,
    | "read"
    | "write"
    | "copy"
    | "unknownWrite"
    | "writeUnlocatedBank"
    | "invalidate"
    | "knownByte"
  > & {
    readPointer?: (address: number) => SnesDataByte;
    invalidateStackRelative?: SnesRamTransaction["invalidateStackRelative"];
    readStackRelative?: SnesRamTransaction["readStackRelative"];
    readPointerRelative?: SnesRamTransaction["readStackRelative"];
    unlocatedRead?: SnesRamTransaction["unlocatedRead"];
    valueOfRead?: SnesRamTransaction["valueOfRead"];
    operandPartition?: SnesRamTransaction["operandPartition"];
    bindRegisterReads?: SnesRamTransaction["bindRegisterReads"];
    bindRegisterStores?: SnesRamTransaction["bindRegisterStores"];
  },
  state: number,
): {
  facts: SnesFlowFacts;
  reads: SnesDataByte[];
  pointer: SnesDataPointer | null;
  effects: string[];
  carry: boolean | null;
} => {
  const before = { ...incomingFacts };
  // Freeze selected input knowledge before this instruction writes flags or
  // register bytes. Copies consume this same pre-instruction value owner.
  retainSnesCurrentValueDomains(
    before,
    projectCurrentValueDomains(before, instruction.context_before),
  );
  let facts = { ...before };
  const reads: SnesDataByte[] = [],
    effects: string[] = [];
  const { mnemonic, addressing_mode: mode } = instruction,
    context = instruction.context_before,
    previousMask = snesCurrentFlagSupportMask(before, context.c);
  const register = (name: "a" | "x" | "y"): [SnesBits, SnesBits] => [
    snesRegisterBits(before, `${name}_low`, instruction.context_before),
    snesRegisterBits(before, `${name}_high`, instruction.context_before),
  ];
  const accumulator = (bytes: readonly SnesBits[], width: boolean) => {
    setSnesRegisterBits(
      facts,
      "a_low",
      bytes[0] ?? snesValueBits(null),
      context,
      state,
      0,
    );
    if (width !== true)
      setSnesRegisterBits(
        facts,
        "a_high",
        bytes[1] ?? snesValueBits(null),
        context,
        state,
        1,
      );
  };
  const stepped = (
    source: "a" | "x" | "y",
    down: boolean,
    narrow: boolean,
    input?: SnesArithmeticInput,
  ) => {
    const image =
        input === undefined
          ? null
          : snesRegisterImage(before, context, {
              register: source,
              narrow,
              operation: { kind: "step", delta: down ? -1 : 1 },
            }),
      bytes = register(source),
      one = snesValueBits(1),
      wideOne = snesWordBits([one, snesValueBits(0)]);
    const value = narrow ? bytes[0]! : snesWordBits(bytes),
      operand = narrow ? one : wideOne,
      qualified =
        input === undefined
          ? null
          : snesAddBits(value, operand, down, down, narrow ? 8 : 16, { input }),
      calculated =
        qualified ??
        snesAddBits(
          value,
          operand,
          down,
          down,
          narrow ? 8 : 16,
          snesValueFlagInputTests(before, source, narrow).equal_input_bytes
            ? { equal_input_bytes: true }
            : undefined,
        );
    const translation: SnesValueTranslation = {
      width: narrow && calculated.carry === null ? 8 : 16,
      offset:
        narrow && calculated.carry !== null
          ? (down
              ? -1 + 256 * Number(!calculated.carry)
              : 1 - 256 * Number(calculated.carry)) & 65535
          : down
            ? narrow
              ? 255
              : 65535
            : 1,
    };
    return {
      bits: image?.bits ?? snesSplitBits(calculated.bits),
      conditions: image?.conditions ?? calculated.conditions,
      flag_transition:
        image?.flag_transition ?? qualified?.flag_transition ?? null,
      register_image: image,
      translations: {
        value: translation,
        high: narrow ? null : snesHighValueTranslation(translation, bytes[0]),
      },
    };
  };
  const move = snesBlockMoveStep(instruction, before);
  if (move !== null) {
    if (move.continuations.length === 2)
      effects.push(
        "The unknown 16-bit block-move counter permits both repetition and completion after this byte.",
      );
    if (move.source_address !== null)
      reads.push(memory.read(move.source_address));
    else {
      effects.push("Block-move source requires a known X register.");
      if (move.source_may_read_port) memory.unlocatedRead?.(null, "possible");
    }
    if (move.destination_address === null)
      memory.writeUnlocatedBank(
        move.destination_bank,
        snesWordBits(register("y")),
        "Block-move destination requires a known Y register.",
      );
    else if (reads[0] !== undefined)
      memory.copy(move.destination_address, reads[0], 0);
    else memory.write(move.destination_address, null, { kind: "unknown" });
    facts = {
      ...before,
    };
    setSnesRegisterBits(
      facts,
      "dbr",
      snesValueBits(move.destination_bank),
      context,
      state,
      0,
    );
    const counter = stepped("a", true, false);
    accumulator(counter.bits, false);
    applySnesStackCopyTranslation(
      facts,
      before,
      "a",
      counter.translations,
      state,
    );
    for (const name of ["x", "y"] as const) {
      const next = stepped(name, move.direction === -1, context.x!);
      setSnesWordRegisterBits(facts, name, next.bits, context, state);
      applySnesStackCopyTranslation(
        facts,
        before,
        name,
        next.translations,
        state,
      );
    }
    const carry = normalizeSnesRegisterBits(facts, context);
    return {
      facts,
      reads,
      pointer: null,
      effects,
      carry,
    };
  }
  const operation = snesDataOperation(instruction),
    writer = operation.write,
    operandWidth = snesDataOperandWidth(instruction),
    load = operation.load;
  const access =
    operation.memory || mnemonic === "PEI"
      ? snesDataAccess(
          instruction,
          before,
          (address) => memory.readPointer?.(address) ?? memory.read(address),
          (byte) => memory.knownByte(byte),
          (displacement) =>
            memory.readPointerRelative !== undefined
              ? memory.readPointerRelative(displacement)
              : (memory.readStackRelative?.(displacement) ?? null),
        )
      : null;
  const pointer = access?.pointer ?? null;
  if (pointer?.reason != null) effects.push(pointer.reason);
  if (access !== null && access.pointer_read_effect !== "none")
    memory.unlocatedRead?.(null, access.pointer_read_effect);
  const operandReads: [SnesRamValueRead | null, SnesRamValueRead | null] = [
    null,
    null,
  ];
  const readValues = (width: boolean | null): SnesBits[] => {
    const values: SnesBits[] = [];
    const unlocated: SnesReadPosition[] = [];
    for (let position = 0; position < (width === false ? 2 : 1); position++) {
      const resolved = access!.at(position);
      if (resolved.address === null) {
        const byte =
          access!.stack_relative !== null
            ? memory.readStackRelative?.(
                access!.stack_relative.displacement + position,
              )
            : null;
        if (byte != null) {
          reads.push(byte);
          operandReads[position] = memory.valueOfRead?.(byte) ?? null;
          values.push(memory.knownByte(byte));
        } else {
          unlocated.push({ position, mandatory: true });
          if (pointer === null) effects.push(resolved.reason!);
          values.push(snesValueBits(null));
        }
      } else {
        const byte = memory.read(resolved.address);
        reads.push(byte);
        operandReads[position] = memory.valueOfRead?.(byte) ?? null;
        values.push(memory.knownByte(byte));
      }
    }
    if (width === null) unlocated.push({ position: 1, mandatory: false });
    const effect = access!.readEffect(unlocated);
    if (effect !== "none") memory.unlocatedRead?.(null, effect);
    return values;
  };
  const modify = operation.modify;
  const operand = mode.startsWith("immediate")
    ? instruction.source_bytes.slice(1).map((byte) => snesValueBits(byte.value))
    : operation.read
      ? readValues(operandWidth.width)
      : [];
  const lhs = mnemonic === "CPX" ? "x" : mnemonic === "CPY" ? "y" : "a";
  // Current finite A images keep physical AH even at byte width. Operand
  // reads still follow M; historical byte expressions select their own width.
  const partition = memory.operandPartition?.(
    lhs,
    ["AND", "ORA", "EOR", "BIT", "TSB", "TRB"].includes(mnemonic)
      ? false
      : operandWidth.width === true,
    operandReads,
  );
  const alu = snesDataAlu(instruction, before, operand, partition);
  let indexConditions: SnesConditionFlags | null = null,
    indexTransition: SnesFlagTransition | null = null,
    indexImage: ReturnType<typeof snesRegisterImage> = null;
  const bindOperandReadCopies = (
    destination: "a" | "x" | "y",
    copies: number,
  ) => {
    const pairs: [SnesRegisterByte, SnesRamValueRead][] = [];
    for (const [position, read] of operandReads.entries())
      if (
        read !== null &&
        (copies & (1 << position)) !== 0 &&
        (position === 0 || operandWidth.width === false)
      )
        pairs.push([`${destination}_${position === 0 ? "low" : "high"}`, read]);
    memory.bindRegisterReads?.(facts, pairs);
  };
  if (load) {
    if (mnemonic === "LDA") accumulator(operand, context.m!);
    else
      setSnesWordRegisterBits(
        facts,
        mnemonic === "LDX" ? "x" : "y",
        operand,
        context,
        state,
      );
    const destination =
      mnemonic === "LDA" ? "a" : mnemonic === "LDX" ? "x" : "y";
    bindOperandReadCopies(destination, 3);
  } else if (["INX", "DEX", "INY", "DEY"].includes(mnemonic)) {
    const name = mnemonic.endsWith("X") ? "x" : "y",
      step = stepped(
        name,
        mnemonic.startsWith("DE"),
        context.x!,
        createSnesArithmeticInput(
          snesValueFlagInputTests(before, name, context.x!),
          previousMask,
          "argument",
        ),
      );
    setSnesWordRegisterBits(facts, name, step.bits, context, state);
    applySnesStackCopyTranslation(
      facts,
      before,
      name,
      step.translations,
      state,
    );
    indexConditions = {
      ...before.condition_flags,
      negative: step.conditions.negative,
      zero: step.conditions.zero,
    };
    indexTransition = step.flag_transition;
    indexImage = step.register_image;
  } else if (mnemonic === "TAX" || mnemonic === "TAY")
    setSnesWordRegisterBits(
      facts,
      mnemonic === "TAX" ? "x" : "y",
      register("a"),
      context,
      state,
    );
  else if (mnemonic === "TXY" || mnemonic === "TYX")
    setSnesWordRegisterBits(
      facts,
      mnemonic === "TXY" ? "y" : "x",
      register(mnemonic === "TXY" ? "x" : "y"),
      context,
      state,
    );
  else if (mnemonic === "TXA" || mnemonic === "TYA")
    accumulator(register(mnemonic === "TXA" ? "x" : "y"), context.m!);
  else if (mnemonic === "TSX") {
    setSnesWordRegisterBits(
      facts,
      "x",
      snesSplitBits(snesStackPointerBits(before, context)),
      context,
      state,
    );
  } else if (mnemonic === "TCD")
    setSnesWordRegisterBits(facts, "d", register("a"), context, state);
  else if (mnemonic === "TDC" || mnemonic === "TSC") {
    accumulator(
      mnemonic === "TSC"
        ? snesSplitBits(snesStackPointerBits(before, context))
        : snesRegisterValueBytes(before, "d", context),
      false,
    );
  } else if (mnemonic === "XBA")
    accumulator([register("a")[1], register("a")[0]], false);
  else if (alu?.accumulator) {
    accumulator(alu.bits, context.m!);
    applySnesStackCopyTranslation(facts, before, "a", alu.translations, state);
  }
  const copyRegisters = (
    copies: Parameters<typeof copySnesRegisterContinuity>[2],
    written: Parameters<typeof copySnesRegisterContinuity>[3],
  ) => {
    copySnesRegisterContinuity(facts, before, copies, written);
    copySnesRegisterValueRelations(facts, before, copies, written);
  };
  if (mnemonic === "TSC" || mnemonic === "TSX")
    setSnesStackPointerCopy(facts, mnemonic === "TSC" ? "a" : "x", {
      width: mnemonic === "TSC" || context.x === false ? 16 : 8,
      offset: 0,
      origin_state: state,
    });
  else if (mnemonic === "XBA") {
    copyRegisters(
      [
        ["a_low", "a_high"],
        ["a_high", "a_low"],
      ],
      ["a_low", "a_high"],
    );
    const exchanged = exchangeSnesStackPointerCopies(
      before.stack_pointer_copies?.a,
      before.stack_pointer_copies?.a_high,
      state,
    );
    setSnesStackPointerCopy(facts, "a", exchanged.copy, exchanged.high);
  } else if (alu?.accumulator && alu.translations !== null) {
    const value = alu.translations.value,
      low = value !== null && value.offset === 0,
      high = (low && value.width === 16) || alu.translations.high === 0;
    if (low || high)
      copyRegisters(
        [
          ...(low ? [["a_low", "a_low"] as const] : []),
          ...(context.m === false && high
            ? [["a_high", "a_high"] as const]
            : []),
        ],
        context.m === false ? ["a_low", "a_high"] : ["a_low"],
      );
  } else {
    const transfer = stackCopyTransfers[mnemonic];
    if (transfer !== undefined) {
      const [source, destination] = transfer;
      const word =
        mnemonic === "TCD" ||
        mnemonic === "TDC" ||
        (destination === "a" ? context.m === false : context.x === false);
      copyRegisters(
        [
          [`${source}_low`, `${destination}_low`],
          ...(word ? [[`${source}_high`, `${destination}_high`] as const] : []),
        ],
        [
          `${destination}_low`,
          ...(destination !== "a" || word
            ? [`${destination}_high` as const]
            : []),
        ],
      );
      const value = narrowSnesStackPointerCopy(
        before.stack_pointer_copies?.[source],
        word,
      );
      const high = word
        ? before.stack_pointer_copies?.[`${source}_high`]
        : undefined;
      setSnesStackPointerCopy(
        facts,
        destination,
        value === null ? null : { ...value, origin_state: state },
        word
          ? high === undefined
            ? null
            : { ...high, origin_state: state }
          : undefined,
      );
    }
  }
  // The real A write and its lhs-copy restoration must finish before the
  // actual read result joins a current class. The fresh flag binder then sees
  // any equivalent original N/Z tests carried by that class.
  if (
    alu?.accumulator &&
    ["AND", "ORA", "EOR"].includes(mnemonic) &&
    alu.operand_copies !== undefined
  )
    bindOperandReadCopies("a", alu.operand_copies);
  const image = indexImage ?? alu?.register_image;
  if (image !== undefined && image !== null)
    bindSnesCurrentRegisterImage(facts, before, image, image.projection);
  const normalizedContext = instruction.context_before;
  normalizeSnesRegisterBits(facts, normalizedContext);
  retainSnesPredicateBits(facts, normalizedContext, state);
  facts.condition_flags =
    alu?.conditions ??
    indexConditions ??
    snesRegisterConditions(instruction, before, facts);
  const nzTarget = snesRegisterConditionTarget(instruction);
  const aluWritten = ["ADC", "SBC"].includes(mnemonic)
    ? 15
    : ["CMP", "CPX", "CPY", "ASL", "LSR", "ROL", "ROR"].includes(mnemonic)
      ? 7
      : 6;
  if (
    nzTarget !== null &&
    !["PLA", "PLX", "PLY", "PLB", "PLD"].includes(mnemonic)
  )
    bindSnesValuePredicate(
      facts,
      nzTarget.register,
      nzTarget.width,
      state,
      previousMask,
      indexTransition !== null
        ? {
            written_mask: 6,
            transition: indexTransition,
          }
        : alu === null
          ? undefined
          : { written_mask: aluWritten, transition: alu.flag_transition },
    );
  else if (["CMP", "CPX", "CPY"].includes(mnemonic)) {
    const name = mnemonic === "CMP" ? "a" : mnemonic === "CPX" ? "x" : "y",
      width = operandWidth.width,
      bits = snesWordBits(operand),
      input = snesWordBits(register(name)),
      full = width === true ? 255 : 65535,
      inputMask = input.known_mask & full,
      relation = { register: name, width, origin_state: state } as const;
    const inputDomain =
      width === null
        ? undefined
        : snesRestrictValueDomain(
            snesCurrentValueSourceDomain(before, { ...relation, width }),
            input,
          );
    facts.condition_value = null;
    facts.condition_compare =
      width === null
        ? null
        : {
            ...relation,
            width,
            operand: { known_mask: bits.known_mask, value: bits.value },
            ...(alu?.comparison_partition === undefined
              ? {}
              : { operand_partition: alu.comparison_partition }),
            ...(inputMask === 0
              ? {}
              : {
                  input_snapshot: {
                    known_mask: inputMask,
                    value: input.value & inputMask,
                  },
                }),
            ...(inputDomain === undefined ||
            snesValueDomainKey(inputDomain) ===
              snesValueDomainKey(snesValueDomainFromBits(width ? 8 : 16, input))
              ? {}
              : { input_domain: inputDomain }),
            active_flags: { negative: true, zero: true, carry: true },
          };
  } else if (["BIT", "TSB", "TRB"].includes(mnemonic)) {
    bindSnesBitTestPredicate(
      facts,
      snesWordBits(operand),
      operandWidth.width,
      state,
      mnemonic !== "BIT" || mode === "immediate-m",
      previousMask,
      alu?.zero_test === undefined
        ? undefined
        : {
            transition: alu.flag_transition,
            zero_test: alu.zero_test,
            ...(alu.zero_test_width === undefined
              ? {}
              : { zero_test_width: alu.zero_test_width }),
          },
    );
  } else if (alu !== null) {
    invalidateSnesRegisterPredicates(facts, undefined, ["negative", "zero"]);
  }
  if (
    alu !== null &&
    nzTarget === null &&
    !["BIT", "TSB", "TRB"].includes(mnemonic)
  )
    writeSnesConditionSupport(
      facts,
      previousMask,
      aluWritten,
      alu.flag_transition,
      state,
    );
  if (writer) {
    const name =
      mnemonic === "STA"
        ? "a"
        : mnemonic === "STX"
          ? "x"
          : mnemonic === "STY"
            ? "y"
            : null;
    const width = operandWidth.width;
    const positions = width === true ? [0] : modify ? [1, 0] : [0, 1];
    for (const position of positions) {
      const resolved = access!.at(position);
      if (resolved.address === null) {
        if (
          access!.stack_relative !== null &&
          memory.invalidateStackRelative !== undefined
        ) {
          const relative = access!.stack_relative,
            footprint = relative.footprint(position);
          if (footprint === null) memory.unknownWrite(resolved.reason!);
          else
            memory.invalidateStackRelative(
              footprint,
              resolved.reason!,
              relative.displacement + position,
            );
          continue;
        }
        const ranges = access!.wramRanges(position);
        if (ranges === null) {
          memory.unknownWrite(resolved.reason!);
          continue;
        }
        for (const range of ranges)
          memory.invalidate(range.start, range.end, resolved.reason!);
        continue;
      }
      const definite = position === 0 || width === false;
      const bits = !definite
        ? snesValueBits(null)
        : mnemonic === "STZ"
          ? snesValueBits(0)
          : name === null
            ? (alu?.bits[position] ?? snesValueBits(null))
            : register(name)[position]!;
      const source: SnesRamWrite["source"] = modify
        ? {
            kind: "read-modify-write",
            read_indices: reads.map((_, index) => index),
          }
        : name === null
          ? { kind: mnemonic === "STZ" ? "zero" : "unknown" }
          : {
              kind: "register",
              register: name,
              part: position === 0 ? "low" : "high",
            };
      memory.write(
        resolved.address,
        snesBitsValue(bits),
        source,
        definite,
        position,
        definite ? bits : null,
        definite && ((alu?.operand_copies ?? 0) & (1 << position)) !== 0
          ? (operandReads[position] ?? null)
          : null,
      );
    }
    if (name !== null)
      memory.bindRegisterStores?.(
        facts,
        width === true ? [`${name}_low`] : [`${name}_low`, `${name}_high`],
      );
  }
  return {
    facts,
    reads,
    pointer,
    effects,
    carry: alu === null ? instruction.context_after.c : alu.carry,
  };
};
