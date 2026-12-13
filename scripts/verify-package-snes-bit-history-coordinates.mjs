import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const profiles = [
  {
    name: "bit-nmi-owned-word-pointer-discovery",
    operation: "BIT",
    kind: "nmi",
    save: "word",
    path: "pointer",
    expected_call: true,
  },
  {
    name: "tsb-irq-owned-word-ram-rts-discovery",
    operation: "TSB",
    kind: "irq",
    save: "word",
    path: "opcode",
    expected_call: true,
  },
  {
    name: "trb-nmi-owned-word-impossible-cmp",
    operation: "TRB",
    kind: "nmi",
    save: "word",
    path: "reject",
    expected_call: false,
  },
  {
    name: "bit-no-interrupt-zero-complement",
    operation: "BIT",
    kind: null,
    save: "none",
    path: "complement",
    expected_call: false,
  },
  {
    name: "bit-irq-independent-same-mask-control",
    operation: "BIT",
    kind: "irq",
    save: "word",
    path: "reject",
    independent: true,
    expected_call: true,
  },
  {
    name: "bit-nmi-owned-low-new-high-control",
    operation: "BIT",
    kind: "nmi",
    save: "low",
    path: "partial",
    expected_call: true,
  },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, vs) => vs.flatMap((v, i) => store(a + i, v));
