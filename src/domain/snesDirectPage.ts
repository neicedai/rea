import { snesAddressIndex, type SnesInstruction } from "./snesCpu.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import { snesDataOperandWidth, snesDataOperation } from "./snesOperandWidth.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import type { SnesBits } from "./snesByteBits.js";

export type SnesDirectPageKind = "ordinary" | "indexed-indirect" | "native";

/** One owner for bank-zero direct-page and short-pointer wrapping, including (d,X)'s high-byte rule. */
export const snesDirectPageAddress = (
  d: number | null,
  e: boolean | null,
  displacement: number,
  position: number,
  kind: SnesDirectPageKind = "ordinary",
): { address: number | null; reason: string | null } => {
  if (d === null)
    return {
      address: null,
      reason: "Direct addressing requires a proven direct-page register.",
    };
  const native = (d + displacement + position) & 65535;
  if (kind === "native") return { address: native, reason: null };
  const emulation =
    (d & 255) === 0
      ? d | ((displacement + position) & 255)
      : kind === "indexed-indirect"
        ? ((d + displacement) & 0xff00) | ((d + displacement + position) & 255)
        : native;
  if (e === null && native !== emulation)
    return {
      address: null,
      reason: "Direct-page wrapping depends on unknown E mode.",
    };
  return { address: e === true ? emulation : native, reason: null };
};

/** Eight bits and at most three carry states decide whether independent retained byte products can sum to $FF. */
const mayEndPage = (
  left: SnesBits,
  right: SnesBits,
  offset: number,
): boolean => {
  let carries = 1;
  for (let bit = 0; bit < 8; bit++) {
    const mask = 1 << bit;
    let next = 0;
    for (let carry = 0; carry <= 2; carry++) {
      if ((carries & (1 << carry)) === 0) continue;
      for (const a of [0, 1]) {
        if (
          (left.known_mask & mask) !== 0 &&
          a !== Number((left.value & mask) !== 0)
        )
          continue;
        for (const b of [0, 1]) {
          if (
            (right.known_mask & mask) !== 0 &&
            b !== Number((right.value & mask) !== 0)
          )
            continue;
          const sum = a + b + ((offset >>> bit) & 1) + carry;
          if ((sum & 1) !== 0) next |= 1 << (sum >>> 1);
        }
      }
    }
    if (next === 0) return false;
    carries = next;
  }
  return true;
};

/** Qualify E only when retained direct/index byte bounds admit a different page rule, after operand width. */
export const needsSnesDirectPageMode = (
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
): boolean => {
  const context = instruction.context_before,
    mode = instruction.addressing_mode;
  if (context.e !== null || !snesDataOperation(instruction).memory)
    return false;
  const width = snesDataOperandWidth(instruction).width;
  if (width === null) return false;
  const pointer = [
    "direct-indirect",
    "direct-indirect-y",
    "direct-indexed-indirect",
  ].includes(mode);
  if (!pointer && !["direct", "direct-x", "direct-y"].includes(mode))
    return false;
  const indexed =
    mode === "direct-indexed-indirect" ||
    mode === "direct-x" ||
    mode === "direct-y";
  const index = indexed ? snesAddressIndex(mode) : null;
  const d = snesRegisterBits(facts, "d_low", context),
    i =
      index === null
        ? { known_mask: 255, value: 0 }
        : snesRegisterBits(facts, `${index}_low`, context),
    maximum = i.value | (255 & ~i.known_mask),
    displacement = instruction.source_bytes[1]!.value,
    count = pointer || width === false ? 2 : 1;
  if (d.value === 0 && displacement + maximum + count - 1 >= 256) return true;
  return mode === "direct-indexed-indirect" && mayEndPage(d, i, displacement);
};
