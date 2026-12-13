import type { GameplayAllocation } from "./gameplayAllocation.js";

type Operation = "and" | "or" | "xor";
type Node = { variable: number; low: number; high: number };
type Reference = { left: number; right: number; key: string };
type ApplyFrame = {
  reference: Reference;
  variable: number;
  low: Reference;
  high: Reference;
};
type RestrictFrame = { term: number; key: string };

/** A canonical finite Boolean function, independent of source or execution identity. */
export class GameplayBooleanFunctions {
  private readonly nodes: (Node | null)[];
  private readonly unique: Map<string, number>;
  private readonly applications: Map<string, number>;
  private readonly restrictions: Map<string, number>;
  private readonly supports: Map<number, readonly number[]>;

  constructor(private readonly allocation?: GameplayAllocation) {
    allocation?.reserve(1024, "boolean-functions");
    this.nodes = [null, null];
    this.unique = new Map();
    this.applications = new Map();
    this.restrictions = new Map();
    this.supports = new Map();
  }

  private order(value: number) {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new TypeError(
        "Boolean variable order must be a nonnegative safe integer",
      );
  }

  private term(value: number) {
    if (!Number.isSafeInteger(value) || value < 0 || value >= this.nodes.length)
      throw new TypeError(
        "Boolean term does not belong to this function owner",
      );
  }

  private key(prefix: string | number, left: number, right: number) {
    // Safe-integer decimal coordinates bound these keys without a source-variable cap.
    this.allocation?.reserve(192, "boolean-function-key");
    return `${prefix}:${left}:${right}`;
  }

  private node(variable: number, low: number, high: number): number {
    if (low === high) return low;
    const key = this.key(variable, low, high),
      previous = this.unique.get(key);
    if (previous !== undefined) return previous;
    this.allocation?.reserve(384, "boolean-function-node");
    const result = this.nodes.length;
    this.nodes.push({ variable, low, high });
    this.unique.set(key, result);
    return result;
  }

  variable(order: number): number {
    this.order(order);
    return this.node(order, 0, 1);
  }

  private reference(operation: Operation, lhs: number, rhs: number): Reference {
    this.allocation?.reserve(192, "boolean-function-reference");
    const left = Math.min(lhs, rhs),
      right = Math.max(lhs, rhs);
    return { left, right, key: this.key(operation, left, right) };
  }

  private resolved(
    operation: Operation,
    reference: Reference,
  ): number | undefined {
    const { left, right } = reference;
    if (left === right) return operation === "xor" ? 0 : left;
    if (operation === "and") {
      if (left === 0) return 0;
      if (left === 1) return right;
    } else if (operation === "or") {
      if (left === 0) return right;
      if (left === 1) return 1;
    } else if (left === 0) return right;
    return this.applications.get(reference.key);
  }

