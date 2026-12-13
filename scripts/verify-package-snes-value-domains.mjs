import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, values) => values.flatMap((v, i) => store(a + i, v));
const handlers = [
    [
      72, 244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72,
      171, 169, 64, 104, 64,
    ],
    [
      244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72,
      171, 169, 64, 64,
    ],
    [
      72, 244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72,
      171, 169, 64, 169, 48, 143, 234, 31, 0, 104, 64,
    ],
  ],
  roots = [
    {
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
      interrupt_events: [{ before_address: 8424075, kind: "nmi" }],
      hdma_events: [],
    },
    {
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
      interrupt_events: [{ before_address: 8424078, kind: "irq" }],
      hdma_events: [],
    },
    {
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
      hdma_events: [],
      interrupt_events: [{ before_address: 8424077, kind: "nmi" }],
    },
    {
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
      hdma_events: [],
      interrupt_events: [{ before_address: 8424079, kind: "irq" }],
    },
    {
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
      hdma_events: [],
      interrupt_events: [{ before_address: 8424085, kind: "nmi" }],
    },
    {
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
      hdma_events: [],
      interrupt_events: [{ before_address: 8424073, kind: "nmi" }],
    },
    {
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
      hdma_events: [],
      interrupt_events: [{ before_address: 8424087, kind: "irq" }],
    },
  ];
