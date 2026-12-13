import type { GameplayAllocation } from "./gameplayAllocation.js";

export type GameplayInputLeaf = {
  access_ref: string;
  bit: number;
};
export type GameplayBooleanOperation = "AND" | "ORA" | "EOR";
type Node<T extends GameplayInputLeaf> = {
  kind: "constant" | "input" | "opaque" | "not" | GameplayBooleanOperation;
  left?: number;
  right?: number;
  input?: T;
  support: readonly number[] | null;
  truth: number | null;
};
export type GameplayInputPair<T extends GameplayInputLeaf> = {
  earlier: T;
  later: T;
  truth_table: number;
};

/** Interned Boolean syntax stays linear in produced operations. Only a function
 * with exactly two actual input-read leaves receives a four-row interpretation;
 * opaque and larger expressions remain in the DAG, never a guessed pair. */
export class GameplayBitExpressions<T extends GameplayInputLeaf> {
  private readonly nodes: Node<T>[];
  private readonly interned: Map<string, number>;
  constructor(
    private readonly compare: (left: T, right: T) => number | null,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(3 * 128, "gameplay-bit-expression-index");
    this.nodes = [
      { kind: "constant", support: [], truth: 0 },
      { kind: "constant", support: [], truth: 1 },
    ];
    this.interned = new Map();
  }
  input(source: T): number {
    const key = `input:${source.access_ref}:${source.bit}`;
    const existing = this.interned.get(key);
    if (existing !== undefined) return existing;
    const result = this.nodes.length;
    return this.store(key, {
      kind: "input",
      input: source,
      support: [result],
      truth: 2,
    });
  }
  opaque(event: string, bit: number): number {
    const key = `opaque:${event}:${bit}`,
      existing = this.interned.get(key);
    if (existing !== undefined) return existing;
    return this.store(key, { kind: "opaque", support: null, truth: null });
  }
  inputSource(expression: number): T | null {
    return this.nodes[expression]?.input ?? null;
  }
  isZero(expression: number): boolean {
    return expression === 0;
  }
  size(): number {
    return this.nodes.length;
  }
  private complement(left: number, right: number): boolean {
    return (
      (this.nodes[left]?.kind === "not" && this.nodes[left]?.left === right) ||
      (this.nodes[right]?.kind === "not" && this.nodes[right]?.left === left)
    );
  }
  invert(expression: number): number {
    if (expression < 2) return 1 - expression;
    const node = this.nodes[expression]!;
    if (node.kind === "not") return node.left!;
    return this.store(`not:${expression}`, {
      kind: "not",
      left: expression,
      support: node.support,
      truth:
        node.truth === null
          ? null
          : node.truth ^ ((1 << (1 << node.support!.length)) - 1),
    });
  }
  operation(
    operation: GameplayBooleanOperation,
    lhs: number,
    rhs: number,
  ): number {
    const [left, right] = lhs <= rhs ? [lhs, rhs] : [rhs, lhs];
    if (left === right) return operation === "EOR" ? 0 : left;
    if (this.complement(left, right)) return operation === "AND" ? 0 : 1;
    if (operation === "AND") {
      if (left === 0) return 0;
      if (left === 1) return right;
    } else if (operation === "ORA") {
      if (left === 0) return right;
      if (left === 1) return 1;
    } else {
      if (left === 0) return right;
      if (left === 1) return this.invert(right);
    }
    const key = `${operation}:${left}:${right}`,
      existing = this.interned.get(key);
    if (existing !== undefined) return existing;
    const support = this.support(left, right);
    const truth =
      support === null ? null : this.truth(operation, left, right, support);
    const reduced =
      support === null || truth === null ? null : this.reduce(support, truth);
    return (
      reduced ??
      this.store(key, { kind: operation, left, right, support, truth })
    );
  }
  private store(key: string, node: Node<T>): number {
    const existing = this.interned.get(key);
    if (existing !== undefined) return existing;
    this.allocation?.reserve(
      384 + key.length * 2 + (node.support?.length ?? 0) * 64,
      "gameplay-bit-expression-node",
    );
    const result = this.nodes.length;
    this.nodes.push(node);
    this.interned.set(key, result);
    return result;
  }
  private support(left: number, right: number): readonly number[] | null {
    const lhs = this.nodes[left]!.support,
      rhs = this.nodes[right]!.support;
    if (lhs === null || rhs === null) return null;
    const support = [...new Set([...lhs, ...rhs])].sort((a, b) => a - b);
    return support.length > 2 ? null : support;
  }
  private truth(
    operation: GameplayBooleanOperation,
    left: number,
    right: number,
    support: readonly number[],
  ): number {
    let result = 0;
    for (let row = 0; row < 1 << support.length; row++) {
      const lhs = this.row(left, support, row),
        rhs = this.row(right, support, row);
      const bit =
        operation === "AND"
          ? lhs & rhs
          : operation === "ORA"
            ? lhs | rhs
            : lhs ^ rhs;
      result |= bit << row;
    }
    return result;
  }
  private row(
    expression: number,
    support: readonly number[],
    row: number,
  ): number {
    const node = this.nodes[expression]!;
    let selected = 0;
    for (const leaf of node.support!) {
      const index = support.indexOf(leaf);
      selected = (selected << 1) | ((row >> (support.length - index - 1)) & 1);
    }
    return (node.truth! >> selected) & 1;
  }
  private reduce(support: readonly number[], truth: number): number | null {
    if (truth === 0) return 0;
    if (truth === (1 << (1 << support.length)) - 1) return 1;
    for (const [index, leaf] of support.entries()) {
      let source = 0;
      for (let row = 0; row < 1 << support.length; row++)
        source |= ((row >> (support.length - index - 1)) & 1) << row;
      if (truth === source) return leaf;
      if (truth === (source ^ ((1 << (1 << support.length)) - 1)))
        return this.invert(leaf);
    }
    return null;
  }
  pair(expression: number): GameplayInputPair<T> | null {
    const node = this.nodes[expression]!;
    if (node.support?.length !== 2 || node.truth === null) return null;
    const [first, second] = node.support.map((ref) => this.inputSource(ref));
    if (
      first == null ||
      second == null ||
      first.access_ref === second.access_ref
    )
      return null;
    // Execution order belongs to the producer's admitted path, never node allocation.
    const order = this.compare(first, second);
    if (order === null || order === 0) return null;
    const earlier = order < 0 ? first : second,
      later = order < 0 ? second : first;
    const truth_table =
      first === earlier
        ? node.truth
        : (node.truth & 9) | ((node.truth & 2) << 1) | ((node.truth & 4) >> 1);
    // Both variables must affect the exact truth function, not merely occur in syntax.
    const at = (row: number) => (truth_table >> row) & 1;
    return (at(0) !== at(2) || at(1) !== at(3)) &&
      (at(0) !== at(1) || at(2) !== at(3))
      ? { earlier, later, truth_table }
      : null;
  }
}
