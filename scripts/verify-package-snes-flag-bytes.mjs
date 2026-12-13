import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "native-nmi" },
  { name: "native-irq", kind: "irq" },
  { name: "native-php", php: true },
  { name: "emulation-nmi", emu: true },
  { name: "emulation-irq", emu: true, kind: "irq" },
  { name: "emulation-php", emu: true, php: true },
  { name: "native-nested-nmi", nested: true },
  { name: "native-nested-php", php: true, nested: true },
  { name: "native-high-reload", reload: true, lost: true },
  { name: "native-overwritten-p", overwrite: true, lost: true },
  { name: "native-compare-low", compare: true },
  { name: "native-split-nz", split: true, baseline_known: true },
  { name: "php-split-nz", split: true, php: true, baseline_known: true },
  { name: "native-bit-high", bit: 0x8000 },
  { name: "native-bit-low-lost", bit: 0x80, lost: true },
  { name: "native-bit-low-high-changed", bit: 0x80, high_change: true },
];
// Literal selector sets from independent original-value/status integer queries.
const expectedSelectors = {
  "native-nmi": [32],
  "native-irq": [32],
  "native-php": [32],
  "emulation-nmi": [32],
  "emulation-irq": [32],
  "emulation-php": [32],
  "native-nested-nmi": [32],
  "native-nested-php": [32],
  "native-high-reload": [32, 160],
  "native-overwritten-p": [32, 160],
  "native-compare-low": [32],
  "native-split-nz": [32],
  "php-split-nz": [32],
  "native-bit-high": [32],
  "native-bit-low-lost": [32, 160],
  "native-bit-low-high-changed": [32],
};
function program(p) {
  const bank = p.emu ? 0 : 0x80,
    fun = (bank << 16) | 0x8a80,
    handlerBank = p.emu ? 0 : 0x7f,
    handlerAt = (handlerBank << 16) | 0xe00;
  const bitLow = p.bit === 0x80,
    mask = p.high_change ? 0x0080 : bitLow ? 0x8080 : p.split ? 0x80ff : 0x8000,
    or = p.high_change ? 0x0100 : p.split ? 0 : 1;
  const body = p.emu
    ? [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0xeb, 0xa9, 1]
    : [
        0xc2,
        0x20,
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        mask & 255,
        mask >>> 8,
        0x09,
        or & 255,
        or >>> 8,
      ];
  const signProducer = fun + body.length;
  body.push(0x5b);
  let zeroProducer = signProducer;
  if (p.compare) {
    zeroProducer = fun + body.length;
    body.push(0xc9, 1, 0);
  }
  if (p.bit !== undefined) {
    zeroProducer = fun + body.length;
    body.push(0x89, p.bit & 255, p.bit >>> 8);
  }
  if (!p.emu) body.push(0xe2, 0x20);
  let handler = p.reload
    ? [
        0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0, 0x80, 0x5b, 0xe2, 0x20, 0xa9,
        0,
      ]
    : p.high_change
      ? [0xeb, 0xa9, 0x40, 0xeb, 0x5b]
      : p.split
        ? [0xa9, 0x40, 0xa9, 0]
        : [0xa9, 0x40, 0x5b, 0xa9, 0];
  if (p.overwrite) handler.push(...store(0x1fea, 0x30));
  const phps = [],
    plps = [];
  if (p.php) {
    phps.push(fun + body.length);
    body.push(0x08);
    if (p.nested) {
      phps.push(fun + body.length);
      body.push(0x08);
    }
    body.push(...handler);
    plps.push(fun + body.length);
    body.push(0x28);
    if (p.nested) {
      plps.push(fun + body.length);
      body.push(0x28);
    }
  } else handler.push(0x40);
  const branch = fun + body.length;
  body.push(p.bit !== undefined ? 0xf0 : 0x10, 1, 0xdb);
  if (p.split) body.push(0xf0, 1, 0xdb, 0x7b);
  else if (!p.high_change) body.push(0xeb);
  body.push(0x09, 0x20, 0xaa);
  const indirect = fun + body.length;
  body.push(0xfc, 0, 0x12, 0x6b);
  const prefix = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e12a0, [0, 0x0d]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(0x7e0d00, [0x60]),
    ...(!p.php ? copy(((handlerBank || 0x7e) << 16) | 0xe00, handler) : []),
  ];
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, handlerBank], 512 + 0x3000);
  for (const v of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (v & 0x7fff));
  return {
    bytes,
    fun,
    signProducer,
    zeroProducer,
    branch,
    indirect,
    handlerAt,
    rtiAt: p.php ? null : handlerAt + handler.length - 1,
    phps,
    plps,
    code: (bank << 16) | 0xc00,
    alternate: (bank << 16) | 0xd00,
    continuation: (bank << 16) + 0x8000 + prefix.length + 4,
    root: {
      address: (bank << 16) | 0x8000,
      initial_cpu: { e: !!p.emu, m: true, x: true, c: false },
      initial_stack_pointer: p.emu ? 0x1f0 : 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: true,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: p.php
        ? []
        : [
            { before_address: branch, kind: p.kind ?? "nmi" },
            ...(p.nested
              ? [{ before_address: handlerAt + 2, kind: "nmi" }]
              : []),
          ],
    },
  };
}

