import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const profiles = [
  {
    name: "byte-eor-partial-ram-range-cmp-fifteen-owned-nmi",
    operation: "EOR",
    width: 8,
    mode: "partial-range",
    constant: 15,
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "byte-ora-partial-ram-range-cmp-fifteen-owned-irq",
    operation: "ORA",
    width: 8,
    mode: "partial-range",
    constant: 15,
    kind: "irq",
    expected_call: false,
  },
  {
    name: "byte-and-partial-ram-high-range-cmp-fifteen-owned-nmi",
    operation: "AND",
    width: 8,
    mode: "partial-high-range",
    constant: 15,
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "word-eor-swapped-ram-self-cmp-one-owned-irq",
    operation: "EOR",
    width: 16,
    mode: "swapped-self",
    constant: 1,
    kind: "irq",
    expected_call: false,
  },
  {
    name: "byte-eor-partial-ram-old-x-zero-cmp-one-owned-nmi",
    operation: "EOR",
    width: 8,
    mode: "partial-copy",
    constant: 1,
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "byte-eor-hidden-high-sign-legal-owned-irq",
    operation: "EOR",
    width: 8,
    mode: "hidden",
    constant: 0x8000,
    kind: "irq",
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
    mark = (k) => (marks[k] = fun + body.length),
    word = p.width === 16,
    hidden = p.mode === "hidden";
  if (p.mode.startsWith("partial")) {
    mark("rhsSetupLoad");
    emit(0xaf, 0x42, 0x21, 0);
    mark("rhsMask");
    emit(0x29, 0x80);
    if (p.mode === "partial-high-range") {
      mark("rhsOr");
      emit(0x09, 0x7f);
    }
    mark("rhsStore");
    emit(0x8f, 0, 9, 0x7e);
  }
  if (hidden) {
    emit(0xc2, 0x20);
    mark("initialLoad");
    emit(0xa9, 1, 0x80, 0xe2, 0x20);
  } else {
    if (word) emit(0xc2, 0x20);
    mark("initialLoad");
    emit(0xaf, 0x40, 0x21, 0);
  }
  if (p.mode === "swapped-self") {
    mark("wordStore");
    emit(0x8f, 0, 9, 0x7e);
    mark("swap");
    emit(0xeb);
  }
  if (p.mode === "partial-copy") {
    mark("copy");
    emit(0xaa);
  }
  if (p.mode === "partial-range" || p.mode === "partial-high-range") {
    if (p.mode === "partial-high-range") {
      mark("inputHigh");
      emit(0x09, 0x80);
    }
    mark("maskedTest");
    emit(0x89, 15);
    mark("nonzeroBranch");
    emit(0xd0, 1, 0xdb);
    mark("upperCompare");
    emit(0xc9, p.mode === "partial-high-range" ? 0x8f : 15);
    mark("upperBranch");
    emit(0x90, 1, 0xdb);
  }
  mark("operation");
  if (hidden) emit(0x49, 1);
  else emit({ AND: 0x2f, ORA: 0x0f, EOR: 0x4f }[p.operation], 0, 9, 0x7e);
  if (p.mode === "partial-copy") {
    mark("copyCompare");
    emit(0xe0, 0);
    mark("zeroCopyBranch");
    emit(0xf0, 1, 0xdb);
  }
  if (hidden) emit(0xc2, 0x20);
  mark("finalCompare");
  emit(0xc9, p.constant & 255, ...(word || hidden ? [p.constant >>> 8] : []));
  if (hidden) emit(0xe2, 0x20);
  mark("queryBranch");
  emit(0xf0, 1, 0xdb, 0xa2, 0x20);
  mark("childCall");
  emit(0xfc, 0, 0x12);
  mark("childReturn");
  emit(0x6b, 0xdb);
  const handlerAt = 0x7f0e00,
    saved_width = word ? 16 : 8,
    handler = [
      0x48,
      0xf4,
      0x40,
      0,
      0x2b,
      0xe2,
      0x30,
      0xa9,
      0,
      0xeb,
      0xa2,
      0x55,
      0xa0,
      0x66,
      0xa9,
      0x77,
      0x48,
      0xab,
      0xa9,
      0x40,
      ...(word ? [0xc2, 0x20] : []),
      0x68,
      0x40,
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
        overflow: false,
      },
      interrupt_events: [{ before_address: marks.queryBranch, kind: p.kind }],
      hdma_events: [],
    },
    meta = {
      name: p.name,
      fun,
      body,
      handler,
      setup,
      handlerAt,
      savedA: handlerAt,
      restoreA: handlerAt + handler.length - 2,
      rtiAt: handlerAt + handler.length - 1,
      saved_width,
      outerCall,
      continuation,
      callee: 0x800c00,
      interruptAt: marks.queryBranch,
      rhsAddress: hidden ? null : 0x7e0900,
      ...marks,
    };
  return {
    bytes,
    input: { path: "", roots: [root], max_work_items: 256 },
    meta,
  };
}
function integer(p) {
  const word = p.width === 16,
    hidden = p.mode === "hidden",
    full = word ? 65535 : 255,
    sign = word ? 32768 : 128,
    selected = hidden
      ? [0x8001]
      : p.mode === "partial-copy"
        ? Array.from({ length: 256 }, (_, i) => i)
        : word
          ? Array.from({ length: 65536 }, (_, i) => i)
          : Array.from(
              { length: 14 },
              (_, i) => i + 1 + (p.mode === "partial-high-range" ? 128 : 0),
            ),
    image = new Set(),
    consumers = new Set(),
    witnesses = [];
  let operation_support = 0,
    final_support = 0,
    tuples = 0;
  for (const original of selected) {
    const a = hidden
        ? original & 255
        : p.mode === "swapped-self"
          ? ((original & 255) << 8) | (original >>> 8)
          : original,
      operands = hidden
        ? [1]
        : word
          ? [original]
          : p.operation === "AND"
            ? [127, 255]
            : [0, 128];
    for (const b of operands) {
      const result =
          (p.operation === "AND"
            ? a & b
            : p.operation === "ORA"
              ? a | b
              : a ^ b) & full,
        current = hidden ? (original & 0xff00) | result : result;
      operation_support |=
        1 << (2 * Number(result === 0) + 4 * Number(!!(result & sign)));
      image.add(current);
      tuples++;
      if (p.mode === "partial-copy" && original !== 0) continue;
      consumers.add(current);
      const mask = word || hidden ? 65535 : 255,
        cmp_sign = word || hidden ? 32768 : 128,
        r = (current - p.constant) & mask;
      final_support |=
        1 <<
        (Number(current >= p.constant) +
          2 * Number(r === 0) +
          4 * Number(!!(r & cmp_sign)));
      if (r === 0 && witnesses.length < 8)
        witnesses.push({ original, a, b, current });
    }
  }
  return {
    method:
      "Independent whole-integer AND/ORA/EOR images; RAM RHS choices independent except actual swapped-self physical identity; current-copy selector applied to original X, byte results preserve hidden high. CPU C/V before logical producer are false.",
    canonical_input_count: selected.length,
    tuples,
    image: [...image].sort((a, b) => a - b),
    consumer_values: [...consumers].sort((a, b) => a - b),
    operation_support,
    final_support,
    witnesses,
    expected_call: witnesses.length > 0,
    expected_original_RTI: true,
    expected_child_RTS: witnesses.length > 0,
    expected_outer_RTL: witnesses.length > 0,
  };
}

