import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const profiles = [
  {
    name: "byte-bit-physical-hidden-ah-nmi",
    operation: "BIT",
    mode: "direct",
    upper: 0x101,
    carry: false,
    old_v: true,
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "byte-tsb-physical-hidden-ah-irq",
    operation: "TSB",
    mode: "direct",
    upper: 0x101,
    carry: true,
    old_v: true,
    kind: "irq",
    expected_call: false,
  },
  {
    name: "byte-trb-physical-hidden-ah-nmi",
    operation: "TRB",
    mode: "direct",
    upper: 0x101,
    carry: false,
    old_v: false,
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "byte-bit-wram-port-hidden-ah-irq",
    operation: "BIT",
    mode: "port",
    upper: 0x101,
    carry: true,
    old_v: true,
    kind: "irq",
    expected_call: false,
  },
  {
    name: "byte-bit-independent-same-mask-overwrite-irq",
    operation: "BIT",
    mode: "overwrite",
    upper: 0x101,
    carry: true,
    old_v: true,
    kind: "irq",
    expected_call: true,
  },
  {
    name: "byte-bit-domain-0101-legitimate-nmi",
    operation: "BIT",
    mode: "direct",
    upper: 0x102,
    carry: false,
    old_v: true,
    kind: "nmi",
    expected_call: true,
  },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, vs) => vs.flatMap((v, i) => store(a + i, v));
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
  emit(0xc9, p.upper & 255, p.upper >>> 8);
  mark("upperBranch");
  emit(0x90, 1, 0xdb);
  emit(0xe2, 0x20);
  mark("swapToHigh");
  emit(0xeb);
  mark("rhsStore");
  emit(0x8f, 0, 9, 0x7e);
  mark("swapBack");
  emit(0xeb);
  if (p.mode === "overwrite") {
    emit(0xc2, 0x20);
    mark("saveOriginalA");
    emit(0x48, 0xe2, 0x20);
    mark("independentLoad");
    emit(0xaf, 0x43, 0x21, 0);
    mark("independentMask");
    emit(0x29, 1);
    mark("overwriteStore");
    emit(0x8f, 0, 9, 0x7e, 0xc2, 0x20);
    mark("restoreOriginalA");
    emit(0x68, 0xe2, 0x20);
  }
  if (p.mode === "port") {
    mark("portLow");
    emit(0xa2, 0, 0x8e, 0x81, 0x21);
    mark("portMid");
    emit(0xa2, 9, 0x8e, 0x82, 0x21);
    mark("portHigh");
    emit(0xa2, 0, 0x8e, 0x83, 0x21);
  }
  mark("independentFlags");
  emit(0xa2, 0x20);
  mark("carryChoice");
  emit(p.carry ? 0x38 : 0x18);
  mark("operation");
  emit(
    { BIT: 0x2c, TSB: 0x0c, TRB: 0x1c }[p.operation],
    p.mode === "port" ? 0x80 : 0,
    p.mode === "port" ? 0x21 : 9,
  );
  mark("interruptAt");
  mark("queryBranch");
  emit(0xd0, 1, 0xdb, 0xa2, 0x20);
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
      ...marks,
    };
  return {
    bytes,
    input: {
      path: ".cache/sfc-hidden-ah-bit-public-" + p.name + ".smc",
      roots: [root],
      max_work_items: 256,
    },
    meta,
  };
}
function integer(p) {
  let producer_support = 0,
    ones = 255,
    zeros = 255,
    tuples = 0;
  const witnesses = [];
  for (let a = 1; a < p.upper; a++)
    for (const b of p.mode === "overwrite" ? [0, 1] : [a >>> 8]) {
      const low = a & 255,
        z = (low & b) === 0,
        n = false,
        v = p.operation === "BIT" ? false : p.old_v,
        row = Number(p.carry) + 2 * Number(z) + 4 * Number(n) + 8 * Number(v),
        written =
          p.operation === "TSB"
            ? low | b
            : p.operation === "TRB"
              ? b & ~low
              : null;
      producer_support |= 1 << row;
      tuples++;
      if (written !== null) {
        ones &= written;
        zeros &= ~written & 255;
      }
      if (!z && witnesses.length < 4)
        witnesses.push({ a, low, hidden_high: a >>> 8, b, row, written });
    }
  return {
    method:
      "Independent whole-word enumeration keeps original AL/AH relation. RAM RHS is actual hidden AH except independently overwritten same-mask control; byte tested AND and RMW payload are distinct. Memory BIT reads N/V from RHS0/1, TSB/TRB preserve old N/V/C.",
    original_word_interval: [1, p.upper - 1],
    rhs_relation:
      p.mode === "overwrite"
        ? "independent RAM byte 0/1"
        : "same physical original a_high",
    input_carry: p.carry,
    old_negative: false,
    old_overflow: p.old_v,
    producer_support,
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

const masks = [4, 0x800, 4, 8, 0xa, 5],
  digests = [
    "f8bc08ea5068db7aff5b2ad19fa94433c8212d8b924907481b983d216eb325a7",
    "f9e2c99bbb4e4a9c0fd3cb2a66e8e27659c54b17a415814c9684883762540992",
    "ab1533e4e943e1437010eccb3ca5673393f8a850ad8a5433aa7356e64676d7e8",
    "843755c8b94c13cbc0049d2053da8b4c671934709cc37654d7f877ea20ff3e48",
    "39370477278d16944c80dcf571c3d38d4930903df8eaa89e0778235e5a3d4cbc",
    "f45fc96ec0d0aedff751490d3c0a9dfaf3226c7df959e4f735d168dc4eff016a",
  ];
function verifyOriginal(g, p, m, s, q) {
  const flags = state(g, m.independentFlags),
    carry = state(g, m.carryChoice);
  assert.equal(s.instruction.mnemonic, p.operation);
  assert.equal(s.instruction.context_before.m, true);
  assert.equal(s.instruction.context_before.c, p.carry);
  assert.equal(s.instruction.context_after.c, p.carry);
  assert.equal(flags.instruction.mnemonic, "LDX");
  assert.equal(carry.instruction.mnemonic, p.carry ? "SEC" : "CLC");
  assert.equal(s.facts.x_value, 0x20);
  assert.equal(s.facts.condition_flags.negative, false);
  assert.equal(s.facts.condition_flags.zero, false);
  assert.equal(s.facts.condition_flags.overflow, p.old_v);
  for (let v = 0; v < 65536; v++) {
    const expected = v >= 1 && v < p.upper;
    assert.equal(
      admits(s.facts, 16, v),
      expected,
      p.name + " full originalAL/AH pair " + v,
    );
    assert.equal(
      admits(s.facts_after, 16, v),
      expected,
      p.name + " unchanged originalA " + v,
    );
  }
  assert.equal(s.facts_after.a_high, s.facts.a_high);
  assert.equal(s.facts_after.a_low, s.facts.a_low);
  const read = s.data_reads[0],
    store = state(g, m.rhsStore);
  assert.equal(s.data_reads.length, 1);
  assert.equal(read.source, p.mode === "port" ? "wram-port" : "ram");
  assert.equal(read.cpu_address, p.mode === "port" ? 0x2180 : 0x900);
  assert.equal(read.ram_offset, 0x900);
  assert.equal(read.value, null);
  assert.equal(
    read.write_index,
    store.ram_writes[0],
    "retained numeric partial-value witness",
  );
  const witness = g.ram_writes[read.write_index];
  assert.deepEqual(
    {
      known_mask: witness.byte_facts.known_mask,
      value: witness.byte_facts.value,
    },
    { known_mask: 254, value: 0 },
  );
  if (p.mode === "overwrite") {
    const w = state(g, m.overwriteStore),
      physical = g.ram_writes[w.ram_writes[0]],
      version = w.facts_after.ram_version,
      save = state(g, m.saveOriginalA),
      pull = state(g, m.restoreOriginalA);
    assert.equal(physical.cpu_address, 0x7e0900);
    assert.equal(physical.definite, true);
    assert.deepEqual(
      {
        known_mask: physical.byte_facts.known_mask,
        value: physical.byte_facts.value,
      },
      { known_mask: 254, value: 0 },
    );
    assert.notEqual(physical.index, witness.index);
    assert.notEqual(version, w.facts.ram_version);
    assert.equal(g.ram_versions[version].origin_state, w.index);
    assert.equal(s.facts.ram_version, version);
    assert.notEqual(
      s.facts.register_ram_aliases?.a_high,
      0x900,
      "same bits do not restore oldRAM identity",
    );
    assert.equal(save.instruction.context_before.m, false);
    assert.equal(pull.instruction.context_before.m, false);
    assert.deepEqual(
      pull.data_reads.map((r) => r.write_index),
      save.ram_writes.toReversed(),
    );
  } else
    assert.equal(
      s.facts.register_ram_aliases?.a_high,
      0x900,
      "real physicalAH selectedRAM equality",
    );
  if (p.mode === "port") {
    assert.equal(s.facts.wram_address_low, 0);
    assert.equal(s.facts.wram_address_mid, 9);
    assert.equal(s.facts.wram_address_high, 0);
    assert.equal(s.facts_after.wram_address_low, 1);
    assert.equal(s.facts_after.wram_address_mid, 9);
    assert.equal(s.facts_after.wram_address_high, 0);
  }
  assert.equal(
    support(s.facts_after, s.instruction.context_after),
    q.producer_support,
    p.name + " precise hiddenAH bit-test flags",
  );
  if (p.operation === "BIT") {
    assert.equal(s.facts_after.condition_flags.negative, false);
    assert.equal(s.facts_after.condition_flags.overflow, false);
  } else {
    assert.equal(s.facts_after.condition_flags.negative, false);
    assert.equal(s.facts_after.condition_flags.overflow, p.old_v);
  }
}
function verifyWrites(g, p, s, q) {
  if (p.operation === "BIT") {
    assert.deepEqual(s.ram_writes, []);
    return;
  }
  assert.equal(s.ram_writes.length, 1);
  const w = g.ram_writes[s.ram_writes[0]];
  assert.equal(w.cpu_address, 0x900);
  assert.equal(w.ram_offset, 0x900);
  assert.equal(w.state_index, s.index);
  assert.equal(w.definite, true);
  assert.equal(w.byte_index, 0);
  assert.deepEqual(w.source, { kind: "read-modify-write", read_indices: [0] });
  const b =
    w.value === null
      ? (w.byte_facts ?? { known_mask: 0, value: 0 })
      : { known_mask: 255, value: w.value };
  assert.deepEqual(
    { known_mask: b.known_mask, value: b.value },
    q.rmw_bits,
    "real payload differs from tested AND",
  );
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
  "byte-bit-physical-hidden-ah-nmi": ["operation", "decoded"],
  "byte-bit-wram-port-hidden-ah-irq": ["interruptAt", "interrupt-entry"],
  "byte-trb-physical-hidden-ah-nmi": ["rtiAt", "decoded"],
};
export async function verifyPackageSnesHiddenAhBit(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const f = fixture(p),
      path = join(
        workspace,
        "literal-hidden-ah-bit-" + p.name + suffix + ".smc",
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
    assert.equal(q.expected_call, p.expected_call);
    const { g, m } = await run(p);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    const s = state(g, m.operation);
    verifyOriginal(g, p, m, s, q);
    verifyWrites(g, p, s, q);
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