const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const returns = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.frame_index !== null);
// Compare each original bit-pair term under immutable input bounds. Guard flags
// select actual memory BIT N/V bits; current replacement bytes never enter here.
function assertMaskedZero(zero, operand, snapshot, width, memoryFlags = false) {
  assert.ok(zero);
  const cell = (table, pair) => (table >>> (2 * pair)) & 3;
  for (let n = 0; n < 2; n++)
    for (let v = 0; v < 2; v++) {
      const flagMask = memoryFlags ? (width ? 0xc0 : 0xc000) : 0,
        flagValue = memoryFlags
          ? (n << (width ? 7 : 15)) | (v << (width ? 6 : 14))
          : 0;
      if (((operand.value ^ flagValue) & operand.known_mask & flagMask) !== 0)
        continue;
      for (let bit = 0; bit < 8; bit++)
        for (let pair = 0; pair < 4; pair++) {
          const mask = (1 << bit) | (width ? 0 : 1 << (bit + 8)),
            a = ((pair & 1) << bit) | (width ? 0 : (pair >>> 1) << (bit + 8));
          if (((a ^ snapshot.value) & snapshot.known_mask & mask) !== 0)
            continue;
          let expected = 0;
          for (let b = 0; b < (width ? 2 : 4); b++) {
            const value =
              ((b & 1) << bit) | (width ? 0 : (b >>> 1) << (bit + 8));
            if (
              ((value ^ operand.value) & operand.known_mask & mask) !== 0 ||
              ((value ^ flagValue) & flagMask & mask) !== 0
            )
              continue;
            expected |= (a & value) === 0 ? 1 : 2;
          }
          let actual;
          if ("kind" in zero && zero.kind === "bit-joint") {
            const entry = zero.tables[bit];
            actual = cell(
              typeof entry === "number" ? entry : entry[bit === 6 ? v : n],
              pair,
            );
          } else {
            const definite = "kind" in zero ? zero.value : 65535,
              possible = "kind" in zero ? zero.value | ~zero.known_mask : 65535;
            actual =
              (a & definite & mask) !== 0
                ? 2
                : (a & possible & mask) !== 0
                  ? 3
                  : 1;
          }
          assert.equal(
            actual,
            expected,
            "Original masked zero term " +
              bit +
              "/" +
              pair +
              "/N" +
              n +
              "/V" +
              v,
          );
        }
    }
}

