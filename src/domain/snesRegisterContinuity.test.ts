import { expect, it } from "vitest";
import {
  initialSnesFlowFacts,
  snesFlowFactsKey,
  type SnesStackByte,
  type SnesFlowFacts,
} from "./snesControlFlow.js";
import {
  discardSnesStackPrefix,
  retainSnesStackPrefix,
} from "./snesDiscoveryStack.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import {
  applySnesIndexWidth,
  setSnesWordRegisterBits,
  snesRegisterValueBytes,
} from "./snesRegisterBits.js";
import { snesValueBits } from "./snesByteBits.js";
import { restoreSnesStatusPredicates } from "./snesStatus.js";

const identity = (register_byte: SnesRegisterByte, save_index = 5) => ({
  save_index,
  register_byte,
});
const context = { e: false, m: true, x: false, c: false };
const byte = (index: number, status = true): SnesStackByte => ({
  index,
  parent_index: index === 0 ? null : index - 1,
  ...(status && index > 0 ? { register_parent_index: index - 1 } : {}),
  origin_state: 0,
  value: null,
  byte_facts: null,
  status_context: status ? context : null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: status
    ? { negative: null, zero: null, overflow: null }
    : null,
  frame_index: null,
  role: status ? "status" : "data",
  physical_address: null,
});

it("retires a native stack's 65536 original P saves with bounded per-state facts and linear pool access", () => {
  const capacity = 65536;
  let reads = 0;
  const pool = new Proxy(
    Array.from({ length: capacity }, (_, index) => byte(index)),
    {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    },
  );
  const original = initialSnesFlowFacts();
  let facts: SnesFlowFacts = {
    ...original,
    stack_index: capacity - 1,
    stack_height: capacity,
    register_continuity: {
      head: capacity - 1,
      floor: 0,
      ...Object.fromEntries(
        SNES_REGISTER_BYTES.map((field) => [field, identity(field, 0)]),
      ),
    },
  };
  for (let remaining = capacity; remaining > 0; remaining--) {
    expect(Object.keys(facts.register_continuity!)).toHaveLength(11);
    expect(facts.register_continuity!.head).toBe(remaining - 1);
    expect(facts.register_continuity!.x_low).toEqual(identity("x_low", 0));
    facts = discardSnesStackPrefix(facts, 1, pool, []);
  }
  expect(reads).toBe(capacity - 1);
  expect(facts.register_continuity).toBeUndefined();
  expect(snesFlowFactsKey(facts)).toBe(snesFlowFactsKey(original));
});

it("drops overwritten status tails and never revives their historical sparse parents", () => {
  const pool = Array.from({ length: 6 }, (_, index) =>
    byte(index, index % 2 === 0),
  );
  pool[2]!.register_parent_index = 0;
  pool[4]!.register_parent_index = 2;
  const facts = {
    ...initialSnesFlowFacts(),
    stack_index: 5,
    stack_height: 6,
    register_continuity: {
      head: 4,
      floor: 0,
      x_low: identity("x_low", 0),
      y_low: identity("y_low", 4),
    },
  };
  const retained = retainSnesStackPrefix(facts, 3, pool, []);
  expect(retained.register_continuity).toEqual({
    head: 4,
    floor: 4,
    x_low: identity("x_low", 0),
    y_low: identity("y_low", 4),
  });
  const consumed = discardSnesStackPrefix(retained, 2, pool, []);
  expect(consumed.stack_index).toBe(3);
  expect(consumed.stack_height).toBe(1);
  expect(consumed.register_continuity).toBeUndefined();
  expect(facts.register_continuity).toEqual({
    head: 4,
    floor: 0,
    x_low: identity("x_low", 0),
    y_low: identity("y_low", 4),
  });
});

it("preserves untouched index lows and proven zero highs across executed width changes", () => {
  const facts: SnesFlowFacts = {
    ...initialSnesFlowFacts(),
    register_continuity: {
      head: 5,
      floor: 5,
      x_low: identity("x_low"),
      x_high: identity("x_high"),
      y_low: identity("y_low"),
      y_high: identity("y_high"),
    },
  };
  applySnesIndexWidth(facts, context, { ...context, x: true }, 1);
  expect(facts.register_continuity).toEqual({
    head: 5,
    floor: 5,
    x_low: identity("x_low"),
    y_low: identity("y_low"),
  });
  applySnesIndexWidth(facts, { ...context, x: true }, context, 2);
  expect(facts.register_continuity).toEqual({
    head: 5,
    floor: 5,
    x_low: identity("x_low"),
    y_low: identity("y_low"),
  });
  const zero: SnesFlowFacts = {
    ...initialSnesFlowFacts(),
    x_value: 0x20,
    y_value: 0x21,
    register_continuity: {
      head: 5,
      floor: 5,
      x_low: identity("x_low"),
      x_high: identity("x_high"),
      y_low: identity("y_low"),
      y_high: identity("y_high"),
    },
  };
  applySnesIndexWidth(zero, context, { ...context, x: true }, 3);
  expect(zero.register_continuity).toEqual({
    head: 5,
    floor: 5,
    x_low: identity("x_low"),
    x_high: identity("x_high"),
    y_low: identity("y_low"),
    y_high: identity("y_high"),
  });
});

it("invalidates a saved relation after an executed reload even when both unknown value masks are equal", () => {
  const facts: SnesFlowFacts = {
    ...initialSnesFlowFacts(),
    register_continuity: {
      head: 5,
      floor: 5,
      x_low: identity("x_low"),
      x_high: identity("x_high"),
      y_low: identity("y_low"),
      y_high: identity("y_high"),
    },
  };
  const before = structuredClone(facts),
    raw = snesRegisterValueBytes(facts, "x", context);
  setSnesWordRegisterBits(
    facts,
    "x",
    [snesValueBits(null), snesValueBits(null)],
    context,
    1,
  );
  expect(snesRegisterValueBytes(facts, "x", context)).toEqual(raw);
  const saved = {
    ...before,
    condition_compare: null,
    condition_value: {
      register: "x" as const,
      width: false,
      origin_state: 0,
      negative: true,
      zero: { known_mask: 65535 as const, value: 0 as const },
    },
  };
  expect(
    restoreSnesStatusPredicates(saved, before, 5).condition_value,
  ).not.toBeNull();
  expect(
    restoreSnesStatusPredicates(saved, facts, 5).condition_value,
  ).toBeNull();
  expect(before.register_continuity).toEqual({
    head: 5,
    floor: 5,
    x_low: identity("x_low"),
    x_high: identity("x_high"),
    y_low: identity("y_low"),
    y_high: identity("y_high"),
  });
});
