import assert from "node:assert/strict";
import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import {
  SNES_INDEX_VALUE_EDGES,
  snesIndexValueBit,
  snesIndexValueContinuation,
} from "./snesIndexCondition.js";
import { qualifySnesIndexBit, snesRegisterBits } from "./snesRegisterBits.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const mode: SnesCpuDecodeContext = { e: false, m: true, x: true, c: true };
const fact = (known_mask: number, value: number, origin_byte = 0) => ({
  known_mask,
  value,
  origin_state: 2,
  origin_byte,
});
const indexed = (mask: number, value: number): SnesFlowFacts => ({
  ...initialSnesFlowFacts(0x1ff0),
  condition_flags: { negative: true, zero: false, overflow: true },
  x_value: mask === 255 ? value : null,
  register_byte_facts:
    mask === 0 || mask === 255
      ? null
      : {
          a_low: null,
          a_high: null,
          x_low: fact(mask, value),
          x_high: null,
          y_low: null,
          y_high: null,
          d_low: null,
          d_high: null,
          dbr: null,
        },
});
const xBits = (facts: SnesFlowFacts, context: SnesCpuDecodeContext) => {
  const low = snesRegisterBits(facts, "x_low", context);
  const high = snesRegisterBits(facts, "x_high", context);
  return {
    known_mask: low.known_mask | (high.known_mask << 8),
    value: low.value | (high.value << 8),
  };
};

it("partitions every byte knowledge cube by the actual first unknown X bit without executing a value or P write", () => {
  let models = 0,
    memberships = 0,
    splits = 0;
  for (let encoding = 0; encoding < 3 ** 8; encoding++) {
    let digits = encoding,
      mask = 0,
      value = 0;
    for (let bit = 0; bit < 8; bit++) {
      const trit = digits % 3;
      digits = Math.floor(digits / 3);
      if (trit !== 2) {
        mask |= 1 << bit;
        if (trit === 1) value |= 1 << bit;
      }
    }
    const values = Array.from({ length: 256 }, (_, x) => x).filter(
      (x) => (x & mask) === value,
    );
    memberships += values.length;
    models++;
    const facts = indexed(mask, value),
      before = structuredClone(facts);
    const bit = snesIndexValueBit(facts, mode);
    const expectedBit =
      Array.from({ length: 8 }, (_, x) => x).find(
        (x) => (mask & (1 << x)) === 0,
      ) ?? null;
    assert.equal(bit, expectedBit, JSON.stringify({ mask, value }));
    if (bit === null) continue;
    const combined: number[] = [];
    for (const [choice, edge] of SNES_INDEX_VALUE_EDGES.entries()) {
      const child = snesIndexValueContinuation(facts, mode, bit, edge, 19);
      assert.ok(child?.possible, JSON.stringify({ mask, value, bit, choice }));
      const actual = xBits(child.facts, child.context);
      const expected: number[] = values.filter(
        (x) => Number((x & (1 << bit)) !== 0) === choice,
      );
      const admitted = Array.from({ length: 256 }, (_, x) => x).filter(
        (x) => (x & actual.known_mask) === actual.value,
      );
      assert.deepEqual(admitted, expected);
      assert.deepEqual(child.context, mode);
      assert.deepEqual(child.facts.condition_flags, facts.condition_flags);
      assert.equal(child.facts.sp_value, 0x1ff0);
      assert.equal(child.facts.frame_index, facts.frame_index);
      combined.push(...admitted);
      splits++;
    }
    assert.deepEqual(
      combined.sort((a, b) => a - b),
      values,
    );
    assert.deepEqual(facts, before);
  }
  expect({ models, memberships, splits }).toEqual({
    models: 6561,
    memberships: 65536,
    splits: 12610,
  });
}, 30_000);

