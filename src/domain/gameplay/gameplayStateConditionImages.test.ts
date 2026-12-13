import { expect, it } from "vitest";
import { GameplayBooleanFunctions } from "./gameplayBooleanFunctions.js";
import { GameplayNumericValueSets } from "./gameplayNumericValueSets.js";
import {
  gameplayStateConditionImages,
  type GameplayStateConditionImageSet,
} from "./gameplayStateConditionImages.js";
import { GameplaySensitivityFunctions } from "./gameplaySensitivityFunctions.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

function exact(view: GameplayStateConditionImageSet<string>) {
  if (view.status !== "exact")
    throw new Error("Expected certified pure mathematical image");
  return view.set;
}
function singleton(owner: GameplayNumericValueSets, value: number) {
  let set = owner.full();
  const empty = owner.empty();
  for (let bit = 0; bit < owner.width_bits; bit++)
    set =
      value & (1 << bit)
        ? owner.branch(bit, empty, set)
        : owner.branch(bit, set, empty);
  return set;
}

it("existentially removes only the requested original Boolean coordinates", () => {
  const f = new GameplayBooleanFunctions(),
    x = f.variable(7),
    y = f.variable(2),
    z = f.variable(19),
    root = f.or(f.and(x, y), f.and(f.not(x), z));
  expect(f.exists(root, [2])).toBe(f.or(x, z));
  expect(f.exists(root, [7])).toBe(f.or(y, z));
  expect(f.exists(f.xor(x, y), [2])).toBe(1);
  expect(f.exists(root, [])).toBe(root);
  expect(f.exists(root, [900])).toBe(root);
  expect(f.support(root)).toEqual([2, 7, 19]);
});

it("retains an independent 16-bit original image compactly while quantifying a separate condition parameter", () => {
  const f = new GameplayBooleanFunctions(),
    before = Array.from({ length: 16 }, (_, bit) => f.variable(bit * 3 + 4)),
    independent = f.variable(100),
    cases = [{ root: independent }, { root: f.not(independent) }],
    phases: string[] = [],
    result = gameplayStateConditionImages({
      functions: { f, unknownReasons: () => [] },
      before,
      cases,
      allocation: {
        reserve: (_bytes, phase) => {
          phases.push(phase);
        },
      },
    }),
    domain = exact(result.domain);
  expect([domain.cardinality, domain.min, domain.max]).toEqual([
    65536, 0, 65535,
  ]);
  expect(result.owner.node(domain.root)).toBeNull();
  expect([...result.owner.cubes(domain)]).toEqual([{ mask: 0, value: 0 }]);
  for (const [index, image] of result.cases.entries()) {
    expect(image.case).toBe(cases[index]);
    expect(exact(image.possible).cardinality).toBe(65536);
    expect(exact(image.guaranteed).cardinality).toBe(0);
  }
  expect(
    phases.filter((phase) => phase === "state-condition-image-frame").length,
  ).toBeLessThanOrEqual(16);
});

it("represents 32768 sparse word values as one numeric cube without constructing a range array", () => {
  const f = new GameplayBooleanFunctions(),
    before = [
      0,
      ...Array.from({ length: 15 }, (_, bit) => f.variable(100 - bit * 3)),
    ],
    result = gameplayStateConditionImages({
      functions: { f, unknownReasons: () => [] },
      before,
      cases: [{ root: 1 }],
    }),
    domain = exact(result.domain);
  expect([domain.cardinality, domain.min, domain.max]).toEqual([
    32768, 0, 65534,
  ]);
  expect([...result.owner.cubes(domain)]).toEqual([{ mask: 1, value: 0 }]);
  const decision = result.owner.node(domain.root);
  expect(decision?.bit).toBe(0);
  expect(result.owner.node(decision!.zero)).toBeNull();
  expect(result.owner.node(decision!.one)).toBeNull();
  const intervals = result.owner.intervals(domain);
  expect(intervals.next().value).toEqual({ min: 0, max: 0 });
  expect(intervals.next().value).toEqual({ min: 2, max: 2 });
  intervals.return(undefined);
  for (let value = 0; value < 65536; value++)
    if (result.owner.contains(domain, value) !== ((value & 1) === 0))
      throw new Error(`Sparse image differs at ${value}`);
});

