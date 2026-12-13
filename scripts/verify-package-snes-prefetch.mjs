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
const copy = (address, bytes) =>
  bytes.flatMap((value, offset) => store(address + offset, value));
const cases = [
  { name: "sta-absolute" },
  { name: "sta-long", long: true },
  { name: "sta-word-final", word: true },
  { name: "zero-enable", zero: true },
  { name: "unknown-enable-rtl", unknown: true, rtl: true },
  { name: "missing-config-nop", missing: true, nop: true },
  { name: "unknown-opcode", unknownOpcode: true },
  { name: "unknown-operands", unknownOperands: true },
  { name: "unknown-m-immediate", width: true },
  { name: "unknown-m-memory", memoryWidth: true },
  { name: "unknown-m-accumulator", accumulatorWidth: true },
  { name: "unknown-m-transfer", registerWidth: true },
  { name: "unknown-x-index", indexWidth: true },
  { name: "unknown-e-direct-page", directPage: true },
  { name: "unknown-d-arithmetic", decimalMode: true },
  { name: "unknown-c-arithmetic", carryInput: true },
  { name: "unknown-c-exchange", exchange: true },
  { name: "unknown-e-stack-pointer", stackMode: true },
  { name: "unknown-e-stack-push", stackPush: true },
  { name: "unknown-e-status-mask", statusMask: true },
  { name: "irq-conditional", irq: true },
  { name: "nmi-dummy-reuse", nmi: true },
  { name: "cached-rtl", rtl: true },
  { name: "redirected-rtl", rtl: true, redirect: true },
  { name: "cached-rti", rti: true },
  { name: "cached-brk", software: "brk" },
  { name: "cached-cop", software: "cop" },
  { name: "unknown-e-rti", mode: true },
  { name: "hdma-operands", hdma: true },
  { name: "mvn-idle", block: 0x54 },
  { name: "mvp-idle", block: 0x44 },
  { name: "port-dummy-once", port: true },
];

