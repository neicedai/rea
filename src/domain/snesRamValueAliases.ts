import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import {
  snesRegisterAliasFields,
  type SnesRegisterAliases,
  type SnesRegisterRamAliases,
} from "./snesRegisterAliases.js";
import {
  readSnesRamTree,
  writeSnesRamTree,
  clearSnesRamTree,
  snesRamTreeEntries,
  SnesRamTreeArena,
  type SnesRamTree,
  minSnesRamTree,
  maxSnesRamTree,
  belowSnesRamTree,
  aboveSnesRamTree,
} from "./snesRamTree.js";
import { ok, err, type Result } from "./result.js";
import type { SnesBits } from "./snesByteBits.js";
import type { SnesArithmeticEndpointPartition } from "./snesByteBits.js";

type Node = { parent: Node; members: SnesRamTree; handle: number | null };
const node = (
  members: SnesRamTree = null,
  handle: number | null = null,
): Node => {
  const value = { members, handle } as Node;
  value.parent = value;
  return value;
};
const find = (value: Node): Node =>
  value.parent === value ? value : (value.parent = find(value.parent));
export type SnesRamValueIndexes = {
  readonly members: SnesRamTree;
  readonly groups: SnesRamTree;
};
const representative = (facts: SnesFlowFacts, field: SnesRegisterByte) =>
  facts.register_aliases?.[field] ?? field;

/** A reference to one actual transaction read, never a writer or address tag. */
export type SnesRamValueRead = {
  readonly value: Node;
  readonly transaction: object;
};

/** Canonical RAM cycles own semantic equality. Private persistent indexes map a
 * member to a recyclable class handle and a handle to a persistent member tree.
 * Constructors and ordinary stores touch bounded tree paths, never whole classes.
 * Real unions visit the smaller actual class; invalidation visits retained members. */
