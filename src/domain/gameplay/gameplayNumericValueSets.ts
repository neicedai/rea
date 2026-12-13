import type { GameplayAllocation } from "./gameplayAllocation.js";

export type GameplayNumericValueSet = Readonly<{
  width_bits: 8 | 16;
  root: number;
  cardinality: number;
  min: number | null;
  max: number | null;
}>;
type Node = {
  bit: number;
  low: number;
  high: number;
  cardinality: number;
  min: number;
  max: number;
  decision: Readonly<{ bit: number; zero: number; one: number }>;
};
type Operation = "union" | "difference";
type Reference = { left: number; right: number; key: string };
type Frame = {
  reference: Reference;
  bit: number;
  low: Reference;
  high: Reference;
};

/** A finite numeric set; its bit decisions never create source/formal variables. */
export class GameplayNumericValueSets {
  private readonly nodes: (Node | null)[];
  private readonly unique: Map<string, number>;
  private readonly applications: Map<string, number>;
  private readonly wrappers: Map<number, GameplayNumericValueSet>;
  private readonly members: WeakSet<GameplayNumericValueSet>;

  constructor(
    readonly width_bits: 8 | 16,
    private readonly allocation?: GameplayAllocation,
  ) {
    if (width_bits !== 8 && width_bits !== 16)
      throw new RangeError(
        "Numeric sets require an architectural byte or word",
      );
    allocation?.reserve(1536, "numeric-value-sets");
    this.nodes = [null, null];
    this.unique = new Map();
    this.applications = new Map();
    this.wrappers = new Map();
    this.members = new WeakSet();
  }