it("does not turn unattainable derived values into vacuously guaranteed ones", () => {
  const f = new GameplayBooleanFunctions(),
    input = f.variable(2),
    unrelated = f.variable(30),
    before = [input, 0, 0, 0, 0, 0, 0, 0],
    root = f.and(f.not(input), unrelated),
    result = gameplayStateConditionImages({
      functions: { f, unknownReasons: () => [] },
      before,
      cases: [{ root }, { root: 1 }, { root: 0 }],
    });
  expect(exact(result.domain).cardinality).toBe(2);
  expect(exact(result.cases[0]!.possible).cardinality).toBe(1);
  expect(exact(result.cases[0]!.guaranteed).cardinality).toBe(0);
  expect(exact(result.cases[1]!.guaranteed).cardinality).toBe(2);
  for (let value = 0; value < 256; value++) {
    expect(
      result.owner.contains(exact(result.cases[1]!.guaranteed), value),
    ).toBe(value < 2);
    expect(result.owner.contains(exact(result.cases[0]!.possible), value)).toBe(
      value === 0,
    );
  }
});

it("keeps unknown image information distinct from a proven empty case", () => {
  const functions = new GameplaySensitivityFunctions<object>(8),
    before = functions.opaque("original-unknown", 8),
    result = gameplayStateConditionImages({
      functions,
      before,
      cases: [{ root: 1 }, { root: 0 }],
    });
  expect(result.domain).toMatchObject({
    status: "unknown",
    set: null,
    reasons: ["original-unknown"],
  });
  expect(result.cases[0]!.possible.status).toBe("unknown");
  expect(result.cases[0]!.guaranteed.status).toBe("unknown");
  expect(exact(result.cases[1]!.possible).cardinality).toBe(0);
  expect(exact(result.cases[1]!.guaranteed).cardinality).toBe(0);
});

it("preserves owner identity and exact set arithmetic without comparing foreign numeric IDs", () => {
  const owner = new GameplayNumericValueSets(16),
    foreign = new GameplayNumericValueSets(16),
    zero = singleton(owner, 0),
    maximum = singleton(owner, 65535),
    ends = owner.union(zero, maximum),
    middle = owner.difference(owner.full(), ends);
  expect([ends.cardinality, ends.min, ends.max]).toEqual([2, 0, 65535]);
  expect([middle.cardinality, middle.min, middle.max]).toEqual([
    65534, 1, 65534,
  ]);
  expect([...owner.intervals(ends)]).toEqual([
    { min: 0, max: 0 },
    { min: 65535, max: 65535 },
  ]);
  expect(() => owner.contains({ ...zero }, 0)).toThrow(TypeError);
  expect(() => owner.union(zero, foreign.full())).toThrow(TypeError);
  expect(Object.isFrozen(zero)).toBe(true);
  expect(Object.isFrozen(owner.node(zero.root))).toBe(true);
});

it("rejects resource expansion before a numeric node or iterator result is retained", () => {
  const stopped = new Error("chosen mathematical allocation policy"),
    phases: string[] = [];
  let reject = "numeric-value-set-node";
  const allocation: GameplayAllocation = {
      reserve(_bytes, phase) {
        phases.push(phase);
        if (phase === reject) throw stopped;
      },
    },
    owner = new GameplayNumericValueSets(16, allocation),
    full = owner.full(),
    empty = owner.empty();
  expect(() => owner.branch(0, full, empty)).toThrow(stopped);
  expect(() => owner.node(2)).toThrow(RangeError);
  reject = "";
  const sparse = owner.branch(0, full, empty);
  expect(sparse.cardinality).toBe(32768);
  reject = "numeric-value-set-cube";
  expect(() => owner.cubes(sparse).next()).toThrow(stopped);
  expect(phases).toContain("numeric-value-set-node");
  expect(phases).toContain("numeric-value-set-cube");
  reject = "";
  expect([...owner.cubes(sparse)]).toEqual([{ mask: 1, value: 0 }]);
});

it("propagates cancellation before image traversal without rewriting original source terms", () => {
  const f = new GameplayBooleanFunctions(),
    before = Array.from({ length: 8 }, (_, bit) => f.variable(bit)),
    snapshot = [...before],
    stopped = new Error("cancel image traversal");
  expect(() =>
    gameplayStateConditionImages({
      functions: { f, unknownReasons: () => [] },
      before,
      cases: [{ root: before[0]! }],
      allocation: {
        reserve(_bytes, phase) {
          if (phase === "state-condition-image-frame") throw stopped;
        },
      },
    }),
  ).toThrow(stopped);
  expect(before).toEqual(snapshot);
  expect(f.support(before[0]!)).toEqual([0]);
});
