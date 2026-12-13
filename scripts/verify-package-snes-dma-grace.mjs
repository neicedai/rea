import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (at, value) => [
  0xa9,
  value,
  0x8f,
  at & 255,
  (at >>> 8) & 255,
  at >>> 16,
];
const copy = (at, bytes) =>
  bytes.flatMap((value, offset) => store(at + offset, value));
const cases = [
  { name: "absolute", op: [0x8d, 0x0b, 0x42] },
  { name: "long", op: [0x8f, 0x0b, 0x42, 0] },
  { name: "absolute-x", op: [0x9d, 0x0b, 0x42], index: "x" },
  { name: "direct", op: [0x85, 0x0b], direct: true },
  { name: "direct-x", op: [0x95, 0x0b], direct: true, index: "x" },
  { name: "indirect", op: [0x92, 0x10], pointer: true },
  { name: "indexed-indirect", op: [0x81, 0x10], pointer: true, index: "x" },
  { name: "indirect-y", op: [0x91, 0x10], pointer: true, index: "y" },
  { name: "indirect-long", op: [0x87, 0x10], pointer: true },
  { name: "indirect-long-y", op: [0x97, 0x10], pointer: true, index: "y" },
  { name: "stack-relative", op: [0x83, 0], pivot: 0x420b },
  {
    name: "stack-indirect-y",
    op: [0x93, 0],
    pointer: true,
    index: "y",
    pivot: 0x10,
  },
  { name: "stx", op: [0x8e, 0x0b, 0x42], register: "x" },
  { name: "sty", op: [0x8c, 0x0b, 0x42], register: "y" },
  { name: "zero", op: [0x9c, 0x0b, 0x42], zero: true },
  { name: "unknown-m", op: [0x8d, 0x0b, 0x42], width: "m" },
  { name: "unknown-long", op: [0x8f, 0x0b, 0x42, 0], width: "m" },
  { name: "unknown-zero", op: [0x9c, 0x0b, 0x42], width: "m", zero: true },
  { name: "unknown-x", op: [0x8e, 0x0b, 0x42], width: "x" },
  { name: "unknown-indirect", op: [0x92, 0x10], pointer: true, width: "m" },
  { name: "nmi", op: [0x8d, 0x0b, 0x42], interrupt: "nmi" },
  { name: "irq", op: [0x8d, 0x0b, 0x42], interrupt: "irq" },
  { name: "hdma", op: [0x8d, 0x0b, 0x42], hdma: true },
  { name: "disables-hdma", op: [0x8d, 0x0b, 0x42], disable: true },
  { name: "unqualified-hdma", op: [0x8d, 0x0b, 0x42], unqualified: true },
  { name: "unknown-mask", op: [0x8d, 0x0b, 0x42], unknown: true },
  { name: "rmw-word", op: [0x0c, 0x0a, 0x42], rmw: true },
  {
    name: "rmw-indexed",
    op: [0xfe, 0x0a, 0x42],
    rmw: true,
    index: "x",
    unresolved: true,
  },
  { name: "rmw-byte", op: [0x0c, 0x0b, 0x42], rmw: true, byte: true },
  { name: "rmw-unknown-width", op: [0x0c, 0x0a, 0x42], rmw: true, width: "m" },
  { name: "rmw-zero", op: [0x1c, 0x0a, 0x42], rmw: true, zero: true },
];