const opcodeFor = (item) => (item.registerWidth ? 0x8a : 0x1a);
const fixture = (item) => {
  const original = snesCartridgeFixture("headered");
  const put = (address, bytes) => original.set(bytes, 512 + (address & 0x7fff));
  let head = item.long
    ? [0xa9, 1, 0x8f, 0x0b, 0x42, 0]
    : item.word
      ? [0xc2, 0x20, 0xa9, 0, 1, 0x8d, 0x0a, 0x42]
      : item.unknown
        ? [0xaf, 0, 9, 0x7e, 0x8d, 0x0b, 0x42]
        : [0xa9, item.zero ? 0 : 1, 0x8d, 0x0b, 0x42];
  if (
    item.width ||
    item.memoryWidth ||
    item.accumulatorWidth ||
    item.registerWidth
  )
    head = [0x28, 0xe2, 0x10, 0xa2, 1, 0x8e, 0x0b, 0x42];
  if (item.indexWidth) head = [0x28, 0xe2, 0x20, 0xa9, 1, 0x8d, 0x0b, 0x42];
  if (item.directPage) head = [0xa2, 1, 0xa9, 1, 0x8d, 0x0b, 0x42];
  if (item.decimalMode) head = [0xa9, 9, 0xa2, 1, 0x8e, 0x0b, 0x42];
  if (item.stackPush) head = [0xa9, 0x6b, 0xa2, 1, 0x8e, 0x0b, 0x42];
  if (item.statusMask) head = [0xa2, 0x6b, 0xa9, 1, 0x8d, 0x0b, 0x42];
  if (item.stackMode) head = [0xa2, 0xed, 0xa9, 1, 0x8d, 0x0b, 0x42];
  if (item.carryInput) head = [0xa9, 0x6a, 0xa2, 1, 0x8e, 0x0b, 0x42];
  if (item.block)
    head = [
      0xc2,
      0x30,
      0xa9,
      0,
      0,
      0xa2,
      4,
      0x92,
      0xa0,
      0x0b,
      0x42,
      item.block,
      0,
      0x80,
    ];
  const opcode = item.statusMask
    ? 0xc2
    : item.stackPush
      ? 0x48
      : item.stackMode
        ? 0x9a
        : item.exchange
          ? 0xfb
          : item.rtl
            ? 0x6b
            : item.rti || item.mode
              ? 0x40
              : item.software === "brk"
                ? 0
                : item.software === "cop"
                  ? 2
                  : item.nop
                    ? 0xea
                    : item.width
                      ? 0xa9
                      : item.memoryWidth
                        ? 0x8f
                        : item.accumulatorWidth
                          ? 0x1a
                          : item.registerWidth
                            ? 0x8a
                            : item.indexWidth
                              ? 0xbd
                              : item.directPage
                                ? 0xb5
                                : item.decimalMode || item.carryInput
                                  ? 0x69
                                  : 0x22;
  const tail = item.statusMask
    ? [0xc2, 0x10, 0xda, 0x68, 0x6b]
    : item.stackPush
      ? [0x48, 0x68, 0x6b]
      : item.stackMode
        ? [0x9a, 0x6b]
        : item.exchange
          ? [0xfb, 0xfb, 0x6b]
          : item.unknownOpcode
            ? []
            : item.rtl ||
                item.rti ||
                item.mode ||
                item.nop ||
                item.accumulatorWidth ||
                item.registerWidth
              ? [opcode, 0xdb]
              : item.software
                ? [opcode, 0x55, 0xdb]
                : item.width
                  ? [0xa9, 0, 0, 0xdb, 0xdb]
                  : item.indexWidth
                    ? [opcode, 0x10, 6, 0xdb]
                    : item.directPage
                      ? [opcode, 0xff, 0xdb]
                      : item.decimalMode || item.carryInput
                        ? [opcode, item.carryInput ? 1 : 0, 0xdb]
                        : [opcode, 0, 6, 0x7e, 0xdb];
  const at = (item.rti ? 0 : 0x7e0000) | (0x500 + head.length);
  const payload = item.statusMask
    ? [0xdb, 0x30]
    : item.exchange || item.stackMode || item.stackPush
      ? [0xdb]
      : item.unknownOpcode
        ? [0x22, 0, 7, 0x7e]
        : item.software
          ? [0xdb, 0x66]
          : item.width
            ? [0xdb, 0x34, 0x12, 0xdb]
            : item.memoryWidth
              ? [0xdb, 0x10, 6, 0x7e]
              : item.indexWidth
                ? [0xdb, 0x10, 6]
                : item.directPage
                  ? [0xdb, 0xff]
                  : item.decimalMode || item.carryInput
                    ? [0xdb, item.carryInput ? 0 : 1]
                    : item.redirect
                      ? [0xff, 6, 0x7e]
                      : item.rtl ||
                          item.rti ||
                          item.mode ||
                          item.nop ||
                          item.port ||
                          item.accumulatorWidth ||
                          item.registerWidth
                        ? [0xdb]
                        : [0xdb, 0, item.hdma ? 6 : 7, 0x7e];
  const destination = item.redirect ? 0x1fee : item.port ? 0x500 : at & 0xffff;
  const setup = [
    [0x420c, item.hdma ? 6 : 0],
    [0x2181, destination & 255],
    [0x2182, destination >>> 8],
    [0x2183, 0],
    [0x4300, item.unknownOperands ? 0x80 : 0],
    [0x4301, item.unknownOperands ? 0x10 : 0x80],
    [0x4302, item.unknownOperands ? destination & 255 : 0],
    [0x4303, item.unknownOperands ? destination >>> 8 : 0x92],
    [0x4304, item.unknownOperands ? 0x7e : 0x80],
    [0x4305, payload.length],
    [0x4306, 0],
  ];
  let prefix = setup
    .filter(([address]) => !item.missing || address !== 0x4305)
    .flatMap(([address, value]) => store(address, value));
  prefix.push(...copy(0x7e0500, [...head, ...tail]));
  prefix.push(
    ...copy(0x7e0600, [item.zero ? 0x6b : 0xdb]),
    ...copy(0x7e0700, [item.redirect ? 0xdb : 0x6b]),
  );
  if (item.directPage)
    prefix.push(...copy(0x7e1200, [0xdb]), ...copy(0x7e1300, [0x6b]));
  if (item.nmi) prefix.push(...copy(0x7e0800, [0x6b]));
  if (item.mode)
    prefix.push(
      ...copy(0x7e01f1, [0x30, 0xfa, 0x80, 0x7e]),
      ...copy(0x7e80fa, [0xdb]),
    );
  if (item.hdma) {
    for (const [channel, target, source] of [
      [1, 0x81, 0x9300],
      [2, 0x80, 0x9310],
    ])
      prefix.push(
        ...[
          [0, 0],
          [1, target],
          [2, source & 255],
          [3, source >>> 8],
          [4, 0x80],
        ].flatMap(([offset, value]) =>
          store(0x4300 + channel * 16 + offset, value),
        ),
      );
    put(0x9300, [1, 7, 0]);
    put(0x9310, [1, 7, 0]);
  }
  let boundary = 0x808000 + prefix.length;
  let rootEvents =
    item.irq || item.nmi
      ? [{ before_address: at, kind: item.irq ? "irq" : "nmi" }]
      : [];
  if (item.rti) {
    put(0x808000, [...prefix, 0xea, 0xdb]);
    rootEvents = [{ before_address: boundary, kind: "nmi" }];
  } else if (item.port) {
    prefix = setup.flatMap(([address, value]) => store(address, value));
    prefix.push(...copy(0x7e0500, [0x6b]));
    put(0x808000, [...prefix, 0x5c, 0xfe, 0x80, 0x80]);
    put(0x8080fe, [0x22, 0x80, 0x21, 0]);
    rootEvents = [{ before_address: 0x2180, kind: "nmi" }];
    put(0x809200, [0x6b]);
  } else
    put(0x808000, [
      ...prefix,
      item.rtl ||
      item.exchange ||
      item.stackMode ||
      item.stackPush ||
      item.statusMask
        ? 0x22
        : 0x5c,
      0,
      5,
      0x7e,
      0xdb,
    ]);
  if (!item.port) put(0x809200, payload);
  put(0x809204, [1]);
  for (const vector of [0xffea, 0xffee, 0xffe6, 0xffe4])
    put(vector, item.rti && vector === 0xffea ? [0, 5] : [0, 0x90]);
  put(
    0x9000,
    item.nmi
      ? [0x22, 0, 8, 0x7e, 0x40]
      : item.port
        ? [
            0xc2, 0x20, 0xa9, 0xf0, 0x1f, 0x1b, 0xe2, 0x20, 0x22, 1, 5, 0x7e,
            0xdb,
          ]
        : [0x40],
  );
  const root = {
    address: 0x808000,
    initial_cpu: {
      e:
        item.mode ||
        item.directPage ||
        item.stackMode ||
        item.stackPush ||
        item.statusMask
          ? null
          : false,
      m: true,
      x: item.indexWidth ? false : true,
      c: item.carryInput || item.exchange ? null : false,
    },
    initial_stack_pointer: item.stackPush
      ? 0x103
      : item.port
        ? 0x420d
        : item.mode || item.directPage || item.stackMode || item.statusMask
          ? 0x1f0
          : 0x1ff0,
    initial_direct_page: item.directPage ? 0x1200 : 0,
    initial_data_bank: 0,
    initial_interrupt_disable: item.irq ? null : !!item.software,
    initial_decimal_mode: item.decimalMode ? null : false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    interrupt_events: rootEvents,
    hdma_events: item.hdma
      ? [
          { before_address: at, kind: "frame-start" },
          { before_address: at, kind: "scanline" },
        ]
      : [],
  };
  return { original, root, at, payload, boundary, destination };
};

