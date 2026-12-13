import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const profiles = [
  { name: "word-eor-nmi", opcode: 0x49, kind: "nmi" },
  { name: "byte-eor-irq", opcode: 0x49, kind: "irq", byte: true },
  { name: "word-or-irq", opcode: 0x09, kind: "irq" },
  { name: "byte-or-nmi", opcode: 0x09, kind: "nmi", byte: true },
  { name: "plain", opcode: 0x49, kind: null, base: 0x83 },
  { name: "word-txs", opcode: 0x09, kind: "nmi", transfer: "TXS" },
  { name: "byte-txs", opcode: 0x49, kind: "irq", byte: true, transfer: "TXS" },
  { name: "one-byte", opcode: 0x49, kind: "nmi", locals: 1, low: 1, base: 7 },
  {
    name: "two-byte",
    opcode: 0x09,
    kind: "irq",
    locals: 2,
    low: 2,
    base: 8,
    mask: 0x1f70,
  },
  {
    name: "eight-byte",
    opcode: 0x49,
    kind: "nmi",
    locals: 8,
    low: 8,
    base: 14,
    mask: 0x1f70,
  },
  { name: "partial-or", opcode: 0x0f, kind: "nmi", operand: "partial" },
  {
    name: "unknown-high",
    opcode: 0x09,
    kind: "nmi",
    high: 1,
    lost: true,
    copy: { width: 8, offset: 128 },
  },
  {
    name: "ambiguous-carry",
    opcode: 0x49,
    kind: "irq",
    base: 0x207,
    mask: 0x1df8,
    lost: true,
    copy: { width: 8, offset: 128 },
    highCopy: true,
  },
  {
    name: "exchanged",
    opcode: 0x49,
    kind: "nmi",
    setup: [0xeb],
    lost: true,
    copy: { width: 16, offset: 32768, byte_swapped: true },
  },
  {
    name: "unowned",
    opcode: 0x09,
    kind: "irq",
    setup: [0xad, 0x40, 0x21],
    lost: true,
    copy: null,
  },
  {
    name: "constant",
    opcode: 0x49,
    kind: "nmi",
    setup: [0xa9, 0, 0],
    lost: true,
    copy: null,
  },
  {
    name: "outside-prefix",
    opcode: 0x49,
    kind: "irq",
    high: 128,
    lost: true,
    copy: { width: 16, offset: 32896 },
  },
  {
    name: "unknown-operand",
    opcode: 0x0f,
    kind: "irq",
    operand: "unknown",
    lost: true,
    copy: null,
    highCopy: true,
  },
  {
    name: "borrow",
    opcode: 0x29,
    kind: "nmi",
    low: 127,
    high: 255,
    base: 0x207,
    mask: 0x1d78,
    lost: true,
    reserved: 128,
    copy: { width: 16, offset: 65408 },
  },
];
const store = (at, value) => [
  0xa9,
  value,
  0x8f,
  at & 255,
  (at >>> 8) & 255,
  at >>> 16,
];
const copy = (at, bytes) => bytes.flatMap((value, i) => store(at + i, value));
const program = (p) => {
  const locals = p.locals ?? 128,
    body = [0xc2, 0x30];
  body.push(...Array(Math.floor(locals / 2)).fill(0x48));
  if (locals & 1) body.push(0xe2, 0x20, 0x48, 0xc2, 0x20);
  body.push(0x3b, ...(p.setup ?? []), ...(p.byte ? [0xe2, 0x20] : []));
  const logicalAt = 0x7f0c00 + body.length;
  body.push(
    p.opcode,
    ...(p.operand
      ? [0, 3, 0x7e]
      : [p.low ?? 128, ...(p.byte ? [] : [p.high ?? 0])]),
  );
  if (p.transfer === "TXS") body.push(0xaa);
  const transferAt = 0x7f0c00 + body.length;
  body.push(p.transfer === "TXS" ? 0x9a : 0x1b);
  const returnAt = 0x7f0c00 + body.length;
  body.push(...(p.kind ? [0x40] : [0x5c, 0x80, 0x84, 0x80]));
  const mask = p.mask ?? 0x1f78,
    base = p.base ?? 0x87;
  const prefix = [
    ...copy(0x7f0c00, body),
    ...(p.operand
      ? [
          0xad,
          0x40,
          0x21,
          0x29,
          p.operand === "partial" ? 1 : 128,
          ...(p.operand === "partial" ? [0x09, 128] : []),
          0x8f,
          0,
          3,
          0x7e,
          ...store(0x7e0301, 0),
        ]
      : []),
    0xc2,
    0x20,
    0xaf,
    0x40,
    0x21,
    0,
    0x29,
    mask & 255,
    mask >>> 8,
    0x09,
    base & 255,
    base >>> 8,
    0x1b,
    0xe2,
    0x30,
  ];
  const continuation = 0x808000 + prefix.length + 3,
    bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x20, p.kind ? 0x80 : 0, 0x84, 0xdb], 512);
  bytes.set([0x5c, 0, 0x0c, 0x7f], 512 + 0x400);
  bytes.set([0x60], 512 + 0x480);
  bytes.set([0x5c, 0, 0x0c, 0x7f], 512 + 0x3000);
  for (const at of [0xffea, 0xffee]) bytes.set([0, 0xb0], 512 + (at & 0x7fff));
  return {
    bytes,
    logicalAt,
    transferAt,
    returnAt,
    continuation,
    locals,
    frameBytes: p.kind ? 6 : 2,
    root: {
      address: 0x808000,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      hdma_events: [],
      interrupt_events: p.kind
        ? [{ before_address: 0x808480, kind: p.kind }]
        : [],
    },
  };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const expectedCopy = (p, c) =>
  Object.hasOwn(p, "copy") ? p.copy : { width: 16, offset: c.locals };
