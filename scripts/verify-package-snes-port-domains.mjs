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
const partial = (address, and, or) => [
  0xaf,
  0x40,
  0x21,
  0,
  0x29,
  and,
  0x09,
  or,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const cases = [
  { name: "nmi-page", mid: 0x30, high: 0 },
  { name: "irq-page", kind: "irq", mid: 0x30, high: 0 },
  { name: "emulation-page", e: true, mid: 0x30, high: 0 },
  { name: "nmi-columns", low: 0, high: 0 },
  { name: "irq-columns", kind: "irq", low: 0, high: 0 },
  { name: "wrap-page", mid: 255, high: 1 },
  {
    name: "partial-low",
    mid: 0x30,
    high: 0,
    setup: partial(0x2181, 0xf0, 5),
    mask: 0x1ff0f,
    offset: 0x3005,
  },
  {
    name: "partial-mid",
    low: 0,
    high: 0,
    setup: partial(0x2182, 0x0f, 0x30),
    mask: 0x1f0ff,
    offset: 0x3000,
  },
  {
    name: "partial-high",
    mid: 0x30,
    setup: partial(0x2183, 0xfe, 0),
    mask: 0x1ff00,
    offset: 0x3000,
  },
  {
    name: "definite-read",
    mid: 0x30,
    high: 0,
    read: [0xad, 0x80, 0x21],
    increment: 1,
  },
  { name: "possible-read", mid: 0x30, high: 0, read: [0xbd, 0, 0x21], span: 1 },
  { name: "byte-rmw", mid: 0x30, high: 0, rmw: true },
  {
    name: "word-rmw",
    mid: 0x30,
    high: 0,
    wide: true,
    writes: 1,
    mask: 0x1fe00,
    offset: 0x3000,
  },
  { name: "nested-handler-call", mid: 0x30, high: 0, nested: true },
  { name: "code-column-alias", low: 8, high: 0, ram: false },
  { name: "code-page-alias", mid: 4, high: 0, ram: false },
  {
    name: "saved-pc-alias",
    low: 0xec,
    high: 0,
    rti: false,
    ram: false,
    outer: false,
  },
  { name: "outer-call-alias", low: 0xef, high: 0, outer: false },
  {
    name: "emulation-pc-alias",
    e: true,
    low: 0xec,
    high: 0,
    rti: false,
    ram: false,
    outer: false,
  },
  { name: "wrap-code-alias", mid: 255, high: 1, ramAddress: 0, ram: false },
  { name: "fully-unknown", full: true, rti: false, ram: false, outer: false },
  { name: "dma-page", mid: 0x30, high: 0, dma: true },
  { name: "dma-columns", low: 0, high: 0, dma: true },
  { name: "irq-dma-wrap", kind: "irq", mid: 255, high: 1, dma: true },
  { name: "hdma-page", mid: 0x30, high: 0, hdma: true },
  { name: "hdma-columns", low: 0, high: 0, hdma: true },
  { name: "known-copy-after-stream", mid: 0x30, high: 0, copy: true },
];

/** Literal cartridge, saved PCs and physical offsets; no production decoder in this oracle. */
export async function verifyPackageSnesPortDomains(invoke, workspace) {
  let workflows = 0;
  for (const item of cases) {
    const original = snesCartridgeFixture("headered");
    const put = (address, bytes) =>
      original.set(bytes, 512 + (address & 0x7fff));
    const ramAddress = item.ramAddress ?? 0x408;
    const channels =
      item.dma || item.hdma
        ? [
            [0x4300, 0],
            [0x4301, 0x80],
            [0x4302, 0],
            [0x4303, 0x82],
            [0x4304, 0x80],
            ...(item.dma
              ? [
                  [0x4305, 2],
                  [0x4306, 0],
                ]
              : [[0x420c, 1]]),
          ].flatMap(([a, v]) => store(a, v))
        : [];
    const prefix = [
      ...(item.copy ? [] : store(0x7e0000 + ramAddress, 0x6b)),
      ...[
        [0x2181, item.low],
        [0x2182, item.mid],
        [0x2183, item.high],
      ]
        .filter(([, value]) => value !== undefined)
        .flatMap(([address, value]) => store(address, value)),
      ...channels,
      ...(item.setup ?? []),
    ];
    put(0x8000, [...prefix, 0x20, 0, 0xa0, 0xdb]);
    put(0xa000, [0xea, 0x22, ramAddress & 255, ramAddress >>> 8, 0x7e, 0x60]);
    const writes = item.wide
      ? [0xc2, 0x20, 0xee, 0x80, 0x21, 0xe2, 0x20]
      : item.rmw
        ? [0xee, 0x80, 0x21, 0xee, 0x80, 0x21]
        : [...store(0x2180, 0x5a), ...store(0x2180, 0x5a)];
    put(0xa200, [...writes, 0x60]);
    put(0x8200, item.hdma ? [0x82, 0x5a, 0x5b, 0] : [0x5a, 0x5b]);
    const body = [
      ...(item.read ?? []),
      ...(item.hdma
        ? []
        : item.dma
          ? store(0x420b, 1)
          : item.nested
            ? [0x20, 0, 0xa2]
            : writes),
      ...(item.copy
        ? [
            ...store(0x2181, 8),
            ...store(0x2182, 4),
            ...store(0x2183, 0),
            ...store(0x2180, 0x6b),
          ]
        : []),
    ];
    const rti = 0x9000 + body.length + 4;
    put(0x9000, [...body, 0x5c, rti & 255, rti >>> 8, 0x80, 0x40]);
    for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
      put(vector, [0, 0x90]);
    const path = join(workspace, `literal-port-domain-${item.name}.smc`);
    await writeFile(path, original);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots: [
        {
          address: 0x808000,
          initial_cpu: { e: item.e ?? false, m: true, x: true, c: false },
          initial_stack_pointer: item.e ? 0x1f0 : 0x1ff0,
          initial_direct_page: 0,
          initial_data_bank: 0,
          initial_interrupt_disable: false,
          initial_decimal_mode: false,
          hdma_events: item.hdma
            ? ["frame-start", "scanline", "scanline"].map((kind) => ({
                before_address: 0x9000,
                kind,
              }))
            : [],
          interrupt_events: [
            { before_address: 0x80a000, kind: item.kind ?? "nmi" },
          ],
        },
      ],
      max_work_items: 128,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted");
    const entry = graph.states.find((s) => s.status === "interrupt-entry");
    assert.ok(entry);
    assert.equal(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index === entry.interrupt_frame &&
          e.target_address === 0x80a000,
      ),
      item.rti !== false,
      `${item.name}: original RTI frame admission`,
    );
    assert.equal(
      graph.states.some(
        (s) => s.status === "decoded" && s.address === 0x7e0000 + ramAddress,
      ),
      item.ram !== false,
      `${item.name}: RAM code admission`,
    );
    assert.equal(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.target_address === 0x80a005 &&
          e.frame_index !== null,
      ),
      item.ram !== false,
      item.name,
    );
    assert.equal(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index === 0,
      ),
      item.outer !== false && item.ram !== false,
      `${item.name}: outer call identity`,
    );
    const portWrites = graph.states.filter((s) =>
      s.io_writes?.some(
        (w) => w.cpu_address === 0x2180 && w.ram_write_index === null,
      ),
    );
    assert.equal(portWrites.length, item.writes ?? 2, item.name);
    for (const [position, state] of portWrites.entries()) {
      assert.equal(state.ram_writes.length, 0);
      assert.equal(state.ram_invalidations.length, 1);
      if (!item.full)
        assert.notDeepEqual(state.ram_invalidations[0], {
          start: 0,
          end: 0x20000,
          write_position: 0,
          reason: state.ram_invalidations[0].reason,
        });
      if (item.full) {
        assert.equal(state.facts_after.wram_address_domain, null);
        assert.equal(state.facts_after.wram_address_high, null);
      } else if (item.mask !== undefined || item.low === undefined)
        assert.deepEqual(
          state.facts_after.wram_address_domain,
          {
            known_mask: item.mask ?? 0x1ff00,
            offset:
              ((item.offset ?? (item.high << 16) | (item.mid << 8)) +
                (item.rmw
                  ? (position + 1) * 2
                  : (item.increment ?? 0) + position + 1)) &
              0x1ffff,
            span: item.span ?? 0,
          },
          item.name,
        );
      else {
        assert.equal(state.facts_after.wram_address_domain, null);
        assert.equal(
          state.facts_after.wram_address_low,
          item.low + position + 1,
        );
        assert.equal(state.facts_after.wram_address_mid, null);
      }
    }
    if (item.wide)
      assert.deepEqual(
        portWrites[0].io_writes.map((w) => w.cpu_address),
        [0x2181, 0x2180],
      );
    if (item.copy) {
      const known = graph.states.find((s) =>
        s.io_writes?.some((w) => w.ram_write_index !== null),
      );
      assert.ok(known);
      assert.equal(graph.ram_writes[known.ram_writes[0]].value, 0x6b);
      assert.equal(known.facts_after.wram_address_domain, null);
    }
    assert.deepEqual(await readFile(path), original);
    assert.equal(
      evidence.normalized_result.cartridge.artifact.sha256,
      createHash("sha256").update(original).digest("hex"),
    );
    assert.equal(
      evidence.subject.digest.sha256,
      evidence.normalized_result.cartridge.artifact.sha256,
    );
  }
  return { ok: true, workflows, original_unchanged: true };
}
