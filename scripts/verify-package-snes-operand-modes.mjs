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
const unknown = [0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xfb];
const emit = [0x8f, 0, 4, 0x7e];
const xHigh = [0xda, 0xe2, 0x20, 0x68, 0x68, ...emit];
const yHigh = [0x5a, 0xe2, 0x20, 0x68, 0x68, ...emit];
const portCopy = [0xe2, 0x20, 0xaf, 0x80, 0x21, 0, ...emit];
const native = [0x18, 0xfb, 0xe2, 0x30];
const cases = [
  {
    name: "index-word-accumulator-byte",
    body: [0xc2, 0x10, 0xae, 0, 7, 0xda, 0x68, 0x68, 0x8f, 0, 4, 0x7e],
    probe: "LDX",
    register: "x_value",
    value: 0x6b00,
    reads: 2,
  },
  {
    name: "direct-y-word",
    direct: 0x700,
    body: [0xc2, 0x10, 0xa4, 0, ...yHigh],
    probe: "LDY",
    register: "y_value",
    value: 0x6b00,
    reads: 2,
  },
  {
    name: "direct-indexed-x-word",
    direct: 0x700,
    body: [0xa0, 0, 0xc2, 0x10, 0xb6, 0, ...xHigh],
    probe: "LDX",
    register: "x_value",
    value: 0x6b00,
    reads: 2,
  },
  {
    name: "absolute-indexed-y-word",
    body: [0xa2, 0, 0xc2, 0x10, 0xbc, 0, 7, ...yHigh],
    probe: "LDY",
    register: "y_value",
    value: 0x6b00,
    reads: 2,
  },
  {
    name: "byte-x-word-m-port",
    port: 0,
    body: [0xc2, 0x20, 0xae, 0x7f, 0x21, ...portCopy],
    probe: "LDX",
    reads: 1,
  },
  {
    name: "byte-y-word-m-port",
    port: 0,
    body: [0xc2, 0x20, 0xac, 0x7f, 0x21, ...portCopy],
    probe: "LDY",
    reads: 1,
  },
  {
    name: "byte-x-unknown-m-port",
    port: 0,
    body: [
      0xaf,
      0x40,
      0x21,
      0,
      0x48,
      0x28,
      0xe2,
      0x10,
      0xae,
      0x7f,
      0x21,
      ...portCopy,
    ],
    probe: "LDX",
    reads: 1,
  },
  {
    name: "word-x-unknown-m",
    body: [0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xc2, 0x10, 0xae, 0, 7, ...xHigh],
    probe: "LDX",
    register: "x_value",
    value: 0x6b00,
    reads: 2,
  },
  {
    name: "word-x-real-high-port",
    port: 1,
    body: [0xc2, 0x10, 0xae, 0x7f, 0x21, ...xHigh],
    probe: "LDX",
    reads: 2,
    high: true,
  },
  {
    name: "byte-cpx-word-m-port",
    port: 0,
    body: [0xc2, 0x20, 0xec, 0x7f, 0x21, ...portCopy],
    probe: "CPX",
    reads: 1,
  },
  {
    name: "byte-cpy-word-m-port",
    port: 0,
    body: [0xc2, 0x20, 0xcc, 0x7f, 0x21, ...portCopy],
    probe: "CPY",
    reads: 1,
  },
  {
    name: "optional-native-high",
    direct: 0xff00,
    seed: true,
    body: [...unknown, 0x85, 255, 0x18, 0xfb, 0xe2, 0x30],
    probe: "STA",
    optional: true,
  },
  {
    name: "irq-optional-native-high",
    kind: "irq",
    direct: 0xff00,
    seed: true,
    body: [...unknown, 0x85, 255, ...native],
    probe: "STA",
    optional: true,
  },
  {
    name: "optional-zero-high",
    direct: 0xff00,
    seed: true,
    body: [...unknown, 0x64, 255, ...native],
    probe: "STZ",
    optional: true,
  },
  {
    name: "optional-x-high",
    direct: 0xff00,
    seed: true,
    body: [...unknown, 0x86, 255, ...native],
    probe: "STX",
    optional: true,
  },
  {
    name: "optional-y-high",
    direct: 0xff00,
    seed: true,
    body: [...unknown, 0x84, 255, ...native],
    probe: "STY",
    optional: true,
  },
  {
    name: "optional-rmw-high",
    direct: 0xff00,
    seed: true,
    body: [...unknown, 0xe6, 255, ...native],
    probe: "INC",
    optional: true,
    reads: 1,
  },
  {
    name: "emulation-byte-no-high",
    e: true,
    direct: 0xff00,
    seed: true,
    body: [0xa9, 0x6b, 0x85, 255],
    probe: "STA",
    mode: "direct",
    highWrite: [],
  },
  {
    name: "native-word-high",
    direct: 0xff00,
    seed: true,
    body: [0xc2, 0x20, 0xa9, 0x6b, 0x42, 0x85, 255, 0xe2, 0x30],
    probe: "STA",
    mode: "direct",
    highWrite: [[0, true, 1, 0x42]],
  },
  {
    name: "pei-fixed-word",
    direct: 0x700,
    body: [0xd4, 0, 0x68, 0x68, ...emit],
    probe: "PEI",
    reads: 0,
    pointer: [0x700, 0x701],
    pointerValue: 0x6b00,
  },
  {
    name: "emulation-pei-native-wrap",
    e: true,
    direct: 0xff00,
    zero: 0x6b,
    body: [0xd4, 255, 0x68, 0x68, ...emit],
    probe: "PEI",
    reads: 0,
    pointer: [0xffff, 0],
    pointerValue: 0x6b90,
  },
  {
    name: "emulation-short-pointer-wrap",
    e: true,
    direct: 0xff00,
    pieces: [
      [0xffff, [0]],
      [0xff00, [0x81]],
      [0x8100, [0x6b]],
    ],
    body: [0xb2, 255, ...emit],
    probe: "LDA",
    mode: "direct-indirect",
    reads: 1,
    pointer: [0xffff, 0xff00],
    pointerValue: 0x8100,
  },
  {
    name: "unknown-pointer-qualified-mode",
    modeSplit: true,
    direct: 0xff00,
    seed: true,
    pieces: [
      [0xffff, [0]],
      [0xff00, [0x81]],
      [0x8100, [0x6b]],
    ],
    body: [...unknown, 0xb2, 255, ...native, ...emit],
    probe: "LDA",
    mode: "direct-indirect",
    reads: 1,
    pointer: [0xffff, 0xff00],
    pointerValue: 0x8100,
  },
  {
    name: "word-indirect-data",
    direct: 0x700,
    seeds: [
      [0x7e0700, 0x20],
      [0x7e0701, 8],
      [0x7e0820, 0],
      [0x7e0821, 0x6b],
    ],
    body: [0xc2, 0x20, 0xb2, 0, 0xeb, 0xe2, 0x20, ...emit],
    probe: "LDA",
    mode: "direct-indirect",
    reads: 2,
    pointer: [0x700, 0x701],
    pointerValue: 0x820,
    register: "a_high",
    value: 0x6b,
  },
  {
    name: "genuine-unlocated-high",
    direct: 0,
    seed: true,
    body: [
      0xc2, 0x30, 0xaf, 0x40, 0x21, 0, 0x29, 1, 0, 0xaa, 0xfe, 0xfe, 0x1f, 0xe2,
      0x30,
    ],
    probe: "INC",
    mode: "absolute-x",
    rti: false,
    ram: false,
    envelope: true,
  },
];