  private frame(operation: Operation, reference: Reference): ApplyFrame {
    this.allocation?.reserve(320, "boolean-function-apply-frame");
    const left = this.nodes[reference.left],
      right = this.nodes[reference.right],
      variable = Math.min(
        left?.variable ?? Infinity,
        right?.variable ?? Infinity,
      ),
      branch = (term: number, node: Node | null | undefined, high: boolean) =>
        node?.variable === variable ? (high ? node.high : node.low) : term;
    return {
      reference,
      variable,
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

  private apply(operation: Operation, left: number, right: number): number {
    this.term(left);
    this.term(right);
    const reference = this.reference(operation, left, right),
      previous = this.resolved(operation, reference);
    if (previous !== undefined) return previous;
    this.allocation?.reserve(128, "boolean-function-apply");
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
      const result = this.node(frame.variable, low, high);
      this.allocation?.reserve(192, "boolean-function-apply-result");
      this.applications.set(frame.reference.key, result);
      stack.pop();
    }
    return this.applications.get(reference.key)!;
  }

  not(term: number): number {
    return this.apply("xor", term, 1);
  }
  and(left: number, right: number): number {
    return this.apply("and", left, right);
  }
  or(left: number, right: number): number {
    return this.apply("or", left, right);
  }
  xor(left: number, right: number): number {
    return this.apply("xor", left, right);
  }

  support(term: number): readonly number[] {
    this.term(term);
    const previous = this.supports.get(term);
    if (previous !== undefined) return previous;
    this.allocation?.reserve(512, "boolean-function-support");
    const variables = new Set<number>(),
      visited = new Set<number>(),
      pending = [term];
    while (pending.length > 0) {
      const current = pending.pop()!;
      if (current < 2 || visited.has(current)) continue;
      this.allocation?.reserve(256, "boolean-function-support-entry");
      visited.add(current);
      const node = this.nodes[current]!;
      variables.add(node.variable);
      pending.push(node.low, node.high);
    }
    this.allocation?.reserve(
      192 + variables.size * 128,
      "boolean-function-support-result",
    );
    const result = [...variables].sort((left, right) => left - right);
    this.supports.set(term, result);
    return result;
  }

  private restricted(term: number, variable: number, value: boolean) {
    if (term < 2) return term;
    const node = this.nodes[term]!;
    if (node.variable > variable) return term;
    if (node.variable === variable) return value ? node.high : node.low;
    return this.restrictions.get(this.key(value ? "T" : "F", term, variable));
  }

  private restrictionFrame(term: number, variable: number, value: boolean) {
    this.allocation?.reserve(192, "boolean-function-restrict-frame");
    return { term, key: this.key(value ? "T" : "F", term, variable) };
  }

  restrict(term: number, variable: number, value: boolean): number {
    this.term(term);
    this.order(variable);
    if (typeof value !== "boolean")
      throw new TypeError("Boolean restriction value must be a boolean");
    const previous = this.restricted(term, variable, value);
    if (previous !== undefined) return previous;
    this.allocation?.reserve(128, "boolean-function-restrict");
    const first = this.restrictionFrame(term, variable, value),
      stack: RestrictFrame[] = [first];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!,
        node = this.nodes[frame.term]!,
        low = this.restricted(node.low, variable, value);
      if (low === undefined) {
        stack.push(this.restrictionFrame(node.low, variable, value));
        continue;
      }
      const high = this.restricted(node.high, variable, value);
      if (high === undefined) {
        stack.push(this.restrictionFrame(node.high, variable, value));
        continue;
      }
      const result = this.node(node.variable, low, high);
      this.allocation?.reserve(192, "boolean-function-restrict-result");
      this.restrictions.set(frame.key, result);
      stack.pop();
    }
    return this.restrictions.get(first.key)!;
  }

  /** Existentially forget existing source orders without creating variables. */
  exists(term: number, variables: readonly number[]): number {
    this.term(term);
    for (const variable of variables) this.order(variable);
    let result = term;
    for (const variable of variables) {
      if (result < 2) break;
      result = this.or(
        this.restrict(result, variable, false),
        this.restrict(result, variable, true),
      );
    }
    return result;
  }

  witness(term: number): ReadonlyMap<number, boolean> | null {
    this.term(term);
    if (term === 0) return null;
    this.allocation?.reserve(256, "boolean-function-witness");
    const result = new Map<number, boolean>();
    let current = term;
    while (current > 1) {
      const node = this.nodes[current]!,
        value = node.low === 0;
      this.allocation?.reserve(128, "boolean-function-witness-entry");
      result.set(node.variable, value);
      current = value ? node.high : node.low;
    }
    return result;
  }

  evaluate(
    term: number,
    assignment: ReadonlyMap<number, boolean>,
  ): boolean | null {
    this.term(term);
    this.allocation?.reserve(128, "boolean-function-evaluate");
    let current = term;
    while (current > 1) {
      const node = this.nodes[current]!,
        value = assignment.get(node.variable);
      if (typeof value !== "boolean") return null;
      current = value ? node.high : node.low;
    }
    return current === 1;
  }
}
