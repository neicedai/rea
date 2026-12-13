import { expect, it } from "vitest";
import { normalizeSnesWramAddress } from "./snesWramAddress.js";
import {
  clearSnesRamTree,
  clearSnesRamTreeMask,
  clearSnesRamTreeDomain,
  readSnesRamTree,
  writeSnesRamTree,
  type SnesRamTree,
} from "./snesRamTree.js";

it("clears only compatible physical addresses and preserves immutable sibling roots", () => {
  const offsets = [
    ...new Set([
      0,
      0xff,
      0x100,
      0x1ff,
      0x1fea,
      0x1fee,
      0x1ff0,
      0x2000,
      0x4010,
      0x40e0,
      0x50e0,
      0xffff,
      0x10000,
      0x140e0,
      0x1ffff,
      ...Array.from({ length: 512 }, (_, i) => (i * 7919) & 0x1ffff),
    ]),
  ];
  let original: SnesRamTree = null;
  for (const [write, offset] of offsets.entries())
    original = writeSnesRamTree(original, offset, write);
  for (const [mask, value] of [
    [0, 0],
    [0x10000, 0],
    [0x10000, 0x10000],
    [0x100f0, 0],
    [0x100f0, 0x10000],
    [0x100ff, 0xee],
    [0x1ff00, 0x1f00],
    [0x1ff0f, 0x400f],
    [0x1ffff, 0x40e0],
    [0x1ffff, 0x6001],
  ]) {
    const changed = clearSnesRamTreeMask(original, mask!, value!);
    for (const [write, offset] of offsets.entries()) {
      expect(readSnesRamTree(changed, offset)).toBe(
        (offset & mask!) === value ? null : write,
      );
      expect(readSnesRamTree(original, offset)).toBe(write);
    }
    if (!offsets.some((offset) => (offset & mask!) === value))
      expect(changed).toBe(original);
  }
  for (const [start, end] of [
    [0, 0x100],
    [0x1f00, 0x2000],
    [0x10000, 0x20000],
  ]) {
    const range = clearSnesRamTree(original, start!, end!);
    const mask = clearSnesRamTreeMask(
      original,
      0x1ffff & ~(end! - start! - 1),
      start!,
    );
    for (const offset of offsets)
      expect(readSnesRamTree(mask, offset)).toBe(
        readSnesRamTree(range, offset),
      );
  }
});

it("shares excluded branches when a sparse pattern removes only the other physical bank", () => {
  const lower = writeSnesRamTree(writeSnesRamTree(null, 0x40e0, 0), 0x50e0, 1);
  const both = writeSnesRamTree(lower, 0x140e0, 2);
  expect(clearSnesRamTreeMask(both, 0x100f0, 0x100e0)).toBe(lower);
  expect(readSnesRamTree(both, 0x140e0)).toBe(2);
  expect(clearSnesRamTreeMask(lower, 0x100f0, 0x100e0)).toBe(lower);
});

it("clips periodic page-01 domains while preserving identical low-byte witnesses in other pages and immutable paths", () => {
  let original: SnesRamTree = null;
  const offsets = [
    ...Array.from({ length: 0x400 }, (_, index) => index),
    0x10100,
    0x101ff,
    0x1ffff,
  ];
  for (const offset of offsets)
    original = writeSnesRamTree(original, offset, offset + 1);
  const changed = clearSnesRamTreeDomain(
    original,
    { known_mask: 14, offset: 15, span: 0 },
    0x100,
    0x200,
  );
  for (const offset of offsets) {
    const low = offset & 15;
    expect(readSnesRamTree(changed, offset)).toBe(
      offset >= 0x100 && offset < 0x200 && (low === 0 || low === 15)
        ? null
        : offset + 1,
    );
    expect(readSnesRamTree(original, offset)).toBe(offset + 1);
  }
  expect(
    clearSnesRamTreeDomain(
      original,
      { known_mask: 14, offset: 15, span: 0 },
      0x10000,
      0x10100,
    ),
  ).toBe(original);
});

it("clears shifted port domains by retained witnesses and shares disjoint branches", () => {
  const offsets = [
    0, 1, 0x100, 0x1eb, 0x1ec, 0x1fee, 0x1ff0, 0x3000, 0x3001, 0x30ff, 0x3100,
    0x3101, 0x10000, 0x1ffff,
  ];
  let original: SnesRamTree = null;
  for (const [write, offset] of offsets.entries())
    original = writeSnesRamTree(original, offset, write);
  for (const [mask, offset, span] of [
    [0x1ff00, 0x3001, 0],
    [0x100ff, 0xeb, 1],
    [0x1ff00, 0x1ff01, 0],
  ] as const) {
    const concrete = new Set<number>();
    for (let base = 0; base < 0x20000; base++)
      if ((base & mask) === 0)
        for (let delta = 0; delta <= span; delta++)
          concrete.add((base + offset + delta) & 0x1ffff);
    const changed = clearSnesRamTreeDomain(
      original,
      normalizeSnesWramAddress(mask, offset, span),
    );
    for (const [write, address] of offsets.entries()) {
      expect(readSnesRamTree(changed, address)).toBe(
        concrete.has(address) ? null : write,
      );
      expect(readSnesRamTree(original, address)).toBe(write);
    }
  }
  const lower = writeSnesRamTree(writeSnesRamTree(null, 0x1fee, 0), 0x1ff0, 1);
  let inspected = 0;
  const observed = new Proxy(lower, {
    get(target, key, receiver) {
      inspected++;
      return Reflect.get(target, key, receiver);
    },
  });
  expect(
    clearSnesRamTreeDomain(observed, normalizeSnesWramAddress(0x1ff00, 0x3001)),
  ).toBe(observed);
  expect(inspected).toBeLessThan(8);
});