export class SnesRamValueAliases {
  private readonly groups = new Map<number, Node>();
  private readonly singletons = new Map<number, Node>();
  private bridgeView = new Map<number, Node>();
  private readonly sources = new Map<SnesRegisterByte, Node>();
  private readonly bounds = new Map<SnesRegisterByte, SnesBits>();
  private readonly stores: { field: SnesRegisterByte; value: Node }[] = [];
  private readonly reads = new WeakMap<object, SnesRamValueRead>();
  private root: SnesRamTree;
  private memberIndex: SnesRamTree;
  private groupIndex: SnesRamTree;
  constructor(
    readonly initial: SnesRamTree,
    readonly arena: SnesRamTreeArena,
    readonly before: SnesFlowFacts,
    readonly initialIndexes: SnesRamValueIndexes = {
      members: null,
      groups: null,
    },
    private readonly knowledge?: (field: SnesRegisterByte) => SnesBits,
  ) {
    this.root = initial;
    this.memberIndex = initialIndexes.members;
    this.groupIndex = initialIndexes.groups;
    for (const offset of Object.values(before.register_ram_aliases ?? {}))
      this.bridgeView.set(offset, this.at(offset));
    for (const field of SNES_REGISTER_BYTES) {
      const rep = representative(before, field);
      if (!this.sources.has(rep)) {
        const offset = snesRegisterAliasFields(before.register_aliases, field)
          .map((member) => before.register_ram_aliases?.[member])
          .find((value) => value !== undefined);
        this.sources.set(rep, offset === undefined ? node() : this.at(offset));
      }
    }
  }
  get indexes(): SnesRamValueIndexes {
    return this.root === this.initial
      ? this.initialIndexes
      : { members: this.memberIndex, groups: this.groupIndex };
  }
  private put(
    tree: SnesRamTree,
    offset: number,
    value: number,
  ): Exclude<SnesRamTree, null> {
    return writeSnesRamTree(tree, offset, value, this.arena.intern);
  }
  private remove(tree: SnesRamTree, offset: number): SnesRamTree {
    return clearSnesRamTree(tree, offset, offset + 1, this.arena.intern);
  }
  private at(offset: number): Node {
    const handle = readSnesRamTree(this.memberIndex, offset);
    if (handle === null) {
      let value = this.singletons.get(offset);
      if (value === undefined) {
        value = node(this.put(null, offset, 0));
        this.singletons.set(offset, value);
      }
      return find(value);
    }
    let value = this.groups.get(handle);
    if (value === undefined) {
      const root = readSnesRamTree(this.groupIndex, handle);
      if (root === null)
        throw new Error(
          "A current RAM class must have its private member index",
        );
      value = node(this.arena.resolve(root), handle);
      this.groups.set(handle, value);
    }
    return find(value);
  }
  private save(value: Node): void {
    if (value.handle === null || value.members === null)
      throw new Error("Only non-singleton RAM classes own handles");
    this.groupIndex = this.put(
      this.groupIndex,
      value.handle,
      this.arena.reference(value.members),
    );
  }
  private detach(offset: number, value: Node): void {
    const size = this.arena.size(value.members);
    this.singletons.delete(offset);
    if (size === 1) {
      value.members = null;
      return;
    }
    const previous =
      belowSnesRamTree(value.members, offset) ?? maxSnesRamTree(value.members)!;
    const next =
      aboveSnesRamTree(value.members, offset) ?? minSnesRamTree(value.members)!;
    this.root = this.remove(this.put(this.root, previous, next), offset);
    value.members = this.remove(value.members, offset);
    this.memberIndex = this.remove(this.memberIndex, offset);
    if (size === 2) {
      const survivor = minSnesRamTree(value.members)!;
      this.root = this.remove(this.root, survivor);
      this.memberIndex = this.remove(this.memberIndex, survivor);
      this.groupIndex = this.remove(this.groupIndex, value.handle!);
      this.groups.delete(value.handle!);
      value.handle = null;
      this.singletons.set(survivor, value);
    } else this.save(value);
  }
  private insert(offset: number, value: Node): void {
    const size = this.arena.size(value.members);
    if (size === 0) {
      value.members = this.put(null, offset, 0);
      this.singletons.set(offset, value);
      return;
    }
    if (size === 1) {
      const first = minSnesRamTree(value.members)!,
        handle = this.arena.firstFreeClass(this.groupIndex);
      value.handle = handle;
      this.groups.set(handle, value);
      this.singletons.delete(first);
      this.memberIndex = this.put(
        this.put(this.memberIndex, first, handle),
        offset,
        handle,
      );
      this.root = this.put(this.put(this.root, first, offset), offset, first);
    } else {
      const previous =
        belowSnesRamTree(value.members, offset) ??
        maxSnesRamTree(value.members)!;
      const next =
        aboveSnesRamTree(value.members, offset) ??
        minSnesRamTree(value.members)!;
      this.memberIndex = this.put(this.memberIndex, offset, value.handle!);
      this.root = this.put(this.put(this.root, previous, offset), offset, next);
    }
    value.members = this.put(value.members, offset, 0);
    this.save(value);
  }
  private assign(offset: number, value: Node): void {
    value = find(value);
    const previous = this.at(offset);
    if (previous === value) return;
    this.detach(offset, previous);
    this.insert(offset, value);
  }
  private merge(left: Node, right: Node): Node {
    left = find(left);
    right = find(right);
    if (left === right) return left;
    if (this.arena.size(left.members) < this.arena.size(right.members))
      [left, right] = [right, left];
    // The immutable smaller root remains valid while the current indexes change.
    for (const [offset] of snesRamTreeEntries(right.members))
      this.assign(offset, left);
    right.parent = left;
    return left;
  }
  capture(
    byte: object,
    offset: number | null,
    witness: SnesBits,
  ): Result<SnesBits, { kind: "conflicting-read-bounds" }> {
    if (offset === null) return ok(witness);
    const value = this.at(offset);
    this.reads.set(byte, { value, transaction: this });
    let known_mask = witness.known_mask,
      known = witness.value;
    if (known_mask === 255 || this.knowledge === undefined) return ok(witness);
    // Resolve only real matching incoming carriers, at most nine endpoints. The
    // provider closes over constructor before/context and never a later fact set.
    for (const [field, source] of this.sources)
      if (find(source) === find(value)) {
        let bits = this.bounds.get(field);
        if (bits === undefined) {
          const selected = this.knowledge(field);
          bits = {
            known_mask: selected.known_mask & 255,
            value: selected.value & selected.known_mask & 255,
          };
          this.bounds.set(field, bits);
        }
        if (((known ^ bits.value) & known_mask & bits.known_mask) !== 0)
          return err({ kind: "conflicting-read-bounds" });
        known_mask |= bits.known_mask;
        known |= bits.value;
      }
    // New knowledge belongs to this actual read and its consuming output, not
    // the historical RAM writer. Legacy witness annotations remain unchanged.
    return ok(
      known_mask === witness.known_mask
        ? witness
        : { known_mask, value: known & known_mask },
    );
  }
  valueOfRead(byte: object): SnesRamValueRead | null {
    return this.reads.get(byte) ?? null;
  }
  private readValue(read: SnesRamValueRead): Node {
    if (read.transaction !== this)
      throw new Error("A RAM value read belongs to its actual transaction");
    return find(read.value);
  }
  source(field: SnesRegisterByte): Node {
    return find(this.sources.get(representative(this.before, field))!);
  }
  write(
    offset: number,
    source: SnesRegisterByte | SnesRamValueRead | null,
  ): void {
    const value =
      source === null
        ? node()
        : typeof source === "string"
          ? this.source(source)
          : this.readValue(source);
    this.assign(offset, value);
    if (typeof source === "string") this.stores.push({ field: source, value });
  }
  invalidate(matches: (offset: number) => boolean): void {
    const offsets = new Set<number>();
    for (const [offset] of snesRamTreeEntries(this.memberIndex))
      if (matches(offset)) offsets.add(offset);
    for (const offset of this.singletons.keys())
      if (matches(offset)) offsets.add(offset);
    for (const offset of offsets) this.assign(offset, node());
  }
  private registerNodes(facts: SnesFlowFacts): Map<SnesRegisterByte, Node> {
    const nodes = new Map<SnesRegisterByte, Node>();
    for (const field of SNES_REGISTER_BYTES) {
      const rep = representative(facts, field);
      if (nodes.has(rep)) continue;
      let value: Node | undefined;
      for (const member of snesRegisterAliasFields(
        facts.register_aliases,
        field,
      )) {
        const offset = facts.register_ram_aliases?.[member];
        if (offset === undefined) continue;
        const attached = this.bridgeView.get(offset);
        if (attached === undefined)
          throw new Error(
            "A RAM bridge must name its selected source-root value",
          );
        value =
          value === undefined ? find(attached) : this.merge(value, attached);
      }
      nodes.set(rep, value ?? node());
    }
    return nodes;
  }
  private emit(facts: SnesFlowFacts, nodes: Map<SnesRegisterByte, Node>): void {
    const first = new Map<Node, SnesRegisterByte>(),
      aliases: SnesRegisterAliases = {},
      bridges: SnesRegisterRamAliases = {};
    for (const field of SNES_REGISTER_BYTES) {
      const value = find(nodes.get(representative(facts, field))!),
        earlier = first.get(value);
      if (earlier !== undefined) aliases[field] = earlier;
      else {
        first.set(value, field);
        const minimum = minSnesRamTree(value.members);
        if (minimum !== null) bridges[field] = minimum;
      }
    }
    if (Object.keys(aliases).length === 0) delete facts.register_aliases;
    else facts.register_aliases = aliases;
    if (Object.keys(bridges).length === 0) delete facts.register_ram_aliases;
    else facts.register_ram_aliases = bridges;
    const view = new Map<number, Node>();
    for (const [value] of first) {
      const minimum = minSnesRamTree(value.members);
      if (minimum !== null) view.set(minimum, value);
    }
    this.bridgeView = view;
  }
  bindRegisterStores(
    facts: SnesFlowFacts,
    preserved: readonly SnesRegisterByte[],
  ): void {
    const nodes = this.registerNodes(facts);
    for (const store of this.stores)
      if (preserved.includes(store.field)) {
        const rep = representative(facts, store.field);
        nodes.set(rep, this.merge(nodes.get(rep)!, store.value));
      }
    this.emit(facts, nodes);
  }
  bindRegisterReads(
    facts: SnesFlowFacts,
    pairs: readonly (readonly [SnesRegisterByte, SnesRamValueRead])[],
  ): void {
    const nodes = this.registerNodes(facts);
    for (const [field, read] of pairs) {
      const rep = representative(facts, field);
      nodes.set(rep, this.merge(nodes.get(rep)!, this.readValue(read)));
    }
    this.emit(facts, nodes);
  }
  joinRegisterValues(
    facts: SnesFlowFacts,
    pairs: readonly (readonly [SnesRegisterByte, SnesRegisterByte])[],
  ): void {
    const nodes = this.registerNodes(facts);
    for (const [a, b] of pairs)
      this.merge(
        nodes.get(representative(facts, a))!,
        nodes.get(representative(facts, b))!,
      );
    this.emit(facts, nodes);
  }
  operandPartition(
    register: "a" | "x" | "y",
    narrow: boolean,
    reads: readonly [SnesRamValueRead | null, SnesRamValueRead | null],
  ): SnesArithmeticEndpointPartition {
    const values = [
      this.source(`${register}_low`),
      narrow ? node() : this.source(`${register}_high`),
      reads[0] === null ? node() : this.readValue(reads[0]),
      narrow || reads[1] === null ? node() : this.readValue(reads[1]),
    ];
    const ids = new Map<Node, number>();
    return values.map((value) => {
      value = find(value);
      if (!ids.has(value)) ids.set(value, ids.size);
      return ids.get(value)!;
    }) as unknown as SnesArithmeticEndpointPartition;
  }
  commit(facts: SnesFlowFacts): SnesRamTree {
    this.emit(facts, this.registerNodes(facts));
    return this.root;
  }
}
