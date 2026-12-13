import type { SnesFlowFacts } from "./snesControlFlow.js";
import { snesAddressIndex, type SnesInstruction } from "./snesCpu.js";
import { snesDataOperandWidth } from "./snesOperandWidth.js";
import type {
  SnesDataByte,
  SnesDataPointer,
  SnesRamFootprint,
} from "./snesRam.js";
import { snesWordStackFootprint } from "./snesStackFootprint.js";
import {
  snesRegisterBits,
  snesRegisterValueBytes,
} from "./snesRegisterBits.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import {
  snesStackPointerBits,
  snesStackPointerDomain,
} from "./snesStackPointer.js";
import {
  snesStackPointerDomainIntersects,
  snesStackPointerWordDomain,
} from "./snesStackPointerDomain.js";
import { normalizeSnesWramAddress } from "./snesWramAddress.js";
import {
  snesWramPortReadEffect,
  type SnesPortReadEffect,
  type SnesReadPosition,
} from "./snesWramPort.js";
import {
  snesValueBits,
  snesWordBits,
  snesAddBits,
  snesBitsFlag,
  snesBitsValue,
  type SnesBits,
} from "./snesByteBits.js";
import { snesWramOffset } from "./snesMemory.js";
import {
  snesDirectPageAddress,
  type SnesDirectPageKind,
} from "./snesDirectPage.js";

type AddressQuery = Readonly<
  Pick<SnesInstruction, "addressing_mode" | "source_bytes" | "context_before">
>;

export const snesWordOperand = (
  instruction: Pick<SnesInstruction, "source_bytes">,
): number =>
  instruction.source_bytes[1]!.value +
  (instruction.source_bytes[2]?.value ?? 0) * 256;
type Address = { address: number | null; reason: string | null };
const unknown = (reason: string): Address => ({ address: null, reason });
type Index = "x" | "y" | null;

const indexBits = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  index: Index,
): SnesBits =>
  index === null
    ? { known_mask: 65535, value: 0 }
    : snesWordBits([
        snesRegisterBits(facts, `${index}_low`, instruction.context_before),
        snesRegisterBits(facts, `${index}_high`, instruction.context_before),
      ]);

type Range = { start: number; end: number };
const mergeRanges = (ranges: Range[]): Range[] => {
  const merged: Range[] = [];
  for (const range of ranges.sort((left, right) => left.start - right.start)) {
    const previous = merged.at(-1);
    if (previous !== undefined && range.start <= previous.end)
      previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
};
/** Interval envelopes retain holes conservatively and split only architectural wraps. */
const wrappedRange = (
  low: number,
  high: number,
  modulus: number,
  base = 0,
): Range[] => {
  if (high - low + 1 >= modulus) return [{ start: base, end: base + modulus }];
  const start = low % modulus,
    end = (high % modulus) + 1;
  return start < end
    ? [{ start: base + start, end: base + end }]
    : [
        { start: base + start, end: base + modulus },
        { start: base, end: base + end },
      ];
};
/** Admit a bounded write only if every address in every envelope selects physical WRAM. */
const physicalWramRanges = (ranges: Range[] | null): Range[] | null => {
  if (ranges === null) return null;
  const physical: Range[] = [];
  for (const range of ranges) {
    let address = range.start;
    while (address < range.end) {
      const start = snesWramOffset(address);
      if (start === null) return null;
      const end = Math.min(
        range.end,
        address >= 0x7e0000 && address < 0x800000
          ? 0x800000
          : (address & 0xff0000) + 0x2000,
      );
      physical.push({ start, end: start + end - address });
      address = end;
    }
  }
  return mergeRanges(physical);
};
const flatAddressRanges = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  position: number,
): Range[] | null => {
  const mode = instruction.addressing_mode,
    index = snesAddressIndex(mode),
    bits = indexBits(instruction, facts, index),
    low = bits.value,
    high = bits.value | (65535 & ~bits.known_mask),
    operand = snesWordOperand(instruction);
  if (
    ["absolute", "absolute-x", "absolute-y"].includes(mode) ||
    mode === "absolute-long" ||
    mode === "absolute-long-x"
  ) {
    const bank = mode.startsWith("absolute-long")
      ? snesValueBits(instruction.source_bytes[3]!.value)
      : snesRegisterBits(facts, "dbr", instruction.context_before);
    return wrappedRange(
      bank.value * 65536 + operand + low + position,
      (bank.value | (255 & ~bank.known_mask)) * 65536 +
        operand +
        high +
        position,
      0x1000000,
    );
  }
  if (["direct", "direct-x", "direct-y"].includes(mode)) {
    const d = snesWordBits(
        snesRegisterValueBytes(facts, "d", instruction.context_before),
      ),
      e = instruction.context_before.e;
    const maximum = d.value | (65535 & ~d.known_mask),
      aligned = (d.value & 255) === 0,
      alwaysAligned = aligned && (d.known_mask & 255) === 255;
    const ranges: Range[] = [];
    if (e !== true || !alwaysAligned)
      ranges.push(
        ...wrappedRange(
          d.value + instruction.source_bytes[1]!.value + low + position,
          maximum + instruction.source_bytes[1]!.value + high + position,
          65536,
        ),
      );
    if (e !== false && aligned)
      for (const range of wrappedRange(
        instruction.source_bytes[1]!.value + (low & 255) + position,
        instruction.source_bytes[1]!.value + (high & 255) + position,
        256,
      ))
        ranges.push({
          start: (d.value & 0xff00) + range.start,
          end: (maximum & 0xff00) + range.end,
        });
    return mergeRanges(ranges);
  }
  if (mode === "stack-relative") {
    const sp = snesStackPointerBits(facts, instruction.context_before),
      displacement = instruction.source_bytes[1]!.value + position;
    return wrappedRange(
      sp.value + displacement,
      (sp.value | (65535 & ~sp.known_mask)) + displacement,
      65536,
    );
  }
  return null;
};

