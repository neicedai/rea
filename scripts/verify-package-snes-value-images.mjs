import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const handlers = [
  [
    72, 244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72,
    171, 169, 64, 104, 64,
  ],
  [
    72, 244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72,
    171, 169, 64, 194, 32, 104, 64,
  ],
];
const profiles = [
  {
    name: "byte-inc-range-cmp-one-owned-nmi",
    sha256: "7e880747a8d40ca0baf08c59182323e0319deb07cdf06bd8a8f2fa81b8815738",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424079, kind: "nmi" }],
      hdma_events: [],
    },
    profile: {
      name: "byte-inc-range-cmp-one-owned-nmi",
      width: 8,
      operation: "INC",
      constant: 1,
      kind: "nmi",
      expected_call: false,
    },
    meta: {
      name: "byte-inc-range-cmp-one-owned-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      savedA: 8326656,
      restoreA: 8326676,
      rtiAt: 8326677,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424079,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      operation: 8424078,
      finalCompare: 8424079,
      queryBranch: 8424081,
      childCall: 8424086,
      childReturn: 8424089,
      body: "af402100890fd001dbc9109001db1ac901f001dba220fc00126bdb",
      handler: 0,
    },
    expected_call: false,
    expected_final_support: 2,
  },
  {
    name: "byte-dec-range-cmp-zero-legal-owned-irq",
    sha256: "aae68e18fdc041dba4e9e0fa2a1f4bf6cac2553195f6e6246fb3503b65c08d31",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424079, kind: "irq" }],
      hdma_events: [],
    },
    profile: {
      name: "byte-dec-range-cmp-zero-legal-owned-irq",
      width: 8,
      operation: "DEC",
      constant: 0,
      kind: "irq",
      expected_call: true,
    },
    meta: {
      name: "byte-dec-range-cmp-zero-legal-owned-irq",
      fun: 8424064,
      handlerAt: 8326656,
      savedA: 8326656,
      restoreA: 8326676,
      rtiAt: 8326677,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424079,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      operation: 8424078,
      finalCompare: 8424079,
      queryBranch: 8424081,
      childCall: 8424086,
      childReturn: 8424089,
      body: "af402100890fd001dbc9109001db3ac900f001dba220fc00126bdb",
      handler: 0,
    },
    expected_call: true,
    expected_final_support: 10,
  },
  {
    name: "word-inc-wrap-cmp-one-owned-irq",
    sha256: "1499d63bc5e9b697184bc151232370bf7452ee05f52623097b7a89d53a281f41",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424083, kind: "irq" }],
      hdma_events: [],
    },
    profile: {
      name: "word-inc-wrap-cmp-one-owned-irq",
      width: 16,
      operation: "INC",
      constant: 1,
      kind: "irq",
      expected_call: false,
    },
    meta: {
      name: "word-inc-wrap-cmp-one-owned-irq",
      fun: 8424064,
      handlerAt: 8326656,
      savedA: 8326656,
      restoreA: 8326678,
      rtiAt: 8326679,
      saved_width: 16,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      interruptAt: 8424083,
      initialLoad: 8424066,
      maskedTest: 8424070,
      nonzeroBranch: 8424073,
      rangeCompare: 8424076,
      carryBranch: 8424079,
      operation: 8424082,
      finalCompare: 8424083,
      queryBranch: 8424086,
      childCall: 8424091,
      childReturn: 8424094,
      body: "c220af402100890f00d001dbc9f0ffb001db1ac90100f001dba220fc00126bdb",
      handler: 1,
    },
    expected_call: false,
    expected_final_support: 48,
  },
  {
    name: "word-inc-wrap-cmp-zero-legal-owned-nmi",
    sha256: "082c8c3ecb2f131ae84f7170e06e6e8c9be6e7187174fef3121479105f9a1fcb",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424083, kind: "nmi" }],
      hdma_events: [],
    },
    profile: {
      name: "word-inc-wrap-cmp-zero-legal-owned-nmi",
      width: 16,
      operation: "INC",
      constant: 0,
      kind: "nmi",
      expected_call: true,
    },
    meta: {
      name: "word-inc-wrap-cmp-zero-legal-owned-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      savedA: 8326656,
      restoreA: 8326678,
      rtiAt: 8326679,
      saved_width: 16,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      interruptAt: 8424083,
      initialLoad: 8424066,
      maskedTest: 8424070,
      nonzeroBranch: 8424073,
      rangeCompare: 8424076,
      carryBranch: 8424079,
      operation: 8424082,
      finalCompare: 8424083,
      queryBranch: 8424086,
      childCall: 8424091,
      childReturn: 8424094,
      body: "c220af402100890f00d001dbc9f0ffb001db1ac90000f001dba220fc00126bdb",
      handler: 1,
    },
    expected_call: true,
    expected_final_support: 40,
  },
  {
    name: "byte-inx-range-compare-one-nmi",
    sha256: "763477be36031e3ae189436062e85077bbf67ee8c3685003bb99b159e655fb38",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
      hdma_events: [],
    },
    profile: {
      name: "byte-inx-range-compare-one-nmi",
      operation: "INX",
      width: 8,
      constant: 1,
      expected_call: false,
    },
    meta: {
      name: "byte-inx-range-compare-one-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      rtiAt: 8326677,
      savedA: 8326656,
      restoreA: 8326676,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424082,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      finalCompare: 8424080,
      queryBranch: 8424082,
      childCall: 8424087,
      childReturn: 8424090,
      mutation: 8424079,
      body: "af402100890fd001dbc9109001dbaae8e001f001dba220fc00126bdb",
      handler: 0,
    },
    expected_call: false,
    expected_final_support: 2,
  },
  {
    name: "byte-iny-range-compare-one-nmi",
    sha256: "4df7f26ec2e5890d2865b6d1772989a08fbc6798553431d9c40c939d933af2cf",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
      hdma_events: [],
    },
    profile: {
      name: "byte-iny-range-compare-one-nmi",
      operation: "INY",
      width: 8,
      constant: 1,
      expected_call: false,
    },
    meta: {
      name: "byte-iny-range-compare-one-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      rtiAt: 8326677,
      savedA: 8326656,
      restoreA: 8326676,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424082,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      finalCompare: 8424080,
      queryBranch: 8424082,
      childCall: 8424087,
      childReturn: 8424090,
      mutation: 8424079,
      body: "af402100890fd001dbc9109001dba8c8c001f001dba220fc00126bdb",
      handler: 0,
    },
    expected_call: false,
    expected_final_support: 2,
  },
  {
    name: "byte-inc-hidden-high-wrap-legal-nmi",
    sha256: "2989ba109240c635de3b93192d1a639b0c37dc51fde41de175348c896d0ce1a5",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424079, kind: "nmi" }],
      hdma_events: [],
    },
    profile: {
      name: "byte-inc-hidden-high-wrap-legal-nmi",
      operation: "INC",
      width: 8,
      constant: 256,
      hidden_wrap: true,
      expected_call: true,
    },
    meta: {
      name: "byte-inc-hidden-high-wrap-legal-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      rtiAt: 8326677,
      savedA: 8326656,
      restoreA: 8326676,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424079,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      finalCompare: 8424074,
      queryBranch: 8424079,
      childCall: 8424084,
      childReturn: 8424087,
      mutation: 8424071,
      body: "c220a9ff01e2201ac220c90001e230f001dba220fc00126bdb",
      handler: 0,
    },
    expected_call: true,
    expected_final_support: 8,
  },
  {
    name: "word-inc-wrap-cmp-fff1-owned-irq",
    sha256: "4bb0b417e209b5ea83048c34597d764bbbee6c919fa010c68e94e6228c57277c",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424083, kind: "irq" }],
      hdma_events: [],
    },
    profile: {
      name: "word-inc-wrap-cmp-fff1-owned-irq",
      width: 16,
      operation: "INC",
      constant: 65521,
      kind: "irq",
      expected_call: false,
    },
    meta: {
      name: "word-inc-wrap-cmp-fff1-owned-irq",
      fun: 8424064,
      handlerAt: 8326656,
      savedA: 8326656,
      restoreA: 8326678,
      rtiAt: 8326679,
      saved_width: 16,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      interruptAt: 8424083,
      initialLoad: 8424066,
      maskedTest: 8424070,
      nonzeroBranch: 8424073,
      rangeCompare: 8424076,
      carryBranch: 8424079,
      operation: 8424082,
      finalCompare: 8424083,
      queryBranch: 8424086,
      childCall: 8424091,
      childReturn: 8424094,
      body: "c220af402100890f00d001dbc9f0ffb001db1ac9f1fff001dba220fc00126bdb",
      handler: 1,
    },
    expected_call: false,
    expected_final_support: 3,
  },
  {
    name: "byte-inc-live-copy-x-zero-cmp-one-owned-nmi",
    sha256: "7e53dff9b295dbc7249d21fadf0e057f891b168063b46d793b6d7df748b0b5e7",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [{ before_address: 8424077, kind: "nmi" }],
      hdma_events: [],
    },
    profile: {
      name: "byte-inc-live-copy-x-zero-cmp-one-owned-nmi",
      width: 8,
      operation: "INC",
      constant: 1,
      kind: "nmi",
      live_copy: true,
      expected_call: false,
    },
    meta: {
      name: "byte-inc-live-copy-x-zero-cmp-one-owned-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      savedA: 8326656,
      restoreA: 8326676,
      rtiAt: 8326677,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424077,
      initialLoad: 8424064,
      operation: 8424069,
      finalCompare: 8424075,
      queryBranch: 8424077,
      childCall: 8424082,
      childReturn: 8424085,
      copy: 8424068,
      copyCompare: 8424070,
      zeroCopyBranch: 8424072,
      body: "af402100aa1ae000f001dbc901d001dba220fc00126bdb",
      handler: 0,
    },
    expected_call: false,
    expected_final_support: 8,
  },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, vs) => vs.flatMap((v, i) => store(a + i, v));
