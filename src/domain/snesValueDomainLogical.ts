import type {
  SnesBits,
  SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import {
  SnesValueDomainBuilder,
  SnesValueDomainRun,
  snesValueDomainCursor,
  type SnesValueDomain,
  type SnesValueDomainControl,
} from "./snesValueDomain.js";

export type SnesLogicalImageCoordinate =
  | "result_low"
  | "result_high"
  | "input_low"
  | "input_high";
export type SnesLogicalValueImageOptions = {
  operation: "AND" | "ORA" | "EOR";
  count: 8 | 16;
  operand: SnesBits;
  partition?: SnesArithmeticEndpointPartition;
  projection?: readonly [
    SnesLogicalImageCoordinate,
    SnesLogicalImageCoordinate,
  ];
};

/** Existential RHS cubes and proven physical byte equalities are met locally.
 * Eight paired bit levels retain the full admitted LHS domain, without an
 * independent word-pair product. The projected coordinates do not change the
 * actual operation-width N/Z support (row Z+2*N).
 */
export const snesLogicalValueDomain = (
  input_domain: SnesValueDomain,
  options: SnesLogicalValueImageOptions,
  control?: SnesValueDomainControl,
): { domain: SnesValueDomain; nz_support: number } => {
  if (input_domain.width !== 16)
    throw new RangeError(
      "Logical register images require physical word coordinates",
    );
  const run = new SnesValueDomainRun(control),
    builder = new SnesValueDomainBuilder(16, run),
    memo = new Map<string, { ref: number; nz_support: number }>(),
    partition = options.partition ?? [0, 1, 2, 3],
    projection = options.projection ?? ["result_low", "result_high"],
    active = options.count === 8 ? 3 : 4,
    coordinate = (name: SnesLogicalImageCoordinate) =>
      ["result_low", "result_high", "input_low", "input_high"].indexOf(name),
    positions = projection.map(coordinate);
  const solve = (
    level: number,
    reference: number,
    zero: boolean,
    negative: boolean,
  ): { ref: number; nz_support: number } => {
    run.tick();
    if (reference === 0) return { ref: 0, nz_support: 0 };
    if (level === 8)
      return { ref: 1, nz_support: 1 << (Number(zero) + 2 * Number(negative)) };
    const key = `${level}:${reference}:${Number(zero)}`,
      old = memo.get(key);
    if (old !== undefined) return old;
    const children = [0, 0, 0, 0];
    let nz_support = 0;
    for (let lhs = 0; lhs < 4; lhs++) {
      const nextInput = snesValueDomainCursor(
        input_domain,
        reference,
        level,
        lhs,
      );
      if (nextInput === 0) continue;
      for (let rhs = 0; rhs < (options.count === 8 ? 2 : 4); rhs++) {
        run.tick();
        const selected = [lhs & 1, lhs >>> 1, rhs & 1, rhs >>> 1];
        let admitted = true;
        for (let position = 0; position < active; position++) {
          if (position >= 2) {
            const bit = 1 << (level + (position === 3 ? 8 : 0));
            if (
              (options.operand.known_mask & bit) !== 0 &&
              selected[position] !== Number((options.operand.value & bit) !== 0)
            ) {
              admitted = false;
              break;
            }
          }
          for (let previous = 0; previous < position; previous++)
            if (
              partition[previous] === partition[position] &&
              selected[previous] !== selected[position]
            )
              admitted = false;
          if (!admitted) break;
        }
        if (!admitted) continue;
        const operation = (a: number, b: number) =>
            options.operation === "AND"
              ? a & b
              : options.operation === "ORA"
                ? a | b
                : a ^ b,
          low = operation(selected[0]!, selected[2]!),
          high =
            options.count === 8
              ? selected[1]!
              : operation(selected[1]!, selected[3]!),
          values = [low, high, selected[0]!, selected[1]!],
          output = values[positions[0]!]! | (values[positions[1]!]! << 1),
          next = solve(
            level + 1,
            nextInput,
            zero && low === 0 && (options.count === 8 || high === 0),
            level === 7 ? (options.count === 8 ? low : high) !== 0 : false,
          );
        children[output] = builder.join(children[output]!, next.ref, "or");
        nz_support |= next.nz_support;
      }
    }
    const result = { ref: builder.make(level, children), nz_support };
    memo.set(key, result);
    run.memo(memo.size);
    return result;
  };
  const result = solve(0, input_domain.root, true, false);
  return { domain: builder.finish(result.ref), nz_support: result.nz_support };
};
