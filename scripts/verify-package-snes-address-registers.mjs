import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const lowD = [0xa9, 0x6b, 0x5b];
const bank = (base, mask = 1) => [
  0xaf,
  0x40,
  0x21,
  0,
  0x29,
  mask,
  0x09,
  base,
  0x48,
  0xab,
];
const wordD = (al, ah, ol, oh) => [
  0xc2,
  0x20,
  0xaf,
  0x40,
  0x21,
  0,
  0x29,
  al,
  ah,
  0x09,
  ol,
  oh,
  0x5b,
  0xe2,
  0x20,
];
const restoreD = [0x0b, 0xa9, 0, 0x5b, 0x2b, 0x7b],
  restoreB = [0x8b, 0xa9, 0, 0x48, 0xab, 0xab, 0x8b, 0x68, 0x09, 1];
const bankCode = (xor) => [0x8b, 0x68, 0x29, 0xfe, 0x49, xor];
const dHigh = wordD(255, 0, 0, 0x6b),
  dEight = wordD(255, 0, 0, 8),
  dPages = wordD(0, 1, 0, 8),
  dWrap = wordD(0x7f, 0, 0x80, 255),
  dOne = wordD(1, 0, 0, 0),
  dSign = wordD(0, 0x80, 0x6b, 0);
