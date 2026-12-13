import {
  snesWramAddressIntersects,
  type SnesWramAddressDomain,
} from "./snesWramAddress.js";

/** Private persistent Patricia tree. At most 17 physical WRAM address bits bound every lookup/update. */
export type SnesRamTree =
  | null
  | { readonly kind: "byte"; readonly offset: number; readonly write: number }
  | {
      readonly kind: "branch";
      readonly prefix: number;
      readonly bit: number;
      readonly zero: Exclude<SnesRamTree, null>;
      readonly one: Exclude<SnesRamTree, null>;
    };

export const readSnesRamTree = (
  tree: SnesRamTree,
  offset: number,
): number | null => {
  while (tree?.kind === "branch")
    tree = (offset & (1 << tree.bit)) === 0 ? tree.zero : tree.one;
  return tree?.offset === offset ? tree.write : null;
};
export const writeSnesRamTree = (
  tree: SnesRamTree,
  offset: number,
  write: number,
  intern: (node: Exclude<SnesRamTree, null>) => Exclude<SnesRamTree, null> = (
    node,
  ) => node,
): Exclude<SnesRamTree, null> => {
  if (tree === null) return intern({ kind: "byte", offset, write });
  const representative = tree.kind === "byte" ? tree.offset : tree.prefix;
  const bit = 31 - Math.clz32(offset ^ representative);
  if (bit > (tree.kind === "branch" ? tree.bit : -1)) {
    const leaf = intern({ kind: "byte" as const, offset, write }),
      right = (offset & (1 << bit)) !== 0;
    return intern({
      kind: "branch",
      bit,
      prefix: offset & (-1 << (bit + 1)),
      zero: right ? tree : leaf,
      one: right ? leaf : tree,
    });
  }
  if (tree.kind === "byte")
    return tree.write === write
      ? tree
      : intern({ kind: "byte", offset, write });
  return (offset & (1 << tree.bit)) === 0
    ? intern({
        ...tree,
        zero: writeSnesRamTree(tree.zero, offset, write, intern),
      })
    : intern({
        ...tree,
        one: writeSnesRamTree(tree.one, offset, write, intern),
      });
};
export const clearSnesRamTree = (
  tree: SnesRamTree,
  start: number,
  end: number,
  intern: (node: Exclude<SnesRamTree, null>) => Exclude<SnesRamTree, null> = (
    node,
  ) => node,
): SnesRamTree => {
  if (tree === null) return null;
  if (tree.kind === "byte")
    return tree.offset >= start && tree.offset < end ? null : tree;
  if (end <= tree.prefix || start >= tree.prefix + 2 ** (tree.bit + 1))
    return tree;
  if (start <= tree.prefix && end >= tree.prefix + 2 ** (tree.bit + 1))
    return null;
  const zero = clearSnesRamTree(tree.zero, start, end, intern),
    one = clearSnesRamTree(tree.one, start, end, intern);
  if (zero === null) return one;
  if (one === null) return zero;
  return zero === tree.zero && one === tree.one
    ? tree
    : intern({ ...tree, zero, one });
};

/** Visit retained witnesses, never the unknown destination's address combinations. */
export const clearSnesRamTreeMask = (
  tree: SnesRamTree,
  known_mask: number,
  value: number,
): SnesRamTree => {
  if (tree === null) return null;
  if (tree.kind === "byte")
    return (tree.offset & known_mask) === value ? null : tree;
  const varying = (1 << (tree.bit + 1)) - 1;
  const fixed = known_mask & ~varying;
  if ((tree.prefix & fixed) !== (value & fixed)) return tree;
  if ((known_mask & varying) === 0) return null;
  const zero = clearSnesRamTreeMask(tree.zero, known_mask, value),
    one = clearSnesRamTreeMask(tree.one, known_mask, value);
  if (zero === null) return one;
  if (one === null) return zero;
  return zero === tree.zero && one === tree.one ? tree : { ...tree, zero, one };
};

/** Clear compatible retained witnesses, pruning disjoint branches without enumerating the port domain. */
export const clearSnesRamTreeDomain = (
  tree: SnesRamTree,
  domain: SnesWramAddressDomain,
  clipStart = 0,
  clipEnd = 0x20000,
): SnesRamTree => {
  if (tree === null) return null;
  const start = tree.kind === "byte" ? tree.offset : tree.prefix;
  const end = start + (tree.kind === "byte" ? 1 : 2 ** (tree.bit + 1));
  if (
    !snesWramAddressIntersects(
      domain,
      Math.max(start, clipStart),
      Math.min(end, clipEnd),
    )
  )
    return tree;
  if (tree.kind === "byte") return null;
  const zero = clearSnesRamTreeDomain(tree.zero, domain, clipStart, clipEnd),
    one = clearSnesRamTreeDomain(tree.one, domain, clipStart, clipEnd);
  if (zero === null) return one;
  if (one === null) return zero;
  return zero === tree.zero && one === tree.one ? tree : { ...tree, zero, one };
};

