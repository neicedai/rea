import { z } from "zod";
import type { SnesBits } from "./snesByteBits.js";

export type SnesValueDomainWidth = 8 | 16;
export type SnesValueDomainNode = [number, number, number, number, number];
export type SnesValueDomain = {
  width: SnesValueDomainWidth;
  root: number;
  nodes: SnesValueDomainNode[];
};

export type SnesValueDomainFlags = {
  carry: boolean | null;
  zero: boolean | null;
  negative: boolean | null;
};

export type SnesValueDomainMeter = {
  work: number;
  checkpoints: number;
  nodes_created: number;
  peak_manager_nodes: number;
  memo_entries: number;
  peak_memo_entries: number;
};
export type SnesValueDomainControl = {
  signal?: AbortSignal;
  cancel_flag?: Int32Array;
  checkpoint?: (work: number) => void;
  meter?: SnesValueDomainMeter;
};
export const createSnesValueDomainMeter = (): SnesValueDomainMeter => ({
  work: 0,
  checkpoints: 0,
  nodes_created: 0,
  peak_manager_nodes: 0,
  memo_entries: 0,
  peak_memo_entries: 0,
});
/** Internal shared work/cancellation boundary for finite domain consumers. */
export class SnesValueDomainRun {
  meter: SnesValueDomainMeter;
  constructor(readonly control: SnesValueDomainControl = {}) {
    this.meter = control.meter ?? createSnesValueDomainMeter();
    this.check();
  }
  check() {
    this.meter.checkpoints++;
    this.control.checkpoint?.(this.meter.work);
    if (
      this.control.signal?.aborted ||
      (this.control.cancel_flag !== undefined &&
        Atomics.load(this.control.cancel_flag, 0) !== 0)
    )
      throw new DOMException("Value-domain operation cancelled", "AbortError");
  }
  tick() {
    this.meter.work++;
    if ((this.meter.work & 255) === 0) this.check();
  }
  memo(size: number) {
    this.meter.memo_entries++;
    this.meter.peak_memo_entries = Math.max(this.meter.peak_memo_entries, size);
  }
}
/** Internal canonical hash-cons owner, shared by domain queries. */
export class SnesValueDomainBuilder {
  nodes: SnesValueDomainNode[] = [];
  private ids = new Map<string, number>();
  private joins = new Map<string, number>();
  constructor(
    readonly width: SnesValueDomainWidth,
    readonly run: SnesValueDomainRun,
  ) {}
  make(level: number, children: readonly number[]): number {
    this.run.tick();
    if (children.every((child) => child === children[0])) return children[0]!;
    const hashKey = `${level}:${children.join(",")}`;
    const found = this.ids.get(hashKey);
    if (found !== undefined) return found;
    const id = this.nodes.length + 2;
    this.nodes.push([
      level,
      children[0]!,
      children[1]!,
      children[2]!,
      children[3]!,
    ]);
    this.ids.set(hashKey, id);
    this.run.meter.nodes_created++;
    this.run.meter.peak_manager_nodes = Math.max(
      this.run.meter.peak_manager_nodes,
      this.nodes.length,
    );
    return id;
  }
  join(a: number, b: number, op: "and" | "or"): number {
    this.run.tick();
    if (a === b) return a;
    if (op === "and") {
      if (a === 0 || b === 0) return 0;
      if (a === 1) return b;
      if (b === 1) return a;
    } else {
      if (a === 1 || b === 1) return 1;
      if (a === 0) return b;
      if (b === 0) return a;
    }
    if (a > b) [a, b] = [b, a];
    const hashKey = `${op}:${a}:${b}`,
      old = this.joins.get(hashKey);
    if (old !== undefined) return old;
    const an = this.nodes[a - 2]!,
      bn = this.nodes[b - 2]!,
      level = Math.min(an[0], bn[0]),
      children: number[] = [];
    for (let row = 0; row < 4; row++)
      children.push(
        this.join(
          an[0] === level ? an[row + 1]! : a,
          bn[0] === level ? bn[row + 1]! : b,
          op,
        ),
      );
    const result = this.make(level, children);
    this.joins.set(hashKey, result);
    this.run.memo(this.joins.size);
    return result;
  }
  import(domain: SnesValueDomain): number {
    const cache = new Map<number, number>();
    const read = (ref: number): number => {
      this.run.tick();
      if (ref < 2) return ref;
      const old = cache.get(ref);
      if (old !== undefined) return old;
      const node = domain.nodes[ref - 2]!;
      const result = this.make(node[0], node.slice(1).map(read));
      cache.set(ref, result);
      return result;
    };
    return read(domain.root);
  }
  finish(root: number): SnesValueDomain {
    // Fresh child-first numbering removes unreachable intermediate apply nodes.
    const out = new SnesValueDomainBuilder(this.width, this.run),
      cache = new Map<number, number>();
    const visit = (id: number): number => {
      this.run.tick();
      if (id < 2) return id;
      const old = cache.get(id);
      if (old !== undefined) return old;
      const node = this.nodes[id - 2]!;
      const next = out.make(node[0], node.slice(1).map(visit));
      cache.set(id, next);
      return next;
    };
    const result = { width: this.width, root: visit(root), nodes: out.nodes };
    this.run.check();
    return result;
  }
}
const sameWidth = (a: SnesValueDomain, b: SnesValueDomain) => {
  if (a.width !== b.width)
    throw new RangeError("SnesValueDomain widths differ");
};
export const snesEmptyValueDomain = (
  width: SnesValueDomainWidth,
): SnesValueDomain => ({ width, root: 0, nodes: [] });
export const snesUniversalValueDomain = (
  width: SnesValueDomainWidth,
): SnesValueDomain => ({ width, root: 1, nodes: [] });
export const snesValueDomainCursor = (
  domain: SnesValueDomain,
  reference: number,
  level: number,
  row: number,
): number => {
  if (reference < 2) return reference;
  const node = domain.nodes[reference - 2];
  if (node === undefined || node[0] < level)
    throw new RangeError("Out-of-order domain snesValueDomainCursor");
  return node[0] === level ? node[row + 1]! : reference;
};
export const snesValueDomainContains = (
  domain: SnesValueDomain,
  value: number,
): boolean => {
  let ref = domain.root;
  for (let level = 0; level < 8; level++)
    ref = snesValueDomainCursor(
      domain,
      ref,
      level,
      ((value >>> level) & 1) |
        (domain.width === 8 ? 0 : ((value >>> (level + 8)) & 1) << 1),
    );
  return ref === 1;
};
export const normalizeSnesValueDomain = (
  domain: SnesValueDomain,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  const run = new SnesValueDomainRun(control);
  if (domain.width !== 8 && domain.width !== 16)
    throw new RangeError("Unsupported domain width");
  if (domain.nodes.length > 21845)
    throw new RangeError(
      "Raw domain exceeds the architecture-sized unfolded tree",
    );
  if (
    !Number.isInteger(domain.root) ||
    domain.root < 0 ||
    domain.root >= domain.nodes.length + 2
  )
    throw new RangeError("Invalid root");
  for (const node of domain.nodes) {
    run.tick();
    if (
      node.length !== 5 ||
      !Number.isInteger(node[0]) ||
      node[0] < 0 ||
      node[0] >= 8
    )
      throw new RangeError("Invalid level");
    for (const ref of node.slice(1)) {
      if (
        !Number.isInteger(ref) ||
        ref < 0 ||
        ref >= domain.nodes.length + 2 ||
        (ref > 1 && domain.nodes[ref - 2]![0] <= node[0])
      )
        throw new RangeError("Invalid ordered reference");
    }
    if (domain.width === 8 && (node[1] !== node[3] || node[2] !== node[4]))
      throw new RangeError("Byte domain has a nonreplicated high axis");
  }
  const manager = new SnesValueDomainBuilder(domain.width, run);
  return manager.finish(manager.import(domain));
};
export const snesValueDomainKey = (domain: SnesValueDomain): string =>
  JSON.stringify(domain);
