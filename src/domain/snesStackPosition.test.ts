import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesStackByte } from "./snesControlFlow.js";
import { snesStackIntactPrefix, pullSnesStack } from "./snesDiscoveryStack.js";
import { SnesStackView } from "./snesStackView.js";
import { snesValueBits } from "./snesByteBits.js";
import {
  snesStackBytePositions,
  compactSnesStackAnchors,
} from "./snesStackPosition.js";

const saved = (index: number, gap = 0): SnesStackByte => ({
  index,
  parent_index: index === 0 ? null : index - 1,
  ...(gap === 0 ? {} : { parent_gap: gap }),
  origin_state: 0,
  value: (0x40 + index) & 255,
  byte_facts: null,
  status_context: null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: null,
  frame_index: null,
  role: "data",
  physical_address: null,
});

it("resolves disjoint source spans with their own word/page rings, gaps and live bounds", () => {
  const bytes = Array.from({ length: 11 }, (_, i) =>
    saved(i, i < 9 ? i % 3 : 0),
  );
  for (let modes = 0; modes < 8; modes++) {
    const sources = [2, 5, 8].map((head, i) => ({
      sp_value:
        (modes & (1 << i)) !== 0
          ? [0x1fc, 0x1a0, 0x160][i]!
          : [0xffff, 0x10f0, 0x08f0][i]!,
      e: (modes & (1 << i)) !== 0,
      stack_index: head,
      stack_height: 3,
      origin_state: i,
      head_gap: i + 1,
      opaque_tail_index: head - 2,
    }));
    const facts = {
      ...initialSnesFlowFacts(),
      stack_index: 10,
      stack_height: 11,
      sp_bits: { known_mask: 0xfffd, value: 0x02e0, origin_state: 3 },
      stack_anchor: {
        ...sources[2]!,
        older_positions: [sources[1]!, sources[0]!],
      },
    };
    const context = { e: false, m: true, x: true, c: false };
    const position = snesStackBytePositions(bytes, facts, context);
    const view = new SnesStackView(bytes, facts, context);
    expect(view.readRelative(1, 11)?.index).toBe(10);
    expect(view.readRelative(2, 11)?.index).toBe(9);
    for (const source of sources) {
      // Literal byte offsets: the head has parent_gap=2, then its parent has gap=1.
      const offsets = [
        source.head_gap + 1,
        source.head_gap + 4,
        source.head_gap + 6,
      ];
      for (let depth = 0; depth < 3; depth++) {
        const index = source.stack_index - depth,
          offset = offsets[depth]!;
        const address = source.e
          ? 0x100 | ((source.sp_value + offset) & 255)
          : (source.sp_value + offset) & 65535;
        expect(position(bytes[index]!)).toEqual({ address, offset: null });
        expect(view.read(0x7e0000 + address, 11)?.index).toBe(index);
        expect(view.read(0x7e0000 + address, 10 - index)).toBeUndefined();
        expect(view.read(0x7e0000 + address, 11 - index)?.index).toBe(index);
      }
    }
    expect(facts.sp_value).toBeNull();
    expect(bytes.every((b) => b.physical_address === null)).toBe(true);
    const after = compactSnesStackAnchors({
      ...facts,
      stack_index: 5,
      stack_height: 6,
    });
    expect(after.stack_anchor).toEqual({
      ...sources[1],
      older_positions: [sources[0]],
    });
    expect(
      compactSnesStackAnchors({ ...after, stack_index: 2, stack_height: 3 })
        .stack_anchor,
    ).toEqual(sources[0]);
    expect(compactSnesStackAnchors(facts)).toBe(facts);
  }
});

it("queries a new child above many independent sources without scanning old spans", () => {
  const height = 4096,
    bytes = Array.from({ length: height + 3 }, (_, i) => saved(i));
  let visits = 0;
  const pool = new Proxy(bytes, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/u.test(key)) visits++;
      return Reflect.get(target, key, receiver);
    },
  });
  const sources = Array.from({ length: height }, (_, i) => ({
    sp_value: height - i,
    e: false,
    stack_index: height - i - 1,
    stack_height: 1,
    opaque_tail_index: height - i - 1,
    origin_state: i,
  }));
  const view = new SnesStackView(
    pool,
    {
      ...initialSnesFlowFacts(),
      stack_index: height + 2,
      stack_height: height + 3,
      sp_bits: { known_mask: 0xfffd, value: 0x02e0, origin_state: height },
      stack_anchor: { ...sources[0]!, older_positions: sources.slice(1) },
    },
    { e: false, m: true, x: true, c: false },
  );
  expect(view.readRelative(1, height + 3)?.index).toBe(height + 2);
  expect(view.readRelative(2, height + 3)?.index).toBe(height + 1);
  expect(visits).toBeLessThanOrEqual(8);
  expect(view.read(0x7e0002, height + 3)?.index).toBe(0);
  expect(view.read(0x7e0002, 3)).toBeUndefined();
  expect(visits).toBeLessThanOrEqual(height * 3 + 16);
});