for (const p of profiles) {
  p.meta.body = [...Buffer.from(p.meta.body, "hex")];
  p.meta.handler = handlers[p.meta.handler];
  p.meta.setup = [
    ...copy(0x7e1220, [0, 12]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(p.meta.handlerAt, p.meta.handler),
  ];
}
function program(p) {
  const b = snesCartridgeFixture("headered");
  b.set([...p.meta.setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  b.fill(0xdb, 512 + 0xa80, 512 + 0xa80 + 128);
  b.set(p.meta.body, 512 + 0xa80);
  b.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const v of [0xffea, 0xffee, 0xfffa, 0xfffe])
    b.set([0, 0xb0], 512 + (v & 0x7fff));
  return b;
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
  for (let n = 0; ref > 1; n++) {
    assert(n < 8);
    const node = d.nodes[ref - 2];
    assert.ok(node);
    ref =
      node[
        1 +
          ((value >>> node[0]) & 1) +
          (d.width === 16 ? 2 * ((value >>> (node[0] + 8)) & 1) : 0)
      ];
  }
  return ref === 1;
}
function rawByte(f, field) {
  const reg = field.split("_")[0],
    part = field.endsWith("_high") ? 1 : 0,
    v = reg === "a" ? f[field] : f[reg + "_value"];
  return v === null
    ? (f.register_byte_facts?.[field] ?? { known_mask: 0, value: 0 })
    : { known_mask: 255, value: reg === "a" ? v : (v >>> (8 * part)) & 255 };
}
function allows(f, reg, width, value) {
  const fields = [reg + "_low", ...(width === 16 ? [reg + "_high"] : [])],
    keys = fields.map((k) => f.register_aliases?.[k] ?? k);
  for (const [i, field] of fields.entries()) {
    const b = rawByte(f, field);
    if ((((value >>> (8 * i)) ^ b.value) & b.known_mask) !== 0) return false;
  }
  for (const e of f.current_value_domains ?? []) {
    const positions = e.fields.map((k) => keys.indexOf(k));
    if (positions.every((i) => i < 0)) continue;
    if (positions.every((i) => i >= 0)) {
      const v = positions.reduce(
        (out, pos, i) => out | (((value >>> (pos * 8)) & 255) << (i * 8)),
        0,
      );
      if (!contains(e.domain, v)) return false;
    } else {
      const selected = positions.findIndex((i) => i >= 0),
        v = (value >>> (8 * positions[selected])) & 255;
      let any = false;
      for (let other = 0; other < 256 && !any; other++)
        any = contains(
          e.domain,
          selected === 0 ? v | (other << 8) : other | (v << 8),
        );
      if (!any) return false;
    }
  }
  return true;
}
function membership(f, reg, width, values, label) {
  const selected = new Set(values);
  for (let v = 0; v < (width === 8 ? 256 : 65536); v++)
    assert.equal(allows(f, reg, width, v), selected.has(v), label + " " + v);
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
function verifyCopyPair(facts, label) {
  const pair = facts.current_value_domains?.find(
    (e) =>
      e.fields.length === 2 &&
      e.fields.includes("a_low") &&
      e.fields.includes("x_low"),
  );
  assert.ok(pair, label + " retained actual A/X result relation");
  assert.notEqual(
    facts.register_aliases?.x_low,
    "a_low",
    label + " INC detached equality",
  );
  for (let x = 0; x < 256; x++)
    for (let a = 0; a < 256; a++) {
      const value = pair.fields[0] === "a_low" ? a | (x << 8) : x | (a << 8);
      assert.equal(
        contains(pair.domain, value),
        a === ((x + 1) & 255),
        label + " A=" + a + " X=" + x,
      );
    }
}
function math(p) {
  const hidden = !!p.profile.hidden_wrap,
    live = !!p.profile.live_copy,
    word = p.profile.width === 16,
    wrap = p.name.startsWith("word-inc-wrap-"),
    full = word ? 65535 : 255,
    selected = live
      ? Array.from({ length: 256 }, (_, i) => i)
      : hidden
        ? [0x01ff]
        : wrap
          ? Array.from({ length: 15 }, (_, i) => 0xfff1 + i)
          : Array.from({ length: 15 }, (_, i) => i + 1),
    image = selected.map((v) =>
      hidden
        ? (v & 0xff00) | ((v + 1) & 255)
        : (v + (p.profile.operation === "DEC" ? -1 : 1)) & full,
    ),
    consumer = live ? [1] : image,
    queryWord = word || hidden,
    mask = queryWord ? 65535 : 255,
    sign = queryWord ? 32768 : 128;
  let final = 0,
    operationSupport = 0;
  for (const value of image) {
    const result = hidden ? value & 255 : value;
    operationSupport |=
      1 <<
      (Number(wrap) +
        2 * Number(result === 0) +
        4 * Number(!!(result & (word ? 32768 : 128))));
  }
  for (const value of consumer) {
    const r = (value - p.profile.constant) & mask;
    final |=
      1 <<
      (Number(value >= p.profile.constant) +
        2 * Number(r === 0) +
        4 * Number(!!(r & sign)));
  }
  assert.equal(
    final,
    p.expected_final_support,
    p.name + " independent scalar math",
  );
  assert.equal(
    live
      ? consumer.some((v) => v !== p.profile.constant)
      : consumer.includes(p.profile.constant),
    p.expected_call,
  );
  return {
    selected,
    image,
    consumer,
    word,
    hidden,
    live,
    wrap,
    final,
    operationSupport,
    register:
      p.profile.operation === "INX"
        ? "x"
        : p.profile.operation === "INY"
          ? "y"
          : "a",
  };
}
function verifyImage(g, p) {
  const m = p.meta,
    q = math(p),
    operation = state(g, m.operation ?? m.mutation),
    compare = state(g, m.finalCompare);
  assert.equal(operation.instruction.mnemonic, p.profile.operation);
  const width = q.hidden ? 8 : p.profile.width;
  if (q.register === "a")
    assert.equal(operation.instruction.context_before.m, width === 8);
  if (q.register !== "a")
    assert.equal(operation.instruction.context_before.x, width === 8);
  membership(
    operation.facts,
    q.register,
    width,
    q.selected.map((v) => v & ((1 << width) - 1)),
    p.name + " actual input",
  );
  membership(
    operation.facts_after,
    q.register,
    width,
    q.image.map((v) => v & ((1 << width) - 1)),
    p.name + " exact unary result image",
  );
  assert.equal(
    support(operation.facts_after, operation.instruction.context_after),
    q.operationSupport,
    p.name + " exact operation C/N/Z/V",
  );
  if (q.live) {
    assert.equal(
      operation.facts.register_aliases?.x_low,
      "a_low",
      p.name + " actual TAX copy",
    );
    verifyCopyPair(operation.facts_after, p.name);
    const copied = state(g, m.copyCompare),
      branch = state(g, m.zeroCopyBranch);
    assert.equal(copied.instruction.mnemonic, "CPX");
    assert.equal(branch.instruction.mnemonic, "BEQ");
    membership(
      compare.facts,
      "x",
      8,
      [0],
      p.name + " CPX selected original zero",
    );
  }
  assert.equal(operation.instruction.context_after.c, q.wrap);
  assert.equal(operation.facts_after.condition_flags.overflow, false);
  assert.equal(
    compare.instruction.mnemonic,
    q.register === "x" ? "CPX" : q.register === "y" ? "CPY" : "CMP",
  );
  membership(
    compare.facts,
    q.register,
    q.hidden ? 16 : p.profile.width,
    q.consumer,
    p.name + " actual consumer input",
  );
  assert.equal(
    support(compare.facts_after, compare.instruction.context_after),
    q.final,
    p.name + " final compare support",
  );
  assert.deepEqual(compare.data_reads, []);
  if (q.hidden) {
    assert.equal(operation.facts.a_high, 1);
    assert.equal(operation.facts_after.a_high, 1);
    assert.equal(operation.facts_after.a_low, 0);
    assert.equal(compare.instruction.context_before.m, false);
  } else {
    const load = state(g, m.initialLoad);
    assert.equal(load.instruction.mnemonic, "LDA");
    assert.deepEqual(
      load.data_reads.map((r) => r.cpu_address),
      q.word ? [0x2140, 0x2141] : [0x2140],
    );
    assert(load.data_reads.every((r) => r.value === null));
  }
}
function verifyStack(g, p) {
  const m = p.meta,
    save = state(g, m.savedA),
    pull = state(g, m.restoreA),
    rti = state(g, m.rtiAt),
    returned = g.edges.find(
      (e) =>
        e.from_state === rti.index &&
        e.kind === "return" &&
        e.admission === "followed",
    );
  assert.ok(returned);
  assert.notEqual(returned.frame_index, null);
  const frame = g.call_frames[returned.frame_index],
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.ok(outer);
  assert.equal(frame.kind, "rti");
  assert.equal(frame.parent_frame, outer.index);
  assert.equal(returned.target_address, m.interruptAt);
  assert.deepEqual(returned.stack_reads, frame.stack_indices.toReversed());
  const status = g.stack_bytes[returned.stack_reads[0]],
    entry = g.states[status.origin_state];
  assert.equal(status.role, "interrupt-status");
  assert.equal(status.physical_address, 0x1fea);
  assert.equal(status.origin_state, frame.call_state);
  assert.equal(entry.status, "interrupt-entry");
  assert.equal(entry.interrupt_kind, p.root.interrupt_events[0].kind);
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
    const w = g.ram_writes[read.write_index];
    assert.equal(w.source.kind, "stack");
    const byte = g.stack_bytes[w.source.stack_index];
    assert.equal(byte.role, "data");
    assert.equal(byte.origin_state, save.index);
    assert.equal(byte.frame_index, null);
    assert.ok(byte.register_identity);
  }
  const q = math(p);
  if (p.meta.operation !== undefined)
    membership(
      rti.facts_after,
      "a",
      p.profile.width,
      q.consumer,
      p.name + " owned result survives RTI",
    );
  else {
    assert.equal(rti.facts_after.x_value, 0x55);
    assert.equal(rti.facts_after.y_value, 0x66);
    if (q.hidden) assert.equal(rti.facts_after.a_high, 0);
    else
      membership(
        rti.facts_after,
        "a",
        8,
        q.selected,
        p.name + " saved A independent of copied index",
      );
  }
}
function verifyControl(g, p) {
  const m = p.meta,
    query = state(g, m.queryBranch),
    taken = g.edges.find(
      (e) => e.from_state === query.index && e.kind === "branch-taken",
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
  "byte-inc-range-cmp-one-owned-nmi": "operation",
  "byte-inx-range-compare-one-nmi": "mutation",
  "word-inc-wrap-cmp-fff1-owned-irq": "operation",
  "word-inc-wrap-cmp-zero-legal-owned-nmi": "rtiAt",
  "byte-inc-live-copy-x-zero-cmp-one-owned-nmi": "operation",
};
export async function verifyPackageSnesValueImages(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const bytes = program(p),
      path = join(workspace, `literal-value-images-${p.name}${suffix}.smc`);
    await writeFile(path, bytes);
    const input = { path, roots: [p.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), p.sha256);
    assert.equal(e.subject.digest.sha256, p.sha256);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, p.sha256);
    assert.deepEqual(await readFile(path), bytes);
    assert.equal(e.normalized_result.discovery.status, "derived");
    return e.normalized_result.discovery;
  };
  for (const p of profiles) {
    const g = await run(p);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyImage(g, p);
    verifyStack(g, p);
    verifyControl(g, p);
    if (cutFields[p.name])
      cuts.push({ p, full: state(g, p.meta[cutFields[p.name]]) });
  }
  for (const { p, full } of cuts)
    for (const after of p.profile.live_copy ? [true] : [false, true]) {
      const budget = full.index + Number(after),
        g = await run(p, budget, `-cut-${cutoff_workflows++}`),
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
      assert.equal(at(g, p.meta.continuation).length, 0);
    }
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