export const snesValueDomainFromBits = (
  width: SnesValueDomainWidth,
  bits: SnesBits,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  const run = new SnesValueDomainRun(control),
    manager = new SnesValueDomainBuilder(width, run);
  let ref = 1;
  for (let level = 7; level >= 0; level--) {
    const children: number[] = [];
    for (let row = 0; row < 4; row++) {
      const value = ((row & 1) << level) | ((row >>> 1) << (level + 8)),
        mask = (1 << level) | (width === 8 ? 0 : 1 << (level + 8));
      children.push(
        ((value ^ bits.value) & bits.known_mask & mask) === 0 ? ref : 0,
      );
    }
    ref = manager.make(level, children);
  }
  return manager.finish(ref);
};
/** Enumerate the finite actual byte/word input format, never word pairs or histories. */
export const snesValueDomainFromPredicate = (
  width: SnesValueDomainWidth,
  predicate: (value: number) => boolean,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  const run = new SnesValueDomainRun(control),
    manager = new SnesValueDomainBuilder(width, run);
  const descend = (level: number, value: number): number => {
    run.tick();
    if (level === 8) return Number(predicate(value));
    const children: number[] = [];
    for (let row = 0; row < (width === 8 ? 2 : 4); row++)
      children.push(
        descend(
          level + 1,
          value | ((row & 1) << level) | ((row >>> 1) << (level + 8)),
        ),
      );
    if (width === 8) children.push(children[0]!, children[1]!);
    return manager.make(level, children);
  };
  return manager.finish(descend(0, 0));
};
/** Evaluate only admitted current inputs; a constant domain visits one leaf. */
export const snesFilterValueDomain = (
  domain: SnesValueDomain,
  predicate: (value: number) => boolean,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  const run = new SnesValueDomainRun(control),
    builder = new SnesValueDomainBuilder(domain.width, run),
    original = builder.import(domain);
  const visit = (level: number, reference: number, value: number): number => {
    run.tick();
    if (reference === 0) return 0;
    if (level === 8) return Number(predicate(value));
    const children: number[] = [];
    for (let row = 0; row < (domain.width === 8 ? 2 : 4); row++)
      children.push(
        visit(
          level + 1,
          snesValueDomainCursor(domain, reference, level, row),
          value | ((row & 1) << level) | ((row >>> 1) << (level + 8)),
        ),
      );
    if (domain.width === 8) children.push(children[0]!, children[1]!);
    return builder.make(level, children);
  };
  const result = visit(0, domain.root, 0);
  if (result === original) {
    run.check();
    return domain;
  }
  return builder.finish(result);
};
const binary = (
  a: SnesValueDomain,
  b: SnesValueDomain,
  op: "and" | "or",
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  sameWidth(a, b);
  const manager = new SnesValueDomainBuilder(
    a.width,
    new SnesValueDomainRun(control),
  );
  return manager.finish(manager.join(manager.import(a), manager.import(b), op));
};
export const snesUnionValueDomains = (
  a: SnesValueDomain,
  b: SnesValueDomain,
  control?: SnesValueDomainControl,
): SnesValueDomain => binary(a, b, "or", control);
export const snesIntersectValueDomains = (
  a: SnesValueDomain,
  b: SnesValueDomain,
  control?: SnesValueDomainControl,
): SnesValueDomain => binary(a, b, "and", control);
export const snesComplementValueDomain = (
  domain: SnesValueDomain,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  const manager = new SnesValueDomainBuilder(
      domain.width,
      new SnesValueDomainRun(control),
    ),
    cache = new Map<number, number>();
  const visit = (id: number): number => {
    manager.run.tick();
    if (id < 2) return 1 - id;
    const old = cache.get(id);
    if (old !== undefined) return old;
    const n = domain.nodes[id - 2]!,
      next = manager.make(n[0], n.slice(1).map(visit));
    cache.set(id, next);
    return next;
  };
  return manager.finish(visit(domain.root));
};
export const snesRestrictValueDomain = (
  domain: SnesValueDomain,
  bits: SnesBits,
  control?: SnesValueDomainControl,
): SnesValueDomain =>
  snesIntersectValueDomains(
    domain,
    snesValueDomainFromBits(domain.width, bits, control),
    control,
  );
