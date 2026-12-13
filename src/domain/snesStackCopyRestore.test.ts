import { expect, it } from "vitest";
import {
  initialSnesFlowFacts,
  type SnesFlowFacts,
  type SnesStackByte,
} from "./snesControlFlow.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import { restoredSnesStackPointerCopies } from "./snesStackCopyRestore.js";
import { ok, err } from "./result.js";

const byte = (
  index: number,
  parent: number | null,
  origin: number,
): SnesStackByte => ({
  index,
  parent_index: parent,
  origin_state: origin,
  physical_address: null,
  value: null,
  byte_facts: null,
  frame_index: null,
  role: "data",
  status_context: null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: null,
});
const saved = (
  register: "a" | "x" | "y" | "d",
  pushed: 1 | 2,
  width: 8 | 16,
  offset = 3,
) => {
  const context = {
    e: false,
    m: register === "a" ? pushed === 1 : true,
    x: register === "x" || register === "y" ? pushed === 1 : true,
    c: false,
  };
  const opcode = { a: 0x48, x: 0xda, y: 0x5a, d: 0x0b }[register];
  const decoded = decodeSnesInstruction(
    (address) =>
      address === 0x8000
        ? ok({ value: opcode, file_offset: 0 })
        : err("Outside literal push"),
    0x8000,
    context,
  );
  if (!decoded.ok) throw new Error(decoded.error.message);
  const facts: SnesFlowFacts = {
    ...initialSnesFlowFacts(),
    stack_index: 0,
    stack_height: 1,
    stack_pointer_copies: {
      a: null,
      x: null,
      y: null,
      d: null,
      [register]: { width, offset, origin_state: 2 },
    },
  };
  const producer = { index: 5, instruction: decoded.value, facts };
  const pool = [
    byte(0, null, 1),
    ...(pushed === 1 ? [byte(1, 0, 5)] : [byte(1, 0, 5), byte(2, 1, 5)]),
  ];
  pool[1]!.register_source = `${register}_${pushed === 1 ? "low" : "high"}`;
  if (pushed === 2) pool[2]!.register_source = `${register}_low`;
  for (const byte of pool)
    if (byte.register_source !== undefined)
      byte.register_identity = {
        save_index: byte.index,
        register_byte: byte.register_source,
      };
  return {
    pool,
    producer,
    memory: { stackProducer: () => producer },
    reads: pushed === 1 ? [1, 0] : [2, 1],
  };
};

it("restores only the saved low/word relation across register and byte-count combinations", () => {
  for (const register of ["a", "x", "y", "d"] as const)
    for (const pushed of register === "d" ? ([2] as const) : ([1, 2] as const))
      for (const width of [8, 16] as const)
        for (const count of [1, 2] as const) {
          const source = saved(register, pushed, width, 255);
          const before = initialSnesFlowFacts(0x1e0),
            original = structuredClone({
              before,
              pool: source.pool,
              producer: source.producer,
            });
          const result = restoredSnesStackPointerCopies(
            before,
            { e: false, m: false, x: false, c: false },
            source.pool,
            source.reads.slice(0, count),
            source.memory,
            count,
            false,
            20,
          );
          const restoredWidth =
            width === 16 && pushed === 2 && count === 2 ? 16 : 8;
          expect(result).toEqual({
            copy: {
              width: restoredWidth,
              offset:
                (255 + pushed - count) & (restoredWidth === 8 ? 255 : 65535),
              origin_state: 20,
            },
            high: null,
          });
          if (width === 16 && pushed === 2 && count === 2)
            expect(
              restoredSnesStackPointerCopies(
                before,
                { e: false, m: false, x: false, c: false },
                source.pool,
                [null, source.reads[1]!],
                source.memory,
                2,
                false,
                20,
              ),
            ).toEqual({
              copy: null,
              high: { width: 16, offset: 255, origin_state: 20 },
            });
          expect({
            before,
            pool: source.pool,
            producer: source.producer,
          }).toEqual(original);
        }
});

it("rejects missing/future sources and wrong-position, reordered or unrelated push identities", () => {
  const source = saved("a", 2, 16);
  const before = initialSnesFlowFacts(),
    context = { e: false, m: false, x: true, c: false };
  const run = (
    reads: readonly number[],
    pool = source.pool,
    memory = source.memory,
    count: 1 | 2 | null = 2,
    state = 20,
  ) =>
    restoredSnesStackPointerCopies(
      before,
      context,
      pool,
      reads,
      memory,
      count,
      false,
      state,
    );
  expect(run([])).toBeNull();
  expect(run(source.reads, source.pool, source.memory, null)).toBeNull();
  expect(run(source.reads, source.pool, source.memory, 2, 5)).toBeNull();
  expect(run([1])).toBeNull();
  expect(run([0, 1])).toBeNull();
  for (const change of [
    (b: SnesStackByte) => {
      b.origin_state = 4;
    },
    (b: SnesStackByte) => {
      b.role = "status";
    },
    (b: SnesStackByte) => {
      b.parent_index = null;
    },
  ]) {
    const pool = structuredClone(source.pool);
    change(pool[1]!);
    expect(run(source.reads, pool)).toBeNull();
  }
  expect(run([2])).toEqual({
    copy: { width: 8, offset: 3, origin_state: 20 },
    high: null,
  });
  const unrelated = { ...source.producer, facts: initialSnesFlowFacts() };
  expect(
    restoredSnesStackPointerCopies(
      before,
      context,
      source.pool,
      source.reads,
      { stackProducer: () => unrelated },
      2,
      false,
      20,
    ),
  ).toBeNull();
  expect(
    restoredSnesStackPointerCopies(
      before,
      context,
      source.pool,
      source.reads,
      {},
      2,
      false,
      20,
    ),
  ).toBeNull();
});

