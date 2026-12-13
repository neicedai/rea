import type {
  SnesBits,
  SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import {
  SnesValueDomainRun,
  SnesValueDomainBuilder,
  snesValueDomainCursor,
  snesValueDomainBits,
  type SnesValueDomain,
  type SnesValueDomainFlags,
  type SnesValueDomainControl,
} from "./snesValueDomain.js";

export type SnesValueDomainCompareResult =
  | {
      possible: false;
      domain: SnesValueDomain;
      bits: null;
      flags: SnesValueDomainFlags;
      support: 0;
    }
  | {
      possible: true;
      domain: SnesValueDomain;
      bits: SnesBits;
      flags: SnesValueDomainFlags;
      support: number;
    };

/** Keep the exact original LHS domain through terminal carry/N/Z admission.
 * Eight paired-bit levels and a finite carry/zero/sign automaton existentially
 * project the original RHS cube. Cross-byte classes are shared before B is
 * complemented; two guessed carry lanes close at bit8. No word pairs are
 * enumerated. Support row = C + 2*Z + 4*N.
 */
export const snesCompareValueDomain = (
  lhs: SnesValueDomain,
  rhs: SnesBits,
  operand_partition: SnesArithmeticEndpointPartition | undefined,
  wanted: SnesValueDomainFlags,
  control?: SnesValueDomainControl,
  allowedSupport = 255,
): SnesValueDomainCompareResult => {
  const run = new SnesValueDomainRun(control),
    manager = new SnesValueDomainBuilder(lhs.width, run),
    partition = operand_partition ?? [0, 1, 2, 3],
    active = lhs.width === 8 ? [0, 2] : [0, 1, 2, 3],
    flags = wanted,
    lanes = lhs.width === 8 ? 1 : 2,
    zeroBit = 1 << lanes,
    signBit = zeroBit << 1,
    cache = new Map<string, { reference: number; support: number }>();
  const solve = (
    level: number,
    reference: number,
    state: number,
    guessed: number,
  ): { reference: number; support: number } => {
    run.tick();
    if (reference === 0) return { reference: 0, support: 0 };
    if (level === 8) {
      if (lhs.width === 16 && (state & 1) !== guessed)
        return { reference: 0, support: 0 };
      const c = Boolean((state >>> (lanes - 1)) & 1),
        z = Boolean(state & zeroBit),
        n = Boolean(state & signBit),
        row = Number(c) + 2 * Number(z) + 4 * Number(n);
      if ((allowedSupport & (1 << row)) === 0)
        return { reference: 0, support: 0 };
      if (
        (flags.carry !== null && flags.carry !== c) ||
        (flags.zero !== null && flags.zero !== z) ||
        (flags.negative !== null && flags.negative !== n)
      )
        return { reference: 0, support: 0 };
      return {
        reference: 1,
        support: 1 << row,
      };
    }
    const cacheKey = `${level}:${reference}:${state}:${guessed}`,
      old = cache.get(cacheKey);
    if (old !== undefined) return old;
    const children: number[] = [];
    let support = 0;
    for (let a = 0; a < (lhs.width === 8 ? 2 : 4); a++) {
      const input = snesValueDomainCursor(lhs, reference, level, a);
      let accepted = 0;
      if (input !== 0)
        for (let b = 0; b < (lhs.width === 8 ? 2 : 4); b++) {
          run.tick();
          const selected = [a & 1, a >>> 1, b & 1, b >>> 1];
          let allowed = true;
          for (const position of active) {
            if (position >= 2) {
              const mask = 1 << (level + (position % 2) * 8);
              if (
                (rhs.known_mask & mask) !== 0 &&
                selected[position] !== Number((rhs.value & mask) !== 0)
              ) {
                allowed = false;
                break;
              }
            }
            for (const other of active)
              if (
                partition[position] === partition[other] &&
                selected[position] !== selected[other]
              ) {
                allowed = false;
                break;
              }
            if (!allowed) break;
          }
          if (!allowed) continue;
          let destination = 0,
            zero = Boolean(state & zeroBit),
            top = 0;
          for (let lane = 0; lane < lanes; lane++) {
            const sum =
                selected[lane]! +
                1 -
                selected[lane + 2]! +
                ((state >>> lane) & 1),
              digit = sum & 1;
            destination |= (sum >>> 1) << lane;
            zero &&= digit === 0;
            top = digit;
          }
          if (zero) destination |= zeroBit;
          if (top !== 0) destination |= signBit;
          const next = solve(level + 1, input, destination, guessed);
          accepted = manager.join(accepted, next.reference, "or");
          support |= next.support;
        }
      children.push(accepted);
    }
    if (lhs.width === 8) children.push(children[0]!, children[1]!);
    const result = { reference: manager.make(level, children), support };
    cache.set(cacheKey, result);
    run.memo(cache.size);
    return result;
  };
  let reference = 0,
    support = 0;
  for (let guessed = 0; guessed < (lhs.width === 8 ? 1 : 2); guessed++) {
    const out = solve(
      0,
      lhs.root,
      1 | (lhs.width === 16 ? guessed << 1 : 0) | zeroBit,
      guessed,
    );
    reference = manager.join(reference, out.reference, "or");
    support |= out.support;
  }
  const domain = manager.finish(reference),
    knowledge = snesValueDomainBits(domain, control),
    outFlags: SnesValueDomainFlags = {
      carry: null,
      zero: null,
      negative: null,
    };
  for (const [name, bit] of [
    ["carry", 1],
    ["zero", 2],
    ["negative", 4],
  ] as const) {
    let value: boolean | null | undefined;
    for (let row = 0; row < 8; row++)
      if (support & (1 << row)) {
        const next = Boolean(row & bit);
        value = value === undefined ? next : value === next ? value : null;
      }
    outFlags[name] = value ?? null;
  }
  return knowledge.possible
    ? { possible: true, domain, bits: knowledge.bits, flags: outFlags, support }
    : { possible: false, domain, bits: null, flags: outFlags, support: 0 };
};