function fixture(p) {
  const body = [],
    marks = {},
    fun = 0x808a80,
    emit = (...v) => body.push(...v),
    mark = (k) => (marks[k] = fun + body.length);
  emit(0xc2, 0x20);
  mark("initialLoad");
  emit(0xaf, 0x40, 0x21, 0);
  mark("lowerCompare");
  emit(0xc9, 0, 0);
  mark("nonzeroBranch");
  emit(0xd0, 1, 0xdb);
  mark("upperCompare");
  emit(0xc9, 2, 1);
  mark("upperBranch");
  emit(0x90, 1, 0xdb);
  emit(0xe2, 0x20);
  mark("swapToHigh");
  emit(0xeb);
  mark("rhsStore");
  emit(0x8f, 0, 9, 0x7e);
  mark("swapBack");
  emit(0xeb);
  if (p.independent) {
    emit(0xc2, 0x20);
    mark("saveOriginalA");
    emit(0x48, 0xe2, 0x20);
    mark("independentLoad");
    emit(0xaf, 0x43, 0x21, 0, 0x29, 1);
    mark("overwriteStore");
    emit(0x8f, 0, 9, 0x7e, 0xc2, 0x20);
    mark("restoreOriginalA");
    emit(0x68, 0xe2, 0x20);
  }
  mark("independentFlags");
  emit(0xa2, 0x20, 0x18);
  mark("operation");
  emit({ BIT: 0x2c, TSB: 0x0c, TRB: 0x1c }[p.operation], 0, 9);
  mark("interruptAt");
  mark("historyBranch");
  emit(p.path === "complement" ? 0xf0 : 0xd0, 1, 0xdb);
  if (p.path === "pointer" || p.path === "partial") {
    if (p.path === "partial") {
      mark("partialProjection");
      emit(0x29, 1);
    }
    emit(0xc2, 0x20);
    mark("pointerExpression");
    emit(0x49, 1, p.path === "partial" ? 0x4c : 0x0d);
    mark("pointerStore");
    emit(0x8f, 0, 0x12, 0x7e, 0xe2, 0x20);
  }
  if (p.path === "opcode") {
    mark("opcodeExpression");
    emit(0x3a, 0x09, 0x60);
    mark("opcodeStore");
    emit(0x8f, 0, 0x0c, 0x7e);
  }
  if (p.path === "reject" || p.path === "complement") {
    emit(0xc2, 0x20);
    mark("queryCompare");
    emit(0xc9, 1, 1);
    mark("queryBranch");
    emit(p.path === "complement" ? 0xf0 : 0xd0, 1, 0xdb);
    emit(0xe2, 0x20);
  }
  mark("childIndex");
  emit(0xa2, 0);
  mark("childCall");
  emit(0xfc, 0, 0x12);
  mark("childReturn");
  emit(0x6b, 0xdb);
  const handlerAt = 0x7f0e00,
    common = [
      0xf4, 0x40, 0, 0x2b, 0xe2, 0x30, 0xa2, 0x55, 0xa0, 0x66, 0xa9, 0x77, 0x48,
      0xab,
    ],
    handler =
      p.save === "low"
        ? [0x48, ...common, 0xa9, 0x40, 0xeb, 0xa9, 0x55, 0x68, 0x40]
        : [
            0xc2,
            0x20,
            0x48,
            ...common,
            0xa9,
            0,
            0xeb,
            0xa9,
            0x40,
            0xc2,
            0x20,
            0x68,
            0xe2,
            0x20,
            0x40,
          ];
  const setup = [
      ...copy(0x7e1200, [0, 12]),
      ...copy(0x7e0c00, [p.path === "opcode" ? 0xea : 0x60]),
      ...copy(handlerAt, handler),
    ],
    outerCall = 0x808000 + setup.length,
    continuation = outerCall + 4,
    bytes = snesCartridgeFixture("headered");
  bytes.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.fill(0xdb, 512 + 0xa80, 512 + 0xa80 + 128);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const v of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (v & 0x7fff));
  const root = {
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    interrupt_events: p.kind
      ? [{ before_address: marks.interruptAt, kind: p.kind }]
      : [],
    hdma_events: [],
  };
  return {
    bytes,
    input: {
      path: ".cache/sfc-bit-history-coordinates-" + p.name + ".smc",
      roots: [root],
      max_work_items: 256,
    },
    meta: {
      name: p.name,
      fun,
      body,
      handler,
      setup,
      handlerAt,
      rtiAt: handlerAt + handler.length - 1,
      outerCall,
      continuation,
      callee: 0x800c00,
      ...marks,
    },
  };
}
function integer(p) {
  const admitted = [],
    currents = [],
    pointers = [],
    opcodes = [];
  let producer_support = 0;
  for (let a = 1; a <= 0x101; a++)
    for (const b of p.independent ? [0, 1] : [a >>> 8]) {
      const z = (a & 255 & b) === 0;
      producer_support |= 1 << (2 * Number(z));
      if (z !== (p.path === "complement")) continue;
      const current = p.save === "low" ? 0x4000 | (a & 255) : a;
      admitted.push(a);
      currents.push(current);
      if (p.path === "pointer") pointers.push(current ^ 0x0d01);
      if (p.path === "partial")
        pointers.push(((current & 0xff00) | (current & 1)) ^ 0x4c01);
      if (p.path === "opcode")
        opcodes.push((((current & 255) - 1) & 255) | 0x60);
    }
  const distinct = (v) => [...new Set(v)].sort((a, b) => a - b),
    call =
      p.path === "reject"
        ? currents.some((a) => a !== 0x101)
        : p.path === "complement"
          ? currents.some((a) => a === 0x101)
          : true;
  return {
    method:
      "Independent whole-word enumeration of original A=1..0101 and actual RHS=original AH, except independent same-mask overwrite. Original Z selects before current replacement; byte restore existentially preserves AL and new AH40, with explicit AND01 before pointer construction.",
    producer_support,
    selected_original_values: distinct(admitted),
    current_values: distinct(currents),
    pointer_values: distinct(pointers),
    opcode_values: distinct(opcodes),
    expected_call: call,
    expected_original_RTI: p.kind !== null,
    expected_child_RTS: call,
    expected_outer_RTL: call,
  };
}

