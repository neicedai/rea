import type {
  SnesFlowFacts,
  SnesStackByte,
  SnesStackAnchorSource,
} from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import {
  advanceSnesStackPointer,
  snesStackPointerBits,
} from "./snesStackPointer.js";

export const setSnesStackGap = (
  facts: Pick<SnesFlowFacts, "stack_gap">,
  gap: number,
): void => {
  if (gap === 0) delete facts.stack_gap;
  else facts.stack_gap = gap;
};

const savedOffsets = (
  pool: readonly SnesStackByte[],
  start: number | null,
  height: number,
  gap: number,
) => {
  const offsets = new Map<number, number>();
  let head = start,
    offset = gap + 1,
    remaining = height;
  return (byte: SnesStackByte): number | null => {
    // Parents precede their child in the byte pool; a newer missing byte cannot
    // occur below this frontier. Do not consume the bound on such a miss.
    while (
      !offsets.has(byte.index) &&
      head !== null &&
      head >= byte.index &&
      remaining-- > 0
    ) {
      const saved = pool[head];
      if (saved === undefined || offsets.has(head)) break;
      offsets.set(head, offset);
      offset += 1 + (saved.parent_gap ?? 0);
      head = saved.parent_index;
    }
    return offsets.get(byte.index) ?? null;
  };
};

export type SnesStackBytePosition = {
  address: number | null;
  offset: number | null;
};

export const snesStackAnchorSources = (
  anchor: SnesFlowFacts["stack_anchor"],
): readonly SnesStackAnchorSource[] => {
  if (anchor === null) return [];
  const { older_positions, ...latest } = anchor;
  return [latest, ...(older_positions ?? [])];
};

/** Source spans have disjoint descending index ranges; only one can contain a byte. */
export const snesStackAnchoredPositions = (
  pool: readonly SnesStackByte[],
  anchor: SnesFlowFacts["stack_anchor"],
) => {
  const lookups = new Map<number, ReturnType<typeof savedOffsets>>();
  return (
    byte: SnesStackByte,
  ): {
    source: SnesStackAnchorSource;
    source_index: number;
    offset: number;
  } | null => {
    if (anchor === null || byte.index > anchor.stack_index) return null;
    const older = anchor.older_positions ?? [];
    const sourceAt = (index: number) =>
      index === 0 ? anchor : older[index - 1]!;
    let low = 0,
      high = older.length + 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sourceAt(middle).stack_index >= byte.index) low = middle + 1;
      else high = middle;
    }
    const source_index = low - 1,
      source = sourceAt(source_index);
    let lookup = lookups.get(source_index);
    if (lookup === undefined) {
      lookup = savedOffsets(
        pool,
        source.stack_index,
        source.stack_height,
        source.head_gap ?? 0,
      );
      lookups.set(source_index, lookup);
    }
    const offset = lookup(byte);
    return offset === null ? null : { source, source_index, offset };
  };
};

/** Remove source spans once the live head has passed all of their opaque bytes. */
export const compactSnesStackAnchors = (
  facts: SnesFlowFacts,
): SnesFlowFacts => {
  const anchor = facts.stack_anchor;
  if (anchor === null) return facts;
  const sources = snesStackAnchorSources(anchor);
  const kept = sources.filter(
    (source) =>
      source.opaque_tail_index === undefined ||
      (facts.stack_index !== null &&
        facts.stack_index >= source.opaque_tail_index),
  );
  if (kept.length === sources.length) return facts;
  if (kept.length === 0) return { ...facts, stack_anchor: null };
  const [latest, ...older] = kept;
  return {
    ...facts,
    stack_anchor: {
      ...latest!,
      ...(older.length === 0 ? {} : { older_positions: older }),
    },
  };
};

/** Resolves coordinates only for existing saved bytes; opaque bytes keep their source identity. */
export const snesStackBytePositions = (
  pool: readonly SnesStackByte[],
  facts: Pick<
    SnesFlowFacts,
    | "stack_anchor"
    | "sp_value"
    | "sp_bits"
    | "sp_domain"
    | "stack_gap"
    | "stack_index"
    | "stack_height"
  >,
  context: SnesCpuDecodeContext,
): ((byte: SnesStackByte) => SnesStackBytePosition) => {
  const anchor = facts.stack_anchor;
  const current = savedOffsets(
    pool,
    facts.stack_index,
    facts.stack_height,
    facts.stack_gap ?? 0,
  );
  const anchored = snesStackAnchoredPositions(pool, anchor);
  const sp = snesStackPointerBits(facts, context);
  const selected = (address: number): SnesStackBytePosition => {
    if (sp.known_mask !== 65535) return { address, offset: null };
    const word = (address - sp.value) & 65535;
    const page = (address - sp.value) & 255;
    const offset =
      context.e === false
        ? word || 65536
        : address < 0x100 ||
            address >= 0x200 ||
            sp.value < 0x100 ||
            sp.value >= 0x200
          ? null
          : context.e === true
            ? page || 256
            : word === page && word !== 0
              ? word
              : null;
    return { address, offset };
  };
  return (byte) => {
    if (byte.physical_address !== null) return selected(byte.physical_address);
    const old = anchored(byte);
    if (old !== null)
      return selected(
        old.source.e
          ? 0x100 | ((old.source.sp_value + old.offset) & 255)
          : (old.source.sp_value + old.offset) & 65535,
      );
    const offset = current(byte);
    if (offset === null) return { address: null, offset: null };
    const position = advanceSnesStackPointer(facts, context, offset).bits;
    return {
      address: position.known_mask === 65535 ? position.value : null,
      offset,
    };
  };
};
