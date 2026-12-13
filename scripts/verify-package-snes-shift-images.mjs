import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const profiles = [
  {
    name: "byte-asl-live-copy-x-zero-owned-nmi",
    operation: "ASL",
    width: 8,
    constant: 0,
    copy: true,
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "word-asl-range-one-fourteen-cmp-thirty-owned-irq",
    operation: "ASL",
    width: 16,
    constant: 30,
    range: [1, 14],
    kind: "irq",
    expected_call: false,
  },
  {
    name: "byte-rol-carry-one-range-cmp-thirtyone-owned-nmi",
    operation: "ROL",
    width: 8,
    constant: 31,
    range: [1, 14],
    carry_in: true,
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "word-ror-carry-one-zero-legal-owned-irq",
    operation: "ROR",
    width: 16,
    constant: 0x8000,
    range: [1, 14],
    carry_in: true,
    kind: "irq",
    expected_call: true,
  },
  {
    name: "byte-lsr-hidden-high-sign-legal-owned-nmi",
    operation: "LSR",
    width: 8,
    constant: 0x8000,
    hidden: true,
    kind: "nmi",
    expected_call: true,
  },
  {
    name: "byte-lsr-range-two-fourteen-cmp-zero-owned-irq",
    operation: "LSR",
    width: 8,
    constant: 0,
    range: [2, 14],
    kind: "irq",
    expected_call: false,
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
    immediate = (n) => [n & 255, ...(word ? [n >>> 8] : [])];
  if (p.hidden) {
    emit(0xc2, 0x20);
    mark("initialLoad");
    emit(0xa9, 1, 0x80, 0xe2, 0x20);
  } else {
    if (word) emit(0xc2, 0x20);
    mark("initialLoad");
    emit(0xaf, 0x40, 0x21, 0);
  }
  if (p.copy) {
    mark("copy");
    emit(0xaa);
  }
  if (p.range) {
    if (p.range[0] === 1) {
      mark("maskedTest");
      emit(0x89, ...immediate(15));
      mark("nonzeroBranch");
      emit(0xd0, 1, 0xdb);
    } else {
      mark("lowerCompare");
      emit(0xc9, ...immediate(p.range[0]));
      mark("lowerBranch");
      emit(0xb0, 1, 0xdb);
    }
    mark("upperCompare");
    emit(0xc9, ...immediate(p.range[1] + 1));
    mark("upperBranch");
    emit(0x90, 1, 0xdb);
  }
  if (p.carry_in !== undefined) {
    mark("selectCarry");
    emit(p.carry_in ? 0x38 : 0x18);
  }
  mark("operation");
  emit({ ASL: 0x0a, LSR: 0x4a, ROL: 0x2a, ROR: 0x6a }[p.operation]);
  if (p.copy) {
    mark("copyCompare");
    emit(0xe0, 0);
    mark("zeroCopyBranch");
    emit(0xf0, 1, 0xdb);
  }
  if (p.hidden) emit(0xc2, 0x20);
  mark("finalCompare");
  emit(0xc9, p.constant & 255, ...(word || p.hidden ? [p.constant >>> 8] : []));
  if (p.hidden) emit(0xe2, 0x20);
  mark("queryBranch");
  emit(p.copy ? 0xd0 : 0xf0, 1, 0xdb, 0xa2, 0x20);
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
      ...(saved_width === 16 ? [0xc2, 0x20] : []),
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
      ...marks,
    };
  return {
    bytes,
    input: { path: "", roots: [root], max_work_items: 256 },
    meta,
  };
}
function integer(p) {
  const width = p.width,
    full = width === 16 ? 65535 : 255,
    sign = width === 16 ? 32768 : 128,
    selected = p.hidden
      ? [0x8001]
      : p.copy
        ? Array.from({ length: 256 }, (_, i) => i)
        : Array.from(
            { length: p.range[1] - p.range[0] + 1 },
            (_, i) => p.range[0] + i,
          ),
    tuples = [],
    image = new Set();
  let operation_support = 0;
  for (const original of selected) {
    const a = original & full,
      cin = !!p.carry_in;
    let result, carry;
    if (p.operation === "ASL" || p.operation === "ROL") {
      result = ((a << 1) | (p.operation === "ROL" && cin ? 1 : 0)) & full;
      carry = !!(a & sign);
    } else {
      result = (a >>> 1) | (p.operation === "ROR" && cin ? sign : 0);
      carry = !!(a & 1);
    }
    const current = p.hidden ? (original & 0xff00) | result : result,
      row =
        Number(carry) +
        2 * Number(result === 0) +
        4 * Number(!!(result & sign));
    operation_support |= 1 << row;
    image.add(current);
    tuples.push({ original, current, carry, result, row });
  }
  const admitted = p.copy ? tuples.filter((t) => t.original === 0) : tuples,
    compare_full = width === 16 || p.hidden ? 65535 : 255,
    compare_sign = width === 16 || p.hidden ? 32768 : 128,
    witnesses = [];
  let final_support = 0;
  for (const t of admitted) {
    const r = (t.current - p.constant) & compare_full,
      row =
        Number(t.current >= p.constant) +
        2 * Number(r === 0) +
        4 * Number(!!(r & compare_sign));
    final_support |= 1 << row;
    if (p.copy ? r !== 0 : r === 0) witnesses.push(t);
  }
  return {
    method:
      "Independent whole-integer accumulator shifts/rotates; explicit incoming C, outgoing carry from original end bit, N/Z from active result width, V retained false; selected original-copy path separately qualified.",
    raw_inputs: p.hidden ? 1 : full + 1,
    selected,
    tuples,
    image: [...image].sort((a, b) => a - b),
    consumer_values: [...new Set(admitted.map((t) => t.current))].sort(
      (a, b) => a - b,
    ),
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
  [63, 8],
  [1, 16],
  [1, 16],
  [48, 10],
  [8, 8],
  [3, 2],
];
const literalDigests = [
  "f087964b8bd6b725bf3231df7f576c33fb6581f0cb3f91572a4377bbd75c6b47",
  "b1ceb055883c4684d6a373633900bd537144b027738e5139d73eb61881f51b11",
  "e304c2d62065f01e488296b5e4a53c43df70ae2886a0daeb120963e8143fbcb2",
  "ffba341e5268afa06df5a702c2fbb6f3c449474a090dce09e12c88c12487064e",
  "caa9ebcdf254a38029c6881e7db94b31a0340fa20ee7c0913e7d69bc3ad378d5",
  "addf52c29cf197bf14872ee14407c11b51ee540fa5a864bb1e82f332acb30f8f",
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
function copyRelation(f) {
  const pair = f.current_value_domains?.find(
    (e) =>
      e.fields.length === 2 &&
      e.fields.includes("a_low") &&
      e.fields.includes("x_low"),
  );
  assert.ok(pair, "ASL keeps actual surviving X input");
  for (let x = 0; x < 256; x++)
    for (let a = 0; a < 256; a++) {
      const value = pair.fields[0] === "a_low" ? a | (x << 8) : x | (a << 8);
      const ab = rawByte(f, "a_low"),
        xb = rawByte(f, "x_low");
      assert.equal(
        ((a ^ ab.value) & ab.known_mask) === 0 &&
          ((x ^ xb.value) & xb.known_mask) === 0 &&
          contains(pair.domain, value),
        a === ((x << 1) & 255),
        "ASL A/X " + a + "/" + x,
      );
    }
}
function verifyImage(g, p, m, q) {
  const operation = factsAt(g, m.operation),
    compare = factsAt(g, m.finalCompare);
  assert.equal(operation.instruction.mnemonic, p.operation);
  assert.equal(operation.instruction.context_before.m, p.width === 8);
  if (p.carry_in !== undefined)
    assert.equal(operation.instruction.context_before.c, p.carry_in);
  membership(
    operation.facts,
    p.width,
    q.selected.map((v) => v & ((1 << p.width) - 1)),
    p.name + " original input",
  );
  membership(
    operation.facts_after,
    p.width,
    q.image.map((v) => v & ((1 << p.width) - 1)),
    p.name + " finite result",
  );
  assert.equal(
    flagSupport(operation.facts_after, operation.instruction.context_after),
    q.operation_support,
    p.name + " active-width outgoing C/N/Z/V",
  );
  assert.equal(operation.facts_after.condition_flags.overflow, false);
  membership(
    compare.facts,
    p.hidden ? 16 : p.width,
    q.consumer_values,
    p.name + " final compare input",
  );
  assert.equal(
    flagSupport(compare.facts_after, compare.instruction.context_after),
    q.final_support,
    p.name + " exact comparison flags",
  );
  assert.deepEqual(compare.data_reads, []);
  if (p.copy) {
    assert.equal(operation.facts.register_aliases?.x_low, "a_low");
    copyRelation(operation.facts_after);
    assert.equal(compare.facts.x_value, 0);
  }
  if (p.hidden) {
    assert.equal(operation.facts.a_high, 0x80);
    assert.equal(operation.facts_after.a_high, 0x80);
    assert.equal(operation.facts_after.a_low, 0);
    assert.equal(compare.instruction.context_before.m, false);
  } else {
    const load = factsAt(g, m.initialLoad);
    assert.equal(load.instruction.mnemonic, "LDA");
    assert.deepEqual(
      load.data_reads.map((r) => r.cpu_address),
      p.width === 16 ? [0x2140, 0x2141] : [0x2140],
    );
    assert(load.data_reads.every((r) => r.value === null));
  }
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
  if (p.hidden) assert.equal(rti.facts_after.a_high, 0);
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
const cutFields = {
  "byte-asl-live-copy-x-zero-owned-nmi": "operation",
  "byte-rol-carry-one-range-cmp-thirtyone-owned-nmi": "operation",
  "byte-lsr-range-two-fourteen-cmp-zero-owned-irq": "rtiAt",
};
export async function verifyPackageSnesShiftImages(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const f = fixture(p),
      path = join(workspace, `literal-shift-images-${p.name}${suffix}.smc`);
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