const unknownE = [0xcf, 0x40, 0x21, 0, 0xfb];
const cases = [
  {
    name: "direct-page",
    setup: lowD,
    body: restoreD,
    d: null,
    dp: [[255, 0x6b], null],
  },
  {
    name: "data-bank",
    setup: bank(0x6a),
    body: restoreB,
    b: null,
    bp: [0xfe, 0x6a],
  },
  {
    name: "direct-high",
    setup: dHigh,
    body: [0x0b, 0x2b, 0x7b, 0xeb],
    d: null,
    dp: [null, [255, 0x6b]],
  },
  {
    name: "direct-partial-mask",
    setup: [...bank(0x6a).slice(0, -2), 0x5b],
    body: [...restoreD, 0x09, 1],
    d: null,
    dp: [[0xfe, 0x6a], null],
  },
  {
    name: "irq-direct",
    kind: "irq",
    setup: lowD,
    body: restoreD,
    d: null,
    dp: [[255, 0x6b], null],
  },
  {
    name: "irq-bank",
    kind: "irq",
    setup: bank(0x6a),
    body: restoreB,
    b: null,
    bp: [0xfe, 0x6a],
  },
  {
    name: "emulation-direct",
    e: true,
    setup: lowD,
    body: restoreD,
    d: null,
    dp: [[255, 0x6b], null],
  },
  {
    name: "emulation-bank",
    e: true,
    setup: bank(0x6a),
    body: restoreB,
    b: null,
    bp: [0xfe, 0x6a],
  },
  {
    name: "emulation-high",
    sp: 0x1f0,
    setup: [...dHigh, 0x38, 0xfb],
    body: [0x0b, 0x2b, 0x7b, 0xeb],
    d: null,
    dp: [null, [255, 0x6b]],
  },
  {
    name: "native-pages",
    setup: dPages,
    body: [0xa9, 0x5a, 0x95, 0xff, 0x7b, 0xeb, 0x09, 1, 0x49, 0x62],
    d: null,
    dp: [
      [255, 0],
      [0xfe, 8],
    ],
    probe: 0x95,
    ranges: [[0x8ff, 0xaff]],
  },
  {
    name: "emulation-pages",
    sp: 0x1f0,
    setup: [...dPages, 0x38, 0xfb],
    body: [0xa9, 0x5a, 0x95, 0xff, 0x7b, 0xeb, 0x09, 1, 0x49, 0x62],
    d: null,
    dp: [
      [255, 0],
      [0xfe, 8],
    ],
    probe: 0x95,
    ranges: [[0x800, 0xa00]],
  },
  {
    name: "native-direct-wrap",
    setup: dWrap,
    body: [0xa9, 0x5a, 0x85, 0x80, 0x7b, 0xeb, 0x49, 0x94],
    d: null,
    dp: [
      [0x80, 0x80],
      [255, 255],
    ],
    probe: 0x85,
    ranges: [[0, 0x80]],
  },
  {
    name: "emulation-direct-wrap",
    sp: 0x1f0,
    setup: [...dWrap, 0x38, 0xfb],
    body: [0xa9, 0x5a, 0x85, 0x80, 0x7b, 0xeb, 0x49, 0x94],
    d: null,
    dp: [
      [0x80, 0x80],
      [255, 255],
    ],
    probe: 0x85,
    ranges: [[0, 0x80]],
  },
  {
    name: "partial-direct-read",
    setup: dEight,
    body: [0x0b, 0x2b, 0xa5, 0x80, 0x7b, 0xeb, 0x49, 0x63],
    d: null,
    dp: [null, [255, 8]],
    probe: 0xa5,
  },
  {
    name: "partial-direct-write",
    setup: dEight,
    body: [0x0b, 0x2b, 0xa9, 0x5a, 0x85, 0x80, 0x7b, 0xeb, 0x49, 0x63],
    d: null,
    dp: [null, [255, 8]],
    probe: 0x85,
    ranges: [[0x880, 0x980]],
  },
  {
    name: "partial-bank-read",
    setup: bank(0x7e),
    body: [0xad, 0x80, 0x21, ...bankCode(0x15)],
    b: null,
    bp: [0xfe, 0x7e],
    probe: 0xad,
  },
  {
    name: "bank-carry-port",
    setup: bank(0x7e),
    body: [0xc2, 0x10, 0xa2, 0x81, 0x21, 0xbd, 0xff, 0xff, ...bankCode(0x15)],
    b: null,
    bp: [0xfe, 0x7e],
    probe: 0xbd,
    port: null,
  },
  {
    name: "bank-carry-excluded",
    setup: bank(0x7c),
    body: [0xc2, 0x10, 0xa2, 0x81, 0x21, 0xbd, 0xff, 0xff, ...bankCode(0x17)],
    b: null,
    bp: [0xfe, 0x7c],
    probe: 0xbd,
  },
  {
    name: "bank-wrap-port",
    setup: bank(0xfe),
    body: [0xc2, 0x10, 0xa2, 0x81, 0x21, 0xbd, 0xff, 0xff, ...bankCode(0x95)],
    b: null,
    bp: [0xfe, 0xfe],
    probe: 0xbd,
    port: null,
  },
  {
    name: "partial-bank-write",
    setup: bank(0x7e),
    body: [0xa9, 0x5a, 0x9d, 0, 0x28, ...bankCode(0x15)],
    b: null,
    bp: [0xfe, 0x7e],
    probe: 0x9d,
    ranges: [[0x2800, 0x12900]],
  },
  {
    name: "partial-bank-indirect-read",
    setup: bank(0x7e),
    seeds: [
      [0x20, 0],
      [0x21, 0x28],
    ],
    body: [0xb1, 0x20, ...bankCode(0x15)],
    b: null,
    bp: [0xfe, 0x7e],
    probe: 0xb1,
    pointer: [0, 0x28],
  },
  {
    name: "partial-bank-indirect-write",
    setup: bank(0x7e),
    seeds: [
      [0x20, 0],
      [0x21, 0x28],
    ],
    body: [0xa9, 0x5a, 0x91, 0x20, ...bankCode(0x15)],
    b: null,
    bp: [0xfe, 0x7e],
    probe: 0x91,
    pointer: [0, 0x28],
    ranges: [[0x2800, 0x12900]],
  },
  {
    name: "direct-zero",
    setup: dOne,
    body: [0x0b, 0x2b, 0xf0, 1, 0xdb, 0x7b, 0x09, 0x6b],
    d: 0,
    branch: 0xf0,
  },
  {
    name: "direct-nonzero",
    setup: dOne,
    body: [0x0b, 0x2b, 0xd0, 1, 0xdb, 0x7b, 0x09, 0x6a],
    d: 1,
    branch: 0xd0,
  },
  {
    name: "direct-sign",
    setup: dSign,
    body: [0x0b, 0x2b, 0x10, 1, 0xdb, 0x7b],
    d: 0x6b,
    branch: 0x10,
  },
  {
    name: "bank-zero",
    setup: bank(0, 1),
    body: [0x8b, 0xab, 0xf0, 1, 0xdb, 0x8b, 0x68, 0x09, 0x6b],
    b: 0,
    branch: 0xf0,
  },
  {
    name: "bank-nonzero",
    setup: bank(0, 1),
    body: [0x8b, 0xab, 0xd0, 1, 0xdb, 0x8b, 0x68, 0x09, 0x6a],
    b: 1,
    branch: 0xd0,
  },
  {
    name: "bank-positive",
    setup: bank(0x6b, 0x80),
    body: [0x8b, 0xab, 0x10, 1, 0xdb, 0x8b, 0x68],
    b: 0x6b,
    branch: 0x10,
  },
  {
    name: "bank-negative",
    setup: bank(0x6b, 0x80),
    body: [0x8b, 0xab, 0x30, 1, 0xdb, 0x8b, 0x68, 0x29, 0x7f],
    b: 0xeb,
    branch: 0x30,
  },
  {
    name: "block-move-register-lifetimes",
    setup: [...lowD, ...bank(0x6a)],
    body: [
      0xc2, 0x30, 0xa9, 0, 0, 0xa2, 0, 0x82, 0xa0, 0, 0x50, 0x54, 0x7e, 0x80,
      0xe2, 0x30, 0x7b,
    ],
    d: null,
    dp: [[255, 0x6b], null],
    b: 0x7e,
  },
  {
    name: "handler-direct-persists",
    setup: [],
    body: [0xa9, 0x6b, 0x5b, 0x7b],
    d: null,
    dp: [[255, 0x6b], null],
  },
  {
    name: "handler-bank-persists",
    setup: [],
    body: [...bank(0x6a), 0x8b, 0x68, 0x09, 1],
    b: null,
    bp: [0xfe, 0x6a],
  },
  {
    name: "unknown-direct-clears",
    setup: lowD,
    body: [0xaf, 0x40, 0x21, 0, 0x5b, 0x7b],
    d: null,
    ram: false,
  },
  {
    name: "unknown-bank-clears",
    setup: bank(0x6a),
    body: [0xaf, 0x40, 0x21, 0, 0x48, 0xab, 0x8b, 0x68, 0x09, 1],
    b: null,
    ram: false,
  },
  {
    name: "full-direct-normalization",
    setup: [],
    body: [0xf4, 0x6b, 0, 0x2b, 0x7b],
    d: 0x6b,
  },
  {
    name: "full-bank-normalization",
    setup: [],
    body: [0xa9, 0x6b, 0x48, 0xab, 0x8b, 0x68],
    b: 0x6b,
  },
  {
    name: "unknown-e-direct",
    sp: 0x1f0,
    setup: [...lowD, ...unknownE],
    body: restoreD,
    d: null,
    dp: [[255, 0x6b], null],
    paths: 2,
  },
  {
    name: "unknown-e-bank",
    sp: 0x1f0,
    setup: [...bank(0x6a), ...unknownE],
    body: restoreB,
    b: null,
    bp: [0xfe, 0x6a],
    paths: 2,
  },
  {
    name: "pld-does-not-infer-m",
    setup: lowD,
    body: [0x0b, 0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0x2b, 0x7b],
    d: null,
    dp: [[255, 0x6b], null],
    writerWidths: true,
  },
  {
    name: "plb-does-not-infer-m",
    setup: bank(0x6a),
    body: [
      0x8b, 0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xab, 0xe2, 0x20, 0x8b, 0x68, 0x09,
      1,
    ],
    b: null,
    bp: [0xfe, 0x6a],
    pullM: null,
  },
];
const part = (actual, expected = null) => {
  if (expected === null) assert.equal(actual ?? null, null);
  else {
    assert.ok(actual);
    assert.equal(actual.known_mask, expected[0]);
    assert.equal(actual.value, expected[1]);
  }
};
const registers = (facts, item) => {
  assert.equal(facts.d_value, "d" in item ? item.d : 0, item.name);
  assert.equal(facts.dbr_value, "b" in item ? item.b : 0, item.name);
  part(facts.register_byte_facts?.d_low, item.dp?.[0]);
  part(facts.register_byte_facts?.d_high, item.dp?.[1]);
  part(facts.register_byte_facts?.dbr, item.bp);
};