export const snesCofactorValueDomain = (
  domain: SnesValueDomain,
  level: number,
  row: number,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  if (
    !Number.isInteger(level) ||
    level < 0 ||
    level >= 8 ||
    !Number.isInteger(row) ||
    row < 0 ||
    row >= 4
  )
    throw new RangeError("Invalid snesCofactorValueDomain");
  const manager = new SnesValueDomainBuilder(
      domain.width,
      new SnesValueDomainRun(control),
    ),
    cache = new Map<number, number>();
  const visit = (id: number): number => {
    manager.run.tick();
    if (id < 2) return id;
    const old = cache.get(id);
    if (old !== undefined) return old;
    const node = domain.nodes[id - 2]!,
      out =
        node[0] === level
          ? visit(node[row + 1]!)
          : manager.make(node[0], node.slice(1).map(visit));
    cache.set(id, out);
    return out;
  };
  return manager.finish(visit(domain.root));
};
const remap = (
  domain: SnesValueDomain,
  width: SnesValueDomainWidth,
  mapping: (row: number) => readonly number[],
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  const manager = new SnesValueDomainBuilder(
      width,
      new SnesValueDomainRun(control),
    ),
    cache = new Map<number, number>();
  const visit = (id: number): number => {
    manager.run.tick();
    if (id < 2) return id;
    const old = cache.get(id);
    if (old !== undefined) return old;
    const node = domain.nodes[id - 2]!,
      children: number[] = [];
    for (let row = 0; row < 4; row++) {
      const choices = mapping(row);
      let child = 0;
      for (const source of choices)
        child = manager.join(child, visit(node[source + 1]!), "or");
      children.push(child);
    }
    const out = manager.make(node[0], children);
    cache.set(id, out);
    return out;
  };
  return manager.finish(visit(domain.root));
};
export const snesProjectValueDomainByte = (
  domain: SnesValueDomain,
  part: 0 | 1,
  control?: SnesValueDomainControl,
): SnesValueDomain =>
  domain.width === 8
    ? normalizeSnesValueDomain(domain, control)
    : remap(
        domain,
        8,
        (row) =>
          part === 0
            ? [row & 1, (row & 1) + 2]
            : [(row & 1) * 2, (row & 1) * 2 + 1],
        control,
      );