const verifyOperation = (g, p, c) => {
  const op = at(g, c.logicalAt),
    expected = expectedCopy(p, c);
  assert.ok(op, p.name);
  assert.deepEqual(
    op.facts_after.stack_pointer_copies?.a ?? null,
    expected === null ? null : { ...expected, origin_state: op.index },
  );
  assert.deepEqual(
    op.facts_after.stack_pointer_copies?.a_high ?? null,
    p.highCopy ? { width: 16, offset: 0, origin_state: op.index } : null,
  );
  assert.equal(op.facts.sp_value, null);
  for (const field of [
    "sp_value",
    "stack_height",
    "stack_index",
    "frame_index",
  ])
    assert.equal(op.facts_after[field], op.facts[field]);
  assert.equal(op.facts.stack_height, c.frameBytes + c.locals);
  assert.deepEqual(op.ram_writes, []);
  for (const byte of op.instruction.source_bytes) {
    assert.equal(byte.source, "ram");
    const write = g.ram_writes[byte.write_index];
    assert.equal(write.value, byte.value);
    assert.equal(g.states[write.state_index].instruction.mnemonic, "STA");
  }
  if (p.operand) {
    assert.deepEqual(
      op.data_reads.map((b) => b.cpu_address),
      [0x7e0300, 0x7e0301],
    );
    const low = op.data_reads[0];
    assert.equal(low.source, "ram");
    assert.equal(low.value, null);
    const facts = g.ram_writes[low.write_index].byte_facts;
    assert.equal(facts.known_mask, p.operand === "partial" ? 254 : 127);
    assert.equal(facts.value, p.operand === "partial" ? 128 : 0);
    assert.equal(op.data_reads[1].value, 0);
  }
};
const verify = (g, p, c) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  verifyOperation(g, p, c);
  const transfer = at(g, c.transferAt),
    returned = g.edges.filter(
      (e) => e.kind === "return" && e.frame_index !== null,
    );
  assert.ok(transfer);
  assert.equal(transfer.facts.stack_height, c.frameBytes + c.locals);
  assert.equal(transfer.facts.frame_index, p.kind ? 1 : 0);
  assert.equal(
    transfer.facts_after.stack_height,
    p.reserved ? c.frameBytes + c.locals : p.lost ? 0 : c.frameBytes,
  );
  assert.equal(transfer.facts_after.stack_gap ?? 0, p.reserved ?? 0);
  assert.equal(
    transfer.facts_after.frame_index,
    p.lost && !p.reserved ? null : p.kind ? 1 : 0,
  );
  assert.equal(g.call_frames.length, p.kind ? 2 : 1);
  assert.equal(g.stack_bytes.length, c.frameBytes + c.locals);
  assert.ok(g.stack_bytes.every((b) => b.physical_address === null));
  assert.ok(
    g.stack_bytes
      .slice(c.frameBytes)
      .every(
        (b) =>
          b.role === "data" &&
          b.frame_index === null &&
          g.states[b.origin_state].instruction.mnemonic === "PHA",
      ),
  );
  assert.deepEqual(
    returned.map((e) => e.frame_index),
    p.lost ? [] : p.kind ? [1, 0] : [0],
  );
  if (p.lost) return;
  assert.equal(transfer.facts_after.sp_value, null);
  assert.equal(transfer.facts_after.stack_index, c.frameBytes - 1);
  assert.deepEqual(
    returned.map((e) => e.target_address),
    p.kind ? [0x808480, c.continuation] : [c.continuation],
  );
  assert.ok(at(g, c.continuation));
  assert.deepEqual(
    at(g, 0x808480).instruction.source_bytes.map((b) => b.value),
    [0x60],
  );
  if (p.kind) {
    const rti = at(g, c.returnAt);
    assert.equal(rti.instruction.mnemonic, "RTI");
    assert.equal(rti.facts_after.stack_height, 2);
    assert.equal(rti.facts_after.frame_index, 0);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, false);
    assert.deepEqual(rti.instruction.context_after, {
      e: false,
      m: true,
      x: true,
      c: false,
    });
  }
};

// Literal byte differences, stack depths and original returns. No production
// ALU, register, address or frame planner supplies these expected values.
export async function verifyPackageSnesBytePair(invoke, workspace) {
  let workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-byte-pair-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), c.bytes);
    assert.equal(e.normalized_result.discovery.status, "derived");
    return e.normalized_result.discovery;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    verify(g, p, c);
    const addresses =
      p.name === "word-eor-nmi"
        ? [c.logicalAt, c.transferAt, c.returnAt]
        : p.name === "byte-eor-irq" || p.name === "ambiguous-carry"
          ? [c.logicalAt, c.transferAt]
          : p.name === "partial-or"
            ? [c.logicalAt]
            : [];
    for (const address of addresses)
      cuts.push({ p, c, address, index: at(g, address).index });
  }
  let cutoff_workflows = 0;
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      assert.equal(
        g.edges.some((e) => e.kind === "return" && e.frame_index === 0),
        false,
      );
      if (!after) {
        const pending = g.states.find(
          (s) => s.status === "pending" && s.address === address,
        );
        assert.ok(pending);
        assert.equal(
          pending.facts.stack_height,
          address === c.returnAt ? c.frameBytes : c.frameBytes + c.locals,
        );
      } else if (address === c.logicalAt) verifyOperation(g, p, c);
      else if (address === c.transferAt)
        assert.equal(
          at(g, address).facts_after.stack_height,
          p.lost ? 0 : c.frameBytes,
        );
      else
        assert.ok(
          g.states.some(
            (s) => s.status === "pending" && s.address === 0x808480,
          ),
        );
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
