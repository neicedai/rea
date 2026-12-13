import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const longX = (offset, bank = 0x7e) => [0x9f, offset & 255, offset >>> 8, bank];
const smallX = [0xad, 0x40, 0x21, 0x29, 1, 0xaa, 0xa9, 0x5a];
const word = [0xc2, 0x20, 0xa9, 0x5a, 0];
const maskedX = (low, high) => [
  0xc2,
  0x20,
  0xaf,
  0x40,
  0x21,
  0,
  0x29,
  low,
  high,
  0xaa,
  0xe2,
  0x20,
  0xa9,
  0x5a,
];
const resetStack = [0xc2, 0x10, 0xa2, 0xee, 0x1f, 0x9a, 0xe2, 0x10];
const cases = [
  { name: "nmi-long-byte", op: longX(0x2800), ranges: [[0x2800, 0x2900]] },
  {
    name: "irq-long-byte",
    kind: "irq",
    op: longX(0x2800),
    ranges: [[0x2800, 0x2900]],
  },
  {
    name: "absolute-x",
    dbr: 0x7e,
    op: [0x9d, 0, 0x28],
    ranges: [[0x2800, 0x2900]],
  },
  {
    name: "absolute-y",
    dbr: 0x7e,
    op: [0x99, 0, 0x28],
    ranges: [[0x2800, 0x2900]],
  },
  {
    name: "stz-indexed",
    dbr: 0x7e,
    op: [0x9e, 0, 0x28],
    ranges: [[0x2800, 0x2900]],
  },
  { name: "stx-direct-y", op: [0x96, 0x80], ranges: [[0x80, 0x180]] },
  { name: "sty-direct-x", d: 0x800, op: [0x94, 0], ranges: [[0x800, 0x900]] },
  {
    name: "native-direct-wrap",
    d: 0xff80,
    op: [0x95, 0x80],
    ranges: [[0, 0x100]],
  },
  {
    name: "emulation-page-wrap",
    e: true,
    sp: 0x1f0,
    op: [0x95, 0xff],
    ranges: [[0, 0x100]],
  },
  {
    name: "emulation-unaligned-d",
    e: true,
    sp: 0x1f0,
    d: 1,
    op: [0x95, 0],
    ranges: [[1, 0x101]],
  },
  {
    name: "unknown-e-direct",
    e: null,
    sp: 0x1f0,
    kind: null,
    op: [0x95, 0xff],
    ranges: [[0xff, 0x1ff]],
    frame: null,
    outer: "unresolved",
  },
  {
    name: "word-index-bank-carry",
    x: false,
    op: longX(0x2800),
    ranges: [[0x2800, 0x12800]],
  },
  { name: "long-bank-carry", op: longX(0xfff0), ranges: [[0xfff0, 0x100f0]] },
  {
    name: "long-mirror-carry",
    op: longX(0xfff0, 0x7f),
    ranges: [
      [0, 0xf0],
      [0x1fff0, 0x20000],
    ],
  },
  {
    name: "word-mirror-carry",
    before: word,
    op: longX(0xfff0, 0x7f),
    ranges: [
      [0, 0xf0],
      [0x1fff0, 0x20000],
      [0, 0xf1],
      [0x1fff1, 0x20000],
    ],
  },
  {
    name: "second-wram-bank",
    op: longX(0x3000, 0x7f),
    ranges: [[0x13000, 0x13100]],
  },
  {
    name: "unknown-dbr",
    dbr: null,
    op: [0x9d, 0, 0x28],
    ranges: null,
    frame: null,
    rti: "unresolved",
    ram: false,
  },
  {
    name: "unknown-d",
    d: null,
    op: [0x95, 0],
    ranges: null,
    frame: null,
    rti: "unresolved",
    ram: false,
  },
  {
    name: "possible-io",
    op: [0x9d, 0xff, 0x1f],
    ranges: null,
    frame: null,
    rti: "unresolved",
    ram: false,
  },
  {
    name: "masked-word-index",
    x: false,
    before: maskedX(15, 0),
    op: longX(0x2800),
    ranges: [[0x2800, 0x2810]],
  },
  {
    name: "sparse-index-envelope",
    x: false,
    before: maskedX(1, 1),
    op: longX(0x2800),
    ranges: [[0x2800, 0x2902]],
  },
  {
    name: "branch-qualified-index",
    before: [0xae, 0x40, 0x21, 0x10, 1, 0xdb, 0xa9, 0x5a],
    op: longX(0x2800),
    ranges: [[0x2800, 0x2880]],
  },
  {
    name: "word-store",
    dbr: 0x7e,
    before: word,
    op: [0x9d, 0, 0x28],
    ranges: [
      [0x2800, 0x2900],
      [0x2801, 0x2901],
    ],
  },
  {
    name: "rmw-byte",
    dbr: 0x7e,
    op: [0x1e, 0, 0x28],
    ranges: [[0x2800, 0x2900]],
  },
  {
    name: "rmw-word-order",
    dbr: 0x7e,
    before: word,
    op: [0xfe, 0, 0x28],
    ranges: [
      [0x2801, 0x2901],
      [0x2800, 0x2900],
    ],
  },
  {
    name: "unknown-m",
    before: [0xaf, 0x40, 0x21, 0, 0x48, 0x28],
    op: longX(0x2800),
    ranges: [
      [0x2800, 0x2900],
      [0x2801, 0x2901],
    ],
  },
  {
    name: "indirect-y",
    dbr: 0x7e,
    seeds: [
      [0x20, 0],
      [0x21, 0x28],
    ],
    op: [0x91, 0x20],
    ranges: [[0x2800, 0x2900]],
    pointer: [0, 0x28],
  },
  {
    name: "partial-indirect-y",
    dbr: 0x7e,
    seeds: [[0x21, 0x28]],
    op: [0x91, 0x20],
    ranges: [[0x2800, 0x29ff]],
    pointer: [null, 0x28],
  },
  {
    name: "partial-long-pointer",
    seeds: [
      [0x21, 0x28],
      [0x22, 0x7e],
    ],
    op: [0x87, 0x20],
    ranges: [[0x2800, 0x2900]],
    pointer: [null, 0x28, 0x7e],
  },
  {
    name: "unselected-indirect-entry",
    kind: null,
    dbr: 0x7e,
    ramAddress: 0x7f0400,
    op: [0x81, 0x20],
    ranges: [[0, 0x10000]],
    pointer: [],
    frame: null,
    outer: "unresolved",
  },
  {
    name: "stack-indirect-y",
    kind: null,
    dbr: 0x7e,
    seeds: [
      [0x1ffe, 0],
      [0x1fff, 0x28],
    ],
    op: [0x93, 0x10],
    ranges: [[0x2800, 0x2900]],
    pointer: [0, 0x28],
  },
  {
    name: "partial-sp",
    kind: null,
    before: [
      0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0xff, 0, 0x09, 0, 8, 0x1b, 0xe2,
      0x20,
    ],
    after: resetStack,
    op: [0x83, 0x10],
    ranges: [[0x810, 0x910]],
  },
  {
    name: "partial-sp-io",
    kind: null,
    before: [
      0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0xff, 0, 0x09, 0, 0x1f, 0x1b, 0xe2,
      0x20,
    ],
    after: resetStack,
    op: [0x83, 0x80],
    ranges: null,
    frame: null,
    ram: false,
  },
  {
    name: "outer-byte-alias",
    before: smallX,
    op: longX(0x1ff0),
    ranges: [[0x1ff0, 0x1ff2]],
    outer: "unresolved",
  },
  {
    name: "rti-status-alias",
    before: smallX,
    op: longX(0x1fea),
    ranges: [[0x1fea, 0x1fec]],
    frame: null,
    rti: "constructed",
    outer: "constructed",
  },
  {
    name: "active-code-alias",
    op: longX(0x400),
    ranges: [[0x400, 0x500]],
    ram: false,
  },
  {
    name: "opaque-page-zero",
    e: true,
    omitSp: true,
    short: true,
    op: [0x95, 0],
    ranges: [[0, 0x100]],
  },
  {
    name: "opaque-stack-alias",
    e: true,
    omitSp: true,
    short: true,
    d: 0x100,
    op: [0x95, 0],
    ranges: [[0x100, 0x200]],
    frame: null,
    rti: "unresolved",
    ram: false,
  },
  {
    name: "word-index-enters-io",
    x: false,
    op: longX(0xfff0, 0x7f),
    ranges: null,
    frame: null,
    rti: "unresolved",
    ram: false,
  },
];