const fixture = (item) => {
  const original = snesCartridgeFixture("headered");
  const put = (at, bytes) => original.set(bytes, 512 + (at & 0x7fff));
  let head = item.register
    ? [0xc2, 0x10, item.register === "x" ? 0xa2 : 0xa0, 1, 0]
    : item.byte
      ? [0xa9, 255]
      : [
          0xc2,
          0x20,
          0xa9,
          1,
          item.rmw ? 255 : item.hdma ? 6 : item.unqualified ? 1 : 0,
        ];
  if (item.rmw && !item.byte) head[3] = 255;
  if (item.index) head.unshift(item.index === "x" ? 0xa2 : 0xa0, 0);
  if (item.width) {
    head = [
      0xc2,
      0x30,
      0xa9,
      item.rmw ? 255 : 1,
      item.rmw ? 255 : 0,
      0xe2,
      0x20,
      0xaf,
      0x40,
      0x21,
      0,
      0x48,
      0x28,
    ];
    if (item.width === "m")
      head.push(0xc2, 0x10, 0xa2, item.rmw ? 255 : 1, item.rmw ? 255 : 0, 0x8a);
    else head.unshift(0xa2, 1);
  }
  if (item.pivot)
    head = [
      0xc2,
      0x30,
      0xa2,
      item.pivot & 255,
      item.pivot >>> 8,
      0x9a,
      0xa9,
      1,
      0,
    ];
  if (item.pivot && item.index === "y") head.push(0xa0, 0, 0);
  if (item.unknown) head.push(0xe2, 0x20, 0xaf, 0x40, 0x21, 0, 0xc2, 0x20);
  head.push(...item.op);
  const at = 0x7e0500 + head.length;
  const target = item.hdma ? 0x800 : 0x700;
  const payload = [
    ...(item.pivot ? [0xc2, 0x10, 0xa2, 0xed, 0x1f, 0x9a] : []),
    0x22,
    0,
    7,
    0x7e,
    0xe2,
    0x20,
    0x6b,
    ...(item.rmw ? [0xdb] : []),
  ];
  const settings = [
    ...(item.disable ? [] : [[0x420c, 0]]),
    [0x2181, at & 255],
    [0x2182, (at >>> 8) & 255],
    [0x2183, 0],
  ];
  for (let channel = 0; channel < (item.rmw ? 8 : 1); channel++)
    settings.push(
      ...[
        0,
        0x80,
        item.rmw ? channel : 0,
        0x92,
        0x80,
        item.rmw ? 1 : payload.length,
        0,
      ].map((value, offset) => [0x4300 + channel * 16 + offset, value]),
    );
  const prefix = settings.flatMap(([at, value]) => store(at, value));
  prefix.push(...copy(0x7e0500, [...head, 0xdb]), ...copy(0x7e0700, [0x6b]));
  if (item.pointer) prefix.push(...copy(0x7e0010, [0x0b, 0x42, 0]));
  if (item.interrupt || item.hdma) prefix.push(...copy(0x7e0800, [0x6b]));
  if (item.hdma) {
    for (const [channel, b, source] of [
      [1, 0x81, 0x9300],
      [2, 0x80, 0x9310],
    ])
      prefix.push(
        ...[0, b, source & 255, source >>> 8, 0x80].flatMap((value, offset) =>
          store(0x4300 + channel * 16 + offset, value),
        ),
      );
    put(0x9300, [1, (at + 2) & 255, 0]);
    put(0x9310, [1, 8, 0]);
  }
  const caller = 0x808000 + prefix.length;
  put(0x808000, [...prefix, 0x22, 0, 5, 0x7e, 0xdb]);
  put(0x809200, payload);
  put(0xffea, [0, 0x90]);
  put(0xffee, [0, 0x90]);
  put(0x9000, [0x22, 0, 8, 0x7e, 0x40]);
  const root = {
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_direct_page: item.direct ? 0x4200 : 0,
    initial_data_bank: 0,
    initial_stack_pointer: 0x1ff0,
    initial_interrupt_disable: item.interrupt === "irq" ? null : true,
    initial_decimal_mode: false,
    interrupt_events: item.interrupt
      ? [{ before_address: at, kind: item.interrupt }]
      : [],
    ...(!item.unqualified && !item.disable
      ? {
          hdma_events: item.hdma
            ? [
                { before_address: at, kind: "frame-start" },
                { before_address: at, kind: "scanline" },
              ]
            : [],
        }
      : {}),
  };
  return { original, root, at, caller, target, payload };
};

