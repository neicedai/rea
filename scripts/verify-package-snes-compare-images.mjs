import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const profiles = [
  {
    name: "byte-cmp-finite-image-saved-p-only-nmi",
    register: "a",
    width: 8,
    kind: "nmi",
    old_v: false,
    legal: false,
  },
  {
    name: "byte-cpx-finite-image-saved-p-only-irq",
    register: "x",
    width: 8,
    kind: "irq",
    old_v: false,
    legal: false,
  },
  {
    name: "byte-cpy-finite-image-saved-p-only-nmi",
    register: "y",
    width: 8,
    kind: "nmi",
    old_v: false,
    legal: false,
  },
  {
    name: "word-cmp-finite-hole-image-saved-p-only-irq",
    register: "a",
    width: 16,
    kind: "irq",
    old_v: false,
    legal: false,
  },
  {
    name: "byte-cmp-old-v-true-image-saved-p-only-nmi",
    register: "a",
    width: 8,
    kind: "nmi",
    old_v: true,
    legal: false,
  },
  {
    name: "byte-cmp-carry-nonnegative-legal-saved-p-only-irq",
    register: "a",
    width: 8,
    kind: "irq",
    old_v: false,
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
    constant = word ? 32767 : 15,
    emit = (...v) => body.push(...v),
    mark = (k) => (marks[k] = fun + body.length),
    imm = (opcode, v) => emit(opcode, v & 255, ...(word ? [v >>> 8] : []));
  if (word) emit(0xc2, 0x20);
  mark("rhsLoad");
  emit(0xaf, 0x42, 0x21, 0);
  mark("rhsMask");
  imm(0x29, half);
  mark("rhsStore");
  emit(0x8f, 0, 9, 0x7e);
  mark("initialLoad");
  emit(0xaf, 0x40, 0x21, 0);
  mark("maskedTest");
  imm(0x89, constant);
  mark("nonzeroBranch");
  emit(0xd0, 1, 0xdb);
  mark("upperCompare");
  imm(0xc9, constant);
  mark("upperBranch");
  emit(0x90, 1, 0xdb);
  mark("imageOperation");
  emit(0x4f, 0, 9, 0x7e);
  if (p.register !== "a") {
    mark("copy");
    emit(p.register === "x" ? 0xaa : 0xa8);
  }
  mark("comparison");
  imm({ a: 0xc9, x: 0xe0, y: 0xc0 }[p.register], constant);
  mark("interruptAt");
  if (p.old_v) {
    mark("overflowBranch");
    emit(0x70, 1, 0xdb);
  }
  mark("carryBranch");
  emit(0xb0, 1, 0xdb);
  mark("negativeBranch");
  emit(p.legal ? 0x10 : 0x30, 1, 0xdb);
  emit(0xa2, 0x20);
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
      constant,
      full,
      half,
      ...marks,
    };
  return {
    bytes,
    input: {
      path: ".cache/sfc-compare-image-public-" + p.name + ".smc",
      roots: [root],
      max_work_items: 256,
    },
    meta,
  };
}
function integer(p) {
  const full = p.width === 16 ? 65535 : 255,
    half = (full + 1) / 2,
    constant = p.width === 16 ? 32767 : 15,
    values = new Set(),
    witnesses = [];
  let support = 0,
    tuples = 0;
  for (let a = 1; a < constant; a++)
    for (const b of [0, half]) {
      const value = a ^ b,
        result = (value - constant) & full,
        row =
          Number(value >= constant) +
          2 * Number(result === 0) +
          4 * Number(Boolean(result & half)) +
          8 * Number(p.old_v);
      values.add(value);
      support |= 1 << row;
      tuples++;
      const admitted =
        Boolean(row & 1) &&
        (p.legal ? !Boolean(row & 4) : Boolean(row & 4)) &&
        (!p.old_v || Boolean(row & 8));
      if (admitted && witnesses.length < 4)
        witnesses.push({ a, b, value, result, row });
    }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    method:
      "Independent whole-integer finite logical image, CMP unsigned carry/subtraction sign/zero, and unchanged old V; interrupt handler destroys all compared register carriers but authentic original P survives.",
    input_intervals: [
      [1, constant - 1],
      [half + 1, half + constant - 1],
    ],
    input_count: sorted.length,
    tuples,
    comparison_support: support,
    expected_call: witnesses.length > 0,
    expected_original_RTI: true,
    expected_child_RTS: witnesses.length > 0,
    expected_outer_RTL: witnesses.length > 0,
    witnesses,
  };
}
const digests = [
  "392ed11a36fb04c7b24ca95f203efa3e9a2947366fa2b24693c465c8f73b126d",
  "8e3dc1315ede1e2097ac3229e1d54de0e7a21e0fe6794055e638cc536a75ec62",
  "2cfc2da7f4c5b90ec0a8d59568158ad7d73ec51f911bad6a43c0500311b0d9a1",
  "4340174728c40feb21a61db510217559a296ea14d2fee85811958e37119b308b",
  "1f128db96ad6e2fe39db0123f96c8ce07a35ec062b6e412f4c1b3a052354950e",
  "41f4d5c06f688bec0a568b3f30a744514fb122f26542eb9908b8fb1d76d707a2",
];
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
  const [reg, part] = k.split("_"),
    value = reg === "a" ? f[k] : f[reg + "_value"];
  return value === null
    ? (f.register_byte_facts?.[k] ?? { known_mask: 0, value: 0 })
    : {
        known_mask: 255,
        value:
          reg === "a" ? value : (value >>> (part === "high" ? 8 : 0)) & 255,
      };
}
function admits(f, reg, width, value) {
  const fields = [reg + "_low", ...(width === 16 ? [reg + "_high"] : [])],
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
function verifyProducer(g, p, m, q) {
  const s = state(g, m.comparison),
    image = state(g, m.imageOperation);
  assert.equal(
    s.instruction.mnemonic,
    { a: "CMP", x: "CPX", y: "CPY" }[p.register],
  );
  assert.equal(
    s.instruction.context_before[p.register === "a" ? "m" : "x"],
    p.width === 8,
  );
  assert.deepEqual(s.data_reads, []);
  assert.deepEqual(
    s.instruction.source_bytes.slice(1).map((b) => b.value),
    p.width === 16 ? [m.constant & 255, m.constant >>> 8] : [m.constant],
  );
  assert.equal(s.facts.condition_flags.overflow, p.old_v);
  for (let v = 0; v <= m.full; v++) {
    const expected = q.input_intervals.some(([lo, hi]) => v >= lo && v <= hi);
    assert.equal(
      admits(s.facts, p.register, p.width, v),
      expected,
      p.name + " actual compared value " + v,
    );
    assert.equal(
      admits(image.facts_after, "a", p.width, v),
      expected,
      p.name + " actual logical image " + v,
    );
  }
  if (p.register !== "a") {
    const copy = state(g, m.copy);
    assert.equal(copy.instruction.mnemonic, p.register === "x" ? "TAX" : "TAY");
    assert.equal(
      copy.facts_after.register_aliases?.[p.register + "_low"],
      "a_low",
    );
  }
  assert.equal(s.facts_after.condition_flags.zero, false);
  assert.equal(s.facts_after.condition_flags.overflow, p.old_v);
  assert.equal(
    support(s.facts_after, s.instruction.context_after),
    q.comparison_support,
    p.name + " finite CMP C/N/Z and unchanged V",
  );
  assert.equal(s.facts_after.condition_support.origin_state, s.index);
  const rhs = state(g, m.rhsStore);
  assert.equal(image.data_reads.length, p.width / 8);
  for (const [i, r] of image.data_reads.entries()) {
    assert.equal(r.source, "ram");
    assert.equal(r.cpu_address, 0x7e0900 + i);
    assert.equal(r.ram_offset, 0x900 + i);
    assert.equal(r.write_index, rhs.ram_writes[i]);
    assert.equal(r.value, p.width === 16 && i === 0 ? 0 : null);
    const w = g.ram_writes[r.write_index];
    assert.equal(w.source.kind, "register");
    assert.equal(w.source.register, "a");
    assert.equal(w.source.part, i === 0 ? "low" : "high");
    if (r.value === null)
      assert.deepEqual(
        { known_mask: w.byte_facts.known_mask, value: w.byte_facts.value },
        { known_mask: 127, value: 0 },
      );
  }
}
function verifySavedP(g, p, m, q) {
  const rti = state(g, m.rtiAt),
    comparison = state(g, m.comparison),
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
  assert.equal(support(entry.facts, entry.context), q.comparison_support);
  assert.equal(rti.data_reads[0].source, "ram");
  assert.equal(rti.data_reads[0].ram_offset, 0x1fea);
  assert.deepEqual(g.ram_writes[rti.data_reads[0].write_index].source, {
    kind: "stack",
    stack_index: status.index,
  });
  assert.equal(
    rti.facts_after.condition_compare,
    null,
    "no original value carrier survives",
  );
  assert.equal(rti.facts_after.a_low, 0x40);
  assert.equal(rti.facts_after.a_high, 0);
  assert.equal(rti.facts_after.x_value, 0x55);
  assert.equal(rti.facts_after.y_value, 0x66);
  assert.equal(rti.facts_after.d_value, 0x40);
  assert.equal(rti.facts_after.dbr_value, 0x77);
  assert.equal(
    rti.facts.condition_flags.negative,
    false,
    "handler N is independently replaced",
  );
  assert.equal(rti.facts_after.condition_flags.negative, null);
  assert.equal(rti.facts_after.condition_flags.zero, false);
  assert.equal(rti.facts_after.condition_flags.overflow, p.old_v);
  assert.equal(
    support(rti.facts_after, rti.instruction.context_after),
    q.comparison_support,
    "saved P support survives all register replacements",
  );
  assert.equal(
    rti.facts_after.condition_support.origin_state,
    comparison.index,
  );
}
function verifyControl(g, p, m, q) {
  const branch = state(g, m.negativeBranch),
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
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
  assert.equal(branch.instruction.context_before.c, true);
  assert.equal(branch.facts.condition_flags.negative, false);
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
  if (p.old_v) {
    const v = state(g, m.overflowBranch),
      e = g.edges.find(
        (e) => e.from_state === v.index && e.kind === "branch-taken",
      );
    assert.equal(e.admission, "followed");
    assert.equal(v.facts.condition_flags.overflow, true);
  }
}
const cutFields = {
  "byte-cmp-finite-image-saved-p-only-nmi": ["comparison", "decoded"],
  "byte-cpx-finite-image-saved-p-only-irq": ["rtiAt", "decoded"],
  "word-cmp-finite-hole-image-saved-p-only-irq": [
    "interruptAt",
    "interrupt-entry",
  ],
};
export async function verifyPackageSnesCompareImages(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const f = fixture(p),
      path = join(
        workspace,
        "literal-compare-images-" + p.name + suffix + ".smc",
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
    assert.equal(q.comparison_support, p.old_v ? 0x1200 : 0x12);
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