function verify(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const selectors = expectedSelectors[p.name],
    code = selectors.includes(32);
  assert.equal(at(g, c.code) !== undefined, code, p.name);
  assert.equal(
    at(g, c.alternate) !== undefined,
    selectors.includes(160),
    p.name,
  );
  assert.equal(
    at(g, c.continuation) !== undefined,
    selectors.length !== 0,
    p.name,
  );
  assert.deepEqual(
    g.indirect_pointers.map((pointer) => pointer.x_value).sort((a, b) => a - b),
    selectors,
    p.name,
  );
  for (const pointer of g.indirect_pointers) {
    assert.equal(
      pointer.target_address,
      pointer.x_value === 32 ? c.code : c.alternate,
      p.name,
    );
    assert.equal(
      g.states[pointer.state_index].facts.x_value,
      pointer.x_value,
      p.name,
    );
    assert.deepEqual(
      pointer.source_bytes.map((byte) => byte.cpu_address),
      [0, 1].map(
        (offset) => (c.fun & 0xff0000) | (0x1200 + pointer.x_value + offset),
      ),
      p.name,
    );
  }
  const conditions = g.states.filter(
    (state) =>
      state.address === c.indirect && state.status === "index-value-condition",
  );
  assert.equal(conditions.length, selectors.length === 2 ? 1 : 0, p.name);
  for (const condition of conditions) {
    assert.equal(condition.bit_index, 7, p.name);
    assert.deepEqual(condition.facts_after, condition.facts, p.name);
    assert.deepEqual(condition.data_reads, [], p.name);
  }
  const restored = g.states
    .filter(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === (p.php ? "PLP" : "RTI"),
    )
    .at(-1);
  assert.ok(restored, p.name);
  const value = restored.facts_after.condition_value,
    origin = at(g, c.signProducer).index,
    mask = p.high_change
      ? 0x0080
      : p.bit === 0x80
        ? 0x8080
        : p.split
          ? 0x80ff
          : 0x8000,
    or = p.high_change ? 0x0100 : p.split ? 0 : 1,
    valueSnapshot = { known_mask: (~mask | or) & 65535, value: or };
  if (p.reload || p.overwrite || p.compare) assert.equal(value, null, p.name);
  else if (p.split)
    assert.deepEqual(
      value,
      {
        origin_state: origin,
        value_snapshot: valueSnapshot,
        register: "d",
        width: false,
        negative: true,
        zero: { known_mask: 65535, value: 0 },
      },
      p.name,
    );
  else if (p.high_change)
    assert.deepEqual(
      value,
      {
        origin_state: at(g, c.zeroProducer).index,
        value_snapshot: valueSnapshot,
        register: null,
        byte_sources: { low: "a_low", high: null },
        width: false,
        negative: false,
        zero: value.zero,
      },
      p.name,
    );
  else if (p.bit === 0x8000)
    assert.deepEqual(
      value,
      {
        origin_state: at(g, c.zeroProducer).index,
        value_snapshot: valueSnapshot,
        register: null,
        byte_sources: { low: null, high: "a_high" },
        width: false,
        negative: false,
        zero: value.zero,
        negative_source: {
          origin_state: origin,
          value_snapshot: valueSnapshot,
          register: "a",
          width: false,
        },
      },
      p.name,
    );
  else if (p.bit === 0x80)
    assert.deepEqual(
      value,
      {
        origin_state: at(g, c.zeroProducer).index,
        value_snapshot: valueSnapshot,
        register: null,
        byte_sources: { low: null, high: "a_high" },
        width: false,
        negative: false,
        zero: value.zero,
        negative_source: {
          origin_state: origin,
          value_snapshot: valueSnapshot,
          register: "a",
          width: false,
        },
      },
      p.name,
    );
  else
    assert.deepEqual(
      value,
      {
        origin_state: origin,
        value_snapshot: valueSnapshot,
        register: "a",
        width: false,
        negative: true,
        zero: null,
      },
      p.name,
    );
  if (p.bit && value)
    assertMaskedZero(
      value.zero,
      { known_mask: 65535, value: p.bit },
      valueSnapshot,
      false,
    );
  if (p.compare)
    assert.deepEqual(
      restored.facts_after.condition_compare,
      {
        register: null,
        width: false,
        origin_state: at(g, c.zeroProducer).index,
        byte_sources: { low: null, high: "a_high" },
        input_snapshot: { known_mask: 0x7fff, value: 1 },
        operand: { known_mask: 65535, value: 1 },
        active_flags: { negative: true, zero: true, carry: false },
      },
      p.name,
    );
  if (p.bit === 0x80 && !p.high_change) {
    assert.equal(restored.facts_after.condition_flags.zero, null, p.name);
    assert.equal(
      g.edges.filter(
        (e) =>
          e.from_state === at(g, c.branch).index &&
          ["branch-taken", "branch-not-taken"].includes(e.kind) &&
          e.admission === "followed",
      ).length,
      2,
      p.name,
    );
  }
  const indices = p.overwrite
    ? [2, 3]
    : p.php
      ? [1, 0]
      : p.nested
        ? [2, 1, 3, 0]
        : selectors.length === 2
          ? [1, 2, 3, 0, 0]
          : [1, 2, 0];
  assert.deepEqual(
    returns(g).map((e) => e.frame_index),
    indices,
    p.name,
  );
  for (const edge of returns(g)) {
    const frame = g.call_frames[edge.frame_index];
    assert.deepEqual(
      edge.stack_reads,
      [...frame.stack_indices].reverse(),
      p.name,
    );
    if (p.overwrite) assert.equal(frame.parent_frame, null, p.name);
    assert.equal(edge.admission, "followed");
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
  }
  for (const selector of selectors) {
    const target = selector === 32 ? c.code : c.alternate;
    const state = at(g, target),
      byte = state.instruction.source_bytes[0];
    assert.equal(state.instruction.mnemonic, "RTS", p.name);
    assert.equal(byte.source, "ram", p.name);
    assert.equal(byte.value, 0x60, p.name);
    assert.equal(g.ram_writes[byte.write_index].value, 0x60, p.name);
    assert.equal(
      g.ram_writes[byte.write_index].cpu_address,
      selector === 32 ? 0x7e0c00 : 0x7e0d00,
      p.name,
    );
    assert.ok(
      g.states.some(
        (state) =>
          state.status === "decoded" &&
          state.address === c.indirect &&
          state.facts.x_value === selector,
      ),
      p.name,
    );
  }
}
/** Literal flag dependencies and original saved P ownership, independent of production solvers. */
export async function verifyPackageSnesFlagBytes(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-flag-bytes-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const s of g.states)
      for (const b of [
        ...(s.status === "decoded" ? s.instruction.source_bytes : []),
        ...("data_reads" in s ? s.data_reads : []),
      ])
        if (b.file_offset !== undefined)
          assert.equal(c.bytes[b.file_offset], b.value);
    return g;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    verify(g, p, c);
    const addresses =
      p.name === "native-nmi"
        ? [c.rtiAt, c.code]
        : p.name === "native-php"
          ? [c.plps[0]]
          : p.name === "native-bit-high" || p.name === "native-split-nz"
            ? [c.rtiAt]
            : [];
    for (const address of addresses)
      cuts.push({ p, c, address, index: at(g, address).index });
  }
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      if (!after)
        assert.ok(
          g.states.some((s) => s.status === "pending" && s.address === address),
        );
      assert.equal(
        returns(g).some((e) => e.frame_index === 0),
        false,
      );
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