export const snesLiftValueDomainByte = (
  domain: SnesValueDomain,
  part: 0 | 1,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  if (domain.width !== 8) throw new RangeError("Lift requires a byte");
  return remap(
    domain,
    16,
    (row) => [part === 0 ? row & 1 : row >>> 1],
    control,
  );
};
export const snesLiftDiagonalValueDomain = (
  domain: SnesValueDomain,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  if (domain.width !== 8) throw new RangeError("Diagonal lift requires a byte");
  // An explicit equality restriction is necessary even at skipped input levels.
  const run = new SnesValueDomainRun(control),
    builder = new SnesValueDomainBuilder(16, run);
  let equal = 1;
  for (let level = 7; level >= 0; level--)
    equal = builder.make(level, [equal, 0, 0, equal]);
  return snesIntersectValueDomains(
    snesLiftValueDomainByte(domain, 0, control),
    builder.finish(equal),
    control,
  );
};
export const snesSwapValueDomain = (
  domain: SnesValueDomain,
  control?: SnesValueDomainControl,
): SnesValueDomain => {
  if (domain.width !== 16) throw new RangeError("Swap requires a word");
  return remap(domain, 16, (row) => [((row & 1) << 1) | (row >>> 1)], control);
};
export const snesDiagonalValueDomain = (
  domain: SnesValueDomain,
  control?: SnesValueDomainControl,
): SnesValueDomain =>
  domain.width === 8
    ? normalizeSnesValueDomain(domain, control)
    : remap(domain, 8, (row) => [row & 1 ? 3 : 0], control);
