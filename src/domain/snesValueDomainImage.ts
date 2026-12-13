import {
  SnesValueDomainBuilder,
  SnesValueDomainRun,
  snesValueDomainCursor,
  type SnesValueDomain,
  type SnesValueDomainControl,
} from "./snesValueDomain.js";

const reversed = new Uint16Array(256),
  lowCode = new Uint16Array(256),
  highCode = new Uint16Array(256);
for (let value = 0; value < 256; value++)
  for (let bit = 0; bit < 8; bit++)
    if (value & (1 << bit)) {
      reversed[value] = reversed[value]! | (1 << (7 - bit));
      lowCode[value] = lowCode[value]! | (1 << (2 * (7 - bit)));
      highCode[value] = highCode[value]! | (2 << (2 * (7 - bit)));
    }
const popcount = (value: number) => {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};
/** Image of admitted scalar inputs, bounded by the actual byte/word format.
 * The deterministic mapper owns instruction semantics. A paired-order bitmap uses 32/8192
 * bytes, with 36/8196-byte prefix counts to prune constant output subtrees.
 * Original tuples are visited once; no independent operand is expanded.
 */
export const snesMapValueDomain = (
  domain: SnesValueDomain,
  mapper: (input: number) => number,
  control?: SnesValueDomainControl,
) => {
  const run = new SnesValueDomainRun(control),
    builder = new SnesValueDomainBuilder(domain.width, run),
    size = domain.width === 8 ? 256 : 65536;
  const bitmap = new Uint32Array(size / 32);
  const visit = (level: number, ref: number, value: number): void => {
    run.tick();
    if (ref === 0) return;
    if (level === 8) {
      const output = mapper(value);
      if (!Number.isInteger(output) || output < 0 || output >= size)
        throw new RangeError("Mapper output must fit domain width");
      const code =
          domain.width === 8
            ? reversed[output]!
            : lowCode[output & 255]! | highCode[output >>> 8]!,
        index = code >>> 5,
        mask = 1 << (code & 31);
      bitmap[index] = bitmap[index]! | mask;
      return;
    }
    for (let row = 0; row < (domain.width === 8 ? 2 : 4); row++)
      visit(
        level + 1,
        snesValueDomainCursor(domain, ref, level, row),
        value | ((row & 1) << level) | ((row >>> 1) << (level + 8)),
      );
  };
  visit(0, domain.root, 0);
  const counts = new Uint32Array(bitmap.length + 1);
  for (let i = 0; i < bitmap.length; i++) {
    run.tick();
    counts[i + 1] = counts[i]! + popcount(bitmap[i]!);
  }
  const build = (level: number, begin: number, length: number): number => {
    run.tick();
    const count =
      (begin & 31) === 0 && (length & 31) === 0
        ? counts[(begin + length) >>> 5]! - counts[begin >>> 5]!
        : popcount((bitmap[begin >>> 5]! >>> (begin & 31)) & (2 ** length - 1));
    if (count === 0) return 0;
    if (count === length) return 1;
    const arity = domain.width === 8 ? 2 : 4,
      nextLength = length / arity,
      children: number[] = [];
    for (let row = 0; row < arity; row++)
      children.push(build(level + 1, begin + row * nextLength, nextLength));
    if (arity === 2) children.push(children[0]!, children[1]!);
    return builder.make(level, children);
  };
  return builder.finish(build(0, 0, size));
};
export type SnesValueDomainTranslateOptions = { count: 8 | 16; part?: 0 | 1 };
/** Translate the selected actual byte or word by one, preserving other bytes.
 * Two carry/borrow lanes close the guessed bit8 boundary before accepting
 * payloads. Output decisions retain the original paired variable order.
 * nz_support row=Z+2*N describes only the selected operation width; this
 * primitive makes no claim about CPU C/V or current/saved byte identity.
 */
export const snesTranslateValueDomain = (
  domain: SnesValueDomain,
  delta: 1 | -1,
  options: SnesValueDomainTranslateOptions,
  control?: SnesValueDomainControl,
) => {
  const count = options.count,
    part = options.part ?? 0;
  if (
    (count === 16 && domain.width !== 16) ||
    (count === 8 && domain.width === 8 && part !== 0)
  )
    throw new RangeError("Translation coordinates exceed actual domain");
  const run = new SnesValueDomainRun(control),
    builder = new SnesValueDomainBuilder(domain.width, run),
    memo = new Map<string, { ref: number; nz_support: number }>();
  const solve = (
    level: number,
    reference: number,
    carryLow: number,
    carryHigh: number,
    zero: boolean,
    negative: boolean,
    guessed: number,
  ): { ref: number; nz_support: number } => {
    run.tick();
    if (reference === 0) return { ref: 0, nz_support: 0 };
    if (level === 8)
      return count === 16 && carryLow !== guessed
        ? { ref: 0, nz_support: 0 }
        : { ref: 1, nz_support: 1 << (Number(zero) + 2 * Number(negative)) };
    const key = `${level}:${reference}:${carryLow}:${carryHigh}:${Number(zero)}:${guessed}`,
      old = memo.get(key);
    if (old !== undefined) return old;
    const children = [0, 0, 0, 0];
    let nz_support = 0;
    for (let input = 0; input < (domain.width === 8 ? 2 : 4); input++) {
      const nextInput = snesValueDomainCursor(domain, reference, level, input);
      if (nextInput === 0) continue;
      const a = [input & 1, input >>> 1],
        carries = [carryLow, carryHigh],
        out = [a[0]!, a[1]!];
      let nextZero = zero,
        nextNegative = negative;
      for (const lane of count === 16 ? [0, 1] : [part]) {
        const result = a[lane]! + delta * carries[lane]!;
        out[lane] = result & 1;
        carries[lane] = delta === 1 ? Number(result > 1) : Number(result < 0);
        nextZero &&= out[lane] === 0;
        if (level === 7 && (count === 16 ? lane === 1 : lane === part))
          nextNegative = out[lane] !== 0;
      }
      const next = solve(
          level + 1,
          nextInput,
          carries[0]!,
          carries[1]!,
          nextZero,
          nextNegative,
          guessed,
        ),
        output = out[0]! | (out[1]! << 1);
      children[output] = builder.join(children[output]!, next.ref, "or");
      nz_support |= next.nz_support;
    }
    if (domain.width === 8) {
      children[2] = children[0]!;
      children[3] = children[1]!;
    }
    const result = { ref: builder.make(level, children), nz_support };
    memo.set(key, result);
    run.memo(memo.size);
    return result;
  };
  let root = 0,
    nz_support = 0;
  for (let guessed = 0; guessed < (count === 16 ? 2 : 1); guessed++) {
    const low = count === 16 || part === 0 ? 1 : 0,
      high = count === 16 ? guessed : part === 1 ? 1 : 0,
      result = solve(0, domain.root, low, high, true, false, guessed);
    root = builder.join(root, result.ref, "or");
    nz_support |= result.nz_support;
  }
  return { domain: builder.finish(root), nz_support };
};