/** Independently authored CPU writes and transfers, with no production interpreter imports. */
export async function verifyPackageSnesDmaGrace(invoke, workspace) {
  let workflows = 0,
    base;
  for (const item of cases) {
    const sample = fixture(item);
    const { original, root, at, caller, payload, target } = sample;
    const path = join(workspace, `literal-dma-grace-${item.name}.smc`);
    await writeFile(path, original);
    const input = { path, roots: [root], max_work_items: 512 };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.deepEqual(evidence.parameters.roots, [root]);
    assert.equal(evidence.parameters.max_work_items, 512);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted", item.name);
    const decoded = (address) =>
      graph.states.filter(
        (s) => s.status === "decoded" && s.address === address,
      );
    const calls = graph.edges.filter(
      (e) => e.kind === "call" && e.target_address === (0x7e0000 | target),
    );
    const transfers = graph.states.filter((s) => s.status === "dma-transfer");
    if (item.zero) {
      assert.equal(transfers.length, 0);
      assert.equal(graph.prefetches.length, 0);
      assert.equal(decoded(at)[0].instruction.mnemonic, "STP");
      assert.equal(calls.length, 0);
      if (item.width) {
        assert.equal(decoded(at).length, 2);
        assert.ok(
          graph.states.some(
            (s) =>
              s.status === "mode-condition" &&
              s.cause ===
                (item.width === "m" ? "register-width" : "operand-width") &&
              s.flag === item.width,
          ),
        );
      }
      continue;
    }
    if (item.unqualified || item.unknown || item.unresolved) {
      assert.equal(transfers.length, 0);
      assert.equal(graph.prefetches.length, 0);
      assert.ok(graph.states.some((s) => s.status === "dma-unresolved"));
      assert.equal(decoded(at).length, 0);
      assert.equal(calls.length, 0);
      const trigger = graph.dma_triggers.find((t) => t.write.value !== 0);
      assert.ok(trigger.grace_write);
      assert.equal(trigger.grace_write.cpu_address, item.rmw ? 0x420a : 0x420c);
      assert.equal(trigger.grace_write.definite, true);
      assert.notEqual(
        graph.states[trigger.state_index].facts_after.dma_cursor,
        null,
      );
      if (item.unqualified)
        assert.equal(
          graph.states[trigger.state_index].facts_after.hdma_enable,
          1,
        );
      continue;
    }
    assert.ok(
      calls.length > 0 || item.byte,
      `${item.name}: no post-transfer RAM call`,
    );
    assert.equal(
      transfers.length,
      item.rmw ? 8 : payload.length * (item.width ? 2 : 1),
      item.name,
    );
    if (item.byte) {
      assert.equal(graph.prefetches.length, 1);
      assert.equal(decoded(at)[0].instruction.mnemonic, "STP");
      assert.equal(calls.length, 0);
      continue;
    }
    const triggers = graph.dma_triggers.filter((t) => t.write.value !== 0);
    const trigger = triggers.find((t) => t.grace_write !== null);
    assert.ok(trigger, item.name);
    assert.equal(trigger.grace_write.cpu_address, item.rmw ? 0x420a : 0x420c);
    assert.equal(trigger.grace_write.value, item.rmw ? 255 : item.hdma ? 6 : 0);
    assert.equal(trigger.grace_write.definite, true);
    const issuing = graph.states[trigger.state_index];
    assert.equal(issuing.facts_after.dma_pending_trigger, null);
    assert.notEqual(issuing.facts_after.dma_cursor, null);
    assert.equal(issuing.facts_after.prefetch_index, null);
    if (item.rmw) {
      assert.deepEqual(
        issuing.data_reads.map((b) => b.cpu_address),
        [0x420a, 0x420b],
      );
      assert.equal(trigger.write.byte_index, 1);
      assert.equal(trigger.grace_write.byte_index, 0);
      assert.deepEqual(trigger.grace_write.source, {
        kind: "read-modify-write",
        read_indices: [0, 1],
      });
    }
    if (item.disable) {
      assert.equal(issuing.facts.hdma_enable, null);
      assert.equal(issuing.facts_after.hdma_enable, 0);
    }
    assert.ok(
      decoded(at).some((s) => s.instruction.mnemonic === "JSL" || item.pivot),
    );
    assert.ok(
      calls.every((e) => e.admission === "followed" && e.frame_index !== null),
    );
    assert.ok(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.target_address === caller + 4,
      ),
    );
    assert.ok(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.target_address === caller + 4 &&
          e.frame_index === 0,
      ),
    );
    if (item.pivot === 0x10) {
      const reserved = decoded(0x7e0505)[0];
      assert.equal(reserved.facts_after.stack_gap, 0x1fdd);
      assert.equal(reserved.facts_after.frame_index, 0);
      assert.equal(reserved.facts_after.stack_height, 3);
    }
    if (item.width) {
      const check = graph.states.find(
        (s) =>
          s.status === "mode-condition" &&
          s.cause === (item.width === "m" ? "register-width" : "operand-width"),
      );
      assert.ok(check, item.name);
      assert.equal(check.flag, item.width);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        item.width === "m" ? [0x8a] : [0x8e, 0x0b, 0x42],
      );
      assert.deepEqual(check.data_reads, []);
      assert.equal(check.data_pointer, null);
      assert.deepEqual(check.facts_after, check.facts);
      assert.ok(decoded(at).some((s) => s.instruction.mnemonic === "STP"));
      assert.equal(graph.prefetches.length, item.rmw ? 0 : 1);
    } else assert.equal(graph.prefetches.length, 0);
    if (item.interrupt) {
      const entered = graph.states.find(
        (s) =>
          s.status === "interrupt-entry" && s.interrupt_outcome === "entered",
      );
      assert.equal(entered.facts.prefetch_index, null);
      assert.equal(entered.data_reads.length, 3);
      assert.equal(entered.data_reads[0].value, 0x22);
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === at &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
    }
    if (item.name === "absolute") base = { ...sample, input, graph };
  }
  const active = base.graph.states.filter((s) => s.status === "dma-transfer");
  const trigger = base.graph.states.find(
    (s) => s.status === "decoded" && s.dma_triggers.length > 0,
  );
  const call = base.graph.states.find(
    (s) => s.status === "decoded" && s.address === base.at,
  );
  const callee = base.graph.states.find(
    (s) => s.status === "decoded" && s.address === 0x7e0700,
  );
  const returned = base.graph.states.find(
    (s) => s.status === "decoded" && s.address === base.at + 6,
  );
  for (const state of [
    trigger,
    ...active.slice(0, 3),
    call,
    callee,
    returned,
  ]) {
    const budget = state.index + 1;
    const graph = (
      await invoke("discover-snes-code", {
        ...base.input,
        max_work_items: budget,
      })
    ).normalized_result.discovery;
    workflows++;
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.deepEqual(
      graph.states.slice(0, budget),
      base.graph.states.slice(0, budget),
    );
    assert.deepEqual(
      graph.states.at(-1).facts,
      base.graph.states[budget].facts,
    );
  }
  const bytes = Buffer.from(base.original);
  bytes[512 + 9 * 6 + 1] = 0;
  const path = join(workspace, "literal-dma-grace-capacity.smc");
  await writeFile(path, bytes);
  const graph = (
    await invoke("discover-snes-code", {
      ...base.input,
      path,
      max_work_items: 4096,
    })
  ).normalized_result.discovery;
  workflows++;
  assert.equal(graph.termination, "work-limit");
  assert.equal(graph.coverage.decoded_states, 46);
  assert.equal(graph.coverage.prefetch_states, 0);
  assert.equal(graph.coverage.dma_states, 4050);
  assert.equal(graph.coverage.pending_states, 1);
  assert.equal(graph.states.at(-1).facts.prefetch_index, null);
  assert.notEqual(graph.states.at(-1).facts.dma_cursor, null);
  assert.deepEqual(await readFile(path), bytes);
  return { ok: true, workflows, original_unchanged: true };
}