/** Literal M/X ownership and high-byte mode constraints; no production address or instruction interpreter. */
export async function verifyPackageSnesOperandModes(invoke, workspace) {
  let workflows = 0;
  for (const item of cases) {
    const original = snesCartridgeFixture("headered");
    const put = (address, bytes) =>
      original.set(bytes, 512 + (address & 0x7fff));
    const prefix = [
      ...store(0x7e0700, 0),
      ...store(0x7e0701, 0x6b),
      ...store(0x7e0000, item.zero ?? 0x5a),
      ...(item.seed ? store(0x7e0400, 0x6b) : []),
      ...(item.port === undefined
        ? []
        : [
            ...store(0x7e0600, 0x6b),
            ...store(0x2181, 0),
            ...store(0x2182, 6),
            ...store(0x2183, 0),
          ]),
      ...(item.seeds ?? []).flatMap(([a, v]) => store(a, v)),
    ];
    put(0x8000, [...prefix, 0x20, 0, 0xa0, 0xdb]);
    put(0xa000, [0xea, 0x22, 0, 4, 0x7e, 0x60]);
    const rti = 0x9000 + item.body.length + 4;
    put(0x9000, [...item.body, 0x5c, rti & 255, rti >>> 8, 0x80, 0x40]);
    for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
      put(vector, [0, 0x90]);
    for (const [address, bytes] of item.pieces ?? []) put(address, bytes);
    const path = join(workspace, `literal-operand-mode-${item.name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: item.e ?? false, m: true, x: true, c: false },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: item.direct ?? 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: [],
        interrupt_events: [
          { before_address: 0x80a000, kind: item.kind ?? "nmi" },
        ],
      },
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 256,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted");
    const probe = graph.states.find(
      (s) =>
        s.status === "decoded" &&
        s.address < 0xa000 &&
        s.address >= 0x9000 &&
        s.instruction.mnemonic === item.probe &&
        (!item.optional || s.instruction.addressing_mode === "direct") &&
        (!item.mode || s.instruction.addressing_mode === item.mode) &&
        (!item.modeSplit || s.context.e === true),
    );
    assert.ok(probe, item.name);
    if (item.modeSplit) {
      const loads = graph.states.filter(
        (s) => s.status === "decoded" && s.address === probe.address,
      );
      assert.deepEqual(loads.map((s) => [s.context.e, s.context.m]).sort(), [
        [false, false],
        [false, true],
        [true, true],
      ]);
      const check = graph.states.find(
        (s) =>
          s.status === "mode-condition" &&
          s.address === probe.address &&
          s.cause === "direct-page",
      );
      assert.equal(check, undefined);
      const exchange = graph.states.find(
        (s) => s.status === "mode-condition" && s.cause === "xce",
      );
      assert.ok(exchange);
      assert.equal(exchange.flag, "c");
      assert.deepEqual(
        exchange.source_bytes.map((b) => b.value),
        [0xfb],
      );
      assert.deepEqual(exchange.facts_after, exchange.facts);
      for (const s of loads) {
        assert.deepEqual(
          s.data_pointer.source_bytes.map((b) => b.cpu_address),
          [0xffff, s.context.e ? 0xff00 : 0],
        );
        assert.equal(s.data_pointer.value, s.context.e ? 0x8100 : 0x5a00);
        assert.equal(s.data_reads.length, s.context.m ? 1 : 2);
        assert.deepEqual(
          s.data_reads.map((b) => b.value),
          s.context.e ? [0x6b] : s.context.m ? [null] : [null, null],
        );
      }
    }
    if (item.register) {
      assert.equal(
        probe.facts_after[item.register],
        item.value,
        `${item.name}: index load used the wrong operand width`,
      );
    }
    if (item.reads !== undefined)
      assert.equal(probe.data_reads.length, item.reads, item.name);
    if (item.port !== undefined) {
      assert.deepEqual(
        [
          probe.facts_after.wram_address_low,
          probe.facts_after.wram_address_mid,
          probe.facts_after.wram_address_high,
        ],
        [item.port, 6, 0],
        item.name,
      );
      if (item.high)
        assert.deepEqual(
          [
            probe.facts_after.register_byte_facts.x_high.known_mask,
            probe.facts_after.register_byte_facts.x_high.value,
          ],
          [255, 0x6b],
        );
    }
    if (item.pointer) {
      assert.deepEqual(
        probe.data_pointer.source_bytes.map((b) => b.cpu_address),
        item.pointer,
        item.name,
      );
      assert.equal(probe.data_pointer.value, item.pointerValue, item.name);
    }
    if (item.highWrite) {
      assert.deepEqual(
        probe.ram_writes.map((w) => {
          const b = graph.ram_writes[w];
          return [b.ram_offset, b.definite, b.byte_index, b.value];
        }),
        item.highWrite,
      );
      assert.deepEqual(probe.ram_invalidations, []);
    }
    if (item.envelope) {
      assert.deepEqual(probe.ram_writes, []);
      assert.deepEqual(probe.other_writes, []);
      assert.deepEqual(
        probe.ram_invalidations.map(({ reason, ...r }) => r),
        [
          { start: 0, end: 0x20000, write_position: 0 },
          { start: 0x1ffe, end: 0x2000, write_position: 0 },
        ],
      );
    }
    if (item.optional) {
      assert.notEqual(probe.context.e, null);
      const flag = ["STX", "STY"].includes(item.probe) ? "x" : "m";
      const byte = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address === probe.address &&
          s.context[flag] === true,
      );
      const word = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address === probe.address &&
          s.context[flag] === false,
      );
      assert.ok(byte, item.name);
      assert.ok(word, item.name);
      assert.deepEqual(byte.ram_writes, []);
      assert.deepEqual(byte.ram_invalidations, []);
      assert.equal(word.context.e, false);
      assert.equal(word.context[flag], false);
      assert.equal(probe.instruction.context_after.e, probe.context.e);
      assert.deepEqual(
        graph.states
          .filter((s) => s.status === "decoded" && s.address === probe.address)
          .map((s) => [s.context.e, s.context[flag]])
          .sort(),
        [
          [false, false],
          [false, true],
          [true, true],
        ],
      );
      assert.deepEqual(probe.ram_invalidations, []);
      assert.equal(word.ram_writes.length, 1);
      const high = graph.ram_writes[word.ram_writes[0]];
      assert.equal(high.ram_offset, 0);
      assert.equal(high.definite, true);
      assert.equal(high.byte_index, 1);
      assert.equal(
        high.value,
        ["STZ", "STX", "STY"].includes(item.probe)
          ? 0
          : item.probe === "INC"
            ? 0x5a
            : null,
      );
      if (item.probe === "INC") assert.equal(word.data_reads.length, 2);
      assert.equal(probe.other_writes[0].cpu_address, 0xffff);
      assert.equal(probe.other_writes[0].admission, "rom-ignored");
    }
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
      item.name,
    );
    assert.equal(
      graph.states.some(
        (s) => s.status === "decoded" && s.address === 0x7e0400,
      ),
      item.ram !== false,
      `${item.name}: RAM code admission`,
    );
    assert.equal(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index === 0,
      ),
      item.ram !== false,
      item.name,
    );
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.deepEqual(await readFile(path), original);
  }
  return { ok: true, workflows, original_unchanged: true };
}
