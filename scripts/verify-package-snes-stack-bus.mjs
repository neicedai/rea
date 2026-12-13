import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const cases = [
  {
    name: "rom-partial-nmi",
    kind: "nmi",
    sp: 0x9003,
    admission: "rom-ignored",
    partial: true,
  },
  { name: "rom-nmi", kind: "nmi", sp: 0x9003, admission: "rom-ignored" },
  { name: "rom-irq", kind: "irq", sp: 0x9003, admission: "rom-ignored" },
  { name: "rom-brk", kind: "brk", sp: 0x9003, admission: "rom-ignored" },
  { name: "rom-cop", kind: "cop", sp: 0x9003, admission: "rom-ignored" },
  { name: "cpu-nmi", kind: "nmi", sp: 0x4203, admission: "cpu-register" },
  { name: "ppu-nmi", kind: "nmi", sp: 0x2103, admission: "ppu-register" },
  { name: "apu-nmi", kind: "nmi", sp: 0x2143, admission: "apu-register" },
  { name: "dma-config-nmi", kind: "nmi", sp: 0x4303, config: true },
  { name: "wrap-nmi", kind: "nmi", sp: 1, ram: [1, 0] },
  {
    name: "ram-tail-nmi",
    kind: "nmi",
    sp: 0x2001,
    ram: [0x1fff, 0x1ffe],
    target: 0x7e1ffe,
  },
  { name: "port-nmi", kind: "nmi", sp: 0x2183, port: true, target: 0x7e8008 },
  { name: "unknown-sp-nmi", kind: "nmi", unknown: true },
  { name: "pha-rom", action: [0x48], sp: 0x9003, admission: "rom-ignored" },
  { name: "php-cpu", action: [0x08], sp: 0x4203, admission: "cpu-register" },
  {
    name: "pea-wrap",
    action: [0xf4, 0x6b, 0x6b],
    sp: 0,
    ram: [0],
    target: 0x7e0000,
  },
  {
    name: "jsl-rom",
    action: [0x22, 0, 0xa0, 0x80],
    sp: 0x9003,
    call: true,
    admission: "rom-ignored",
  },
  {
    name: "jsr-rom",
    action: [0x20, 0, 0xa0],
    sp: 0x9003,
    call: true,
    admission: "rom-ignored",
  },
  {
    name: "indexed-jsr-rom",
    setup: [0xa2, 0, 0],
    action: [0xfc, 0, 0xa1],
    sp: 0x9003,
    call: true,
    admission: "rom-ignored",
  },
  {
    name: "mdma-zero-pha",
    setup: [0xa9, 0],
    action: [0x48],
    sp: 0x420b,
    zero: true,
  },
  {
    name: "mdma-zero-jsl",
    address: 0x008000,
    action: [0x22, 0, 0xa0, 0x80],
    sp: 0x420b,
    zero: true,
    call: true,
  },
  { name: "mdma-masked-irq", kind: "irq", sp: 0x420b, i: true, masked: true },
  {
    name: "constructed-rti-rom",
    kind: "nmi",
    sp: 0x9003,
    admission: "rom-ignored",
    constructed: true,
  },
  {
    name: "mdma-zero-nmi",
    address: 0x008000,
    kind: "nmi",
    sp: 0x420b,
    zero: true,
  },
  {
    name: "ram-jsl-rom-stack",
    sp: 0x9003,
    action: [0x22, 0, 0xa0, 0x80],
    call: true,
    admission: "rom-ignored",
    target: 0x7e0500,
    ramCaller: true,
  },
];
const resume = (target) => [
  0xc2,
  0x20,
  0xa9,
  0xf0,
  0x1f,
  0x1b,
  0xe2,
  0x20,
  0x22,
  target & 255,
  (target >>> 8) & 255,
  target >>> 16,
  0xdb,
];
const seed = [0xa9, 0x6b, 0x8f, 0, 4, 0x7e, 0xc9, 0x6b];