/** Carry into an eight-bit bank can admit an I/O mirror only if its bit 6 may be clear. */
const bankMayTouchPort = (bank: SnesBits, carry: number): boolean =>
  snesBitsFlag(
    carry === 0
      ? bank
      : snesAddBits(bank, snesValueBits(carry), false, false, 8).bits,
    0x40,
  ) !== true;

/** A queried bit pattern is a possibility check, never a selected register or bus value. */
const indexAdmits = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  index: Index,
  value: number,
  mask = 65535,
): boolean => {
  const bits = indexBits(instruction, facts, index);
  if (((bits.value ^ value) & bits.known_mask & mask) !== 0) return false;
  return (
    index === null ||
    constrainSnesRegisterValue(
      index,
      {
        known_mask: bits.known_mask | mask,
        value: bits.value | (value & mask),
      },
      facts,
      instruction.context_before,
    ).possible
  );
};

/** A 16-bit index can reach WMDATA in at most two adjacent banks. */
const indexedReadMayTouchPort = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  bank: number | null,
  displacement: number,
  index: Index,
  position: number,
): boolean => {
  const value = (0x2180 - displacement - position) & 65535;
  return (
    indexAdmits(instruction, facts, index, value) &&
    bankMayTouchPort(
      bank === null
        ? snesRegisterBits(facts, "dbr", instruction.context_before)
        : snesValueBits(bank),
      (displacement + value + position) >>> 16,
    )
  );
};

const directReadMayTouchPort = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  displacement: number,
  position: number,
  index: Index,
  kind: SnesDirectPageKind = "ordinary",
): boolean => {
  const d = facts.d_value;
  const e = instruction.context_before.e;
  if (d === null) {
    const direct = snesWordBits(
        snesRegisterValueBytes(facts, "d", instruction.context_before),
      ),
      indexed = indexBits(instruction, facts, index),
      maximum = direct.value | (65535 & ~direct.known_mask),
      alwaysAligned =
        (direct.known_mask & 255) === 255 && (direct.value & 255) === 0;
    if (
      (kind === "native" || e !== true || !alwaysAligned) &&
      wrappedRange(
        direct.value + displacement + indexed.value + position,
        maximum +
          displacement +
          (indexed.value | (65535 & ~indexed.known_mask)) +
          position,
        65536,
      ).some((range) => range.start <= 0x2180 && 0x2180 < range.end)
    )
      return true;
    return (
      kind !== "native" &&
      e !== false &&
      ((direct.value ^ 0x2100) & direct.known_mask) === 0 &&
      indexAdmits(
        instruction,
        facts,
        index,
        (0x80 - displacement - position) & 255,
        255,
      )
    );
  }
  for (const emulated of kind === "native"
    ? [false]
    : e === null
      ? [false, true]
      : [e]) {
    if (emulated && (d & 255) === 0) {
      if (
        (d & 0xff00) === 0x2100 &&
        indexAdmits(
          instruction,
          facts,
          index,
          (0x80 - displacement - position) & 255,
          255,
        )
      )
        return true;
    } else {
      const first =
        emulated && kind === "indexed-indirect"
          ? 0x2100 | ((0x80 - position) & 255)
          : 0x2180 - position;
      if (
        indexAdmits(
          instruction,
          facts,
          index,
          (first - d - displacement) & 65535,
        )
      )
        return true;
    }
  }
  return false;
};