export const snesValueDomainBits = (
  domain: SnesValueDomain,
  control?: SnesValueDomainControl,
): { possible: false } | { possible: true; bits: SnesBits } => {
  const run = new SnesValueDomainRun(control),
    cache = new Map<string, SnesBits | null>();
  const visit = (level: number, reference: number): SnesBits | null => {
    run.tick();
    if (reference === 0) return null;
    if (level === 8) return { known_mask: 0, value: 0 };
    const cacheKey = `${level}:${reference}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey)!;
    let joined: SnesBits | null = null;
    for (let row = 0; row < (domain.width === 8 ? 2 : 4); row++) {
      const next = visit(
        level + 1,
        snesValueDomainCursor(domain, reference, level, row),
      );
      if (next === null) continue;
      const mask = (1 << level) | (domain.width === 8 ? 0 : 1 << (level + 8)),
        value = ((row & 1) << level) | ((row >>> 1) << (level + 8)),
        candidate = {
          known_mask: next.known_mask | mask,
          value: next.value | value,
        };
      if (joined === null) joined = candidate;
      else {
        const known_mask: number =
          joined.known_mask &
          candidate.known_mask &
          ~(joined.value ^ candidate.value);
        joined = { known_mask, value: joined.value & known_mask };
      }
    }
    cache.set(cacheKey, joined);
    run.memo(cache.size);
    return joined;
  };
  const bits = visit(0, domain.root);
  run.check();
  return bits === null ? { possible: false } : { possible: true, bits };
};

const refSchema = z.number().int().min(0).max(5476);
const nodeSchema = z
  .tuple([
    z.number().int().min(0).max(7),
    refSchema,
    refSchema,
    refSchema,
    refSchema,
  ])
  .meta({ minItems: 5, maxItems: 5 });
/** The fixed 16-bit format bounds the reduced paired-bit representation. */
export const snesValueDomainSchema = z
  .strictObject({
    width: z.union([z.literal(8), z.literal(16)]),
    root: refSchema,
    nodes: z.array(nodeSchema).max(5475),
  })
  .superRefine((domain, ctx) => {
    if (domain.width === 8 && domain.nodes.length > 77) {
      ctx.addIssue({
        code: "custom",
        path: ["nodes"],
        message: "A canonical byte value domain has at most 77 decision nodes.",
      });
      return;
    }
    try {
      const canonical = normalizeSnesValueDomain(domain);
      if (JSON.stringify(domain) !== JSON.stringify(canonical))
        ctx.addIssue({
          code: "custom",
          message:
            "A value domain must use reduced reachable decisions and canonical child-first numbering.",
        });
    } catch {
      ctx.addIssue({
        code: "custom",
        message:
          "A value domain requires ordered acyclic references and a replicated high axis for byte width.",
      });
    }
  })
  .describe(
    "Canonical finite current byte/word values, independent of P and protected-frame identity. References 0/1 are false/true; each node [bit,00,10,01,11] selects the current low/high input-bit pair at one of eight ordered offsets. Byte domains replicate the unused high axis. Identical decisions are shared, all-equal decisions and unreachable nodes are removed, and child-first numbering follows row order. The 8/16-bit format bounds reduced storage at 77/5475 nodes; an empty domain excludes a path rather than granting knowledge. The structural representation does not establish historical value or frame ownership.",
  );