const literalSupports = [
  [17, 18],
  [17, 18],
  [17, 18],
  [21, 50],
  [21, 18],
  [4, 8],
];
const literalDigests = [
  "f3b698031d1b0a1690ff1de65e2ac1a44573ae4ae4ef48de546aa48fd3a3d81e",
  "0f6ef352bc967fbda7f023ca8e76a3f65f1c168a0443dca350aa29aa23192b20",
  "a79248a0e652bc251c288e981a207d0e9e5ae157372315ca8ff2b7338a23c01b",
  "bff769d6e1c2491270cbac85ff9818d4935519e3bd3b66806070117f7746d3aa",
  "32bc062d06eec8cb679f5caafa26f3fc51075d3619076f8428c60fd931d387c8",
  "85e6f4d62973dd67176816c36890e544cb1a013b971492b750f3dbd572d36a86",
];
function factsAt(g, address) {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  assert.ok(s, "Actual decoded " + address.toString(16));
  return s;
}
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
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
function rawByte(f, field) {
  const reg = field.split("_")[0],
    part = field.endsWith("_high") ? 1 : 0,
    value = reg === "a" ? f[field] : f[reg + "_value"];
  return value === null
    ? (f.register_byte_facts?.[field] ?? { known_mask: 0, value: 0 })
    : {
        known_mask: 255,
        value: reg === "a" ? value : (value >>> (8 * part)) & 255,
      };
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
      const word = positions.reduce(
        (out, p, i) => out | (((value >>> (8 * p)) & 255) << (8 * i)),
        0,
      );
      if (!contains(e.domain, word)) return false;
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
function membership(f, width, values, label) {
  const selected = new Set(values);
  for (let value = 0; value < (width === 8 ? 256 : 65536); value++)
    assert.equal(
      admits(f, width, value),
      selected.has(value),
      label + " " + value,
    );
}
function flagSupport(f, c) {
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
function comparisonSupport(s, p, q) {
  const raw = flagSupport(s.facts_after, s.instruction.context_after),
    predicate = s.facts_after.condition_compare,
    width = s.instruction.context_before.m ? 8 : 16,
    limit = 2 ** width,
    sign = limit / 2;
  assert.equal(raw, q.final_support, "finite comparison producer support");
  if (predicate === null) {
    assert.equal(p.mode, "hidden");
    return raw;
  }
  assert.equal(predicate.origin_state, s.index);
  assert.equal(predicate.register, "a");
  assert.equal(predicate.width, s.instruction.context_before.m);
  assert.equal(predicate.byte_sources, undefined);
  assert.equal(predicate.byte_swap, undefined);
  assert.deepEqual(predicate.operand, {
    known_mask: limit - 1,
    value: p.constant,
  });
  assert.deepEqual(predicate.active_flags, {
    negative: true,
    zero: false,
    carry: true,
  });
  assert.equal(s.facts_after.condition_support.origin_state, s.index);
  assert.equal(s.facts_after.condition_flags.zero, false);
  if (predicate.input_domain) assert.equal(predicate.input_domain.width, width);
  const actual = [],
    snapshot = predicate.input_snapshot ?? { known_mask: 0, value: 0 };
  let effective = 0;
  for (let value = 0; value < limit; value++) {
    if (((value ^ snapshot.value) & snapshot.known_mask) !== 0) continue;
    if (predicate.input_domain && !contains(predicate.input_domain, value))
      continue;
    actual.push(value);
    assert.equal(
      admits(s.facts, width, value),
      true,
      "real current comparison carrier",
    );
    const result = (value - p.constant) & (limit - 1),
      flags = {
        negative: Boolean(result & sign),
        zero: result === 0,
        carry: value >= p.constant,
      };
    for (let row = 0; row < 16; row++) {
      if (!(raw & (1 << row))) continue;
      if (
        Object.entries({ carry: 1, zero: 2, negative: 4 }).some(
          ([k, bit]) =>
            predicate.active_flags[k] && flags[k] !== Boolean(row & bit),
        )
      )
        continue;
      effective |= 1 << row;
    }
  }
  assert.deepEqual(
    actual,
    q.consumer_values,
    "original serialized comparison input domain and snapshot",
  );
  return effective;
}
function verifyStack(g, p, m, q) {
  const save = factsAt(g, m.savedA),
    pull = factsAt(g, m.restoreA),
    rti = factsAt(g, m.rtiAt),
    edge = g.edges.find(
      (e) =>
        e.from_state === rti.index &&
        e.kind === "return" &&
        e.admission === "followed",
    ),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.ok(edge);
  assert.ok(outer);
  assert.notEqual(edge.frame_index, null);
  const frame = g.call_frames[edge.frame_index],
    status = g.stack_bytes[edge.stack_reads[0]],
    entry = g.states[status.origin_state];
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
  assert.equal(rti.data_reads[0].source, "ram");
  assert.deepEqual(g.ram_writes[rti.data_reads[0].write_index].source, {
    kind: "stack",
    stack_index: status.index,
  });
  assert.equal(save.instruction.mnemonic, "PHA");
  assert.equal(pull.instruction.mnemonic, "PLA");
  assert.equal(save.instruction.context_before.m, m.saved_width === 8);
  assert.equal(pull.instruction.context_before.m, m.saved_width === 8);
  assert.equal(pull.data_reads.length, m.saved_width / 8);
  assert.deepEqual(
    pull.data_reads.map((r) => r.write_index),
    save.ram_writes.toReversed(),
  );
  for (const read of pull.data_reads) {
    assert.equal(read.source, "ram");
    const write = g.ram_writes[read.write_index];
    assert.equal(write.source.kind, "stack");
    const byte = g.stack_bytes[write.source.stack_index];
    assert.equal(byte.role, "data");
    assert.equal(byte.origin_state, save.index);
    assert.equal(byte.frame_index, null);
    assert.ok(byte.register_identity);
  }
  membership(
    rti.facts_after,
    p.width,
    q.consumer_values.map((v) => v & ((1 << p.width) - 1)),
    p.name + " actual restored data",
  );
  if (p.mode === "hidden") assert.equal(rti.facts_after.a_high, 0);
}
function verifyControl(g, p, m) {
  const branch = factsAt(g, m.queryBranch),
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    ),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    ),
    returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    );
  assert.ok(taken);
  assert.ok(outer);
  assert.equal(taken.admission, p.expected_call ? "followed" : "excluded");
  assert.equal(at(g, m.callee).length > 0, p.expected_call);
  assert.equal(at(g, m.continuation).length > 0, p.expected_call);
  assert.equal(
    returns.some(
      (e) =>
        e.frame_index === outer.index && e.target_address === m.continuation,
    ),
    p.expected_call,
  );
  for (const call of at(g, m.childCall)) {
    const frame = g.call_frames.find((f) => f.call_state === call.index);
    assert.ok(frame);
    assert.equal(frame.kind, "rts");
    assert.equal(frame.parent_frame, outer.index);
    assert.equal(frame.return_address, m.childReturn);
    assert(
      returns.some(
        (e) =>
          e.frame_index === frame.index && e.target_address === m.childReturn,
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
function verifyCopyRelation(f) {
  const pair = f.current_value_domains?.find(
    (e) =>
      e.fields.length === 2 &&
      e.fields.includes("a_low") &&
      e.fields.includes("x_low"),
  );
  assert.ok(pair, "EOR keeps actual old X low-seven-bit relation");
  const ab = rawByte(f, "a_low"),
    xb = rawByte(f, "x_low");
  for (let x = 0; x < 256; x++)
    for (let a = 0; a < 256; a++) {
      const value = pair.fields[0] === "a_low" ? a | (x << 8) : x | (a << 8),
        actual =
          ((a ^ ab.value) & ab.known_mask) === 0 &&
          ((x ^ xb.value) & xb.known_mask) === 0 &&
          contains(pair.domain, value);
      assert.equal(
        actual,
        ((a ^ x) & 127) === 0,
        "EOR actual A/X " + a + "/" + x,
      );
    }
}
function verifyRhs(g, p, m, s) {
  if (p.mode === "hidden") {
    assert.deepEqual(s.data_reads, []);
    return;
  }
  const store = factsAt(g, m.rhsStore ?? m.wordStore),
    word = p.width === 16;
  assert.equal(s.data_reads.length, word ? 2 : 1);
  for (const [i, read] of s.data_reads.entries()) {
    assert.equal(read.source, "ram");
    assert.equal(read.cpu_address, 0x7e0900 + i);
    assert.equal(read.ram_offset, 0x900 + i);
    assert.equal(read.value, null);
    assert.equal(read.write_index, store.ram_writes[i]);
    const writer = g.ram_writes[read.write_index];
    assert.equal(writer.cpu_address, 0x7e0900 + i);
    assert.equal(writer.value, null);
    assert.equal(writer.source.kind, "register");
    assert.equal(writer.source.register, "a");
    assert.equal(writer.source.part, i === 0 ? "low" : "high");
    if (word) assert.equal(writer.byte_facts, null);
    else {
      assert.equal(writer.byte_facts.known_mask, 127);
      assert.equal(writer.byte_facts.value, p.operation === "AND" ? 127 : 0);
    }
  }
  if (word) {
    assert.equal(s.facts.register_ram_aliases?.a_low, 0x901);
    assert.equal(s.facts.register_ram_aliases?.a_high, 0x900);
    assert.equal(s.facts_after.register_ram_aliases?.a_low, undefined);
    assert.equal(s.facts_after.register_ram_aliases?.a_high, undefined);
  }
}
function verifyImage(g, p, m, q) {
  const s = factsAt(g, m.operation),
    compare = factsAt(g, m.finalCompare),
    word = p.width === 16,
    hidden = p.mode === "hidden";
  assert.equal(s.instruction.mnemonic, p.operation);
  assert.equal(s.instruction.context_before.m, !word);
  assert.equal(s.instruction.context_before.c, false);
  assert.equal(s.instruction.context_after.c, false);
  assert.equal(s.facts_after.condition_flags.overflow, false);
  verifyRhs(g, p, m, s);
  let original;
  if (p.mode === "hidden") original = [1];
  else if (p.mode === "partial-copy")
    original = Array.from({ length: 256 }, (_, i) => i);
  else if (word) original = Array.from({ length: 65536 }, (_, i) => i);
  else
    original = Array.from(
      { length: 14 },
      (_, i) => i + 1 + (p.mode === "partial-high-range" ? 128 : 0),
    );
  membership(s.facts, p.width, original, p.name + " actual original A");
  membership(
    s.facts_after,
    p.width,
    q.image.map((v) => v & ((1 << p.width) - 1)),
    p.name + " exact logical result",
  );
  assert.equal(
    flagSupport(s.facts_after, s.instruction.context_after),
    q.operation_support,
    p.name + " logical C/N/Z/V",
  );
  assert.equal(compare.instruction.mnemonic, "CMP");
  assert.deepEqual(compare.data_reads, []);
  membership(
    compare.facts,
    word || hidden ? 16 : 8,
    q.consumer_values,
    p.name + " exact CMP input",
  );
  assert.equal(
    comparisonSupport(compare, p, q),
    q.final_support,
    p.name + " exact effective CMP flags",
  );
  if (p.mode === "partial-copy") {
    assert.equal(s.facts.register_aliases?.x_low, "a_low");
    verifyCopyRelation(s.facts_after);
    assert.equal(compare.facts.x_value, 0);
  }
  if (hidden) {
    assert.equal(s.facts.a_high, 0x80);
    assert.equal(s.facts_after.a_high, 0x80);
    assert.equal(s.facts_after.a_low, 0);
    assert.equal(compare.instruction.context_before.m, false);
  } else {
    const load = factsAt(g, m.initialLoad);
    assert.equal(load.instruction.mnemonic, "LDA");
    assert.deepEqual(
      load.data_reads.map((r) => r.cpu_address),
      word ? [0x2140, 0x2141] : [0x2140],
    );
    assert(load.data_reads.every((r) => r.value === null));
  }
}
const cutFields = {
  "byte-eor-partial-ram-range-cmp-fifteen-owned-nmi": "operation",
  "word-eor-swapped-ram-self-cmp-one-owned-irq": "operation",
  "byte-eor-partial-ram-old-x-zero-cmp-one-owned-nmi": "rtiAt",
};
export async function verifyPackageSnesLogicalImages(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const f = fixture(p),
      path = join(workspace, `literal-logical-images-${p.name}${suffix}.smc`);
    await writeFile(path, f.bytes);
    const input = { path, roots: f.input.roots, max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const hash = createHash("sha256").update(f.bytes).digest("hex");
    assert.equal(hash, literalDigests[profiles.indexOf(p)]);
    assert.equal(e.subject.digest.sha256, hash);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, hash);
    assert.deepEqual(await readFile(path), f.bytes);
    assert.equal(e.normalized_result.discovery.status, "derived");
    return { g: e.normalized_result.discovery, m: f.meta };
  };
  for (const p of profiles) {
    const q = integer(p),
      expected = literalSupports[profiles.indexOf(p)];
    assert.equal(q.operation_support, expected[0]);
    assert.equal(q.final_support, expected[1]);
    assert.equal(q.expected_call, p.expected_call);
    const { g, m } = await run(p);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyImage(g, p, m, q);
    verifyStack(g, p, m, q);
    verifyControl(g, p, m);
    if (cutFields[p.name])
      cuts.push({ p, m, full: factsAt(g, m[cutFields[p.name]]) });
  }
  for (const { p, m, full } of cuts)
    for (const after of [false, true]) {
      const budget = full.index + Number(after),
        { g } = await run(p, budget, `-cut-${cutoff_workflows++}`),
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
        assert(g.states.some((s) => s.status === "pending" && match(s)));
      assert.equal(at(g, m.continuation).length, 0);
    }
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
