import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const profiles = [
  {
    name: "byte-adc-binary-partial-ram-finite-domain-nmi",
    operation: "ADC",
    width: 8,
    upper: 15,
    decimal: false,
    operand_base: 0x70,
    operand_variable: true,
    conditions: ["VS"],
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "byte-adc-decimal-partial-ram-finite-domain-irq",
    operation: "ADC",
    width: 8,
    upper: 15,
    decimal: true,
    operand_base: 0x1a,
    operand_variable: true,
    conditions: ["EQ"],
    kind: "irq",
    expected_call: false,
  },
  {
    name: "byte-sbc-binary-finite-domain-nmi",
    operation: "SBC",
    width: 8,
    upper: 15,
    decimal: false,
    operand_base: 15,
    operand_variable: false,
    conditions: ["CS", "VC"],
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "byte-sbc-decimal-finite-domain-irq",
    operation: "SBC",
    width: 8,
    upper: 15,
    decimal: true,
    operand_base: 128,
    operand_variable: false,
    conditions: ["EQ"],
    kind: "irq",
    expected_call: false,
  },
  {
    name: "word-adc-binary-finite-domain-nmi",
    operation: "ADC",
    width: 16,
    upper: 32767,
    decimal: false,
    operand_base: 32767,
    operand_variable: false,
    conditions: ["CC", "VC"],
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "word-adc-decimal-partial-ram-finite-domain-irq",
    operation: "ADC",
    width: 16,
    upper: 15,
    decimal: true,
    operand_base: 0x199a,
    operand_variable: true,
    conditions: ["EQ"],
    kind: "irq",
    expected_call: false,
  },
  {
    name: "word-sbc-binary-finite-domain-nmi",
    operation: "SBC",
    width: 16,
    upper: 32767,
    decimal: false,
    operand_base: 32768,
    operand_variable: false,
    conditions: ["EQ"],
    kind: "nmi",
    expected_call: false,
  },
  {
    name: "word-sbc-decimal-partial-ram-legal-domain-irq",
    operation: "SBC",
    width: 16,
    upper: 32767,
    decimal: true,
    operand_base: 32768,
    operand_variable: true,
    conditions: ["EQ"],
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
    word = p.width === 16,
    full = word ? 65535 : 255,
    half = word ? 32768 : 128,
    emit = (...v) => body.push(...v),
    mark = (k) => (marks[k] = fun + body.length),
    imm = (opcode, v) => emit(opcode, v & 255, ...(word ? [v >>> 8] : []));
  if (word) emit(0xc2, 0x20);
  if (p.operand_variable) {
    mark("operandLoad");
    emit(0xaf, word ? 0x42 : 0x43, 0x21, 0);
    mark("operandMask");
    imm(0x29, 1);
    mark("operandOr");
    imm(0x09, p.operand_base);
    mark("operandStore");
    emit(0x8f, 0x10, 9, 0x7e);
  }
  mark("imageRhsLoad");
  emit(0xaf, 0x42, 0x21, 0);
  mark("imageRhsMask");
  imm(0x29, half);
  mark("imageRhsStore");
  emit(0x8f, 0, 9, 0x7e);
  mark("initialLoad");
  emit(0xaf, 0x40, 0x21, 0);
  mark("maskedTest");
  imm(0x89, p.upper);
  mark("nonzeroBranch");
  emit(0xd0, 1, 0xdb);
  mark("upperCompare");
  imm(0xc9, p.upper);
  mark("upperBranch");
  emit(0x90, 1, 0xdb);
  mark("imageOperation");
  emit(0x4f, 0, 9, 0x7e);
  mark("independentFlags");
  emit(0xa2, 0x20);
  mark("carryChoice");
  emit(p.operation === "SBC" ? 0x38 : 0x18);
  mark("operation");
  if (p.operand_variable)
    emit(p.operation === "ADC" ? 0x6f : 0xef, 0x10, 9, 0x7e);
  else imm(p.operation === "ADC" ? 0x69 : 0xe9, p.operand_base);
  mark("interruptAt");
  const queryBranches = [];
  for (const condition of p.conditions) {
    const address = fun + body.length;
    queryBranches.push({ condition, address });
    emit(
      {
        CS: 0xb0,
        CC: 0x90,
        EQ: 0xf0,
        NE: 0xd0,
        MI: 0x30,
        PL: 0x10,
        VS: 0x70,
        VC: 0x50,
      }[condition],
      1,
      0xdb,
    );
  }
  mark("lastBranch");
  marks.lastBranch = queryBranches.at(-1).address;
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
      initial_decimal_mode: p.decimal,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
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
      queryBranches,
      ...marks,
    };
  return {
    bytes,
    input: {
      path: ".cache/sfc-arithmetic-domain-public-" + p.name + "-v2.smc",
      roots: [root],
      max_work_items: 256,
    },
    meta,
  };
}
function scalar(a, operand, carry, subtract, decimal, width) {
  const full = 2 ** width - 1,
    sign = 2 ** (width - 1);
  let result, overflow;
  if (!decimal) {
    result = subtract
      ? a - operand - Number(!carry)
      : a + operand + Number(carry);
    const sa = a & sign ? a - (full + 1) : a,
      sb = operand & sign ? operand - (full + 1) : operand,
      signed = subtract ? sa - sb - Number(!carry) : sa + sb + Number(carry);
    overflow = signed < -sign || signed >= sign;
    const value = result & full;
    return {
      value,
      row:
        Number(subtract ? result >= 0 : result > full) +
        2 * Number(value === 0) +
        4 * Number(Boolean(value & sign)) +
        8 * Number(overflow),
    };
  }
  const b = subtract ? operand ^ full : operand;
  result = (a & 15) + (b & 15) + Number(carry);
  if (subtract ? result <= 15 : result > 9) result += subtract ? -6 : 6;
  result = (a & 0xf0) + (b & 0xf0) + (result > 15 ? 16 : 0) + (result & 15);
  if (width === 16) {
    if (subtract ? result <= 255 : result > 0x9f)
      result += subtract ? -0x60 : 0x60;
    result =
      (a & 0xf00) + (b & 0xf00) + (result > 255 ? 256 : 0) + (result & 255);
    if (subtract ? result <= 0xfff : result > 0x9ff)
      result += subtract ? -0x600 : 0x600;
    result =
      (a & 0xf000) +
      (b & 0xf000) +
      (result > 0xfff ? 4096 : 0) +
      (result & 0xfff);
  }
  overflow = Boolean(~(a ^ b) & (a ^ result) & sign);
  if (subtract ? result <= full : result > (width === 8 ? 0x9f : 0x9fff))
    result += subtract
      ? width === 8
        ? -0x60
        : -0x6000
      : width === 8
        ? 0x60
        : 0x6000;
  const value = result & full;
  return {
    value,
    row:
      Number(result > full) +
      2 * Number(value === 0) +
      4 * Number(Boolean(value & sign)) +
      8 * Number(overflow),
  };
}
function integer(p) {
  const full = 2 ** p.width - 1,
    half = 2 ** (p.width - 1),
    operand_values = p.operand_variable
      ? [p.operand_base, p.operand_base | 1]
      : [p.operand_base],
    witnesses = [];
  let producer_support = 0,
    ones = full,
    zeros = full,
    tuples = 0;
  for (let base = 1; base < p.upper; base++)
    for (const high of [0, half])
      for (const b of operand_values) {
        const a = base ^ high,
          { value: result, row } = scalar(
            a,
            b,
            p.operation === "SBC",
            p.operation === "SBC",
            p.decimal,
            p.width,
          );
        producer_support |= 1 << row;
        ones &= result;
        zeros &= ~result & full;
        tuples++;
        const tests = {
          CS: Boolean(row & 1),
          CC: !(row & 1),
          EQ: Boolean(row & 2),
          NE: !(row & 2),
          MI: Boolean(row & 4),
          PL: !(row & 4),
          VS: Boolean(row & 8),
          VC: !(row & 8),
        };
        if (p.conditions.every((k) => tests[k]) && witnesses.length < 4)
          witnesses.push({ a, b, result, row });
      }
  return {
    method:
      "Independent full-width scalar binary/decimal arithmetic, including invalid BCD digits; current A finite intervals, RAM RHS choices independent, original C explicitly selected before operation.",
    input_intervals: [
      [1, p.upper - 1],
      [half + 1, half + p.upper - 1],
    ],
    input_carry: p.operation === "SBC",
    decimal: p.decimal,
    operand_values,
    producer_support,
    known_bits: { known_mask: ones | zeros, value: ones },
    tuples,
    witnesses,
    expected_call: witnesses.length > 0,
    expected_original_RTI: true,
    expected_child_RTS: witnesses.length > 0,
    expected_outer_RTL: witnesses.length > 0,
  };
}
const masks = [0x11, 3, 0x210, 0x102, 0x100a, 3, 0x1002, 0x110a],
  digests = [
    "5704760e74191cf152c551b10debcc1449ff53e6725e991d3832afdd70553a70",
    "5e3ff22488c4f8b6162fedbcc232131ef185980a791c02c08571aae1e0b7afd2",
    "cf99ce7c0950dcce0c31049ec44980055c2a811c59c084ac5b2e49b27c16958e",
    "307638c939356d42f8ed06a39db7f397c19b37ac0a7c18d3cacf1b4dd6ed40ab",
    "f8cbb5f6cdd9b3e980fde8d0194bdfc8464e79a009a971a861706ae5461b5121",
    "88ea6cbc74cb3002bb8ce3a4e0cc475b50c093972196d767608aeb4f092b62ce",
    "015e8e2982e114dd7d5f39e9466cb9afb3a8511f9741e0bdeef490d44fb3e5ce",
    "0bd10a6afe6f3a7015cd57e3e7314da95931ee565cf62e6176a151d0565001e0",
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
function verifyInputs(g, p, m, q) {
  const s = state(g, m.operation),
    flags = state(g, m.independentFlags),
    carry = state(g, m.carryChoice);
  assert.equal(s.instruction.mnemonic, p.operation);
  assert.equal(s.instruction.context_before.m, p.width === 8);
  assert.equal(s.instruction.context_before.c, q.input_carry);
  assert.equal(s.facts.decimal_mode, p.decimal);
  assert.equal(flags.instruction.mnemonic, "LDX");
  assert.deepEqual(
    flags.instruction.source_bytes.map((b) => b.value),
    [0xa2, 0x20],
  );
  assert.equal(
    carry.instruction.mnemonic,
    p.operation === "ADC" ? "CLC" : "SEC",
  );
  assert.equal(s.facts.condition_flags.negative, false);
  assert.equal(s.facts.condition_flags.zero, false);
  assert.equal(s.facts.x_value, 0x20);
  for (let v = 0; v <= m.full; v++)
    assert.equal(
      admits(s.facts, p.width, v),
      q.input_intervals.some(([lo, hi]) => v >= lo && v <= hi),
      p.name + " actual finite arithmetic input " + v,
    );
  if (p.operand_variable) {
    const store = state(g, m.operandStore);
    assert.equal(s.data_reads.length, p.width / 8);
    for (const [i, r] of s.data_reads.entries()) {
      assert.equal(r.source, "ram");
      assert.equal(r.cpu_address, 0x7e0910 + i);
      assert.equal(r.ram_offset, 0x910 + i);
      assert.equal(r.write_index, store.ram_writes[i]);
      const w = g.ram_writes[r.write_index];
      assert.equal(w.source.kind, "register");
      assert.equal(w.source.register, "a");
      assert.equal(w.source.part, i === 0 ? "low" : "high");
      if (i === 0) {
        assert.equal(r.value, null);
        assert.deepEqual(
          { known_mask: w.byte_facts.known_mask, value: w.byte_facts.value },
          { known_mask: 254, value: p.operand_base & 255 },
        );
      } else assert.equal(r.value, p.operand_base >>> 8);
    }
  } else {
    assert.deepEqual(s.data_reads, []);
    assert.deepEqual(
      s.instruction.source_bytes.slice(1).map((b) => b.value),
      p.width === 16
        ? [p.operand_base & 255, p.operand_base >>> 8]
        : [p.operand_base],
    );
  }
  const fields = ["a_low", ...(p.width === 16 ? ["a_high"] : [])];
  let known_mask = 0,
    value = 0;
  for (const [i, k] of fields.entries()) {
    const b = rawByte(s.facts_after, k);
    known_mask |= b.known_mask << (8 * i);
    value |= b.value << (8 * i);
  }
  assert.deepEqual(
    { known_mask, value },
    q.known_bits,
    p.name + " exact common result bits",
  );
  if (p.width === 8) {
    assert.equal(s.facts_after.a_high, s.facts.a_high);
    assert.deepEqual(
      s.facts_after.register_byte_facts?.a_high,
      s.facts.register_byte_facts?.a_high,
    );
  }
  assert.equal(
    support(s.facts_after, s.instruction.context_after),
    q.producer_support,
    p.name + " exact ADC/SBC C/N/Z/V image",
  );
  if (s.facts_after.condition_support)
    assert.equal(s.facts_after.condition_support.origin_state, s.index);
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
  assert.equal(rti.facts_after.decimal_mode, p.decimal);
}
function verifyControl(g, p, m, q) {
  const branch = state(g, m.lastBranch),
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
  assert.equal(at(g, m.callee).length > 0, q.expected_call);
  assert.equal(at(g, m.continuation).length > 0, q.expected_call);
  assert.equal(
    returns.some(
      (e) =>
        e.frame_index === outer.index && e.target_address === m.continuation,
    ),
    q.expected_call,
  );
  for (const { address } of m.queryBranches.slice(0, -1)) {
    const s = state(g, address),
      edge = g.edges.find(
        (e) => e.from_state === s.index && e.kind === "branch-taken",
      );
    assert.equal(edge.admission, "followed");
  }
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
  "byte-adc-binary-partial-ram-finite-domain-nmi": ["operation", "decoded"],
  "byte-sbc-decimal-finite-domain-irq": ["rtiAt", "decoded"],
  "word-adc-decimal-partial-ram-finite-domain-irq": [
    "interruptAt",
    "interrupt-entry",
  ],
  "word-sbc-binary-finite-domain-nmi": ["operation", "decoded"],
};
export async function verifyPackageSnesArithmeticDomains(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const f = fixture(p),
      path = join(
        workspace,
        "literal-arithmetic-domains-" + p.name + suffix + ".smc",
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
    verifyInputs(g, p, m, q);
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
