import { expect, it } from "vitest";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import {
  bindSnesBitTestPredicate,
  invalidateSnesRegisterPredicates,
  rebindSnesValuePredicate,
  snesValuePredicateKey,
  snesValuePredicateParts,
  snesValuePredicateSchema,
} from "./snesValuePredicate.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";

const bind = (facts = initialSnesFlowFacts()) => {
  facts.a_high = 1;
  bindSnesBitTestPredicate(
    facts,
    { known_mask: 255, value: 1 },
    true,
    7,
    true,
    snesCurrentFlagSupportMask(facts, null),
    {
      transition: Array<number>(16).fill(65535),
      zero_test: {
        kind: "bit-joint",
        tables: [149, 149, 149, 149, 149, 149, 149, 149],
      },
      zero_test_width: false,
    },
  );
  return facts;
};

it("records a byte instruction separately from its original physical word expression and snapshot", () => {
  const facts = bind(),
    p = snesValuePredicateSchema.parse(facts.condition_value);
  expect(p).toMatchObject({
    register: "a",
    width: false,
    operation_width: 8,
    origin_state: 7,
    negative: false,
    value_snapshot: { known_mask: 65280, value: 256 },
  });
  expect(facts.register_aliases).toBeUndefined();
  expect(facts.register_ram_aliases).toBeUndefined();
  expect(facts.frame_index).toBeNull();
});

it("keeps immutable operation metadata through parts, split carriers, exchanged views and both state keys", () => {
  const p = bind().condition_value;
  if (p === null) throw new Error("Missing actual zero owner");
  expect(snesValuePredicateParts(p)[0]?.relation.operation_width).toBe(8);
  const split = rebindSnesValuePredicate(p, () => ({
    register: null,
    byte_sources: { low: "x_low", high: "y_high" },
  }));
  expect(snesValuePredicateSchema.parse(split)).toMatchObject({
    register: null,
    operation_width: 8,
    width: false,
    byte_sources: { low: "x_low", high: "y_high" },
    value_snapshot: p.value_snapshot,
  });
  const swapped = rebindSnesValuePredicate(split, () => ({
    register: "a",
    byte_swap: true,
  }));
  expect(snesValuePredicateSchema.parse(swapped)).toMatchObject({
    operation_width: 8,
    byte_swap: true,
    width: false,
    value_snapshot: p.value_snapshot,
  });
  const ordinaryCoordinates = structuredClone(p);
  Reflect.deleteProperty(ordinaryCoordinates, "operation_width");
  for (const provenance of [false, true])
    expect(snesValuePredicateKey(p, provenance)).not.toEqual(
      snesValuePredicateKey(ordinaryCoordinates, provenance),
    );
});

it("keeps independent ordinary N separate and retires byte metadata with the zero owner", () => {
  const facts = initialSnesFlowFacts();
  facts.condition_value = {
    register: "a",
    width: false,
    origin_state: 1,
    negative: true,
    zero: null,
    value_snapshot: { known_mask: 65280, value: 256 },
  };
  bind(facts);
  expect(snesValuePredicateSchema.parse(facts.condition_value)).toMatchObject({
    operation_width: 8,
    negative: false,
    negative_source: { origin_state: 1, width: false },
  });
  invalidateSnesRegisterPredicates(facts, undefined, ["zero"]);
  expect(snesValuePredicateSchema.parse(facts.condition_value)).toEqual({
    register: "a",
    width: false,
    origin_state: 1,
    negative: true,
    zero: null,
    value_snapshot: { known_mask: 65280, value: 256 },
  });
});

it("rejects byte-width, ordinary-N, empty, and nested-source misuse of the override", () => {
  const p = bind().condition_value;
  if (p === null) throw new Error("Missing actual zero owner");
  for (const forged of [
    { ...p, width: true },
    { ...p, negative: true },
    { ...p, zero: null },
    { ...p, zero: { known_mask: 65535, value: 0 } },
    { ...p, operation_width: 16 },
    {
      ...p,
      negative_source: {
        origin_state: 1,
        register: "x",
        width: false,
        operation_width: 8,
      },
    },
  ])
    expect(snesValuePredicateSchema.safeParse(forged).success).toBe(false);
});