const stackReadEffect = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  displacement: number,
  positions: readonly SnesReadPosition[],
): SnesPortReadEffect => {
  const domain = snesStackPointerDomain(facts, instruction.context_before);
  return snesWramPortReadEffect(
    0,
    positions.map((p) => ({ ...p, position: p.position + displacement })),
    (start, end) => snesStackPointerDomainIntersects(domain, start, end),
  );
};

/** Partial pointer envelopes serve port exclusion and WRAM write bounds without selecting values. */
const pointerBounds = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  bytes: readonly SnesBits[],
  long: boolean,
  index: Index,
  position: number,
): { low: number; high: number } => {
  const indexed = indexBits(instruction, facts, index);
  let mask = 0,
    value = 0;
  for (const [position, bits] of bytes.entries()) {
    mask |= bits.known_mask << (position * 8);
    value |= bits.value << (position * 8);
  }
  const full = long ? 0xffffff : 65535;
  const low = value + indexed.value + position;
  const high =
    (value | (full & ~mask)) +
    (indexed.value | (65535 & ~indexed.known_mask)) +
    position;
  return { low, high };
};
const pointerReadMayTouchPort = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  bytes: readonly SnesBits[],
  long: boolean,
  index: Index,
  position: number,
): boolean => {
  const { low, high } = pointerBounds(
    instruction,
    facts,
    bytes,
    long,
    index,
    position,
  );
  if (!long) {
    const bank = snesRegisterBits(facts, "dbr", instruction.context_before);
    return [0, 1].some(
      (carry) =>
        low <= carry * 65536 + 0x2180 &&
        carry * 65536 + 0x2180 <= high &&
        bankMayTouchPort(bank, carry),
    );
  }
  for (let bank = 0; bank < 256; bank++) {
    if ((bank & 0x40) !== 0) continue;
    const target = bank * 65536 + 0x2180;
    if (
      (low <= target && target <= high) ||
      (low <= target + 0x1000000 && target + 0x1000000 <= high)
    )
      return true;
  }
  return false;
};

const flatReadMayTouchPort = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  position: number,
): boolean => {
  const mode = instruction.addressing_mode;
  const index = snesAddressIndex(mode);
  if (["absolute", "absolute-x", "absolute-y"].includes(mode))
    return indexedReadMayTouchPort(
      instruction,
      facts,
      facts.dbr_value,
      snesWordOperand(instruction),
      index,
      position,
    );
  if (mode === "absolute-long" || mode === "absolute-long-x")
    return indexedReadMayTouchPort(
      instruction,
      facts,
      instruction.source_bytes[3]!.value,
      snesWordOperand(instruction),
      index,
      position,
    );
  if (["direct", "direct-x", "direct-y"].includes(mode))
    return directReadMayTouchPort(
      instruction,
      facts,
      instruction.source_bytes[1]!.value,
      position,
      index,
    );
  return true;
};

/** Data-bank additions carry across banks; direct/stack accesses have their own 16-bit/page rules. */
const flatAddress = (
  instruction: AddressQuery,
  facts: SnesFlowFacts,
  position: number,
): Address => {
  const mode = instruction.addressing_mode,
    operand = snesWordOperand(instruction),
    { e } = instruction.context_before;
  const index = snesAddressIndex(mode),
    indexed = index === null ? 0 : facts[`${index}_value`];
  if (indexed === null)
    return unknown("Effective data address requires a proven index register.");
  let address: number;
  if (["absolute", "absolute-x", "absolute-y"].includes(mode)) {
    if (facts.dbr_value === null)
      return unknown(
        "Absolute data addressing requires a proven data-bank register.",
      );
    address =
      (facts.dbr_value * 65536 + operand + indexed + position) & 0xffffff;
  } else if (mode === "absolute-long" || mode === "absolute-long-x")
    address =
      (operand +
        instruction.source_bytes[3]!.value * 65536 +
        indexed +
        position) &
      0xffffff;
  else if (["direct", "direct-x", "direct-y"].includes(mode)) {
    return snesDirectPageAddress(
      facts.d_value,
      e,
      instruction.source_bytes[1]!.value + indexed,
      position,
    );
  } else if (mode === "stack-relative") {
    if (facts.sp_value === null)
      return unknown(
        "Stack-relative operand addresses require a proven stack pointer.",
      );
    address =
      (facts.sp_value + instruction.source_bytes[1]!.value + position) & 65535;
  } else return unknown("This data addressing mode is not modeled.");
  return { address, reason: null };
};

