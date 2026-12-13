import {
  snesProjectValueDomainByte,
  snesValueDomainBits,
  snesValueDomainContains,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import { snesMapValueDomain } from "./snesValueDomainImage.js";
import type { SnesRegisterImageProjection } from "./snesCurrentValueDomains.js";

export type SnesRegisterImageOperation =
  | { kind: "step"; delta: 1 | -1 }
  | {
      kind: "shift";
      mnemonic: "ASL" | "LSR" | "ROL" | "ROR";
      carry: boolean;
    };
export type SnesRegisterImageSpec = {
  register: "a" | "x" | "y";
  narrow: boolean;
  operation: SnesRegisterImageOperation;
};

/** One actual register operation. Narrow A retains its hidden high byte;
 * narrow index registers have an architecturally cleared high byte.
 */
export const mapSnesRegisterImageValue = (
  spec: SnesRegisterImageSpec,
  inputWord: number,
): number => {
  const mask = spec.narrow ? 255 : 65535,
    input = inputWord & mask,
    operation = spec.operation;
  let result: number;
  if (operation.kind === "step") result = input + operation.delta;
  else {
    switch (operation.mnemonic) {
      case "ASL":
        result = input * 2;
        break;
      case "LSR":
        result = input >>> 1;
        break;
      case "ROL":
        result = input * 2 + Number(operation.carry);
        break;
      case "ROR":
        result = (input >>> 1) | (operation.carry ? (mask + 1) >>> 1 : 0);
        break;
    }
  }
  return (
    (result & mask) |
    (spec.narrow && spec.register === "a" ? inputWord & 65280 : 0)
  );
};

/** Prove that a result byte depends only on its corresponding original byte.
 * Missing cross-byte carry/shift input remains unknown. The returned function
 * grants a value transformation, never an alias or saved-byte identity.
 */
export const snesRegisterImageByteMap = (
  spec: SnesRegisterImageSpec,
  input_domain: SnesValueDomain,
  position: 0 | 1,
): ((byte: number) => number) | null => {
  if (input_domain.width !== 16)
    throw new RangeError("Register images require physical word coordinates");
  const knowledge = snesValueDomainBits(input_domain);
  if (!knowledge.possible) return null;
  if (spec.narrow)
    return position === 1
      ? spec.register === "a"
        ? (byte) => byte
        : () => 0
      : (byte) => mapSnesRegisterImageValue(spec, byte) & 255;
  const operation = spec.operation;
  if (operation.kind === "step") {
    if (position === 0) return (byte) => (byte + operation.delta) & 255;
    const low = snesProjectValueDomainByte(input_domain, 0),
      boundary = operation.delta === 1 ? 255 : 0;
    if (!snesValueDomainContains(low, boundary)) return (byte) => byte;
    const bits = snesValueDomainBits(low);
    return bits.possible && bits.bits.known_mask === 255
      ? (byte) => (byte + operation.delta) & 255
      : null;
  }
  const left = operation.mnemonic === "ASL" || operation.mnemonic === "ROL";
  if (left && position === 0)
    return (byte) =>
      ((byte << 1) | Number(operation.mnemonic === "ROL" && operation.carry)) &
      255;
  if (!left && position === 1)
    return (byte) =>
      (byte >>> 1) |
      (operation.mnemonic === "ROR" && operation.carry ? 128 : 0);
  const bit = left ? 128 : 256;
  if ((knowledge.bits.known_mask & bit) === 0) return null;
  const incoming = Number((knowledge.bits.value & bit) !== 0);
  return left
    ? (byte) => ((byte << 1) | incoming) & 255
    : (byte) => (byte >>> 1) | (incoming << 7);
};

/** Scalar operations project each result and old copy from one original word.
 * An external pair is transported only through an independently proven
 * corresponding-byte map. The actual query input is supplied at each call.
 */
export const createSnesRegisterImageProjection = (
  incoming: SnesRegisterImageSpec,
): SnesRegisterImageProjection => {
  const spec: SnesRegisterImageSpec = {
    register: incoming.register,
    narrow: incoming.narrow,
    operation: { ...incoming.operation },
  };
  return {
    oldCopyPair: (input, output, original) =>
      snesMapValueDomain(
        input,
        (value) =>
          ((mapSnesRegisterImageValue(spec, value) >>> (8 * output)) & 255) |
          (((value >>> (8 * original)) & 255) << 8),
      ),
    externalPair: (input, position, pair) => {
      const mapper = snesRegisterImageByteMap(spec, input, position);
      return mapper === null
        ? null
        : snesMapValueDomain(
            pair,
            (value) => mapper(value & 255) | (value & 65280),
          );
    },
  };
};
