import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayBooleanFunctions } from "./gameplayBooleanFunctions.js";
import {
  GameplayNumericValueSets,
  type GameplayNumericValueSet,
} from "./gameplayNumericValueSets.js";

export type GameplayStateConditionImageSet<R extends string> =
  | { status: "exact"; set: GameplayNumericValueSet; reasons: readonly R[] }
  | { status: "unknown"; set: null; reasons: readonly R[] };
export type GameplayStateConditionImageResult<Case, R extends string> = {
  coordinate: "retained-comparison-operand";
  width_bits: 8 | 16;
  owner: GameplayNumericValueSets;
  domain: GameplayStateConditionImageSet<R>;
  cases: readonly {
    case: Case;
    possible: GameplayStateConditionImageSet<R>;
    guaranteed: GameplayStateConditionImageSet<R>;
  }[];
};
type Query<Case, R extends string> = {
  functions: {
    f: GameplayBooleanFunctions;
    unknownReasons(root: number): readonly R[];
  };
  before: readonly number[];
  cases: readonly Case[];
  allocation?: GameplayAllocation;
};
type Reference = { level: number; root: number; key: string };
type Frame = {
  reference: Reference;
  low: Reference;
  high: Reference;
};

/** Source constraints are projected into numeric suffix sets, never fresh BDD orders. */
class Images<Case extends { root: number }, R extends string> {
  readonly owner: GameplayNumericValueSets;
  private readonly supports: ReadonlySet<number>[];
  private readonly memo: Map<string, GameplayNumericValueSet>;
  private readonly results: Map<number, GameplayStateConditionImageSet<R>>;
  private readonly beforeReasons: readonly R[];
  constructor(private readonly query: Query<Case, R>) {
    const { before, functions, allocation } = query;
    if (before.length !== 8 && before.length !== 16)
      throw new RangeError(
        "State-condition images require byte or word vectors",
      );
    allocation?.reserve(2048 + before.length * 128, "state-condition-images");
    this.owner = new GameplayNumericValueSets(before.length, allocation);
    this.supports = [];
    this.memo = new Map();
    this.results = new Map();
    let previous: ReadonlySet<number> = new Set<number>();
    allocation?.reserve(256, "state-condition-image-reasons");
    const reasons = new Set<R>();
    for (const term of before) {
      const orders = functions.f.support(term);
      allocation?.reserve(
        256 + (previous.size + orders.length) * 128,
        "state-condition-image-suffix-support",
      );
      const next = new Set(previous);
      for (const order of orders) next.add(order);
      this.supports.push(next);
      previous = next;
      for (const reason of functions.unknownReasons(term)) {
        allocation?.reserve(
          128 + reason.length * 2,
          "state-condition-image-taint",
        );
        reasons.add(reason);
      }
    }
    allocation?.reserve(
      128 + reasons.size * 64,
      "state-condition-image-taints",
    );
    this.beforeReasons = Object.freeze([...reasons]);
  }
  private reference(level: number, root: number): Reference {
    const { f } = this.query.functions,
      allocation = this.query.allocation;
    if (level >= 0 && root > 1) {
      const remaining = this.supports[level]!,
        support = f.support(root);
      allocation?.reserve(
        128 + support.length * 16,
        "state-condition-image-forget",
      );
      const forgotten: number[] = [];
      for (const order of support)
        if (!remaining.has(order)) forgotten.push(order);
      root = f.exists(root, forgotten);
    }
    allocation?.reserve(256, "state-condition-image-key");
    const key = `${level}:${root}`;
    if (root === 0 || level < 0) {
      if (!this.memo.has(key)) {
        allocation?.reserve(128, "state-condition-image-terminal");
        this.memo.set(key, root === 0 ? this.owner.empty() : this.owner.full());
      }
    }
    return { level, root, key };
  }
  private frame(reference: Reference): Frame {
    const { f } = this.query.functions,
      term = this.query.before[reference.level]!;
    this.query.allocation?.reserve(320, "state-condition-image-frame");
    return {
      reference,
      low: this.reference(
        reference.level - 1,
        f.and(reference.root, f.not(term)),
      ),
      high: this.reference(reference.level - 1, f.and(reference.root, term)),
    };
  }
  private project(root: number): GameplayNumericValueSet {
    const first = this.reference(this.query.before.length - 1, root),
      previous = this.memo.get(first.key);
    if (previous !== undefined) return previous;
    this.query.allocation?.reserve(128, "state-condition-image-stack");
    const stack = [this.frame(first)];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!,
        low = this.memo.get(frame.low.key);
      if (low === undefined) {
        stack.push(this.frame(frame.low));
        continue;
      }
      const high = this.memo.get(frame.high.key);
      if (high === undefined) {
        stack.push(this.frame(frame.high));
        continue;
      }
      const result = this.owner.branch(frame.reference.level, low, high);
      this.query.allocation?.reserve(128, "state-condition-image-result");
      this.memo.set(frame.reference.key, result);
      stack.pop();
    }
    return this.memo.get(first.key)!;
  }
  exact(set: GameplayNumericValueSet): GameplayStateConditionImageSet<R> {
    this.query.allocation?.reserve(192, "state-condition-image-exact");
    return Object.freeze({ status: "exact", set, reasons: Object.freeze([]) });
  }
  image(root: number): GameplayStateConditionImageSet<R> {
    const previous = this.results.get(root);
    if (previous !== undefined) return previous;
    const { allocation, functions } = this.query,
      current = functions.unknownReasons(root);
    allocation?.reserve(
      256 + (this.beforeReasons.length + current.length) * 128,
      "state-condition-image-qualification",
    );
    const reasons = new Set([...this.beforeReasons, ...current]),
      result: GameplayStateConditionImageSet<R> =
        root === 0
          ? this.exact(this.owner.empty())
          : reasons.size === 0
            ? this.exact(this.project(root))
            : Object.freeze({
                status: "unknown",
                set: null,
                reasons: Object.freeze([...reasons]),
              });
    this.results.set(root, result);
    return result;
  }
  guaranteed(root: number, domain: GameplayStateConditionImageSet<R>) {
    if (root === 0) return this.exact(this.owner.empty());
    const opposite = this.image(this.query.functions.f.not(root));
    if (domain.status === "unknown") return domain;
    if (opposite.status === "unknown") return opposite;
    return this.exact(this.owner.difference(domain.set, opposite.set));
  }
}

/** Possible old values are existential; guaranteed values exclude every opposite witness. */
export function gameplayStateConditionImages<
  Case extends { root: number },
  R extends string,
>(query: Query<Case, R>): GameplayStateConditionImageResult<Case, R> {
  const images = new Images(query),
    domain = images.image(1);
  query.allocation?.reserve(
    256 + query.cases.length * 256,
    "state-condition-image-cases",
  );
  const cases = query.cases.map((item) =>
    Object.freeze({
      case: item,
      possible: images.image(item.root),
      guaranteed: images.guaranteed(item.root, domain),
    }),
  );
  return Object.freeze({
    coordinate: "retained-comparison-operand",
    width_bits: images.owner.width_bits,
    owner: images.owner,
    domain,
    cases: Object.freeze(cases),
  });
}