it("qualifies word bit15 and odd indices while keeping a zero-high unknown P.X and independent flags", () => {
  const word: SnesFlowFacts = {
    ...indexed(0, 0),
    register_byte_facts: {
      a_low: null,
      a_high: null,
      x_low: fact(255, 1),
      x_high: fact(127, 0, 1),
      y_low: null,
      y_high: null,
      d_low: null,
      d_high: null,
      dbr: null,
    },
  };
  const wide = { ...mode, x: false };
  expect(snesIndexValueBit(word, wide)).toBe(15);
  for (const [choice, edge] of SNES_INDEX_VALUE_EDGES.entries()) {
    const child = snesIndexValueContinuation(word, wide, 15, edge, 20);
    expect(child?.possible).toBe(true);
    if (!child?.possible) throw new Error("Missing word child");
    expect(child.facts.x_value).toBe(choice ? 0x8001 : 1);
    expect(child.context).toEqual(wide);
    expect(child.facts.condition_flags).toEqual(word.condition_flags);
  }
  const unknownWidth = { ...mode, x: null };
  const zeroHigh: SnesFlowFacts = {
    ...indexed(0xfd, 0),
    register_byte_facts: {
      ...word.register_byte_facts!,
      x_low: fact(0xfd, 0),
      x_high: fact(255, 0, 1),
    },
  };
  expect(snesIndexValueBit(zeroHigh, unknownWidth)).toBe(1);
  for (const edge of SNES_INDEX_VALUE_EDGES) {
    const child = snesIndexValueContinuation(
      zeroHigh,
      unknownWidth,
      1,
      edge,
      21,
    );
    expect(child?.context.x).toBeNull();
  }
  expect(snesIndexValueBit(indexed(0, 0), unknownWidth)).toBeNull();
  expect(
    qualifySnesIndexBit(indexed(0xfd, 0), mode, 15, true, 22).possible,
  ).toBe(false);
  expect(
    snesIndexValueContinuation(word, wide, 1, "index-bit-set", 20),
  ).toBeNull();
  expect(
    snesIndexValueContinuation(word, wide, 15, "width-word", 20),
  ).toBeNull();
});

it("retains actual byte aliases and saved-value continuity without borrowing equal masks or independent P", () => {
  const identity = { save_index: 4, register_byte: "a_low" as const };
  const facts: SnesFlowFacts = {
    ...indexed(0xfd, 0),
    register_aliases: { x_low: "a_low", y_low: "a_low" },
    register_continuity: {
      head: 4,
      floor: 4,
      a_low: identity,
      x_low: identity,
      y_low: identity,
    },
    frame_index: 1,
    stack_index: 4,
    stack_height: 5,
  };
  for (const [choice, edge] of SNES_INDEX_VALUE_EDGES.entries()) {
    const child = snesIndexValueContinuation(facts, mode, 1, edge, 23);
    expect(child?.possible).toBe(true);
    if (!child?.possible) throw new Error("Missing aliased child");
    for (const field of ["a_low", "x_low", "y_low"] as const)
      expect(snesRegisterBits(child.facts, field, child.context).value).toBe(
        choice * 2,
      );
    expect(child.facts.register_aliases).toEqual(facts.register_aliases);
    expect(child.facts.register_continuity).toEqual(facts.register_continuity);
    expect(child.facts.condition_flags).toEqual(facts.condition_flags);
    expect([
      child.facts.frame_index,
      child.facts.stack_index,
      child.facts.stack_height,
    ]).toEqual([1, 4, 5]);
  }
  const independent = indexed(0xfd, 0);
  const child = qualifySnesIndexBit(independent, mode, 1, true, 24);
  expect(child.possible).toBe(true);
  expect(snesRegisterBits(child.facts, "a_low", child.context).known_mask).toBe(
    0,
  );
  expect(child.facts.register_aliases).toBeUndefined();
  expect(child.facts.register_continuity).toBeUndefined();
  const tested: SnesFlowFacts = {
    ...indexed(0xfd, 0),
    condition_flags: { negative: false, zero: null, overflow: true },
    condition_value: {
      origin_state: 2,
      register: "x",
      width: true,
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    },
  };
  for (const [choice, edge] of SNES_INDEX_VALUE_EDGES.entries()) {
    const selected = snesIndexValueContinuation(tested, mode, 1, edge, 25);
    expect(selected?.facts.condition_flags).toEqual({
      negative: false,
      zero: choice === 0,
      overflow: true,
    });
  }
  expect(
    qualifySnesIndexBit(
      { ...tested, condition_flags: { ...tested.condition_flags, zero: true } },
      mode,
      1,
      true,
      25,
    ).possible,
  ).toBe(false);
  expect(qualifySnesIndexBit(indexed(255, 2), mode, 0, true, 25).possible).toBe(
    false,
  );
});