/** Literal possible ranges and return identities; no production address or stack interpreter. */
export async function verifyPackageSnesWriteFootprint(invoke, workspace) {
  let workflows = 0;
  for (const item of cases) {
    const {
      e = false,
      x = true,
      sp = 0x1ff0,
      d = 0,
      dbr = 0,
      kind = "nmi",
      before = [0xa9, 0x5a],
      after = [],
      short = false,
    } = item;
    const original = snesCartridgeFixture("headered");
    const put = (address, code) => original.set(code, 512 + (address & 0x7fff));
    const prefix = [
      ...store(0x7e0400, short ? 0x60 : 0x6b),
      ...store(0x7f0400, 0x6b),
      ...store(0x2181, 0x20),
      ...store(0x2182, 0x30),
      ...store(0x2183, 0),
      ...[
        [0x4300, 0],
        [0x4301, 0x80],
        [0x4302, 0],
        [0x4303, 0x82],
        [0x4304, 0x80],
        [0x4305, 1],
        [0x4306, 0],
        [0x420c, 1],
        ...(item.seeds ?? []),
      ].flatMap(([address, value]) => store(address, value)),
    ];
    const ramAddress = short ? 0x800400 : (item.ramAddress ?? 0x7e0400);
    const call = short
      ? [0x20, 0, 4]
      : [0x22, ramAddress & 255, (ramAddress >>> 8) & 255, ramAddress >>> 16];
    const operation = [...before, ...item.op, ...after];
    const subroutine = [
      ...(kind === null ? operation : []),
      0xea,
      ...call,
      0x60,
    ];
    const callReturn = 0x80a000 + subroutine.length - 1;
    const storeAddress = (kind === null ? 0x80a000 : 0x009000) + before.length;
    put(0x8000, [...prefix, 0x20, 0, 0xa0, 0xdb]);
    put(0xa000, subroutine);
    // Emulation RTI retains PBR: restore the suspended bank through its real ROM alias first.
    const rtiAddress = 0x9000 + operation.length + 4;
    put(0x9000, [
      ...operation,
      0x5c,
      rtiAddress & 255,
      rtiAddress >>> 8,
      0x80,
      0x40,
    ]);
    for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
      put(vector, [0, 0x90]);
    const path = join(workspace, `literal-write-footprint-${item.name}.smc`);
    await writeFile(path, original);
    const roots = [
      Object.fromEntries(
        Object.entries({
          address: 0x808000,
          initial_cpu: { e, m: true, x, c: true },
          initial_stack_pointer: item.omitSp ? undefined : sp,
          initial_direct_page: d,
          initial_data_bank: dbr,
          initial_interrupt_disable: false,
          initial_decimal_mode: false,
          hdma_events: [],
          interrupt_events:
            kind === null ? [] : [{ before_address: 0x80a000, kind }],
        }).filter(([, value]) => value !== undefined),
      ),
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 256,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted");
    const written = graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === storeAddress &&
        (item.name !== "unknown-m" || state.context.m === false),
    );
    assert.ok(written, `Missing ${item.name} store`);
    if (item.name === "unknown-e-direct") {
      const stores = graph.states.filter(
        (s) => s.status === "decoded" && s.address === storeAddress,
      );
      assert.equal(stores.length, 2);
      const emulation = stores.find((s) => s.context.e === true);
      assert.ok(emulation);
      assert.equal(written.context.e, false);
      assert.deepEqual(
        emulation.ram_invalidations.map(({ start, end }) => [start, end]),
        [[0, 0x100]],
      );
      assert.deepEqual(emulation.ram_writes, []);
      assert.equal(emulation.facts_after.frame_index, 0);
      const outer = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address === callReturn &&
          s.context.e === true,
      );
      assert.ok(outer);
      const returned = graph.edges.find(
        (e) => e.from_state === outer.index && e.kind === "return",
      );
      assert.equal(returned.admission, "followed");
      assert.equal(returned.frame_index, 0);
      assert.equal(returned.target_address, 0x808000 + prefix.length + 3);
    }
    if (item.name === "unknown-m") {
      const byte = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address === storeAddress &&
          s.context.m === true,
      );
      assert.ok(byte);
      assert.deepEqual(
        byte.ram_invalidations.map(({ start, end }) => [start, end]),
        [[0x2800, 0x2900]],
      );
      assert.equal(
        graph.states.find(
          (s) => s.status === "mode-condition" && s.address === storeAddress,
        ).cause,
        "operand-width",
      );
    }
    assert.deepEqual(
      written.ram_invalidations.map(({ start, end }) => [start, end]),
      item.ranges ?? [[0, 0x20000]],
      item.name,
    );
    assert.deepEqual(written.ram_writes, []);
    assert.deepEqual(written.other_writes, []);
    assert.deepEqual(written.io_writes, []);
    assert.equal(
      written.facts_after.frame_index,
      "frame" in item ? item.frame : kind === null ? 0 : 1,
      item.name,
    );
    if (item.ranges === null) {
      assert.equal(written.facts_after.wram_address_low, null);
      assert.equal(written.facts_after.wram_address_mid, null);
      assert.equal(written.facts_after.wram_address_high, null);
    } else {
      assert.equal(
        written.facts_after.wram_address_low,
        written.facts.wram_address_low,
      );
      assert.equal(
        written.facts_after.wram_address_mid,
        written.facts.wram_address_mid,
      );
      assert.equal(
        written.facts_after.wram_address_high,
        written.facts.wram_address_high,
      );
      assert.equal(written.facts_after.dma_version, written.facts.dma_version);
      assert.equal(written.facts_after.hdma_enable, 1);
    }
    if (item.pointer !== undefined) {
      assert.deepEqual(
        written.data_pointer.source_bytes.map((byte) => byte.value),
        item.pointer,
      );
      assert.equal(written.data_pointer.data_address, null);
      assert.ok(written.data_pointer.reason.length);
    }
    if (kind !== null) {
      const rti = graph.states.find(
        (state) =>
          state.status === "decoded" && state.instruction.mnemonic === "RTI",
      );
      assert.ok(rti, item.name);
      const returned = graph.edges.find(
        (edge) => edge.from_state === rti.index && edge.kind === "return",
      );
      assert.equal(returned.frame_index, item.rti ? null : 1);
      assert.equal(
        returned.target_address,
        item.rti === "unresolved" ? null : 0x80a000,
        item.name,
      );
      assert.equal(
        returned.admission,
        item.rti === "unresolved" ? "unresolved" : "followed",
      );
      assert.equal(
        graph.edges.some((edge) => edge.kind === "interrupt-continuation"),
        item.rti !== undefined,
      );
    }
    const ram = graph.states.find(
      (state) => state.status === "decoded" && state.address === ramAddress,
    );
    assert.equal(ram !== undefined, item.ram !== false, item.name);
    if (ram !== undefined) {
      assert.equal(ram.instruction.mnemonic, short ? "RTS" : "RTL");
      const returned = graph.edges.find(
        (edge) => edge.from_state === ram.index && edge.kind === "return",
      );
      assert.equal(returned.frame_index, kind === null ? 1 : 2);
      assert.equal(returned.target_address, callReturn);
      assert.equal(returned.admission, "followed");
      const outer = graph.states.find(
        (state) => state.status === "decoded" && state.address === callReturn,
      );
      const edge = graph.edges.find(
        (edge) => edge.from_state === outer.index && edge.kind === "return",
      );
      assert.equal(edge.frame_index, item.outer ? null : 0);
      assert.equal(
        edge.admission,
        item.outer === "unresolved" ? "unresolved" : "followed",
      );
      assert.equal(
        edge.target_address,
        item.outer === "unresolved" ? null : 0x808000 + prefix.length + 3,
      );
      assert.equal(
        graph.edges.some(
          (edge) => edge.kind === "call-continuation" && edge.frame_index === 0,
        ),
        item.outer !== undefined && item.name !== "unknown-e-direct",
      );
    }
    for (const state of graph.states)
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...(state.data_reads ?? []),
        ...(state.data_pointer?.source_bytes ?? []),
      ]) {
        if (byte.file_offset !== undefined)
          assert.equal(original[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
        }
      }
    assert.deepEqual(await readFile(path), original);
  }
  return { ok: true, workflows, original_unchanged: true };
}
