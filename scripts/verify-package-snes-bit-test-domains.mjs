import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const profiles = [
  {
    name: "byte-bit-immediate-current-domain-nmi",
    operation: "BIT",
    mode: "immediate",
    width: 8,
    carry: false,
    old_v: false,
    kind: "nmi",
    legal: false,
  },
  {
    name: "word-bit-immediate-current-domain-irq",
    operation: "BIT",
    mode: "immediate",
    width: 16,
    carry: true,
    old_v: true,
    kind: "irq",
    legal: false,
  },
  {
    name: "byte-bit-memory-partial-rhs-domain-nmi",
    operation: "BIT",
    mode: "memory",
    width: 8,
    carry: true,
    old_v: false,
    kind: "nmi",
    legal: false,
  },
  {
    name: "word-bit-memory-partial-rhs-domain-irq",
    operation: "BIT",
    mode: "memory",
    width: 16,
    carry: false,
    old_v: false,
    kind: "irq",
    legal: false,
  },
  {
    name: "byte-tsb-partial-rhs-current-domain-nmi",
    operation: "TSB",
    mode: "memory",
    width: 8,
    carry: false,
    old_v: true,
    kind: "nmi",
    legal: false,
  },
  {
    name: "word-tsb-partial-rhs-current-domain-irq",
    operation: "TSB",
    mode: "memory",
    width: 16,
    carry: true,
    old_v: false,
    kind: "irq",
    legal: false,
  },
  {
    name: "byte-trb-partial-rhs-current-domain-nmi",
    operation: "TRB",
    mode: "memory",
    width: 8,
    carry: true,
    old_v: true,
    kind: "nmi",
    legal: false,
  },
  {
    name: "word-trb-zero-test-legal-domain-irq",
    operation: "TRB",
    mode: "memory",
    width: 16,
    carry: false,
    old_v: true,
    kind: "irq",
    legal: true,
  },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, vs) => vs.flatMap((v, i) => store(a + i, v));