it("uses a live TSX word expression to narrow SP without moving it or allocating a byte or frame", async () => {
  const facts: SnesFlowFacts = {
    ...indexed(0xfd, 0),
    sp_value: null,
    sp_bits: { known_mask: 0xfffd, value: 0x100, origin_state: 3 },
    register_byte_facts: {
      ...indexed(0xfd, 0).register_byte_facts!,
      x_high: fact(255, 1, 1),
    },
    stack_pointer_copies: {
      a: null,
      x: { width: 16, offset: 0, origin_state: 3 },
      y: null,
      d: null,
    },
    frame_index: 1,
    stack_index: 4,
    stack_height: 5,
  };
  const wide = { ...mode, x: false },
    before = structuredClone(facts);
  for (const [choice, edge] of SNES_INDEX_VALUE_EDGES.entries()) {
    const child = snesIndexValueContinuation(facts, wide, 1, edge, 26);
    expect(child?.possible).toBe(true);
    if (!child?.possible) throw new Error("Missing SP child");
    expect([child.facts.sp_value, child.facts.x_value]).toEqual([
      0x100 + choice * 2,
      0x100 + choice * 2,
    ]);
    expect(child.facts.stack_pointer_copies).toEqual(
      facts.stack_pointer_copies,
    );
    expect([
      child.facts.frame_index,
      child.facts.stack_index,
      child.facts.stack_height,
    ]).toEqual([1, 4, 5]);
    expect(child.facts.condition_flags).toEqual(facts.condition_flags);
  }
  expect(facts).toEqual(before);
  const partial: SnesFlowFacts = {
    ...facts,
    sp_bits: { known_mask: 0xfffc, value: 0x100, origin_state: 3 },
    register_byte_facts: {
      ...facts.register_byte_facts!,
      x_low: fact(0xfc, 0),
    },
  };
  for (const [choice, edge] of SNES_INDEX_VALUE_EDGES.entries()) {
    const child = snesIndexValueContinuation(partial, wide, 0, edge, 27);
    expect(child?.facts.sp_value).toBeNull();
    expect(child?.facts.sp_bits).toEqual({
      known_mask: 0xfffd,
      value: 0x100 + choice,
      origin_state: 27,
    });
    expect(child?.facts.stack_pointer_copies).toEqual(
      partial.stack_pointer_copies,
    );
  }
  const graph = await run(
    [
      0xc2, 0x30, 0xaf, 0x40, 0x21, 0, 0x29, 3, 0, 0x09, 0, 1, 0x1b, 0xba, 0xfc,
      0, 0x12,
    ],
    [],
    7,
  );
  const checkpoint = graph.states.find(
    (s) => s.status === "index-value-condition",
  );
  expect(checkpoint?.index).toBe(6);
  const pending = graph.states.filter((s) => s.status === "pending");
  expect(pending).toHaveLength(2);
  for (const child of pending) {
    expect(child.facts.sp_bits?.origin_state).toBe(checkpoint!.index);
    expect(child.facts.sp_bits?.known_mask).toBe(0xfffd);
    expect(child.facts.stack_pointer_copies).toEqual(
      checkpoint!.facts.stack_pointer_copies,
    );
  }
  const forged = structuredClone(graph);
  forged.states[pending[0]!.index]!.facts.sp_bits!.origin_state = 1;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

const store = (address: number, value: number) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const run = async (
  main: number[],
  pieces: readonly (readonly [number, readonly number[]])[] = [],
  budget = 128,
  extra: Partial<SnesDiscoveryRoot> = {},
) => {
  const bytes = new Map<number, number>();
  for (const [address, data] of [[0x808000, main] as const, ...pieces])
    data.forEach((value, i) =>
      bytes.set((address & 0xff0000) | ((address + i) & 65535), value),
    );
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = bytes.get(address);
        return value === undefined
          ? err("Outside literal dispatch ROM")
          : ok({ file_offset: address & 0x7fffff, value });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: false },
          stack_pointer: 0x1ff0,
          interrupt_disable: false,
          decimal_mode: false,
          hdma_events: [],
          interrupt_events: [],
          ...extra,
        },
      ],
      { maxWorkItems: budget },
    ),
  );
};