/** Physical push bus effects and independent saved-frame admission, from literal programs only. */
export async function verifyPackageSnesStackBus(invoke, workspace) {
  let workflows = 0;
  for (const item of cases) {
    const original = snesCartridgeFixture("headered");
    const put = (address, bytes) =>
      original.set(bytes, 512 + (address & 0x7fff));
    const address = item.address ?? 0x808000;
    const target = item.target ?? 0x7e0400;
    const setup = item.setup ?? [];
    const action =
      item.kind === "brk"
        ? [0, 0x55]
        : item.kind === "cop"
          ? [2, 0x66]
          : (item.action ?? [0xea]);
    const at = item.ramCaller ? 0x7e0400 : address + seed.length + setup.length;
    if (item.ramCaller) {
      const copied = [0x22, 0, 0xa0, 0x80, 0xdb];
      const program = copied.flatMap((value, index) => [
        0xa9,
        value,
        0x8f,
        index,
        4,
        0x7e,
      ]);
      put(address, [
        ...program,
        0xa9,
        0x6b,
        0x8f,
        0,
        5,
        0x7e,
        0x5c,
        0,
        4,
        0x7e,
      ]);
    } else put(address, [...seed, ...setup, ...action, ...resume(target)]);
    const handler = item.constructed ? 0x9500 : 0x9000;
    put(handler, item.constructed ? [0x40] : resume(target));
    if (item.constructed) put(0x9000, [0x30, 8, 0x80, 0x80]);
    put(0xa000, resume(target));
    put(0xa100, [0, 0xa0]);
    for (const vector of [0xffea, 0xffee, 0xffe6, 0xffe4])
      put(vector, [handler & 255, handler >>> 8]);
    const root = {
      address,
      initial_cpu: { e: false, m: true, x: false, c: true },
      ...(item.unknown ? {} : { initial_stack_pointer: item.sp }),
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_decimal_mode: true,
      initial_interrupt_disable: item.partial
        ? null
        : item.i === undefined
          ? false
          : item.i,
      initial_condition_flags: {
        negative: false,
        zero: true,
        overflow: item.partial ? null : true,
      },
      hdma_events: [],
      interrupt_events:
        item.kind === "nmi" || item.kind === "irq"
          ? [{ before_address: at, kind: item.kind }]
          : [],
    };
    const path = join(workspace, `literal-stack-bus-${item.name}.smc`);
    await writeFile(path, original);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots: [root],
      max_work_items: 96,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted");
    assert.deepEqual(evidence.parameters.roots, [root]);
    assert.equal(evidence.parameters.max_work_items, 96);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const ram = graph.states.filter(
      (s) => s.status === "decoded" && s.address === target,
    );
    if (item.unknown) {
      assert.deepEqual(ram, []);
      assert.equal(
        graph.ram_writes.some((w) => w.source.kind === "unowned-stack"),
        false,
      );
      continue;
    }
    assert.ok(
      ram.some((s) => s.instruction.mnemonic === "RTL"),
      item.name,
    );
    const returnAddress = item.call
      ? 0x80a00c
      : item.kind && !item.masked && !item.constructed
        ? handler + 12
        : at + action.length + 12;
    assert.ok(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.target_address === returnAddress &&
          e.frame_index !== null,
      ),
      item.name,
    );
    const hardware = graph.states.filter((s) => s.status === "interrupt-entry");
    if (item.masked) {
      assert.deepEqual(hardware.map((s) => s.interrupt_outcome).sort(), [
        "masked",
      ]);
      continue;
    }
    const state =
      item.kind === "nmi" || item.kind === "irq"
        ? hardware[0]
        : graph.states.find((s) => s.status === "decoded" && s.address === at);
    assert.ok(state, item.name);
    assert.equal(state.facts_after.frame_index, null);
    assert.equal(state.facts_after.stack_height, 0);
    assert.equal(
      graph.stack_bytes.some((b) => b.origin_state === state.index),
      false,
    );
    if (item.kind) {
      assert.equal(
        state.status === "interrupt-entry"
          ? state.interrupt_frame
          : state.software_interrupt.interrupt_frame,
        null,
      );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.from_state === state.index &&
            e.kind === "interrupt-continuation" &&
            e.admission === "unresolved" &&
            e.frame_index === null,
        ),
      );
    }
    if (item.admission) {
      assert.equal(
        state.other_writes.length,
        item.kind ? 4 : item.call ? (action[0] === 0x22 ? 3 : 2) : 1,
      );
      assert.ok(
        state.other_writes.every(
          (w) =>
            w.admission === item.admission && w.source.kind === "unowned-stack",
        ),
      );
      assert.equal(state.facts_after.ram_version, state.facts.ram_version);
      if (item.partial) assert.equal(state.other_writes.at(-1).value, null);
    }
    if (item.config) {
      const writes = state.dma_register_writes.map(
        (index) => graph.dma_register_writes[index],
      );
      assert.deepEqual(
        writes.map((w) => [w.register_offset, w.value]),
        [
          [3, 0x80],
          [2, 0x80],
          [1, 8],
          [0, 0x6b],
        ],
      );
      assert.ok(
        writes.every(
          (w) =>
            w.source.kind === "cpu" &&
            w.source.write.source.kind === "unowned-stack",
        ),
      );
      assert.equal(state.facts_after.ram_version, state.facts.ram_version);
    }
    if (item.ram) {
      const writes = state.ram_writes.map((index) => graph.ram_writes[index]);
      assert.deepEqual(
        writes.map((w) => w.ram_offset),
        item.ram,
      );
      assert.ok(writes.every((w) => w.source.kind === "unowned-stack"));
      assert.equal(writes.at(-1).value, item.target ? 0x6b : 0x80);
    }
    if (item.port) {
      assert.deepEqual(
        state.io_writes.map((w) => [w.cpu_address, w.value, w.byte_index]),
        [
          [0x2183, 0x80, 0],
          [0x2182, 0x80, 1],
          [0x2181, 8, 2],
          [0x2180, 0x6b, 3],
        ],
      );
      assert.ok(
        state.io_writes.every((w) => w.source.kind === "unowned-stack"),
      );
      assert.equal(graph.ram_writes[state.ram_writes[0]].ram_offset, 0x8008);
      assert.equal(state.facts_after.wram_address_low, 9);
    }
    if (item.zero) {
      assert.equal(graph.dma_triggers.length, 1);
      assert.equal(graph.dma_triggers[0].write.value, 0);
      assert.equal(graph.dma_triggers[0].write.source.kind, "unowned-stack");
      assert.equal(graph.coverage.dma_states, 0);
    }
    if (item.constructed) {
      const edge = graph.edges.find(
        (e) => e.kind === "return" && e.target_address === at,
      );
      assert.ok(edge);
      assert.equal(edge.frame_index, null);
      assert.deepEqual(edge.stack_reads, []);
      const rti = graph.states[edge.from_state];
      assert.deepEqual(
        rti.data_reads.map((b) => [b.cpu_address, b.value]),
        [
          [0x9000, 0x30],
          [0x9001, 8],
          [0x9002, 0x80],
          [0x9003, 0x80],
        ],
      );
    }
  }
  return { ok: true, workflows, original_unchanged: true };
}