/** Literal bus-order programs; no production decoder, DMA planner or evidence validator imports. */
export async function verifyPackageSnesPrefetch(invoke, workspace) {
  let workflows = 0,
    base;
  for (const item of cases) {
    const sample = fixture(item),
      { original, root, at, payload, boundary, destination } = sample;
    const path = join(workspace, `literal-prefetch-${item.name}.smc`);
    await writeFile(path, original);
    const input = { path, roots: [root], max_work_items: 512 };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted", item.name);
    assert.deepEqual(evidence.parameters.roots, [root]);
    assert.equal(evidence.parameters.max_work_items, 512);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const decodedAt = (address) =>
      graph.states.filter(
        (s) => s.status === "decoded" && s.address === address,
      );
    if (item.zero || item.block) {
      assert.equal(graph.prefetches.length, 0);
      assert.equal(graph.coverage.prefetch_states, 0);
      if (item.zero) {
        assert.equal(graph.coverage.dma_states, 0);
        assert.equal(decodedAt(at)[0].instruction.mnemonic, "JSL");
      } else {
        assert.equal(graph.coverage.dma_states, 4);
        assert.equal(decodedAt(at)[0].instruction.mnemonic, "STP");
        assert.equal(decodedAt(0x7e0700).length, 0);
      }
      continue;
    }
    assert.equal(graph.prefetches.length, 1, item.name);
    const held = graph.prefetches[0],
      read = graph.states[held.origin_state];
    assert.equal(read.status, item.port ? "stack-step" : "dma-prefetch");
    assert.deepEqual(read.data_reads, [held.byte]);
    assert.equal(read.facts_after.prefetch_index, 0);
    assert.equal(read.facts_after.dma_pending_trigger, null);
    assert.notEqual(read.facts_after.dma_cursor, null);
    assert.equal(graph.coverage.prefetch_states, item.port ? 0 : 1);
    const firstTransfer = graph.states.find(
      (s) => s.status === "dma-transfer" || s.status === "dma-unresolved",
    );
    assert.ok(held.origin_state < firstTransfer.index);
    if (item.port) {
      assert.equal(held.byte.source, "wram-port");
      assert.equal(held.byte.ram_offset, 0x500);
      const entry = graph.states.find(
        (s) =>
          s.status === "interrupt-entry" && s.interrupt_outcome === "entered",
      );
      assert.equal(entry.address, 0x2180);
      assert.equal(entry.facts.prefetch_index, 0);
      assert.equal(entry.facts_after.prefetch_index, null);
      assert.equal(entry.data_reads.length, 2);
      assert.equal(entry.facts.wram_address_low, 2);
      assert.equal(entry.facts_after.wram_address_low, 2);
      assert.equal(decodedAt(0x7e0501)[0].instruction.mnemonic, "RTL");
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.target_address === 0x900c &&
            e.frame_index !== null,
        ),
      );
      continue;
    }
    assert.equal(held.byte.cpu_address, at);
    if (item.unknownOpcode) {
      assert.equal(held.byte.value, null);
      assert.equal(decodedAt(at).length, 0);
      const stopped = graph.states.find(
        (s) => s.status === "frontier" && s.address === at,
      );
      assert.equal(stopped.reason, "prefetch-source");
      assert.equal(stopped.facts.prefetch_index, 0);
      assert.ok(
        graph.ram_writes.some(
          (w) => w.ram_offset === (at & 65535) && w.value === 0x22,
        ),
      );
      continue;
    }
    if (item.unknownOperands) {
      const stopped = graph.states.find(
        (s) => s.status === "frontier" && s.address === at,
      );
      assert.ok(stopped);
      assert.equal(stopped.reason, "unmapped-source");
      assert.deepEqual(
        stopped.source_bytes.map((b) => b.value),
        [0x22],
      );
      assert.equal(
        graph.edges.some(
          (e) => e.kind === "call" && e.target_address === 0x7e0700,
        ),
        false,
      );
      continue;
    }
    if (item.missing) {
      assert.equal(firstTransfer.status, "dma-unresolved");
      assert.equal(decodedAt(at)[0].instruction.mnemonic, "NOP");
      assert.equal(decodedAt(at)[0].facts_after.prefetch_index, null);
      continue;
    }
    if (item.statusMask) {
      const check = graph.states.find(
        (s) => s.status === "mode-condition" && s.cause === "status-mask",
      );
      assert.equal(check.address, at);
      assert.equal(check.flag, "e");
      assert.deepEqual(check.facts_after, check.facts);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        [0xc2, 0x30],
      );
      assert.equal(check.facts.prefetch_index, 0);
      assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
      const operand = graph.ram_writes[check.source_bytes[1].write_index];
      assert.equal(operand.value, 0x30);
      assert.equal(operand.ram_offset, (at + 1) & 65535);
      assert.equal(graph.states[operand.state_index].status, "dma-transfer");
      assert.deepEqual(
        decodedAt(at).map((s) => s.context.e),
        [false, true],
      );
      for (const s of decodedAt(at)) {
        assert.equal(s.instruction.mnemonic, "REP");
        assert.equal(s.facts.prefetch_index, 0);
        assert.equal(s.facts_after.prefetch_index, null);
        assert.equal(
          s.instruction.source_bytes[0].write_index,
          held.byte.write_index,
        );
        assert.equal(s.instruction.source_bytes[1].write_index, operand.index);
        assert.equal(s.instruction.context_after.m, s.context.e);
        assert.equal(s.instruction.context_after.x, s.context.e);
        assert.deepEqual(s.data_reads, []);
        assert.deepEqual(s.ram_writes, []);
      }
      for (const s of decodedAt(at + 3)) {
        assert.equal(s.instruction.mnemonic, "PLA");
        assert.equal(s.facts_after.a_low, 0x6b);
        assert.equal(s.facts_after.sp_value, 0x1ed);
        assert.equal(s.facts_after.frame_index, 0);
      }
      const returned = graph.edges.filter(
        (e) => e.kind === "return" && e.admission === "followed",
      );
      assert.equal(returned.length, 2);
      assert.ok(
        returned.every(
          (e) => e.frame_index === 0 && e.target_address === boundary + 4,
        ),
      );
      continue;
    }
    if (item.stackPush) {
      const check = graph.states.find(
        (s) => s.status === "mode-condition" && s.cause === "stack-mode",
      );
      assert.equal(check.address, at);
      assert.equal(check.flag, "e");
      assert.deepEqual(check.facts_after, check.facts);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        [0x48],
      );
      assert.equal(check.facts.prefetch_index, 0);
      assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
      const pushes = decodedAt(at);
      assert.deepEqual(
        pushes.map((s) => [
          s.context.e,
          s.facts_after.sp_value,
          s.facts_after.frame_index,
        ]),
        [
          [false, 0xff, 0],
          [true, 0x1ff, 0],
        ],
      );
      for (const s of pushes) {
        assert.equal(s.instruction.mnemonic, "PHA");
        assert.equal(s.facts.prefetch_index, 0);
        assert.equal(s.facts_after.prefetch_index, null);
        assert.equal(
          s.instruction.source_bytes[0].write_index,
          held.byte.write_index,
        );
        assert.deepEqual(s.data_reads, []);
        assert.equal(s.ram_writes.length, 1);
        const w = graph.ram_writes[s.ram_writes[0]];
        assert.equal(w.ram_offset, 0x100);
        assert.equal(w.value, 0x6b);
      }
      assert.ok(
        graph.ram_writes.some(
          (w) => w.ram_offset === (at & 65535) && w.value === 0xdb,
        ),
      );
      assert.equal(decodedAt(at + 1).length, 2);
      for (const s of decodedAt(at + 1)) {
        assert.equal(s.instruction.mnemonic, "PLA");
        assert.equal(s.facts.prefetch_index, null);
        assert.equal(s.facts_after.a_low, 0x6b);
        assert.equal(s.facts_after.sp_value, 0x100);
      }
      const returned = graph.edges.filter(
        (e) => e.kind === "return" && e.admission === "followed",
      );
      assert.equal(returned.length, 2);
      assert.ok(
        returned.every(
          (e) => e.frame_index === 0 && e.target_address === boundary + 4,
        ),
      );
      continue;
    }
    if (item.stackMode) {
      const check = graph.states.find(
        (s) => s.status === "mode-condition" && s.cause === "stack-mode",
      );
      assert.equal(check.flag, "e");
      assert.equal(check.address, at);
      assert.deepEqual(check.facts_after, check.facts);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        [0x9a],
      );
      assert.equal(check.facts.prefetch_index, 0);
      assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
      const transfers = decodedAt(at);
      assert.deepEqual(
        transfers.map((s) => [
          s.context.e,
          s.facts_after.sp_value,
          s.facts_after.frame_index,
        ]),
        [
          [false, 0xed, 0],
          [true, 0x1ed, 0],
        ],
      );
      for (const s of transfers) {
        assert.equal(s.facts_after.stack_gap ?? 0, s.context.e ? 0 : 256);
        assert.equal(s.facts.prefetch_index, 0);
        assert.equal(s.facts_after.prefetch_index, null);
        assert.equal(
          s.instruction.source_bytes[0].write_index,
          held.byte.write_index,
        );
        assert.equal(s.facts_after.x_value, 0xed);
        assert.deepEqual(
          s.facts_after.condition_flags,
          s.facts.condition_flags,
        );
        assert.deepEqual(s.data_reads, []);
        assert.deepEqual(s.ram_writes, []);
      }
      assert.ok(
        graph.ram_writes.some(
          (w) => w.ram_offset === (at & 65535) && w.value === 0xdb,
        ),
      );
      assert.equal(decodedAt(at + 1).length, 2);
      assert.ok(
        decodedAt(at + 1).every(
          (s) =>
            s.instruction.mnemonic === "RTL" && s.facts.prefetch_index === null,
        ),
      );
      const returned = graph.edges.filter(
        (e) => e.kind === "return" && e.admission === "followed",
      );
      assert.equal(returned.length, 1);
      assert.equal(returned[0].frame_index, 0);
      assert.equal(returned[0].target_address, boundary + 4);
      continue;
    }
    if (item.exchange) {
      const check = graph.states.find(
        (s) => s.status === "mode-condition" && s.cause === "xce",
      );
      assert.equal(check.flag, "c");
      assert.equal(check.address, at);
      assert.deepEqual(check.facts_after, check.facts);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        [0xfb],
      );
      assert.equal(check.facts.prefetch_index, 0);
      assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
      const exchanges = decodedAt(at);
      assert.deepEqual(
        exchanges.map((s) => [
          s.context.c,
          s.instruction.context_after.e,
          s.instruction.context_after.c,
          s.facts_after.sp_value,
          s.facts_after.frame_index,
        ]),
        [
          [false, false, false, 0x1fed, 0],
          [true, true, false, 0x1ed, 0],
        ],
      );
      for (const s of exchanges) {
        assert.equal(s.facts.prefetch_index, 0);
        assert.equal(s.facts_after.prefetch_index, null);
        assert.equal(
          s.instruction.source_bytes[0].write_index,
          held.byte.write_index,
        );
        assert.deepEqual(s.data_reads, []);
        assert.deepEqual(s.ram_writes, []);
      }
      assert.ok(
        graph.ram_writes.some(
          (w) => w.ram_offset === (at & 65535) && w.value === 0xdb,
        ),
      );
      assert.equal(decodedAt(at + 1).length, 2);
      assert.ok(
        decodedAt(at + 1).every(
          (s) =>
            s.instruction.mnemonic === "XCE" &&
            s.facts.prefetch_index === null &&
            s.instruction.context_after.e === false,
        ),
      );
      const returned = graph.edges.filter(
        (e) => e.kind === "return" && e.admission === "followed",
      );
      assert.equal(returned.length, 1);
      assert.equal(returned[0].frame_index, 0);
      assert.equal(returned[0].target_address, boundary + 4);
      continue;
    }
    if (
      item.width ||
      item.memoryWidth ||
      item.accumulatorWidth ||
      item.registerWidth ||
      item.indexWidth ||
      item.directPage ||
      item.decimalMode ||
      item.carryInput
    ) {
      const check = graph.states.find(
        (s) => s.status === "mode-condition" && s.address === at,
      );
      assert.equal(
        check.flag,
        item.carryInput
          ? "c"
          : item.decimalMode
            ? "d"
            : item.directPage
              ? "e"
              : item.indexWidth
                ? "x"
                : "m",
      );
      assert.equal(
        check.cause,
        item.width
          ? "instruction-width"
          : item.memoryWidth
            ? "operand-width"
            : item.registerWidth
              ? "register-width"
              : item.indexWidth
                ? "index-width"
                : item.directPage
                  ? "direct-page"
                  : item.carryInput
                    ? "carry-input"
                    : item.decimalMode
                      ? "decimal-mode"
                      : "accumulator-width",
      );
      assert.equal(check.facts.prefetch_index, 0);
      assert.equal(check.facts_after.prefetch_index, 0);
      assert.deepEqual(
        decodedAt(at)
          .map((s) => s.instruction.source_bytes.map((b) => b.value))
          .sort((a, b) => a.length - b.length),
        item.indexWidth
          ? [
              [0xbd, 0x10, 6],
              [0xbd, 0x10, 6],
            ]
          : item.carryInput
            ? [
                [0x69, 0],
                [0x69, 0],
              ]
            : item.decimalMode
              ? [
                  [0x69, 1],
                  [0x69, 1],
                ]
              : item.directPage
                ? [
                    [0xb5, 0xff],
                    [0xb5, 0xff],
                  ]
                : item.accumulatorWidth || item.registerWidth
                  ? [[opcodeFor(item)], [opcodeFor(item)]]
                  : item.memoryWidth
                    ? [
                        [0x8f, 0x10, 6, 0x7e],
                        [0x8f, 0x10, 6, 0x7e],
                      ]
                    : [
                        [0xa9, 0x34],
                        [0xa9, 0x34, 0x12],
                      ],
      );
      assert.ok(
        decodedAt(at).every((s) => s.facts_after.prefetch_index === null),
      );
      if (item.decimalMode || item.carryInput) {
        assert.equal(check.source_bytes.length, 2);
        assert.deepEqual(check.facts_after, check.facts);
        assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
        assert.ok(
          graph.ram_writes.some(
            (w) => w.ram_offset === (at & 65535) && w.value === 0xdb,
          ),
        );
        for (const s of decodedAt(at)) {
          assert.equal(
            s.instruction.source_bytes[0].write_index,
            held.byte.write_index,
          );
          assert.equal(s.facts.prefetch_index, 0);
          if (item.carryInput) {
            assert.notEqual(s.context.c, null);
            assert.equal(s.facts_after.a_low, s.context.c ? 0x6b : 0x6a);
          } else {
            assert.notEqual(s.facts.decimal_mode, null);
            assert.equal(
              s.facts_after.a_low,
              s.facts.decimal_mode ? 0x10 : 0x0a,
            );
          }
          assert.equal(s.instruction.context_after.c, false);
          assert.deepEqual(s.data_reads, []);
          assert.deepEqual(s.ram_writes, []);
          assert.equal(
            graph.states[
              graph.ram_writes[s.instruction.source_bytes[1].write_index]
                .state_index
            ].status,
            "dma-transfer",
          );
        }
      }
      if (item.directPage) {
        assert.equal(check.source_bytes.length, 2);
        assert.deepEqual(check.facts_after, check.facts);
        assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
        assert.ok(
          graph.ram_writes.some(
            (w) => w.ram_offset === (at & 65535) && w.value === 0xdb,
          ),
        );
        for (const s of decodedAt(at)) {
          assert.equal(
            s.instruction.source_bytes[0].write_index,
            held.byte.write_index,
          );
          assert.equal(s.facts.prefetch_index, 0);
          assert.equal(s.ram_writes.length, 0);
          assert.deepEqual(
            s.data_reads.map((b) => [b.cpu_address, b.value]),
            [[s.context.e ? 0x1200 : 0x1300, s.context.e ? 0xdb : 0x6b]],
          );
        }
      }
      if (item.accumulatorWidth || item.registerWidth || item.indexWidth) {
        assert.equal(check.source_bytes.length, 1);
        assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
        assert.deepEqual(check.facts_after, check.facts);
        assert.ok(
          graph.ram_writes.some(
            (w) => w.ram_offset === (at & 65535) && w.value === 0xdb,
          ),
        );
        for (const s of decodedAt(at)) {
          assert.equal(
            s.instruction.mnemonic,
            item.indexWidth ? "LDA" : item.registerWidth ? "TXA" : "INC",
          );
          assert.equal(
            s.instruction.source_bytes[0].write_index,
            held.byte.write_index,
          );
          assert.deepEqual(s.data_reads, []);
          assert.deepEqual(s.ram_writes, []);
          assert.equal(s.facts.prefetch_index, 0);
        }
      }
      if (item.memoryWidth) {
        assert.equal(check.source_bytes[0].write_index, held.byte.write_index);
        assert.ok(
          graph.ram_writes.some(
            (w) => w.ram_offset === (at & 65535) && w.value === 0xdb,
          ),
        );
        for (const s of decodedAt(at)) {
          assert.equal(s.facts.prefetch_index, 0);
          assert.equal(s.ram_writes.length, s.context.m ? 1 : 2);
          assert.equal(graph.ram_writes[s.ram_writes[0]].cpu_address, 0x7e0610);
          assert.equal(
            s.instruction.source_bytes[0].write_index,
            held.byte.write_index,
          );
        }
      }
      continue;
    }
    if (item.irq || item.nmi) {
      const entries = graph.states.filter(
        (s) => s.status === "interrupt-entry",
      );
      const entry = entries.find((s) => s.interrupt_outcome === "entered");
      assert.equal(entry.data_reads.length, 2);
      assert.equal(entry.facts.prefetch_index, 0);
      assert.equal(entry.facts_after.prefetch_index, null);
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === at &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
      assert.ok(
        decodedAt(at).some(
          (s) =>
            s.instruction.mnemonic === "STP" && s.facts.prefetch_index === null,
        ),
      );
      if (item.irq) {
        assert.deepEqual(entries.map((s) => s.interrupt_outcome).sort(), [
          "conditional",
          "entered",
          "masked",
        ]);
        assert.ok(
          entries
            .filter((s) => s.interrupt_outcome !== "entered")
            .every((s) => s.facts_after.prefetch_index === 0),
        );
        assert.ok(
          decodedAt(at).some(
            (s) =>
              s.instruction.mnemonic === "JSL" && s.facts.prefetch_index === 0,
          ),
        );
      } else {
        assert.equal(
          decodedAt(at).some((s) => s.instruction.mnemonic === "JSL"),
          false,
        );
        assert.equal(decodedAt(0x7e0800)[0].instruction.mnemonic, "RTL");
      }
      continue;
    }
    const instruction = decodedAt(at);
    assert.ok(instruction.length > 0, item.name);
    assert.ok(instruction.every((s) => s.facts_after.prefetch_index === null));
    assert.ok(
      instruction.every(
        (s) => s.instruction.source_bytes[0].value === held.byte.value,
      ),
    );
    if (item.mode) {
      assert.deepEqual(instruction.map((s) => s.context.e).sort(), [
        false,
        true,
      ]);
      const returns = graph.edges.filter(
        (e) => e.kind === "return" && e.admission === "followed",
      );
      assert.equal(returns.length, 2);
      assert.ok(
        returns.every(
          (e) => e.target_address === 0x7e80fa && e.frame_index === null,
        ),
      );
      continue;
    }
    if (item.software) {
      assert.deepEqual(
        instruction[0].instruction.source_bytes.map((b) => b.value),
        [item.software === "brk" ? 0 : 2, 0x66],
      );
      assert.equal(
        instruction[0].software_interrupt.vector_address,
        item.software === "brk" ? 0xffe6 : 0xffe4,
      );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === at + 2 &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
      continue;
    }
    if (item.rti) {
      assert.equal(instruction[0].instruction.mnemonic, "RTI");
      assert.ok(
        graph.edges.some(
          (e) =>
            e.from_state === instruction[0].index &&
            e.kind === "return" &&
            e.target_address === boundary &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
      continue;
    }
    if (item.rtl) {
      assert.equal(instruction[0].instruction.mnemonic, "RTL");
      const returns = graph.edges.filter(
        (e) => e.from_state === instruction[0].index && e.kind === "return",
      );
      assert.equal(returns.length, 1);
      if (item.unknown) {
        assert.equal(firstTransfer.status, "dma-unresolved");
        assert.ok(returns.every((e) => e.admission === "unresolved"));
      } else
        assert.ok(
          returns.some(
            (e) =>
              e.admission === "followed" &&
              e.target_address === (item.redirect ? 0x7e0700 : boundary + 4) &&
              (item.redirect ? e.frame_index === null : e.frame_index !== null),
          ),
        );
      continue;
    }
    assert.equal(instruction[0].instruction.mnemonic, "JSL");
    assert.deepEqual(
      instruction[0].instruction.source_bytes.map((b) => b.value),
      [0x22, 0, 7, 0x7e],
    );
    assert.ok(
      graph.edges.some(
        (e) =>
          e.from_state === instruction[0].index &&
          e.kind === "call" &&
          e.target_address === 0x7e0700 &&
          e.admission === "followed" &&
          e.frame_index !== null,
      ),
    );
    assert.ok(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.target_address === at + 4 &&
          e.frame_index !== null &&
          e.admission === "followed",
      ),
    );
    assert.equal(decodedAt(0x7e0600).length, 0);
    if (item.hdma)
      assert.equal(
        graph.states[
          graph.ram_writes[
            instruction[0].instruction.source_bytes[2].write_index
          ].state_index
        ].status,
        "hdma-step",
      );
    if (item.name === "sta-absolute") base = { ...sample, input, graph };
  }
  const trigger = base.graph.states.find(
    (s) => s.status === "decoded" && s.dma_triggers.length > 0,
  );
  const cached = base.graph.states.find(
    (s) => s.status === "decoded" && s.address === base.at,
  );
  const cutoffs = [
    trigger,
    ...base.graph.states.filter(
      (s) => s.status === "dma-prefetch" || s.status === "dma-transfer",
    ),
    cached,
  ];
  for (const state of cutoffs) {
    const budget = state.index + 1;
    const evidence = await invoke("discover-snes-code", {
      ...base.input,
      max_work_items: budget,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(graph.coverage.pending_states, 1);
    assert.deepEqual(
      graph.states.slice(0, budget),
      base.graph.states.slice(0, budget),
    );
    assert.deepEqual(
      graph.states.at(-1).facts,
      base.graph.states[budget].facts,
    );
  }
  const capacityBytes = Buffer.from(base.original);
  capacityBytes[512 + 9 * 6 + 1] = 0;
  const capacityPath = join(workspace, "literal-prefetch-capacity.smc");
  await writeFile(capacityPath, capacityBytes);
  const bounded = (
    await invoke("discover-snes-code", {
      ...base.input,
      path: capacityPath,
      max_work_items: 4096,
    })
  ).normalized_result.discovery;
  workflows++;
  assert.equal(bounded.termination, "work-limit");
  assert.equal(bounded.coverage.decoded_states, 49);
  assert.equal(bounded.coverage.prefetch_states, 1);
  assert.equal(bounded.coverage.dma_states, 4046);
  assert.equal(bounded.coverage.pending_states, 1);
  assert.equal(bounded.states.at(-1).facts.prefetch_index, 0);
  assert.notEqual(bounded.states.at(-1).facts.dma_cursor, null);
  assert.equal(
    bounded.states.some((s) => s.status === "decoded" && s.address === base.at),
    false,
  );
  assert.deepEqual(await readFile(capacityPath), capacityBytes);
  return { ok: true, workflows, original_unchanged: true };
}