it("restores a saved high-only relation without inventing low identity from equal values", () => {
  const source = saved("a", 2, 16, 0x1ff);
  const copies = source.producer.facts.stack_pointer_copies!;
  const high = copies.a!;
  copies.a = null;
  copies.a_high = { ...high, width: 16 };
  const run = (
    pool = source.pool,
    reads: readonly (number | null)[] = source.reads,
    count: 1 | 2 | null = 2,
  ) =>
    restoredSnesStackPointerCopies(
      initialSnesFlowFacts(),
      { e: false, m: false, x: true, c: false },
      pool,
      reads,
      source.memory,
      count,
      false,
      20,
    );
  const snapshot = structuredClone({
    pool: source.pool,
    producer: source.producer,
  });
  expect(run()).toEqual({
    copy: null,
    high: { width: 16, offset: 0x1ff, origin_state: 20 },
  });
  expect(run(source.pool, [null, 1])).toEqual({
    copy: null,
    high: { width: 16, offset: 0x1ff, origin_state: 20 },
  });
  expect(run(source.pool, [2], 1)).toBeNull();
  expect(run(source.pool, source.reads, null)).toBeNull();
  expect(run(source.pool, [1, 2])).toBeNull();
  expect({ pool: source.pool, producer: source.producer }).toEqual({
    pool: snapshot.pool,
    producer: snapshot.producer,
  });
  for (const edit of [
    (b: SnesStackByte) => {
      b.role = "status";
    },
    (b: SnesStackByte) => {
      b.frame_index = 0;
    },
    (b: SnesStackByte) => {
      b.origin_state = 20;
    },
    (b: SnesStackByte) => {
      b.parent_index = null;
    },
  ]) {
    const pool = structuredClone(source.pool);
    edit(pool[1]!);
    expect(run(pool)).toBeNull();
  }
  source.producer.facts.stack_pointer_copies = null;
  source.producer.facts.a_high = 1;
  source.pool[1]!.value = 1;
  expect(run()).toBeNull();
});

it("joins separately owned push halves only when their post-pull offsets agree", () => {
  const upper = saved("a", 2, 16, 255);
  upper.producer.facts.stack_pointer_copies!.a_high = {
    width: 16,
    offset: 255,
    origin_state: 2,
  };
  upper.producer.facts.stack_pointer_copies!.a = null;
  const lower = saved("x", 1, 8, 0);
  lower.producer.index = 8;
  lower.producer.facts.stack_index = 1;
  lower.producer.facts.stack_height = 2;
  const pool = [
    ...upper.pool,
    {
      ...byte(3, 1, 8),
      register_source: "x_low" as const,
      register_identity: { save_index: 3, register_byte: "x_low" as const },
    },
  ];
  const memory = {
    stackProducer: (state: number) =>
      state === 5 ? upper.producer : state === 8 ? lower.producer : undefined,
  };
  const run = () =>
    restoredSnesStackPointerCopies(
      initialSnesFlowFacts(),
      { e: false, m: false, x: true, c: false },
      pool,
      [3, 1],
      memory,
      2,
      false,
      20,
    );
  expect(run()).toEqual({
    copy: { width: 16, offset: 255, origin_state: 20 },
    high: null,
  });
  lower.producer.facts.stack_pointer_copies!.x!.offset = 1;
  expect(run()).toEqual({
    copy: { width: 8, offset: 0, origin_state: 20 },
    high: { width: 16, offset: 255, origin_state: 20 },
  });
  pool[1]!.role = "status";
  expect(run()).toEqual({
    copy: { width: 8, offset: 0, origin_state: 20 },
    high: null,
  });
});

it("matches PLD page-forcing differences for all emulation SP bit products and E alternatives", () => {
  const source = saved("d", 2, 16),
    offsets = new Set<number>();
  let products = 0;
  for (let mask = 0; mask < 256; mask++)
    for (let value = mask; ; value = (value - 1) & mask) {
      products++;
      const candidates = Array.from(
        { length: 256 },
        (_, low) => 0x100 | low,
      ).filter((sp) => (sp & mask) === value);
      for (const e of [false, true, null] as const) {
        const context: SnesCpuDecodeContext = { e, m: true, x: true, c: false };
        const knownMask = (e === true ? 0 : 0xff00) | mask;
        const before = {
          ...initialSnesFlowFacts(mask === 255 ? 0x100 | value : null),
          sp_bits:
            mask === 255 || knownMask === 0
              ? null
              : {
                  known_mask: knownMask,
                  value: (0x100 | value) & knownMask,
                  origin_state: 7,
                },
        };
        offsets.clear();
        for (const sp of candidates)
          for (const mode of e === null ? [false, true] : [e]) {
            const raw = (sp + 2) & 65535,
              after = mode ? 0x100 | (raw & 255) : raw;
            offsets.add((raw - after) & 65535);
          }
        const word = offsets.size === 1;
        const expected = {
          width: word ? 16 : 8,
          offset: word ? 3 + [...offsets][0]! : 3,
          origin_state: 20,
        };
        const actual = restoredSnesStackPointerCopies(
          before,
          context,
          source.pool,
          source.reads,
          source.memory,
          2,
          true,
          20,
        );
        if (
          JSON.stringify(actual?.copy) !== JSON.stringify(expected) ||
          actual?.high !== null
        )
          throw new Error(
            `Wrong PLD relation ${JSON.stringify({ mask, value, e, actual, expected })}`,
          );
      }
      if (value === 0) break;
    }
  expect(products).toBe(6561);
});