/** Per-analysis hash consing of canonical numeric address trees. Private IDs only
 * index structural nodes; no ID is exposed as a value or historical identity. */
export class SnesRamTreeArena {
  private readonly nodes = new Map<string, Exclude<SnesRamTree, null>>();
  private readonly ids = new WeakMap<Exclude<SnesRamTree, null>, number>();
  private next = 0;
  private readonly references: Exclude<SnesRamTree, null>[] = [];
  private readonly sizes = new WeakMap<Exclude<SnesRamTree, null>, number>();
  readonly intern = (
    node: Exclude<SnesRamTree, null>,
  ): Exclude<SnesRamTree, null> => {
    const id = (child: Exclude<SnesRamTree, null>) => {
      let value = this.ids.get(child);
      if (value === undefined) {
        value = this.next++;
        this.ids.set(child, value);
        this.references[value] = child;
      }
      return value;
    };
    const key =
      node.kind === "byte"
        ? `b:${node.offset}:${node.write}`
        : `p:${node.prefix}:${node.bit}:${id(node.zero)}:${id(node.one)}`;
    const previous = this.nodes.get(key);
    if (previous !== undefined) return previous;
    this.nodes.set(key, node);
    this.sizes.set(
      node,
      node.kind === "byte" ? 1 : this.size(node.zero) + this.size(node.one),
    );
    id(node);
    return node;
  };
  size(tree: SnesRamTree): number {
    if (tree === null) return 0;
    let size = this.sizes.get(tree);
    if (size === undefined) {
      size =
        tree.kind === "byte" ? 1 : this.size(tree.zero) + this.size(tree.one);
      this.sizes.set(tree, size);
    }
    return size;
  }
  reference(tree: Exclude<SnesRamTree, null>): number {
    return this.ids.get(this.intern(tree))!;
  }
  resolve(reference: number): Exclude<SnesRamTree, null> {
    const tree = this.references[reference];
    if (tree === undefined)
      throw new Error(
        "A private RAM member tree must belong to its analysis arena",
      );
    return tree;
  }
  private count(tree: SnesRamTree, start: number, end: number): number {
    if (tree === null) return 0;
    const low = tree.kind === "byte" ? tree.offset : tree.prefix;
    const high = low + (tree.kind === "byte" ? 1 : 2 ** (tree.bit + 1));
    if (low >= end || high <= start) return 0;
    if (low >= start && high <= end) return this.size(tree);
    return tree.kind === "byte"
      ? 1
      : this.count(tree.zero, start, end) + this.count(tree.one, start, end);
  }
  /** At most 65536 non-singleton classes fit in 131072 physical WRAM bytes.
   * Find the first free private handle by subtree counts, never a handle scan. */
  firstFreeClass(tree: SnesRamTree): number {
    let start = 0,
      end = 0x10000;
    if (this.size(tree) === end)
      throw new Error(
        "Physical WRAM cannot create another non-singleton class",
      );
    while (end - start > 1) {
      const middle = (start + end) / 2;
      if (this.count(tree, start, middle) < middle - start) end = middle;
      else start = middle;
    }
    return start;
  }
}
export function* snesRamTreeEntries(
  tree: SnesRamTree,
): Generator<readonly [number, number]> {
  if (tree === null) return;
  if (tree.kind === "byte") yield [tree.offset, tree.write];
  else {
    yield* snesRamTreeEntries(tree.zero);
    yield* snesRamTreeEntries(tree.one);
  }
}

export const minSnesRamTree = (tree: SnesRamTree): number | null => {
  while (tree?.kind === "branch") tree = tree.zero;
  return tree?.offset ?? null;
};
export const maxSnesRamTree = (tree: SnesRamTree): number | null => {
  while (tree?.kind === "branch") tree = tree.one;
  return tree?.offset ?? null;
};
export const belowSnesRamTree = (
  tree: SnesRamTree,
  offset: number,
): number | null => {
  if (tree === null) return null;
  if (tree.kind === "byte") return tree.offset < offset ? tree.offset : null;
  if (tree.prefix >= offset) return null;
  if (tree.prefix + 2 ** (tree.bit + 1) <= offset) return maxSnesRamTree(tree);
  return (
    belowSnesRamTree(tree.one, offset) ?? belowSnesRamTree(tree.zero, offset)
  );
};
export const aboveSnesRamTree = (
  tree: SnesRamTree,
  offset: number,
): number | null => {
  if (tree === null) return null;
  if (tree.kind === "byte") return tree.offset > offset ? tree.offset : null;
  if (tree.prefix > offset) return minSnesRamTree(tree);
  if (tree.prefix + 2 ** (tree.bit + 1) <= offset + 1) return null;
  return (
    aboveSnesRamTree(tree.zero, offset) ?? aboveSnesRamTree(tree.one, offset)
  );
};