it("matches sparse d,S reads and same-SP write aliases against independent native/page bus addresses", () => {
  const pool = [saved(0), saved(1, 2), saved(2, 3)];
  for (const mask of [0, 1, 15, 85, 127, 255])
    for (let value = 0; value <= 255; value++) {
      if ((value & ~mask) !== 0) continue;
      const candidates: number[] = [];
      for (let low = 0; low <= 255; low++)
        if ((low & mask) === value) candidates.push(0x100 | low);
      for (const e of [false, true])
        for (const gap of [0, 8, 240]) {
          const facts = {
            ...initialSnesFlowFacts(),
            stack_index: 2,
            stack_height: 3,
            ...(gap === 0 ? {} : { stack_gap: gap }),
            sp_value: mask === 255 ? 0x100 | value : null,
            sp_bits:
              mask === 255
                ? null
                : {
                    known_mask: 0xff00 | mask,
                    value: 0x100 | value,
                    origin_state: 0,
                  },
          };
          const context = { e, m: true, x: true, c: false };
          const view = new SnesStackView(pool, facts, context);
          const offsets = [gap + 1, gap + 5, gap + 8];
          for (const d of [
            0, 1, 2, 5, 8, 9, 10, 13, 16, 240, 241, 245, 248, 249, 255, 256,
          ]) {
            const addresses = candidates.map((sp) => (sp + d) & 65535);
            const footprint = {
              start: Math.min(...addresses),
              end: Math.max(...addresses) + 1,
            };
            const savedAt = (sp: number, offset: number) =>
              e ? 0x100 | ((sp + offset) & 255) : (sp + offset) & 65535;
            const alias = offsets.findIndex((offset) =>
              candidates.some(
                (sp) => savedAt(sp, offset) === ((sp + d) & 65535),
              ),
            );
            expect(
              snesStackIntactPrefix(facts, context, pool, [footprint], d),
            ).toBe(alias === -1 ? 3 : alias);
            const read = offsets.findIndex((offset) =>
              candidates.every(
                (sp) => savedAt(sp, offset) === ((sp + d) & 65535),
              ),
            );
            expect(view.readRelative(d, 3)?.index ?? null).toBe(
              read === -1 ? null : 2 - read,
            );
          }
        }
    }
}, 30_000);

it("pulls unowned holes as unknown values and consumes only the saved bytes actually crossed", () => {
  const pool = [saved(0), saved(1), saved(2)];
  const facts = {
    ...initialSnesFlowFacts(),
    stack_index: 2,
    stack_height: 3,
    stack_gap: 1,
    sp_bits: { known_mask: 0xfff0, value: 0x170, origin_state: 0 },
  };
  const pulled = pullSnesStack(
    facts,
    { e: false, m: false, x: false, c: false },
    pool,
    [],
    {
      read: () => {
        throw new Error("No physical SP was selected");
      },
      unlocatedRead: () => {
        throw new Error("No port is in this admitted WRAM span");
      },
      matchesStackByte: () => false,
      knownByte: (byte) => snesValueBits(byte.value),
    },
    1,
    2,
  );
  expect(pulled.reason).toBe(null);
  expect(pulled.bytes.map((b) => b.value)).toEqual([null, 0x42]);
  expect(pulled.stack_slots).toEqual([null, 2]);
  expect(pulled.data_reads).toEqual([]);
  expect(pulled.facts.stack_index).toBe(1);
  expect(pulled.facts.stack_height).toBe(2);
  expect(pulled.facts.stack_gap).toBeUndefined();
});

it("bounds unresolved absolute and top-relative queries independently of the saved stack depth", () => {
  for (const height of [64, 4096]) {
    const bytes = Array.from({ length: height }, (_, index) => saved(index));
    let visits = 0;
    const pool = new Proxy(bytes, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/u.test(key)) visits++;
        return Reflect.get(target, key, receiver);
      },
    });
    const facts = {
      ...initialSnesFlowFacts(),
      stack_index: height - 1,
      stack_height: height,
      sp_bits: { known_mask: 0xff00, value: 0x0f00, origin_state: 0 },
    };
    const view = new SnesStackView(pool, facts, {
      e: false,
      m: true,
      x: true,
      c: false,
    });
    expect(view.read(0x7e0900, height)).toBeUndefined();
    expect(visits).toBe(0);
    expect(view.readRelative(1, height)?.index).toBe(height - 1);
    expect(view.readRelative(2, height)?.index).toBe(height - 2);
    expect(visits).toBeLessThanOrEqual(8);
    expect(view.read(0x7e0900, height)).toBeUndefined();
    expect(visits).toBeLessThanOrEqual(8);
  }
});