const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
function state(g, address) {
  const s = at(g, address)[0];
  assert.ok(s, "Actual decoded " + address.toString(16));
  return s;
}
function contains(d, value) {
  let ref = d.root;
  for (let i = 0; ref > 1; i++) {
    assert(i < 8);
    const n = d.nodes[ref - 2];
    assert.ok(n);
    ref =
      n[
        1 +
          ((value >>> n[0]) & 1) +
          (d.width === 16 ? 2 * ((value >>> (n[0] + 8)) & 1) : 0)
      ];
  }
  return ref === 1;
}
function rawByte(f, k) {
  const value = f[k];
  return value === null
    ? (f.register_byte_facts?.[k] ?? { known_mask: 0, value: 0 })
    : { known_mask: 255, value };
}
function admits(f, width, value) {
  const fields = ["a_low", ...(width === 16 ? ["a_high"] : [])],
    keys = fields.map((k) => f.register_aliases?.[k] ?? k);
  for (const [i, k] of fields.entries()) {
    const b = rawByte(f, k);
    if ((((value >>> (8 * i)) ^ b.value) & b.known_mask) !== 0) return false;
  }
  if (width === 16 && keys[0] === keys[1] && (value & 255) !== value >>> 8)
    return false;
  for (const e of f.current_value_domains ?? []) {
    const positions = e.fields.map((k) => keys.indexOf(k));
    if (positions.every((p) => p < 0)) continue;
    if (positions.every((p) => p >= 0)) {
      const selected = positions.reduce(
        (out, p, i) => out | (((value >>> (8 * p)) & 255) << (8 * i)),
        0,
      );
      if (!contains(e.domain, selected)) return false;
    } else {
      const selected = positions.findIndex((p) => p >= 0),
        v = (value >>> (8 * positions[selected])) & 255;
      let possible = false;
      for (let other = 0; other < 256 && !possible; other++)
        possible = contains(
          e.domain,
          selected === 0 ? v | (other << 8) : other | (v << 8),
        );
      if (!possible) return false;
    }
  }
  return true;
}
function support(f, c) {
  let mask = 0;
  for (let row = 0; row < 16; row++) {
    if (!((f.condition_support?.allowed_mask ?? 65535) & (1 << row))) continue;
    if (c.c !== null && c.c !== Boolean(row & 1)) continue;
    if (
      Object.entries({ zero: 2, negative: 4, overflow: 8 }).some(
        ([k, b]) =>
          f.condition_flags[k] !== null &&
          f.condition_flags[k] !== Boolean(row & b),
      )
    )
      continue;
    mask |= 1 << row;
  }
  return mask;
}