/** Resolve a single operand before any byte is written, including when it overlaps its own pointer. */
export const snesDataAccess = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
  read: (address: number) => SnesDataByte,
  knownByte: (byte: SnesDataByte) => SnesBits = (byte) =>
    snesValueBits(byte.value),
  readRelative: (displacement: number) => SnesDataByte | null = () => null,
): {
  pointer: SnesDataPointer | null;
  stack_relative: {
    displacement: number;
    footprint: (position: number) => SnesRamFootprint | null;
  } | null;
  at: (position: number) => Address;
  pointer_read_effect: SnesPortReadEffect;
  readEffect: (positions: readonly SnesReadPosition[]) => SnesPortReadEffect;
  wramRanges: (position: number) => Range[] | null;
} => {
  const mode = instruction.addressing_mode,
    pei = instruction.mnemonic === "PEI",
    indirect =
      pei ||
      [
        "direct-indirect",
        "direct-indexed-indirect",
        "direct-indirect-y",
        "direct-indirect-long",
        "direct-indirect-long-y",
        "stack-relative-indirect-y",
      ].includes(mode);
  const operand = snesDataOperandWidth(instruction);
  const relativeDomain =
    mode === "stack-relative"
      ? snesStackPointerWordDomain(
          snesStackPointerDomain(facts, instruction.context_before),
        )
      : null;
  // A high data byte exists only on the word alternative, which establishes native E.
  // Pointer reads below keep the original mode and common source witnesses.
  const word: AddressQuery = {
    addressing_mode: mode,
    source_bytes: instruction.source_bytes,
    context_before: {
      ...instruction.context_before,
      e: false,
      [operand.flag]: false,
    },
  };
  const present = (position: number) =>
    position === 0 || (position === 1 && operand.width !== true);
  const query = (position: number): AddressQuery =>
    position === 0 ? instruction : word;
  if (!indirect)
    return {
      pointer: null,
      stack_relative:
        relativeDomain === null
          ? null
          : {
              displacement: instruction.source_bytes[1]!.value,
              footprint: (position) =>
                snesWordStackFootprint(
                  normalizeSnesWramAddress(
                    relativeDomain.known_mask,
                    relativeDomain.offset +
                      instruction.source_bytes[1]!.value +
                      position,
                    relativeDomain.span,
                  ),
                ),
            },
      at: (position) =>
        present(position)
          ? flatAddress(query(position), facts, position)
          : unknown("This scalar operand has no data byte at that position."),
      pointer_read_effect: "none",
      readEffect: (positions) => {
        const active = positions.filter((p) => present(p.position));
        return mode === "stack-relative"
          ? stackReadEffect(
              instruction,
              facts,
              instruction.source_bytes[1]!.value,
              active,
            )
          : active.some((p) =>
                flatReadMayTouchPort(query(p.position), facts, p.position),
              )
            ? "possible"
            : "none";
      },
      wramRanges: (position) =>
        present(position)
          ? physicalWramRanges(
              flatAddressRanges(query(position), facts, position),
            )
          : [],
    };
  const long =
      mode === "direct-indirect-long" || mode === "direct-indirect-long-y",
    stack = mode === "stack-relative-indirect-y",
    preIndexed = mode === "direct-indexed-indirect",
    postIndexed = mode.endsWith("-y"),
    displacement = instruction.source_bytes[1]!.value;
  const pointer: SnesDataPointer = {
    base_address: null,
    source_bytes: [],
    value: null,
    data_address: null,
    reason: null,
  };
  const positionAddress = (position: number): Address => {
    if (stack)
      return facts.sp_value === null
        ? unknown(
            "Stack-relative pointer addresses require a proven stack pointer.",
          )
        : {
            address: (facts.sp_value + displacement + position) & 65535,
            reason: null,
          };
    if (preIndexed && facts.x_value === null)
      return unknown("Indexed indirect data requires a proven X register.");
    return snesDirectPageAddress(
      facts.d_value,
      instruction.context_before.e,
      displacement + (preIndexed ? facts.x_value! : 0),
      position,
      long || pei ? "native" : preIndexed ? "indexed-indirect" : "ordinary",
    );
  };
  const count = long ? 3 : 2;
  const pointerBits = Array.from({ length: count }, () => snesValueBits(null));
  let value = 0;
  let pointer_read_effect: SnesPortReadEffect = "none";
  const unlocatedStackReads: SnesReadPosition[] = [];
  for (let position = 0; position < (long ? 3 : 2); position++) {
    const selected = positionAddress(position);
    let byte: SnesDataByte;
    if (selected.address === null) {
      if (stack) {
        const retained = readRelative(displacement + position);
        if (retained === null) {
          pointer.reason ??= selected.reason;
          unlocatedStackReads.push({ position, mandatory: true });
          continue;
        }
        byte = retained;
      } else {
        pointer.reason ??= selected.reason;
        for (let remaining = position; remaining < count; remaining++)
          if (
            directReadMayTouchPort(
              instruction,
              facts,
              displacement,
              remaining,
              preIndexed ? "x" : null,
              long || pei
                ? "native"
                : preIndexed
                  ? "indexed-indirect"
                  : "ordinary",
            )
          )
            pointer_read_effect = "possible";
        break;
      }
    } else {
      if (position === 0) pointer.base_address = selected.address;
      byte = read(selected.address);
    }
    pointer.source_bytes.push(byte);
    pointerBits[position] = knownByte(byte);
    const selectedValue = snesBitsValue(pointerBits[position]!);
    if (selectedValue === null)
      pointer.reason ??= `Data pointer byte at ${selected.address === null ? `${displacement + position},S` : `CPU ${selected.address.toString(16)}`} is unknown: ${byte.source === "unavailable" || byte.source === "wram-port" ? byte.reason : "no proven byte value in this path"}`;
    else value += selectedValue * 2 ** (8 * position);
  }
  if (unlocatedStackReads.length > 0)
    pointer_read_effect = stackReadEffect(
      instruction,
      facts,
      displacement,
      unlocatedStackReads,
    );
  if (pointer.reason === null) {
    pointer.value = value;
    if (!pei) {
      if (postIndexed && facts.y_value === null)
        pointer.reason = "Indirect indexed data requires a proven Y register.";
      else if (!long && facts.dbr_value === null)
        pointer.reason =
          "Indirect data addressing requires a proven data-bank register.";
      else
        pointer.data_address =
          ((long ? value : facts.dbr_value! * 65536 + value) +
            (postIndexed ? facts.y_value! : 0)) &
          0xffffff;
    }
  }
  return {
    pointer,
    stack_relative: null,
    pointer_read_effect,
    wramRanges: (position) => {
      if (pei) return null;
      if (!present(position)) return [];
      const selected = query(position);
      const { low, high } = pointerBounds(
        selected,
        facts,
        pointerBits,
        long,
        postIndexed ? "y" : null,
        position,
      );
      const bank = long
        ? snesValueBits(0)
        : snesRegisterBits(facts, "dbr", selected.context_before);
      return physicalWramRanges(
        wrappedRange(
          bank.value * 65536 + low,
          (bank.value | (long ? 0 : 255 & ~bank.known_mask)) * 65536 + high,
          0x1000000,
        ),
      );
    },
    readEffect: (positions) =>
      positions.some(({ position }) => {
        if (pei || !present(position)) return false;
        const selected = query(position);
        if (pointer.value !== null)
          return indexedReadMayTouchPort(
            selected,
            facts,
            long ? pointer.value >>> 16 : facts.dbr_value,
            pointer.value & 65535,
            postIndexed ? "y" : null,
            position,
          );
        return pointerReadMayTouchPort(
          selected,
          facts,
          pointerBits,
          long,
          postIndexed ? "y" : null,
          position,
        );
      })
        ? "possible"
        : "none",
    at: (position) =>
      !present(position) && !pei
        ? unknown("This scalar operand has no data byte at that position.")
        : pointer.data_address === null
          ? unknown(
              pointer.reason ??
                "PEI pushes its pointer word without accessing operand data.",
            )
          : {
              address: (pointer.data_address + position) & 0xffffff,
              reason: null,
            },
  };
};
