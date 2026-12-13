import type {
  SnesArithmeticEndpointPartition,
  SnesBits,
} from "./snesByteBits.js";
import {
  snesEmptyValueDomain,
  snesValueDomainBits,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import { snesLogicalValueDomain } from "./snesValueDomainLogical.js";
import type { SnesRegisterImageProjection } from "./snesCurrentValueDomains.js";

export type SnesLogicalRegisterImageSpec = {
  narrow: boolean;
  operation: "AND" | "ORA" | "EOR";
  operand: SnesBits;
  partition: SnesArithmeticEndpointPartition;
};
const byte = (bits: SnesBits, position: 0 | 1): SnesBits => ({
  known_mask: (bits.known_mask >>> (8 * position)) & 255,
  value: ((bits.value & bits.known_mask) >>> (8 * position)) & 255,
});
const meet = (left: SnesBits, right: SnesBits): SnesBits | null => {
  if (((left.value ^ right.value) & left.known_mask & right.known_mask) !== 0)
    return null;
  const known_mask = left.known_mask | right.known_mask;
  return { known_mask, value: (left.value | right.value) & known_mask };
};

/** Project actual result/old-value coordinates with the producer's RHS cube.
 * The complete input word and captured endpoint classes are shared by each
 * old-copy query. An unrelated external byte never acquires an unobserved RHS
 * identity: a cross-A-byte dependency requires a concrete other A byte.
 */
export const createSnesLogicalImageProjection = (
  incoming: SnesLogicalRegisterImageSpec,
): SnesRegisterImageProjection => {
  const spec: SnesLogicalRegisterImageSpec = {
    narrow: incoming.narrow,
    operation: incoming.operation,
    operand: {
      known_mask: incoming.operand.known_mask,
      value: incoming.operand.value & incoming.operand.known_mask,
    },
    partition: [...incoming.partition],
  };
  return {
    oldCopyPair: (
      input: SnesValueDomain,
      output: 0 | 1,
      original: 0 | 1,
    ): SnesValueDomain =>
      snesLogicalValueDomain(input, {
        operation: spec.operation,
        count: spec.narrow ? 8 : 16,
        operand: spec.operand,
        partition: spec.partition,
        projection: [
          output === 0 ? "result_low" : "result_high",
          original === 0 ? "input_low" : "input_high",
        ],
      }).domain,
    externalPair: (
      input: SnesValueDomain,
      position: 0 | 1,
      pair: SnesValueDomain,
    ): SnesValueDomain | null => {
      if (input.width !== 16 || pair.width !== 16)
        throw new RangeError(
          "Logical projections require physical word coordinates",
        );
      const knowledge = snesValueDomainBits(input);
      if (!knowledge.possible || pair.root === 0)
        return snesEmptyValueDomain(16);
      if (spec.narrow && position === 1) return pair;
      let operand: SnesBits | null = byte(spec.operand, position);
      if (!spec.narrow && spec.partition[2] === spec.partition[3])
        operand = meet(operand, byte(spec.operand, position === 0 ? 1 : 0));
      if (operand === null) return snesEmptyValueDomain(16);
      const ownClass = spec.partition[position],
        rhsClass = spec.partition[position + 2],
        self = ownClass === rhsClass;
      if (!self && rhsClass === spec.partition[position === 0 ? 1 : 0]) {
        const other = byte(knowledge.bits, position === 0 ? 1 : 0);
        if (other.known_mask !== 255) return null;
        operand = meet(operand, other);
        if (operand === null) return snesEmptyValueDomain(16);
      }
      return snesLogicalValueDomain(pair, {
        operation: spec.operation,
        count: 8,
        operand,
        partition: self ? [0, 1, 0, 2] : [0, 1, 2, 3],
        projection: ["result_low", "input_high"],
      }).domain;
    },
  };
};