  private original(set: GameplayNumericValueSet) {
    if (!this.members.has(set))
      throw new TypeError("Numeric set does not belong to this owner");
    return set.root;
  }
  private count(root: number, levels: number): number {
    if (root < 2) return root * 2 ** levels;
    const node = this.nodes[root]!;
    return node.cardinality * 2 ** (levels - node.bit - 1);
  }
  private minimum(root: number): number {
    return root === 1 ? 0 : this.nodes[root]!.min;
  }
  private maximum(root: number, levels: number): number {
    if (root === 1) return 2 ** levels - 1;
    const node = this.nodes[root]!;
    return node.max + 2 ** levels - 2 ** (node.bit + 1);
  }
  private wrap(root: number): GameplayNumericValueSet {
    const previous = this.wrappers.get(root);
    if (previous !== undefined) return previous;
    this.allocation?.reserve(384, "numeric-value-set-wrapper");
    const result = Object.freeze({
      width_bits: this.width_bits,
      root,
      cardinality: this.count(root, this.width_bits),
      min: root === 0 ? null : this.minimum(root),
      max: root === 0 ? null : this.maximum(root, this.width_bits),
    });
    this.wrappers.set(root, result);
    this.members.add(result);
    return result;
  }
  empty(): GameplayNumericValueSet {
    return this.wrap(0);
  }
  full(): GameplayNumericValueSet {
    return this.wrap(1);
  }
  /** Local set-DAG coordinates; zero and one are the empty/full terminals. */
  node(
    id: number,
  ): Readonly<{ bit: number; zero: number; one: number }> | null {
    if (!Number.isSafeInteger(id) || id < 0 || id >= this.nodes.length)
      throw new RangeError("Numeric set node is outside this owner");
    return this.nodes[id]?.decision ?? null;
  }
  private intern(bit: number, low: number, high: number): number {
    if (low === high) return low;
    this.allocation?.reserve(192, "numeric-value-set-node-key");
    const key = `${bit}:${low}:${high}`,
      previous = this.unique.get(key);
    if (previous !== undefined) return previous;
    this.allocation?.reserve(384, "numeric-value-set-node");
    const result = this.nodes.length,
      offset = 2 ** bit;
    this.nodes.push(
      Object.freeze({
        bit,
        low,
        high,
        cardinality: this.count(low, bit) + this.count(high, bit),
        min: low === 0 ? offset + this.minimum(high) : this.minimum(low),
        max:
          high === 0
            ? this.maximum(low, bit)
            : offset + this.maximum(high, bit),
        decision: Object.freeze({ bit, zero: low, one: high }),
      }),
    );
    this.unique.set(key, result);
    return result;
  }
  /** Compose suffix sets; higher numeric bits remain unconstrained. */
  branch(
    bit: number,
    low: GameplayNumericValueSet,
    high: GameplayNumericValueSet,
  ): GameplayNumericValueSet {
    const left = this.original(low),
      right = this.original(high);
    if (
      !Number.isInteger(bit) ||
      bit < 0 ||
      bit >= this.width_bits ||
      (this.nodes[left]?.bit ?? -1) >= bit ||
      (this.nodes[right]?.bit ?? -1) >= bit
    )
      throw new RangeError("Numeric set branches require ordered suffixes");
    return this.wrap(this.intern(bit, left, right));
  }
  contains(set: GameplayNumericValueSet, value: number): boolean {
    let root = this.original(set);
    if (!Number.isInteger(value) || value < 0 || value >= 2 ** this.width_bits)
      throw new RangeError("Numeric set value is outside its width");
    while (root > 1) {
      const node = this.nodes[root]!;
      root = value & (1 << node.bit) ? node.high : node.low;
    }
    return root === 1;
  }
  private reference(operation: Operation, left: number, right: number) {
    this.allocation?.reserve(256, "numeric-value-set-reference");
    if (operation === "union" && left > right) [left, right] = [right, left];
    return { left, right, key: `${operation}:${left}:${right}` };
  }
  private resolved(operation: Operation, reference: Reference) {
    const { left, right } = reference;
    if (operation === "union") {
      if (left === 0) return right;
      if (left === right || right === 0) return left;
      if (left === 1 || right === 1) return 1;
    } else {
      if (left === 0 || right === 1 || left === right) return 0;
      if (right === 0) return left;
    }
    return this.applications.get(reference.key);
  }
  private frame(operation: Operation, reference: Reference): Frame {
    this.allocation?.reserve(320, "numeric-value-set-frame");
    const left = this.nodes[reference.left],
      right = this.nodes[reference.right],
      bit = Math.max(left?.bit ?? -1, right?.bit ?? -1),
      branch = (root: number, node: Node | null | undefined, high: boolean) =>
        node?.bit === bit ? (high ? node.high : node.low) : root;
    return {
      reference,
      bit,
      low: this.reference(
        operation,
        branch(reference.left, left, false),
        branch(reference.right, right, false),
      ),
      high: this.reference(
        operation,
        branch(reference.left, left, true),
        branch(reference.right, right, true),
      ),
    };
  }
  private apply(
    operation: Operation,
    left: GameplayNumericValueSet,
    right: GameplayNumericValueSet,
  ) {
    const reference = this.reference(
        operation,
        this.original(left),
        this.original(right),
      ),
      previous = this.resolved(operation, reference);
    if (previous !== undefined) return this.wrap(previous);
    this.allocation?.reserve(128, "numeric-value-set-apply");
    const stack = [this.frame(operation, reference)];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!,
        low = this.resolved(operation, frame.low);
      if (low === undefined) {
        stack.push(this.frame(operation, frame.low));
        continue;
      }
      const high = this.resolved(operation, frame.high);
      if (high === undefined) {
        stack.push(this.frame(operation, frame.high));
        continue;
      }
      const result = this.intern(frame.bit, low, high);
      this.allocation?.reserve(128, "numeric-value-set-apply-result");
      this.applications.set(frame.reference.key, result);
      stack.pop();
    }
    return this.wrap(this.applications.get(reference.key)!);
  }
  union(left: GameplayNumericValueSet, right: GameplayNumericValueSet) {
    return this.apply("union", left, right);
  }
  difference(left: GameplayNumericValueSet, right: GameplayNumericValueSet) {
    return this.apply("difference", left, right);
  }
  /** Disjoint numeric cubes: omitted bits are free, including sparse word sets. */
  *cubes(
    set: GameplayNumericValueSet,
    allocation = this.allocation,
  ): Generator<{ mask: number; value: number }> {
    const root = this.original(set);
    allocation?.reserve(256, "numeric-value-set-cubes");
    const stack = [{ root, mask: 0, value: 0 }];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current.root === 0) continue;
      if (current.root === 1) {
        allocation?.reserve(128, "numeric-value-set-cube");
        yield { mask: current.mask, value: current.value };
        continue;
      }
      const node = this.nodes[current.root]!,
        flag = 2 ** node.bit,
        mask = current.mask | flag;
      allocation?.reserve(384, "numeric-value-set-cube-branches");
      stack.push(
        { root: node.high, mask, value: current.value | flag },
        { root: node.low, mask, value: current.value },
      );
    }
  }
  /** Ordered maximal intervals are lazy; no full word-value array is allocated. */
  *intervals(
    set: GameplayNumericValueSet,
    allocation = this.allocation,
  ): Generator<{ min: number; max: number }> {
    const root = this.original(set);
    allocation?.reserve(384, "numeric-value-set-intervals");
    const stack = [{ root, bit: this.width_bits - 1, value: 0 }];
    let pending: { min: number; max: number } | undefined;
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current.root === 0) continue;
      if (current.root === 1) {
        const max = current.value + 2 ** (current.bit + 1) - 1;
        if (pending !== undefined && pending.max + 1 === current.value)
          pending.max = max;
        else {
          if (pending !== undefined) yield pending;
          allocation?.reserve(128, "numeric-value-set-interval");
          pending = { min: current.value, max };
        }
        continue;
      }
      const node = this.nodes[current.root]!,
        selected = node.bit === current.bit;
      allocation?.reserve(384, "numeric-value-set-interval-branches");
      stack.push(
        {
          root: selected ? node.high : current.root,
          bit: current.bit - 1,
          value: current.value + 2 ** current.bit,
        },
        {
          root: selected ? node.low : current.root,
          bit: current.bit - 1,
          value: current.value,
        },
      );
    }
    if (pending !== undefined) yield pending;
  }
}