function fixture(p) {
  const body = [],
    marks = {},
    fun = 0x808a80,
    word = p.width === 16,
    full = word ? 65535 : 255,
    half = word ? 32768 : 128,
    upper = word ? 32767 : 15,
    rhs_mask = word ? 32768 : 0xc0,
    rhs_or = p.legal ? 0 : upper,
    emit = (...v) => body.push(...v),
    mark = (k) => (marks[k] = fun + body.length),
    imm = (opcode, v) => emit(opcode, v & 255, ...(word ? [v >>> 8] : []));
  if (word) emit(0xc2, 0x20);
  if (p.mode === "memory") {
    mark("rhsLoad");
    emit(0xaf, 0x42, 0x21, 0);
    mark("rhsMask");
    imm(0x29, rhs_mask);
    if (rhs_or) {
      mark("rhsOr");
      imm(0x09, rhs_or);
    }
    mark("rhsStore");
    emit(0x8f, 0, 9, 0x7e);
  }
  mark("initialLoad");
  emit(0xaf, 0x40, 0x21, 0);
  mark("maskedTest");
  imm(0x89, upper);
  mark("nonzeroBranch");
  emit(0xd0, 1, 0xdb);
  mark("upperCompare");
  imm(0xc9, upper);
  mark("upperBranch");
  emit(0x90, 1, 0xdb);
  mark("independentFlags");
  emit(0xa2, 0x20);
  mark("carryChoice");
  emit(p.carry ? 0x38 : 0x18);
  mark("operation");
  if (p.mode === "immediate") imm(0x89, upper);
  else emit({ BIT: 0x2c, TSB: 0x0c, TRB: 0x1c }[p.operation], 0, 9);
  mark("interruptAt");
  mark("queryBranch");
  emit(0xf0, 1, 0xdb, 0xa2, 0x20);
  mark("childCall");
  emit(0xfc, 0, 0x12);
  mark("childReturn");
  emit(0x6b, 0xdb);
  const handlerAt = 0x7f0e00,
    handler = [
      0xf4, 0x40, 0, 0x2b, 0xe2, 0x30, 0xa9, 0, 0xeb, 0xa2, 0x55, 0xa0, 0x66,
      0xa9, 0x77, 0x48, 0xab, 0xa9, 0x40, 0x40,
    ],
    setup = [
      ...copy(0x7e1220, [0, 12]),
      ...copy(0x7e0c00, [0x60]),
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
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: p.old_v,
      },
      interrupt_events: [{ before_address: marks.interruptAt, kind: p.kind }],
      hdma_events: [],
    },
    meta = {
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
      full,
      half,
      upper,
      rhs_mask,
      rhs_or,
      ...marks,
    };
  return {
    bytes,
    input: {
      path: ".cache/sfc-bit-test-domain-public-" + p.name + ".smc",
      roots: [root],
      max_work_items: 256,
    },
    meta,
  };
}
function integer(p) {
  const full = 2 ** p.width - 1,
    half = 2 ** (p.width - 1),
    upper = p.width === 16 ? 32767 : 15,
    rhs_values =
      p.mode === "immediate"
        ? [upper]
        : p.width === 8
          ? [15, 79, 143, 207]
          : p.legal
            ? [0, 32768]
            : [32767, 65535],
    witnesses = [];
  let support = 0,
    ones = full,
    zeros = full,
    tuples = 0;
  for (let a = 1; a < upper; a++)
    for (const b of rhs_values) {
      const z = (a & b) === 0,
        n =
          p.operation === "BIT" && p.mode === "memory"
            ? Boolean(b & half)
            : false,
        v =
          p.operation === "BIT" && p.mode === "memory"
            ? Boolean(b & (half >>> 1))
            : p.old_v,
        row = Number(p.carry) + 2 * Number(z) + 4 * Number(n) + 8 * Number(v),
        value =
          p.operation === "TSB"
            ? (a | b) & full
            : p.operation === "TRB"
              ? b & ~a & full
              : null;
      support |= 1 << row;
      if (value !== null) {
        ones &= value;
        zeros &= ~value & full;
      }
      tuples++;
      if (z && witnesses.length < 4)
        witnesses.push({ a, b, row, written: value });
    }
  return {
    method:
      "Independent whole-integer BIT/TSB/TRB Z=(A&B)==0; memory BIT takes N/V from same actual RHS, immediate BIT and TSB/TRB preserve old N/V/C. RMW payload is separate from its zero-test expression.",
    input_interval: [1, upper - 1],
    input_carry: p.carry,
    old_negative: false,
    old_overflow: p.old_v,
    rhs_values,
    producer_support: support,
    rmw_bits:
      p.operation === "BIT" ? null : { known_mask: ones | zeros, value: ones },
    tuples,
    witnesses,
    expected_call: witnesses.length > 0,
    expected_original_RTI: true,
    expected_child_RTS: witnesses.length > 0,
    expected_outer_RTL: witnesses.length > 0,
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

const masks = [1, 0x200, 0x2222, 0x1100, 0x100, 2, 0x200, 0x400],
  digests = [
    "9894a084e9f82c6a0323eea460aeba0ff0ab6d49308d7cfc002d20640c12729b",
    "b71888826df19830476750e68b49eab07e6861a42aaa8dddb8076a4337999713",
    "6483e917338d3ebd57275edad9889be86e65965584ce6e31983f064704aeeca0",
    "94d258aac6af3f057dcbfbccfe86a36a308a7fae491a7cfde6fcd945da7380a8",
    "30fbcb6212b7a4ea700614dfc3d55453687231a64c499dbc00238f9d618ee8fa",
    "ef0a81bda074cf700d3642e2b8175fe425cf77614d3bc12a9e4fb57692e2331b",
    "5259735399dc073e230bc27510736dda9801c04f91831a686b1f1fffbf6dbc5f",
    "3605f478d4a58eda04c98b8b6b2cd9f5fb5915368f4f7e9a140abd7bb797aafb",
  ];
function verifyOperand(g, p, m, s) {
  if (p.mode === "immediate") {
    assert.deepEqual(s.data_reads, []);
    assert.deepEqual(s.ram_writes, []);
    assert.deepEqual(
      s.instruction.source_bytes.slice(1).map((b) => b.value),
      p.width === 16 ? [m.upper & 255, m.upper >>> 8] : [m.upper],
    );
    return;
  }
  const store = state(g, m.rhsStore);
  assert.equal(s.data_reads.length, p.width / 8);
  for (const [i, r] of s.data_reads.entries()) {
    assert.equal(r.source, "ram");
    assert.equal(r.cpu_address, 0x900 + i);
    assert.equal(r.ram_offset, 0x900 + i);
    assert.equal(r.write_index, store.ram_writes[i]);
    const w = g.ram_writes[r.write_index];
    assert.equal(w.cpu_address, 0x7e0900 + i);
    assert.equal(w.source.kind, "register");
    assert.equal(w.source.register, "a");
    assert.equal(w.source.part, i === 0 ? "low" : "high");
    if (p.width === 8) {
      assert.equal(r.value, null);
      assert.deepEqual(
        { known_mask: w.byte_facts.known_mask, value: w.byte_facts.value },
        { known_mask: 0x3f, value: 15 },
      );
    } else if (i === 0) assert.equal(r.value, p.legal ? 0 : 255);
    else {
      assert.equal(r.value, null);
      assert.deepEqual(
        { known_mask: w.byte_facts.known_mask, value: w.byte_facts.value },
        { known_mask: 127, value: p.legal ? 0 : 127 },
      );
    }
  }
}
function verifyWrites(g, p, m, s, q) {
  if (p.operation === "BIT") {
    assert.deepEqual(s.ram_writes, []);
    return;
  }
  const writes = s.ram_writes.map((i) => g.ram_writes[i]);
  assert.deepEqual(
    writes.map((w) => w.cpu_address),
    p.width === 16 ? [0x901, 0x900] : [0x900],
  );
  let known_mask = 0,
    value = 0;
  for (const w of writes) {
    assert.equal(w.state_index, s.index);
    assert.equal(w.definite, true);
    assert.equal(w.ram_offset, w.cpu_address);
    assert.deepEqual(w.source, {
      kind: "read-modify-write",
      read_indices: Array.from({ length: p.width / 8 }, (_, i) => i),
    });
    const b =
      w.value === null ? w.byte_facts : { known_mask: 255, value: w.value };
    assert.ok(b);
    known_mask |= b.known_mask << (8 * w.byte_index);
    value |= b.value << (8 * w.byte_index);
    if (w.byte_facts) {
      assert.equal(w.byte_facts.origin_state, s.index);
      assert.equal(w.byte_facts.origin_byte, w.byte_index);
    }
  }
  assert.deepEqual(
    { known_mask, value },
    q.rmw_bits,
    p.name + " RMW payload independent of zero flag",
  );
}
function verifyProducer(g, p, m, q) {
  const s = state(g, m.operation),
    flags = state(g, m.independentFlags),
    carry = state(g, m.carryChoice);
  assert.equal(s.instruction.mnemonic, p.operation);
  assert.equal(s.instruction.context_before.m, p.width === 8);
  assert.equal(s.instruction.context_before.c, p.carry);
  assert.equal(s.instruction.context_after.c, p.carry);
  assert.equal(s.facts.decimal_mode, false);
  assert.equal(flags.instruction.mnemonic, "LDX");
  assert.deepEqual(
    flags.instruction.source_bytes.map((b) => b.value),
    [0xa2, 0x20],
  );
  assert.equal(carry.instruction.mnemonic, p.carry ? "SEC" : "CLC");
  assert.equal(s.facts.condition_flags.negative, false);
  assert.equal(s.facts.condition_flags.zero, false);
  assert.equal(s.facts.condition_flags.overflow, p.old_v);
  assert.equal(s.facts.x_value, 0x20);
  for (let v = 0; v <= m.full; v++) {
    const expected = v >= q.input_interval[0] && v <= q.input_interval[1];
    assert.equal(
      admits(s.facts, p.width, v),
      expected,
      p.name + " original A " + v,
    );
    assert.equal(
      admits(s.facts_after, p.width, v),
      expected,
      p.name + " unchanged A " + v,
    );
  }
  for (const k of ["a_low", "a_high"]) {
    assert.equal(s.facts_after[k], s.facts[k]);
    assert.deepEqual(
      s.facts_after.register_byte_facts?.[k],
      s.facts.register_byte_facts?.[k],
    );
  }
  verifyOperand(g, p, m, s);
  verifyWrites(g, p, m, s, q);
  assert.equal(s.facts_after.condition_flags.zero, p.legal);
  assert.equal(
    support(s.facts_after, s.instruction.context_after),
    q.producer_support,
    p.name + " exact finite BIT-family flags",
  );
  if (p.operation !== "BIT" || p.mode === "immediate") {
    assert.equal(s.facts_after.condition_flags.negative, false);
    assert.equal(s.facts_after.condition_flags.overflow, p.old_v);
  } else if (p.width === 16) {
    assert.equal(s.facts_after.condition_flags.negative, null);
    assert.equal(s.facts_after.condition_flags.overflow, true);
  } else {
    assert.equal(s.facts_after.condition_flags.negative, null);
    assert.equal(s.facts_after.condition_flags.overflow, null);
  }
}
function verifySavedP(g, p, m, q) {
  const rti = state(g, m.rtiAt),
    edge = g.edges.find(
      (e) =>
        e.from_state === rti.index &&
        e.kind === "return" &&
        e.admission === "followed",
    );
  assert.ok(edge);
  assert.notEqual(edge.frame_index, null);
  const frame = g.call_frames[edge.frame_index],
    status = g.stack_bytes[edge.stack_reads[0]],
    entry = g.states[status.origin_state],
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.ok(outer);
  assert.equal(frame.kind, "rti");
  assert.equal(frame.parent_frame, outer.index);
  assert.equal(edge.target_address, m.interruptAt);
  assert.deepEqual(edge.stack_reads, frame.stack_indices.toReversed());
  assert.equal(status.role, "interrupt-status");
  assert.equal(status.physical_address, 0x1fea);
  assert.equal(status.origin_state, frame.call_state);
  assert.equal(entry.status, "interrupt-entry");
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
  assert.equal(rti.facts_after.condition_compare, null);
  assert.equal(
    rti.facts_after.condition_value,
    null,
    "all original result carriers destroyed",
  );
  assert.equal(rti.facts_after.a_low, 0x40);
  assert.equal(rti.facts_after.a_high, 0);
  assert.equal(rti.facts_after.x_value, 0x55);
  assert.equal(rti.facts_after.y_value, 0x66);
  assert.equal(rti.facts_after.d_value, 0x40);
  assert.equal(rti.facts_after.dbr_value, 0x77);
  assert.equal(
    support(rti.facts_after, rti.instruction.context_after),
    q.producer_support,
    "original P alone retains full arithmetic flag image",
  );
  assert.equal(rti.facts_after.decimal_mode, false);
}
function verifyControl(g, p, m, q) {
  const s = state(g, m.queryBranch),
    taken = g.edges.find(
      (e) => e.from_state === s.index && e.kind === "branch-taken",
    ),
    returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    ),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.ok(taken);
  assert.ok(outer);
  assert.equal(taken.admission, q.expected_call ? "followed" : "excluded");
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
    const f = g.call_frames.find((f) => f.call_state === call.index);
    assert.ok(f);
    assert.equal(f.kind, "rts");
    assert.equal(f.parent_frame, outer.index);
    assert.equal(f.return_address, m.childReturn);
    assert(
      returns.some(
        (e) => e.frame_index === f.index && e.target_address === m.childReturn,
      ),
    );
  }
  for (const s of at(g, m.callee)) {
    assert.equal(s.instruction.mnemonic, "RTS");
    const b = s.instruction.source_bytes[0];
    assert.equal(b.source, "ram");
    assert.equal(b.value, 0x60);
    assert.equal(g.ram_writes[b.write_index].cpu_address, 0x7e0c00);
  }
}
const cutFields = {
  "byte-bit-immediate-current-domain-nmi": ["operation", "decoded"],
  "word-bit-memory-partial-rhs-domain-irq": ["interruptAt", "interrupt-entry"],
  "word-tsb-partial-rhs-current-domain-irq": ["operation", "decoded"],
  "byte-trb-partial-rhs-current-domain-nmi": ["rtiAt", "decoded"],
};
export async function verifyPackageSnesBitTestDomains(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const f = fixture(p),
      path = join(
        workspace,
        "literal-bit-test-domains-" + p.name + suffix + ".smc",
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
    assert.equal(q.producer_support, masks[profiles.indexOf(p)]);
    assert.equal(q.expected_call, p.legal);
    const { g, m } = await run(p);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyProducer(g, p, m, q);
    verifySavedP(g, p, m, q);
    verifyControl(g, p, m, q);
    if (cutFields[p.name]) {
      const [field, status] = cutFields[p.name],
        full = g.states.find(
          (s) => s.address === m[field] && s.status === status,
        );
      assert.ok(full);
      cuts.push({ p, m, full });
    }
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
        g.states.some((s) => s.status === full.status && match(s)),
        after,
      );
      if (!after)
        assert(g.states.some((s) => s.status === "pending" && match(s)));
      assert.equal(at(g, m.continuation).length, 0);
    }
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