it("discovers odd and bit15 dispatches using each actual PBR-local pair of table bytes", async () => {
  const cases = [
    {
      setup: [0xaf, 0x40, 0x21, 0, 0x29, 2, 0x09, 1, 0xaa],
      slots: [1, 3],
      prefix: [0, 0x81, 0, 0x82],
      pieces: [] as [number, number[]][],
    },
    {
      setup: [0xc2, 0x30, 0xaf, 0x40, 0x21, 0, 0x29, 0, 0x80, 0x09, 1, 0, 0xaa],
      slots: [1, 0x8001],
      prefix: [0, 0x81],
      pieces: [[0x809201, [0, 0x82]]] as [number, number[]][],
    },
  ];
  for (const test of cases) {
    const prefix = test.prefix.flatMap((value, i) =>
      store(0x7e1201 + i, value),
    );
    const graph = await run(
      [...prefix, ...test.setup, 0xfc, 0, 0x12, 0xdb],
      [[0x808100, [0x60]], [0x808200, [0x60]], ...test.pieces],
    );
    expect(graph.termination).toBe("queue-exhausted");
    expect(
      graph.indirect_pointers.map((p) => p.x_value).sort((a, b) => a! - b!),
    ).toEqual(test.slots);
    for (const pointer of graph.indirect_pointers)
      expect(pointer.source_bytes.map((b) => b.cpu_address)).toEqual(
        [0, 1].map((i) => 0x800000 | ((0x1200 + pointer.x_value! + i) & 65535)),
      );
    expect(
      graph.edges.filter(
        (e) => e.kind === "return" && e.admission === "followed",
      ),
    ).toHaveLength(2);
  }
});

it("keeps separate current X, frames and saved slots when two selectors reach the same callee", async () => {
  const prefix = [0, 0x81, 0, 0x81].flatMap((value, i) =>
    store(0x7e1200 + i, value),
  );
  const graph = await run(
    [...prefix, 0xaf, 0x40, 0x21, 0, 0x29, 2, 0xaa, 0xfc, 0, 0x12, 0xdb],
    [[0x808100, [0x60]]],
  );
  expect(graph.termination).toBe("queue-exhausted");
  const frames = graph.call_frames;
  expect(frames).toHaveLength(2);
  expect(graph.indirect_pointers.map((p) => p.x_value).sort()).toEqual([0, 2]);
  expect(
    graph.indirect_pointers.every((p) => p.target_address === 0x808100),
  ).toBe(true);
  expect(new Set(frames.flatMap((f) => f.stack_indices)).size).toBe(4);
  const returned = graph.edges.filter(
    (e) => e.kind === "return" && e.admission === "followed",
  );
  expect(returned.map((e) => e.frame_index).sort()).toEqual([0, 1]);
  for (const frame of frames) {
    const edge = returned.find((e) => e.frame_index === frame.index)!;
    expect(edge.stack_reads).toEqual([...frame.stack_indices].reverse());
    expect(edge.target_address).toBe(frame.return_address);
    expect(graph.states[edge.from_state]!.facts.frame_index).toBe(frame.index);
    expect(frame.parent_frame).toBeNull();
  }
});

it("keeps opcode-only binary prefixes pending within the original work budget", async () => {
  for (const opcode of [0xfc, 0x7c]) {
    const graph = await run([opcode, 0, 0x12], [], 3, {
      context: { e: false, m: true, x: false, c: false },
    });
    expect(graph.termination).toBe("work-limit");
    expect(graph.coverage.examined_states).toBe(3);
    expect(graph.call_frames).toEqual([]);
    expect(graph.stack_bytes).toEqual([]);
    expect(graph.indirect_pointers).toEqual([]);
    expect(graph.states.filter((s) => s.status === "pending")).toHaveLength(4);
    for (const state of graph.states) {
      if (state.status !== "index-value-condition") continue;
      expect(state.source_bytes.map((b) => b.value)).toEqual([opcode]);
      expect(state.facts_after).toEqual(state.facts);
      expect(state.data_reads).toEqual([]);
      expect(state.ram_writes).toEqual([]);
      expect(state.effects).toEqual([]);
      const edges = graph.edges.filter((e) => e.from_state === state.index);
      expect(edges.map((e) => e.kind)).toEqual(SNES_INDEX_VALUE_EDGES);
      expect(
        edges.every(
          (e) =>
            e.target_address === state.address &&
            e.frame_index === null &&
            e.pointer_index === null &&
            e.stack_reads.length === 0,
        ),
      ).toBe(true);
    }
  }
});