const digests = [
  "343d3d0f5fa5374662e98495cc8c0d4a4f7ae748c2ee5c7ea3024186cd6eac4d",
  "dee5fd5dad21f168f726f5cf0d6c410f4dd91dd79050307abfa67ae7f68ebcff",
  "fd0a029164dcdd7bfd92ca3e286a387ff4e12891511567f11bf2425ee8c02f85",
  "f4de5500171496e55a60dff28310a888b59014e31038d29ff7bbff51184f5ba5",
  "8e385967ec7f4215efb9c4d2bc71a56547ed96b88ee7533770122eef1350de9b",
  "4b9bf15b6c083bba9d6e34694ed60e7410d4394d51045740a650625ce5831b77",
];
function zeroChoices(z, value, width, flags) {
  if (!("kind" in z)) return value === 0 ? 1 : 2;
  if (z.kind === "bit-test") {
    const mask = width ? 255 : 65535,
      ones = z.value & mask,
      possible = (z.value | ~z.known_mask) & mask;
    return (value & ones) !== 0 ? 2 : (value & possible) === 0 ? 1 : 3;
  }
  let choices = 1;
  for (let bit = 0; bit < 8; bit++) {
    const entry = z.tables[bit],
      table = Array.isArray(entry)
        ? entry[Number(bit === 6 ? flags.overflow : flags.negative)]
        : entry,
      row =
        ((value >>> bit) & 1) + (width ? 0 : 2 * ((value >>> (bit + 8)) & 1)),
      local = (table >>> (2 * row)) & 3;
    let next = 0;
    for (let a = 0; a < 2; a++)
      for (let b = 0; b < 2; b++)
        if (choices & (1 << a) && local & (1 << b)) next |= 1 << (a | b);
    choices = next;
  }
  return choices;
}
function verifyProducer(g, p, m, q) {
  const s = state(g, m.operation),
    f = s.facts,
    cv = s.facts_after.condition_value,
    read = s.data_reads[0],
    store = state(g, m.rhsStore);
  assert.equal(s.instruction.context_before.m, true);
  assert.equal(s.instruction.mnemonic, p.operation);
  assert.equal(s.instruction.context_before.c, false);
  assert.equal(
    support(s.facts_after, s.instruction.context_after),
    q.producer_support,
  );
  assert.ok(cv);
  assert.equal(cv.origin_state, s.index);
  assert.equal(cv.negative, false);
  assert.equal(cv.register, "a");
  assert.equal(cv.width, Boolean(p.independent));
  assert.equal(cv.operation_width, p.independent ? undefined : 8);
  assert.deepEqual(
    cv.value_snapshot,
    p.independent ? undefined : { known_mask: 0xfe00, value: 0 },
  );
  assert.ok(cv.zero);
  assert.equal(s.data_reads.length, 1);
  assert.equal(read.source, "ram");
  assert.equal(read.ram_offset, 0x900);
  assert.equal(read.value, null);
  assert.equal(read.write_index, store.ram_writes[0]);
  assert.deepEqual(
    g.ram_writes[read.write_index].byte_facts && {
      known_mask: g.ram_writes[read.write_index].byte_facts.known_mask,
      value: g.ram_writes[read.write_index].byte_facts.value,
    },
    { known_mask: 254, value: 0 },
  );
  if (p.independent) {
    const w = state(g, m.overwriteStore),
      physical = g.ram_writes[w.ram_writes[0]];
    assert.notEqual(physical.index, read.write_index);
    assert.equal(physical.cpu_address, 0x7e0900);
    assert.equal(
      g.ram_versions[w.facts_after.ram_version].origin_state,
      w.index,
    );
    assert.notEqual(f.register_ram_aliases?.a_high, 0x900);
  } else assert.equal(f.register_ram_aliases?.a_high, 0x900);
  for (let a = 0; a < 65536; a++)
    assert.equal(
      admits(f, 16, a),
      a >= 1 && a <= 0x101,
      p.name + " original physical pair " + a,
    );
  for (let a = 1; a <= 0x101; a++) {
    const expected = p.independent ? 1 | (a & 1 ? 2 : 0) : a === 0x101 ? 2 : 1;
    assert.equal(
      zeroChoices(cv.zero, a, cv.width, s.facts_after.condition_flags),
      expected,
      p.name + " retained original zero expression " + a,
    );
  }
  if (p.operation === "BIT") assert.deepEqual(s.ram_writes, []);
  else {
    assert.equal(s.ram_writes.length, 1);
    const w = g.ram_writes[s.ram_writes[0]];
    assert.equal(w.cpu_address, 0x900);
    assert.deepEqual(w.source, {
      kind: "read-modify-write",
      read_indices: [0],
    });
    assert.equal(w.state_index, s.index);
    assert.equal(w.definite, true);
  }
}
function verifyInterrupt(g, p, m, q) {
  const returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    ),
    rtis = returns.filter(
      (e) =>
        e.frame_index !== null && g.call_frames[e.frame_index].kind === "rti",
    );
  assert.equal(rtis.length, p.kind ? 1 : 0);
  if (!p.kind) return;
  const rti = state(g, m.rtiAt),
    edge = rtis[0],
    frame = g.call_frames[edge.frame_index],
    status = g.stack_bytes[edge.stack_reads[0]],
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    ),
    entry = g.states[frame.call_state],
    save = at(g, m.handlerAt)
      .concat(
        g.states.filter(
          (s) =>
            s.status === "decoded" &&
            s.address > m.handlerAt &&
            s.address < m.rtiAt,
        ),
      )
      .find((s) => s.instruction.mnemonic === "PHA"),
    pull = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.address >= m.handlerAt &&
        s.address < m.rtiAt &&
        s.instruction.mnemonic === "PLA",
    );
  assert.ok(outer);
  assert.equal(frame.parent_frame, outer.index);
  assert.equal(edge.from_state, rti.index);
  assert.equal(edge.target_address, m.interruptAt);
  assert.deepEqual(edge.stack_reads, frame.stack_indices.toReversed());
  assert.equal(status.role, "interrupt-status");
  assert.equal(status.physical_address, 0x1fea);
  assert.equal(status.origin_state, frame.call_state);
  assert.equal(entry.interrupt_kind, p.kind);
  assert.deepEqual(status.status_context, entry.context);
  assert.deepEqual(status.status_condition_flags, entry.facts.condition_flags);
  assert.equal(support(entry.facts, entry.context), q.producer_support);
  assert.equal(rti.data_reads[0].source, "ram");
  assert.equal(rti.data_reads[0].ram_offset, 0x1fea);
  assert.deepEqual(g.ram_writes[rti.data_reads[0].write_index].source, {
    kind: "stack",
    stack_index: status.index,
  });
  assert.ok(save);
  assert.ok(pull);
  assert.equal(save.instruction.context_before.m, p.save === "low");
  assert.equal(pull.instruction.context_before.m, p.save === "low");
  assert.deepEqual(
    pull.data_reads.map((r) => r.write_index),
    save.ram_writes.toReversed(),
  );
  assert.equal(save.ram_writes.length, p.save === "low" ? 1 : 2);
  assert.equal(
    support(rti.facts_after, rti.instruction.context_after),
    q.producer_support,
  );
  assert.equal(rti.facts_after.d_value, 0x40);
  assert.equal(rti.facts_after.dbr_value, 0x77);
  const cv = rti.facts_after.condition_value;
  assert.ok(cv);
  if (p.save === "low") {
    assert.equal(rti.facts_after.a_high, 0x40);
    assert.equal(cv.register, null);
    assert.deepEqual(cv.byte_sources, { low: "a_low", high: null });
    assert.equal(cv.width, false);
    assert.equal(cv.operation_width, 8);
    assert.deepEqual(cv.value_snapshot, { known_mask: 0xfe00, value: 0 });
  } else {
    assert.equal(cv.register, "a");
    assert.equal(cv.width, Boolean(p.independent));
    assert.equal(cv.operation_width, p.independent ? undefined : 8);
  }
}
function verifySelected(g, p, m, q) {
  const next = state(g, m.historyBranch + 3);
  if (p.save === "low") {
    assert.equal(next.facts.a_high, 0x40);
    assert.ok(admits(next.facts, 16, 0x4001));
    for (let a = 0; a < 65536; a++)
      if (admits(next.facts, 16, a))
        assert.equal(
          a & 0xff01,
          0x4001,
          p.name + " lost original high must not borrow replacement",
        );
    const projected = state(g, m.partialProjection);
    assert.equal(projected.facts_after.a_low, 1);
    assert.equal(projected.facts_after.a_high, 0x40);
  } else {
    const expected = new Set(q.current_values);
    for (let a = 0; a < 65536; a++)
      assert.equal(
        admits(next.facts, 16, a),
        expected.has(a),
        p.name + " selected original domain " + a,
      );
  }
  if (m.pointerStore !== undefined) {
    const s = state(g, m.pointerStore),
      writes = s.ram_writes.map((i) => g.ram_writes[i]);
    assert.deepEqual(
      writes.map((w) => [w.cpu_address, w.value]),
      [
        [0x7e1200, 0],
        [0x7e1201, 12],
      ],
    );
    assert.deepEqual(q.pointer_values, [0x0c00]);
  }
  if (m.opcodeStore !== undefined) {
    const s = state(g, m.opcodeStore),
      w = g.ram_writes[s.ram_writes[0]];
    assert.equal(s.facts.a_low, 0x60);
    assert.equal(w.cpu_address, 0x7e0c00);
    assert.equal(w.value, 0x60);
    assert.deepEqual(q.opcode_values, [0x60]);
  }
  if (m.queryBranch !== undefined) {
    const s = state(g, m.queryBranch),
      edge = g.edges.find(
        (e) => e.from_state === s.index && e.kind === "branch-taken",
      );
    assert.ok(edge);
    assert.equal(edge.admission, q.expected_call ? "followed" : "excluded");
  }
}
function verifyCalls(g, p, m, q) {
  const returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    ),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.ok(outer);
  assert.equal(at(g, m.callee).length > 0, q.expected_call);
  assert.equal(at(g, m.continuation).length > 0, q.expected_call);
  assert.equal(
    returns.some(
      (e) =>
        e.frame_index === outer.index && e.target_address === m.continuation,
    ),
    q.expected_call,
  );
  for (const call of at(g, m.childCall)) {
    const frame = g.call_frames.find((f) => f.call_state === call.index);
    assert.ok(frame);
    assert.equal(frame.kind, "rts");
    assert.equal(frame.parent_frame, outer.index);
    assert.equal(frame.return_address, m.childReturn);
    assert.ok(
      returns.some(
        (e) =>
          e.frame_index === frame.index && e.target_address === m.childReturn,
      ),
    );
    assert.equal(call.facts.x_value, 0);
    const edge = g.edges.find(
      (e) =>
        e.from_state === call.index &&
        e.kind === "call" &&
        e.admission === "followed",
    );
    assert.ok(edge);
    assert.notEqual(edge.pointer_index, null);
    const pointer = g.indirect_pointers[edge.pointer_index];
    assert.equal(pointer.state_index, call.index);
    assert.equal(pointer.base_address, 0x801200);
    assert.equal(pointer.x_value, 0);
    assert.equal(pointer.ram_version, call.facts_after.ram_version);
    assert.equal(call.ram_writes.length, 2);
    for (const index of call.ram_writes)
      assert.equal(g.ram_writes[index].source.kind, "stack");
    assert.equal(pointer.target_address, m.callee);
    assert.deepEqual(
      pointer.source_bytes.map((r) => [r.source, r.ram_offset, r.value]),
      [
        ["ram", 0x1200, 0],
        ["ram", 0x1201, 12],
      ],
    );
  }
  for (const s of at(g, m.callee)) {
    assert.equal(s.instruction.mnemonic, "RTS");
    const b = s.instruction.source_bytes[0];
    assert.equal(b.source, "ram");
    assert.equal(b.value, 0x60);
    assert.equal(g.ram_writes[b.write_index].cpu_address, 0x7e0c00);
    if (p.path === "opcode")
      assert.equal(
        g.ram_writes[b.write_index].state_index,
        state(g, m.opcodeStore).index,
      );
  }
}
const cutFields = {
  "bit-nmi-owned-word-pointer-discovery": "pointerStore",
  "tsb-irq-owned-word-ram-rts-discovery": "rtiAt",
  "trb-nmi-owned-word-impossible-cmp": "historyBranch",
};
export async function verifyPackageSnesBitHistoryCoordinates(
  invoke,
  workspace,
) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const f = fixture(p),
      path = join(
        workspace,
        "literal-bit-history-coordinates-" + p.name + suffix + ".smc",
      );
    await writeFile(path, f.bytes);
    const input = { path, roots: f.input.roots, max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(f.bytes).digest("hex");
    assert.equal(digest, digests[profiles.indexOf(p)]);
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), f.bytes);
    assert.equal(e.normalized_result.discovery.status, "derived");
    return { g: e.normalized_result.discovery, m: f.meta };
  };
  for (const p of profiles) {
    const q = integer(p);
    assert.equal(q.expected_call, p.expected_call);
    const { g, m } = await run(p);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyProducer(g, p, m, q);
    verifyInterrupt(g, p, m, q);
    verifySelected(g, p, m, q);
    verifyCalls(g, p, m, q);
    if (cutFields[p.name])
      cuts.push({ p, m, full: state(g, m[cutFields[p.name]]) });
  }
  for (const { p, m, full } of cuts)
    for (const after of [false, true]) {
      const budget = full.index + Number(after),
        { g } = await run(p, budget, "-cut-" + cutoff_workflows++),
        match = (s) =>
          s.address === full.address &&
          s.context.e === full.context.e &&
          s.context.m === full.context.m &&
          s.context.x === full.context.x &&
          s.context.c === full.context.c &&
          s.facts.stack_index === full.facts.stack_index;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(
        g.states.some((s) => s.status === "decoded" && match(s)),
        after,
      );
      if (!after)
        assert.ok(g.states.some((s) => s.status === "pending" && match(s)));
      assert.equal(at(g, m.continuation).length, 0);
    }
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