it("bounds new child queries above an older anchor without losing its coordinates or live bound", () => {
  for (const height of [64, 512, 4096]) {
    const bytes = Array.from({ length: height + 3 }, (_, i) => saved(i));
    let visits = 0;
    const pool = new Proxy(bytes, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/u.test(key)) visits++;
        return Reflect.get(target, key, receiver);
      },
    });
    const facts = {
      ...initialSnesFlowFacts(),
      stack_index: height + 2,
      stack_height: height + 3,
      sp_bits: { known_mask: 0xfffd, value: 0x02e0, origin_state: 1 },
      stack_anchor: {
        sp_value: 0x1fff - height,
        e: false,
        stack_index: height - 1,
        stack_height: height,
        origin_state: 0,
      },
    };
    const context = { e: false, m: true, x: true, c: false };
    const view = new SnesStackView(pool, facts, context);
    expect(view.readRelative(1, height + 3)?.index).toBe(height + 2);
    expect(view.readRelative(2, height + 3)?.index).toBe(height + 1);
    expect(view.readRelative(2, 1)).toBeUndefined();
    expect(visits).toBeLessThanOrEqual(8);
    expect(view.read(0x7e1fff, height + 3)?.index).toBe(0);
    expect(view.read(0x7e1fff, 3)).toBeUndefined();
    expect(visits).toBeLessThanOrEqual(height * 3 + 16);
    expect(facts.sp_value).toBeNull();
    expect(bytes.every((byte) => byte.physical_address === null)).toBe(true);
  }
});

it("keeps sparse anchor membership and cached offsets across absent siblings and historical tails", () => {
  let graphs: (number | null)[][] = [[]];
  for (let index = 0; index < 5; index++)
    graphs = graphs.flatMap((parents) =>
      Array.from({ length: index + 1 }, (_, p) => [
        ...parents,
        p === index ? null : p,
      ]),
    );
  for (const parents of graphs) {
    const bytes = [
      ...parents.map((parent, index) => ({
        ...saved(index),
        parent_index: parent,
        ...(parent !== null && index % 3 !== 0
          ? { parent_gap: index % 3 }
          : {}),
      })),
      { ...saved(5), parent_index: 4, parent_gap: 2 },
    ];
    const offsets = (start: number, height: number, gap: number) => {
      const result = new Map<number, number>();
      let head: number | null = start,
        offset = gap + 1;
      for (let i = 0; i < height && head !== null; i++) {
        result.set(head, offset);
        const byte: SnesStackByte = bytes[head]!;
        offset += 1 + (byte.parent_gap ?? 0);
        head = byte.parent_index;
      }
      return result;
    };
    const currentDepth = offsets(5, bytes.length, 2).size;
    const anchorDepth = offsets(2, bytes.length, 1).size;
    for (const height of new Set([1, Math.min(3, currentDepth), currentDepth]))
      for (const bound of new Set([1, anchorDepth]))
        for (const emulation of [false, true]) {
          const current = offsets(5, height, 2),
            old = offsets(2, bound, 1);
          const facts = {
            ...initialSnesFlowFacts(),
            stack_index: 5,
            stack_height: height,
            stack_gap: 2,
            sp_bits: { known_mask: 0xff00, value: 0x800, origin_state: 1 },
            stack_anchor: {
              sp_value: 0x1fe,
              e: emulation,
              stack_index: 2,
              stack_height: bound,
              head_gap: 1,
              origin_state: 0,
            },
          };
          const context = { e: false, m: true, x: true, c: false };
          const position = snesStackBytePositions(bytes, facts, context);
          const view = new SnesStackView(bytes, facts, context);
          const address = (offset: number) =>
            emulation
              ? 0x100 | ((0x1fe + offset) & 255)
              : (0x1fe + offset) & 65535;
          for (const index of [5, 0, 3, 2, 4, 1, 2, 5, 0, 4]) {
            const anchored = old.get(index);
            expect(position(bytes[index]!)).toEqual(
              anchored === undefined
                ? { address: null, offset: current.get(index) ?? null }
                : { address: address(anchored), offset: null },
            );
            if (anchored !== undefined)
              expect(
                view.read(0x7e0000 + address(anchored), height)?.index,
              ).toBe(current.has(index) ? index : undefined);
          }
          expect(view.readRelative(3, height)?.index).toBe(5);
        }
  }
});
