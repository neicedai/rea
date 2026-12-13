import type { SnesPortReadEffect } from "./snesWramPort.js";
import type { SnesDataByte } from "./snesRam.js";
import type { SnesFlowFacts, SnesIndirectPointer } from "./snesControlFlow.js";
import type { SnesInstruction } from "./snesCpu.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import {
  snesWordBits,
  snesBitsValue,
  snesValueBits,
  type SnesBits,
} from "./snesByteBits.js";
import { constrainSnesRegisterValue } from "./snesRegisterConstraints.js";
import { snesWramPortReadIsPossible } from "./snesWramPort.js";

/** 65C816 indirect tables wrap within bank zero or PBR, without the NMOS page-wrap bug. */
export const resolveSnesIndirectPointer = (
  read: (address: number) => SnesDataByte,
  instruction: SnesInstruction,
  facts: SnesFlowFacts,
  identity: {
    readonly index: number;
    readonly state_index: number;
    readonly ram_version: number | null;
  },
  unlocatedRead?: (address: number | null, effect: SnesPortReadEffect) => void,
  knownByte: (byte: SnesDataByte) => SnesBits = (byte) =>
    snesValueBits(byte.value),
): SnesIndirectPointer => {
  const mode = instruction.addressing_mode;
  const x = facts.x_value;
  if (
    mode !== "absolute-indirect" &&
    mode !== "absolute-indexed-indirect" &&
    mode !== "absolute-indirect-long"
  )
    throw new Error("Expected an indirect control instruction");
  const pointer: SnesIndirectPointer = {
    ...identity,
    mode,
    base_address: null,
    x_value: mode === "absolute-indexed-indirect" ? x : null,
    source_bytes: [],
    target_address: null,
    reason: null,
  };
  if (mode === "absolute-indexed-indirect" && x === null) {
    const operand =
      instruction.source_bytes[1]!.value +
      instruction.source_bytes[2]!.value * 256;
    const bits = snesWordBits([
      snesRegisterBits(facts, "x_low", instruction.context_before),
      snesRegisterBits(facts, "x_high", instruction.context_before),
    ]);
    if (
      snesWramPortReadIsPossible(
        instruction.address >>> 16,
        operand,
        2,
        (index) =>
          (index & bits.known_mask) === bits.value &&
          constrainSnesRegisterValue(
            "x",
            { known_mask: 65535, value: index },
            facts,
            instruction.context_before,
          ).possible,
      )
    )
      unlocatedRead?.((instruction.address & 0xff0000) | 0x2180, "possible");
    return {
      ...pointer,
      reason: "Indexed indirect control requires a proven X register value.",
    };
  }
  const operand =
    instruction.source_bytes[1]!.value +
    instruction.source_bytes[2]!.value * 256;
  const bank =
    mode === "absolute-indexed-indirect" ? instruction.address & 0xff0000 : 0;
  const base =
    (operand + (mode === "absolute-indexed-indirect" ? x! : 0)) & 65535;
  pointer.base_address = bank | base;
  let target = 0;
  // Every addressed byte is fetched even if an earlier value cannot resolve the target.
  for (
    let position = 0;
    position < (mode === "absolute-indirect-long" ? 3 : 2);
    position++
  ) {
    const address = bank | ((base + position) & 65535);
    const byte = read(address);
    pointer.source_bytes.push(byte);
    const value = snesBitsValue(knownByte(byte));
    if (value === null) {
      pointer.reason ??= `Indirect pointer byte at CPU ${address.toString(16)} is unknown: ${byte.source === "unavailable" || byte.source === "wram-port" ? byte.reason : byte.source === "ram" && byte.write_index !== null ? "the retained RAM write has an unknown value" : "no proven RAM value in this path"}`;
    } else target += value * 2 ** (8 * position);
  }
  if (pointer.reason === null)
    pointer.target_address =
      mode === "absolute-indirect-long"
        ? target
        : (instruction.address & 0xff0000) | target;
  return pointer;
};