/** Literal D/DBR transport, bounds and return PCs; no production register or instruction interpreter. */
export async function verifyPackageSnesAddressRegisters(invoke, workspace) {
  let workflows = 0;
  for (const item of cases) {
    const paths = item.paths ?? 1,
      original = snesCartridgeFixture("headered");
    const put = (address, code) => original.set(code, 512 + (address & 0x7fff));
    const prefix = [
      ...[
        [0x2181, 0x20],
        [0x2182, 0x30],
        [0x2183, 0],
        [0x4300, 0],
        [0x4301, 0x80],
        [0x4302, 0],
        [0x4303, 0x82],
        [0x4304, 0x80],
        [0x4305, 1],
        [0x4306, 0],
        ...(item.seeds ?? []),
      ].flatMap(([a, v]) => store(a, v)),
      ...item.setup,
    ];
    const emit = 0x9000 + item.body.length,
      rti = emit + 8;
    put(0x8000, [...prefix, 0x20, 0, 0xa0, 0xdb]);
    put(0xa000, [0xea, 0x22, 0, 4, 0x7e, 0x60]);
    put(0x8200, [0x6b]);
    put(0x9000, [
      ...item.body,
      0x8f,
      0,
      4,
      0x7e,
      0x5c,
      rti & 255,
      rti >>> 8,
      0x80,
      0x40,
    ]);
    for (const v of [0xffea, 0xffee, 0xfffa, 0xfffe]) put(v, [0, 0x90]);
    const path = join(workspace, `literal-address-register-${item.name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: item.e ?? false, m: true, x: true, c: true },
        initial_stack_pointer: item.sp ?? (item.e ? 0x1f0 : 0x1ff0),
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: [],
        interrupt_events: [
          { before_address: 0x80a000, kind: item.kind ?? "nmi" },
        ],
      },
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 256,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted");
    const emitted = graph.states.filter(
      (s) => s.status === "decoded" && s.address === emit,
    );
    assert.equal(emitted.length, item.writerWidths ? 2 : paths, item.name);
    if (item.writerWidths)
      assert.deepEqual(emitted.map((s) => s.context.m).sort(), [false, true]);
    for (const state of emitted) {
      registers(state.facts, item);
      if ("writerM" in item) assert.equal(state.context.m, item.writerM);
      assert.equal(
        graph.ram_writes[state.ram_writes[0]].value,
        item.ram === false ? null : 0x6b,
        item.name,
      );
      assert.equal(graph.call_frames[state.facts.frame_index].kind, "rti");
    }
    const entries = graph.states.filter((s) => s.status === "interrupt-entry");
    assert.equal(entries.length, paths, item.name);
    for (const entry of entries)
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === entry.interrupt_frame &&
            e.target_address === 0x80a000,
        ),
      );
    assert.equal(
      graph.edges.some((e) => e.kind === "interrupt-continuation"),
      false,
    );
    const ram = graph.states.filter(
      (s) => s.status === "decoded" && s.address === 0x7e0400,
    );
    assert.equal(
      ram.length,
      item.ram === false ? 0 : item.writerWidths ? 2 : paths,
      `${item.name}: missing RAM code after register restore`,
    );
    for (const state of ram) {
      registers(state.facts, item);
      const carrier = {
        "direct-page": "a",
        "direct-partial-mask": "a",
        "irq-direct": "a",
        "emulation-direct": "a",
        "pld-does-not-infer-m": "a",
      }[item.name];
      if (carrier === undefined)
        assert.equal(state.facts.condition_value, null);
      else {
        const producer = graph.states.find(
          (s) =>
            s.status === "decoded" &&
            s.index < entries[0].index &&
            s.instruction.mnemonic === "TCD",
        );
        assert.ok(producer, item.name);
        if (item.name === "direct-partial-mask") {
          const rti = graph.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
          );
          assert.ok(rti, item.name);
          const captured = entries[0].facts_after.register_continuity;
          assert.ok(captured?.a_high, item.name);
          assert.ok(captured.a_low, item.name);
          assert.deepEqual(
            rti.facts.register_continuity?.a_high,
            captured.a_high,
            item.name,
          );
          assert.notDeepEqual(
            rti.facts.register_continuity?.a_low,
            captured.a_low,
            item.name,
          );
        }
        assert.deepEqual(
          state.facts.condition_value,
          {
            origin_state: producer.index,
            value_snapshot: { known_mask: item.dp[0][0], value: item.dp[0][1] },
            register: carrier,
            width: false,
            negative: true,
            zero: null,
          },
          item.name,
        );
      }
      assert.equal(state.instruction.mnemonic, "RTL");
      const edge = graph.edges.find(
        (e) => e.from_state === state.index && e.kind === "return",
      );
      assert.equal(edge.admission, "followed");
      assert.equal(edge.target_address, 0x80a005);
      const frame = graph.call_frames[edge.frame_index];
      assert.equal(frame.kind, "rtl");
      const parent = graph.call_frames[frame.parent_frame];
      assert.ok(parent);
      assert.equal(parent.kind, "rts");
      assert.equal(parent.parent_frame, null);
      assert.equal(
        graph.states[parent.call_state].address,
        0x808000 + prefix.length,
      );
      assert.equal(graph.states[parent.call_state].context.e, state.context.e);
      assert.equal(graph.states[frame.call_state].address, 0x80a001);
    }
    const outer = graph.edges.filter(
      (e) =>
        e.kind === "return" &&
        e.frame_index !== null &&
        graph.states[graph.call_frames[e.frame_index].call_state].address ===
          0x808000 + prefix.length,
    );
    assert.equal(
      outer.length,
      item.ram === false ? 0 : item.writerWidths ? 2 : paths,
      item.name,
    );
    for (const edge of outer) {
      assert.equal(edge.admission, "followed");
      assert.equal(edge.target_address, 0x808000 + prefix.length + 3);
    }
    assert.equal(
      graph.edges.some((e) => e.kind === "call-continuation"),
      item.ram === false,
    );
    if (item.probe !== undefined) {
      const state = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address >= 0x9000 &&
          s.address < emit &&
          s.instruction.source_bytes[0].value === item.probe,
      );
      assert.ok(state, item.name);
      assert.deepEqual(
        [
          state.facts_after.wram_address_low,
          state.facts_after.wram_address_mid,
          state.facts_after.wram_address_high,
        ],
        ["port" in item ? item.port : 0x20, 0x30, 0],
        item.name,
      );
      assert.deepEqual(state.data_reads, []);
      if (item.ranges) {
        assert.deepEqual(state.ram_writes, []);
        assert.deepEqual(
          state.ram_invalidations.map(({ start, end }) => [start, end]),
          item.ranges,
          item.name,
        );
        assert.equal(state.facts_after.frame_index, state.facts.frame_index);
        assert.equal(state.facts_after.dma_version, state.facts.dma_version);
      }
      if (item.pointer) {
        assert.deepEqual(
          state.data_pointer.source_bytes.map((b) => b.value),
          item.pointer,
        );
        assert.equal(state.data_pointer.data_address, null);
      }
    }
    if (item.branch !== undefined) {
      const state = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.source_bytes[0].value === item.branch,
      );
      assert.ok(state);
      assert.equal(state.context.m, true);
      assert.equal(state.instruction.context_after.m, true);
    }
    if ("pullM" in item) {
      const state = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address >= 0x9000 &&
          s.address < emit &&
          s.instruction.mnemonic === "PLB",
      );
      assert.equal(state.instruction.context_after.m, item.pullM);
    }
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    for (const state of graph.states)
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...(state.data_reads ?? []),
        ...(state.data_pointer?.source_bytes ?? []),
      ]) {
        if (byte.file_offset !== undefined)
          assert.equal(original[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
        }
      }
    assert.deepEqual(await readFile(path), original);
  }
  return { ok: true, workflows, original_unchanged: true };
}