// Three original complete inputs and six additions were fixed before either implementation.
const profiles = [
  {
    name: "masked-range-cmp-zero-owned-nmi",
    sha256: "228e26832a42e35386892e0ed7be2649fca6a826ff6b1400554df177c5d2c72a",
    root: roots[0],
    profile: {
      name: "masked-range-cmp-zero-owned-nmi",
      kind: "nmi",
      timing: "before-carry",
      constant: 0,
      expected_call: false,
    },
    meta: {
      name: "masked-range-cmp-zero-owned-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      rtiAt: 8326677,
      savedA: 8326656,
      restoreA: 8326676,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424075,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      finalCompare: 8424078,
      queryBranch: 8424080,
      childCall: 8424085,
      childReturn: 8424088,
      body: [
        ...Buffer.from(
          "af402100890fd001dbc9109001dbc900f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: handlers[0],
    },
    expected: { call: false, support: 2 },
  },
  {
    name: "masked-range-cmp-zero-owned-irq",
    sha256: "228e26832a42e35386892e0ed7be2649fca6a826ff6b1400554df177c5d2c72a",
    root: roots[1],
    profile: {
      name: "masked-range-cmp-zero-owned-irq",
      kind: "irq",
      timing: "after-carry",
      constant: 0,
      expected_call: false,
    },
    meta: {
      name: "masked-range-cmp-zero-owned-irq",
      fun: 8424064,
      handlerAt: 8326656,
      rtiAt: 8326677,
      savedA: 8326656,
      restoreA: 8326676,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424078,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      finalCompare: 8424078,
      queryBranch: 8424080,
      childCall: 8424085,
      childReturn: 8424088,
      body: [
        ...Buffer.from(
          "af402100890fd001dbc9109001dbc900f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: handlers[0],
    },
    expected: { call: false, support: 2 },
  },
  {
    name: "masked-range-cmp-one-legal-owned-irq",
    sha256: "92f9c5c34dd3b440f706cc13801e347ef106aed973ab50cbbf3b655a727ddcee",
    root: roots[1],
    profile: {
      name: "masked-range-cmp-one-legal-owned-irq",
      kind: "irq",
      timing: "after-carry",
      constant: 1,
      expected_call: true,
    },
    meta: {
      name: "masked-range-cmp-one-legal-owned-irq",
      fun: 8424064,
      handlerAt: 8326656,
      rtiAt: 8326677,
      savedA: 8326656,
      restoreA: 8326676,
      saved_width: 8,
      outerCall: 8421526,
      continuation: 8421530,
      callee: 8391680,
      interruptAt: 8424078,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      rangeCompare: 8424073,
      carryBranch: 8424075,
      finalCompare: 8424078,
      queryBranch: 8424080,
      childCall: 8424085,
      childReturn: 8424088,
      body: [
        ...Buffer.from(
          "af402100890fd001dbc9109001dbc901f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: handlers[0],
    },
    expected: { call: true, support: 10 },
  },
  {
    name: "masked-byte-unrelated-ldx-nmi",
    sha256: "7d283868c345626c5162996319b0e125919f47590c22d5d0100dd2a55e31c931",
    root: roots[2],
    profile: {
      name: "masked-byte-unrelated-ldx-nmi",
      mode: "unrelated-flags",
      kind: "nmi",
      expected_call: false,
    },
    meta: {
      name: "masked-byte-unrelated-ldx-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      interruptAt: 8424077,
      originalStatusAt: 8170,
      ownedPHPStatusAt: null,
      ownedDataAt: null,
      original_RTI_expected: true,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      flagOverwrite: 8424073,
      finalCompare: 8424075,
      queryBranch: 8424077,
      childCall: 8424082,
      childReturn: 8424085,
      rtiAt: 8326675,
      body: [
        ...Buffer.from("af402100890fd001dba200c900f001dba220fc00126bdb", "hex"),
      ],
      handler: handlers[1],
    },
    expected: { call: false, support: 34 },
  },
  {
    name: "masked-byte-copy-x-reconnect-irq",
    sha256: "28d002ff8fdcd5aee8f2f49b499e2220d6aae29fa2fd4172b9f5b1f4b66b15eb",
    root: roots[3],
    profile: {
      name: "masked-byte-copy-x-reconnect-irq",
      mode: "copy-reconnect",
      kind: "irq",
      expected_call: false,
    },
    meta: {
      name: "masked-byte-copy-x-reconnect-irq",
      fun: 8424064,
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      interruptAt: 8424079,
      originalStatusAt: 8170,
      ownedPHPStatusAt: null,
      ownedDataAt: null,
      original_RTI_expected: true,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      saveCopy: 8424073,
      replaceA: 8424074,
      restoreCopy: 8424076,
      finalCompare: 8424077,
      queryBranch: 8424079,
      childCall: 8424084,
      childReturn: 8424087,
      rtiAt: 8326675,
      body: [
        ...Buffer.from(
          "af402100890fd001dbaaa9008ac900f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: handlers[1],
    },
    expected: { call: false, support: 34 },
  },
  {
    name: "masked-byte-true-a-zero-control",
    sha256: "7070cac451e455d8f11c8586d257d20d6e67ed0da7fa15d2bf405aede458582c",
    root: roots[2],
    profile: {
      name: "masked-byte-true-a-zero-control",
      mode: "replace-a",
      kind: "nmi",
      expected_call: true,
    },
    meta: {
      name: "masked-byte-true-a-zero-control",
      fun: 8424064,
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      interruptAt: 8424077,
      originalStatusAt: 8170,
      ownedPHPStatusAt: null,
      ownedDataAt: null,
      original_RTI_expected: true,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      replaceA: 8424073,
      finalCompare: 8424075,
      queryBranch: 8424077,
      childCall: 8424082,
      childReturn: 8424085,
      rtiAt: 8326675,
      body: [
        ...Buffer.from("af402100890fd001dba900c900f001dba220fc00126bdb", "hex"),
      ],
      handler: handlers[1],
    },
    expected: { call: true, support: 8 },
  },
  {
    name: "masked-byte-owned-data-unowned-php-nmi",
    sha256: "f8b722e1d3782a0a7719eb6926e5a2db41b3c7e8985ce86e11908fdba72f688b",
    root: roots[4],
    profile: {
      name: "masked-byte-owned-data-unowned-php-nmi",
      mode: "unowned-php",
      kind: "nmi",
      expected_call: false,
    },
    meta: {
      name: "masked-byte-owned-data-unowned-php-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      interruptAt: 8424085,
      originalStatusAt: 8170,
      ownedPHPStatusAt: 8172,
      ownedDataAt: 8173,
      original_RTI_expected: true,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      dataSave: 8424073,
      saveP: 8424074,
      statusLoad: 8424075,
      statusOverwrite: 8424077,
      restoreP: 8424081,
      dataPull: 8424082,
      finalCompare: 8424083,
      queryBranch: 8424085,
      childCall: 8424090,
      childReturn: 8424093,
      rtiAt: 8326675,
      body: [
        ...Buffer.from(
          "af402100890fd001db4808a9308fec1f002868c900f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: handlers[1],
    },
    expected: { call: false, support: 34 },
  },
  {
    name: "masked-byte-owned-data-raw-rti-nmi",
    sha256: "feed299f2cca8fcc51fa0aa1a7b1cedbc7f359fa7cc056d858498757ed58c936",
    root: roots[5],
    profile: {
      name: "masked-byte-owned-data-raw-rti-nmi",
      mode: "raw-rti",
      kind: "nmi",
      expected_call: false,
    },
    meta: {
      name: "masked-byte-owned-data-raw-rti-nmi",
      fun: 8424064,
      handlerAt: 8326656,
      outerCall: 8421562,
      continuation: 8421566,
      callee: 8391680,
      interruptAt: 8424073,
      originalStatusAt: 8170,
      ownedPHPStatusAt: null,
      ownedDataAt: 8169,
      original_RTI_expected: false,
      initialLoad: 8424064,
      maskedTest: 8424068,
      nonzeroBranch: 8424070,
      finalCompare: 8424073,
      queryBranch: 8424075,
      childCall: 8424080,
      childReturn: 8424083,
      handlerDataSave: 8326656,
      handlerStatusLoad: 8326676,
      handlerStatusOverwrite: 8326678,
      handlerDataPull: 8326682,
      rtiAt: 8326683,
      body: [
        ...Buffer.from("af402100890fd001dbc900f001dba220fc00126bdb", "hex"),
      ],
      handler: handlers[2],
    },
    expected: { call: false, support: 34 },
  },
  {
    name: "masked-word-lost-low-zero-control",
    sha256: "e4236de8dc063fc32ec0a7d29d91d05ddee7604fcfd7006f0651c81375c7bd45",
    root: roots[6],
    profile: {
      name: "masked-word-lost-low-zero-control",
      mode: "lost-low",
      word: true,
      kind: "irq",
      expected_call: true,
    },
    meta: {
      name: "masked-word-lost-low-zero-control",
      fun: 8424064,
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      interruptAt: 8424087,
      originalStatusAt: 8170,
      ownedPHPStatusAt: null,
      ownedDataAt: null,
      original_RTI_expected: true,
      initialLoad: 8424066,
      maskedTest: 8424070,
      nonzeroBranch: 8424073,
      replaceA: 8424078,
      finalCompare: 8424082,
      queryBranch: 8424087,
      childCall: 8424092,
      childReturn: 8424095,
      rtiAt: 8326675,
      body: [
        ...Buffer.from(
          "c220af402100890f0fd001dbe220a900c220c90000e230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: handlers[1],
    },
    expected: { call: true, support: 42 },
  },
];
for (const p of profiles)
  p.meta.setup = [
    ...copy(0x7e1220, [0, 12]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(p.meta.handlerAt, p.meta.handler),
  ];
function program(p) {
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...p.meta.setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.fill(0xdb, 512 + 0xa80, 512 + 0xa80 + 128);
  bytes.set(p.meta.body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  return bytes;
}
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
function state(g, address) {
  const s = at(g, address)[0];
  assert.ok(s, "Actual decoded " + address.toString(16));
  return s;
}
function contains(domain, value) {
  let ref = domain.root;
  for (let steps = 0; ref > 1; steps++) {
    assert(steps < 8);
    const node = domain.nodes[ref - 2];
    assert.ok(node);
    const row =
      ((value >>> node[0]) & 1) |
      (domain.width === 8 ? 0 : ((value >>> (node[0] + 8)) & 1) << 1);
    ref = node[row + 1];
  }
  return ref === 1;
}
function rawByte(facts, field) {
  const register = field.split("_")[0],
    position = field.endsWith("_high") ? 1 : 0,
    scalar = register === "a" ? facts[field] : facts[register + "_value"];
  return scalar === null
    ? (facts.register_byte_facts?.[field] ?? { known_mask: 0, value: 0 })
    : {
        known_mask: 255,
        value: register === "a" ? scalar : (scalar >>> (8 * position)) & 255,
      };
}
function currentAllows(facts, register, width, value) {
  const fields = [
      register + "_low",
      ...(width === 16 ? [register + "_high"] : []),
    ],
    keys = fields.map((field) => facts.register_aliases?.[field] ?? field);
  for (const [i, field] of fields.entries()) {
    const byte = rawByte(facts, field);
    if ((((value >>> (8 * i)) ^ byte.value) & byte.known_mask) !== 0)
      return false;
  }
  for (const factor of facts.current_value_domains ?? []) {
    const positions = factor.fields.map((field) => keys.indexOf(field));
    if (positions.every((p) => p < 0)) continue;
    if (positions.every((p) => p >= 0)) {
      const candidate = positions.reduce(
        (word, pos, i) => word | (((value >>> (8 * pos)) & 255) << (8 * i)),
        0,
      );
      if (!contains(factor.domain, candidate)) return false;
    } else {
      const selected = positions.findIndex((p) => p >= 0),
        byte = (value >>> (8 * positions[selected])) & 255;
      let possible = false;
      for (let other = 0; other < 256 && !possible; other++)
        possible = contains(
          factor.domain,
          selected === 0 ? byte | (other << 8) : other | (byte << 8),
        );
      if (!possible) return false;
    }
  }
  return true;
}
function assertCurrent(facts, register, width, expected, label) {
  let count = 0;
  for (let value = 0; value < (width === 8 ? 256 : 65536); value++) {
    const admitted = currentAllows(facts, register, width, value),
      wanted = expected(value);
    assert.equal(admitted, wanted, label + " value " + value);
    if (admitted) count++;
  }
  assert(count > 0, label + " nonempty");
}
function assertDomain(domain, width, expected, label) {
  assert.ok(domain, label);
  assert.equal(domain.width, width);
  for (let value = 0; value < (width === 8 ? 256 : 65536); value++)
    assert.equal(
      contains(domain, value),
      expected(value),
      label + " value " + value,
    );
}
function support(facts, context) {
  let mask = 0;
  for (let row = 0; row < 16; row++) {
    if (!((facts.condition_support?.allowed_mask ?? 65535) & (1 << row)))
      continue;
    if (context.c !== null && context.c !== Boolean(row & 1)) continue;
    if (
      Object.entries({ zero: 2, negative: 4, overflow: 8 }).some(
        ([key, bit]) =>
          facts.condition_flags[key] !== null &&
          facts.condition_flags[key] !== Boolean(row & bit),
      )
    )
      continue;
    mask |= 1 << row;
  }
  return mask;
}
const nonzero = (value) => (value & 15) !== 0,
  small = (value) => value > 0 && value < 16;
function verifyKnowledge(g, p) {
  const m = p.meta,
    mode = p.profile.mode,
    word = !!p.profile.word,
    load = state(g, m.initialLoad),
    test = state(g, m.maskedTest),
    compare = state(g, m.finalCompare);
  assert.equal(load.instruction.mnemonic, "LDA");
  assert.deepEqual(
    load.data_reads.map((r) => r.cpu_address),
    word ? [0x2140, 0x2141] : [0x2140],
  );
  assert(load.data_reads.every((r) => r.value === null));
  assert.equal(test.instruction.mnemonic, "BIT");
  assert.equal(test.instruction.context_before.m, !word);
  assert.deepEqual(test.data_reads, []);
  const selected = state(
    g,
    mode === undefined
      ? m.rangeCompare
      : (m.flagOverwrite ??
          m.saveCopy ??
          m.replaceA ??
          m.dataSave ??
          m.finalCompare),
  );
  assertCurrent(
    selected.facts,
    "a",
    word ? 16 : 8,
    word ? (value) => (value & 0x0f0f) !== 0 : nonzero,
    p.name + " selected original value",
  );
  if (mode === undefined) {
    const range = state(g, m.rangeCompare);
    assertDomain(
      range.facts_after.condition_compare?.input_domain,
      8,
      nonzero,
      p.name + " immutable comparison input",
    );
    assert.equal(range.facts_after.condition_compare.origin_state, range.index);
    assert.deepEqual(range.facts_after.condition_compare.operand, {
      known_mask: 255,
      value: 16,
    });
  }
  if (mode === "unrelated-flags") {
    const unrelated = state(g, m.flagOverwrite);
    assert.equal(unrelated.instruction.mnemonic, "LDX");
    assert.equal(unrelated.facts_after.x_value, 0);
    assertCurrent(
      unrelated.facts_after,
      "a",
      8,
      nonzero,
      p.name + " A after unrelated P write",
    );
  }
  if (mode === "copy-reconnect") {
    const replace = state(g, m.replaceA),
      restore = state(g, m.restoreCopy);
    assert.equal(restore.instruction.mnemonic, "TXA");
    assertCurrent(
      replace.facts_after,
      "a",
      8,
      (value) => value === 0,
      p.name + " genuinely replaced A",
    );
    assertCurrent(
      replace.facts_after,
      "x",
      8,
      nonzero,
      p.name + " surviving X",
    );
    assertCurrent(
      restore.facts_after,
      "a",
      8,
      nonzero,
      p.name + " reconnected A",
    );
  }
  if (mode === "replace-a")
    assertCurrent(
      state(g, m.replaceA).facts_after,
      "a",
      8,
      (value) => value === 0,
      p.name + " replacement control",
    );
  if (mode === "lost-low") {
    const replacement = state(g, m.replaceA);
    assert.equal(replacement.instruction.context_before.m, true);
    assertCurrent(
      replacement.facts_after,
      "a",
      16,
      (value) => (value & 255) === 0,
      p.name + " lost low existential",
    );
    assert.equal(
      compare.facts_after.condition_compare?.input_domain,
      undefined,
      p.name + " product input uses scalar bits",
    );
  }
  const wanted =
    mode === undefined
      ? small
      : mode === "replace-a"
        ? (value) => value === 0
        : mode === "lost-low"
          ? (value) => (value & 255) === 0
          : nonzero;
  assertCurrent(
    compare.facts,
    "a",
    word ? 16 : 8,
    wanted,
    p.name + " actual comparison value",
  );
  assert.equal(compare.instruction.mnemonic, "CMP");
  assert.equal(compare.instruction.context_before.m, !word);
  assert.deepEqual(compare.data_reads, []);
  assert.equal(
    support(compare.facts_after, compare.instruction.context_after),
    p.expected.support,
    p.name + " final C/N/Z/V",
  );
  if (!word && mode !== undefined && mode !== "replace-a")
    assertDomain(
      compare.facts_after.condition_compare?.input_domain,
      8,
      nonzero,
      p.name + " final retained input",
    );
}
function verifyOwnedData(g, p, saveAt, pullAt, address, expected) {
  const save = state(g, saveAt),
    pull = state(g, pullAt);
  assert.equal(save.instruction.mnemonic, "PHA");
  assert.equal(save.instruction.context_before.m, true);
  assert.equal(pull.instruction.mnemonic, "PLA");
  assert.equal(pull.instruction.context_before.m, true);
  assert.equal(pull.data_reads.length, 1);
  const read = pull.data_reads[0];
  assert.equal(read.source, "ram");
  assert.equal(read.ram_offset, address);
  assert.equal(read.write_index, save.ram_writes[0]);
  const writer = g.ram_writes[read.write_index],
    byte = g.stack_bytes[writer.source.stack_index];
  assert.equal(writer.source.kind, "stack");
  assert.equal(byte.physical_address, address);
  assert.equal(byte.role, "data");
  assert.equal(byte.frame_index, null);
  assert.equal(byte.origin_state, save.index);
  assert.equal(byte.register_source, "a_low");
  assert.ok(byte.register_identity);
  assertCurrent(save.facts, "a", 8, expected, p.name + " actual saved data");
  assertCurrent(
    pull.facts_after,
    "a",
    8,
    expected,
    p.name + " restored owned data",
  );
}
function verifyStack(g, p) {
  const m = p.meta,
    mode = p.profile.mode,
    rti = state(g, m.rtiAt),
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
  assert.equal(edge.target_address, m.interruptAt);
  assert.equal(outer.kind, "rtl");
  assert.equal(outer.parent_frame, null);
  assert.equal(outer.return_address, m.continuation);
  const read = rti.data_reads[0];
  assert.equal(read.source, "ram");
  assert.equal(read.ram_offset, 0x1fea);
  if (mode === "raw-rti") {
    assert.equal(edge.frame_index, null);
    assert.deepEqual(edge.stack_reads, []);
    const overwrite = state(g, m.handlerStatusOverwrite);
    assert.equal(read.write_index, overwrite.ram_writes[0]);
    assert.equal(read.value, 0x30);
    verifyOwnedData(
      g,
      p,
      m.handlerDataSave,
      m.handlerDataPull,
      0x1fe9,
      nonzero,
    );
    assertCurrent(
      rti.facts_after,
      "a",
      8,
      nonzero,
      p.name + " value independent of raw P",
    );
    assert.equal(rti.facts_after.condition_compare, null);
    assert.equal(rti.facts_after.condition_value, null);
  } else {
    assert.notEqual(edge.frame_index, null);
    const frame = g.call_frames[edge.frame_index],
      P = g.stack_bytes[edge.stack_reads[0]],
      entry = g.states[P.origin_state];
    assert.equal(frame.kind, "rti");
    assert.equal(
      frame.parent_frame,
      mode === "unowned-php" ? null : outer.index,
    );
    assert.equal(frame.return_address, m.interruptAt);
    assert.deepEqual(edge.stack_reads, [...frame.stack_indices].reverse());
    assert.equal(P.role, "interrupt-status");
    assert.equal(P.physical_address, 0x1fea);
    assert.equal(P.origin_state, frame.call_state);
    assert.equal(entry.status, "interrupt-entry");
    assert.equal(entry.interrupt_kind, p.profile.kind);
    assert.deepEqual(P.status_context, entry.context);
    assert.deepEqual(P.status_condition_flags, entry.facts.condition_flags);
    assert.deepEqual(g.ram_writes[read.write_index].source, {
      kind: "stack",
      stack_index: P.index,
    });
  }
  if (mode === undefined) {
    verifyOwnedData(
      g,
      p,
      m.savedA,
      m.restoreA,
      0x1fe9,
      p.profile.timing === "before-carry" ? nonzero : small,
    );
    assertCurrent(
      rti.facts_after,
      "a",
      8,
      p.profile.timing === "before-carry" ? nonzero : small,
      p.name + " current value after owned RTI",
    );
    if (p.profile.timing === "before-carry")
      assertDomain(
        rti.facts_after.condition_compare?.input_domain,
        8,
        nonzero,
        p.name + " original comparison after RTI",
      );
    else
      assert.equal(
        rti.facts_after.condition_compare,
        null,
        p.name + " qualified comparison has constant N/Z/C",
      );
  } else if (mode !== "raw-rti") {
    assert.deepEqual(
      [
        rti.facts_after.a_low,
        rti.facts_after.a_high,
        rti.facts_after.x_value,
        rti.facts_after.y_value,
        rti.facts_after.d_value,
        rti.facts_after.dbr_value,
      ],
      [64, 0, 85, 102, 64, 119],
    );
    assertCurrent(
      rti.facts_after,
      "a",
      8,
      (value) => value === 64,
      p.name + " handler current A independent of P",
    );
  }
  if (mode === "unowned-php") {
    const restore = state(g, m.restoreP),
      overwrite = state(g, m.statusOverwrite);
    assert.equal(restore.data_reads[0].source, "ram");
    assert.equal(restore.data_reads[0].ram_offset, 0x1fec);
    assert.equal(restore.data_reads[0].write_index, overwrite.ram_writes[0]);
    assert.equal(restore.data_reads[0].value, 0x30);
    assert.equal(restore.facts_after.frame_index, null);
    assertCurrent(
      restore.facts_after,
      "a",
      8,
      (value) => value === 0x30,
      p.name + " unowned P grants no old A",
    );
    verifyOwnedData(g, p, m.dataSave, m.dataPull, 0x1fed, nonzero);
  }
}
function verifyControl(g, p) {
  const m = p.meta,
    expected = p.expected.call,
    branch = state(g, m.queryBranch),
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
  assert.equal(taken.admission, expected ? "followed" : "excluded");
  assert.equal(at(g, m.callee).length > 0, expected);
  assert.equal(at(g, m.continuation).length > 0, expected);
  if (!expected) {
    assert.equal(taken.to_state, null);
    assert.equal(at(g, m.childCall).length, 0);
  }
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
  assert.equal(
    returns.some(
      (e) =>
        e.frame_index === outer.index && e.target_address === m.continuation,
    ),
    expected,
  );
  for (const callee of at(g, m.callee)) {
    assert.equal(callee.instruction.mnemonic, "RTS");
    const byte = callee.instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
  }
}
const cutFields = {
  "masked-range-cmp-zero-owned-nmi": "rangeCompare",
  "masked-byte-unrelated-ldx-nmi": "flagOverwrite",
  "masked-byte-owned-data-unowned-php-nmi": "dataPull",
  "masked-byte-owned-data-raw-rti-nmi": "rtiAt",
  "masked-word-lost-low-zero-control": "replaceA",
};
export async function verifyPackageSnesValueDomains(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const bytes = program(p),
      path = join(workspace, `literal-value-domains-${p.name}${suffix}.smc`);
    await writeFile(path, bytes);
    const input = { path, roots: [p.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const sha = createHash("sha256").update(bytes).digest("hex");
    assert.equal(sha, p.sha256);
    assert.equal(e.subject.digest.sha256, sha);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
    assert.deepEqual(await readFile(path), bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    return g;
  };
  for (const p of profiles) {
    const g = await run(p);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyKnowledge(g, p);
    verifyStack(g, p);
    verifyControl(g, p);
    const field = cutFields[p.name];
    if (field) cuts.push({ p, full: state(g, p.meta[field]) });
  }
  for (const { p, full } of cuts)
    for (const after of [false, true]) {
      const budget = full.index + Number(after),
        g = await run(p, budget, `-cut-${cutoff_workflows++}`),
        match = (s) =>
          s.address === full.address &&
          s.context.e === full.context.e &&
          s.context.m === full.context.m &&
          s.context.x === full.context.x &&
          s.context.c === full.context.c &&
          s.facts.frame_index === full.facts.frame_index &&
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
      assert.equal(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.target_address === p.meta.continuation,
        ),
        false,
      );
    }
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
