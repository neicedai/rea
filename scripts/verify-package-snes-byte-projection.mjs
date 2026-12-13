import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "word-nmi" },
  { name: "word-irq", kind: "irq" },
  { name: "word-php", php: true },
  { name: "emulation-word", emu: true },
  { name: "nested-php", php: true, nested: true },
  { name: "repeated-nmi", repeat: true },
  { name: "word-bit", bit: true },
  { name: "php-word-bit", bit: true, php: true },
  { name: "word-zero", zero: true },
  { name: "byte-nmi", byte: true },
  { name: "byte-php", byte: true, php: true },
  { name: "emulation-byte", byte: true, emu: true },
  { name: "byte-zero", byte: true, zero: true },
  { name: "php-byte-zero", byte: true, zero: true, php: true },
  { name: "word-compare-zero", compare: true, operand: 0 },
  { name: "word-compare-order", compare: true, operand: 0x8001 },
  { name: "byte-compare", compare: true, byte: true, operand: 0x80 },
  { name: "live-carry-swap", compare: true, operand: 0x8000, live: true },
  { name: "word-sign-dbr", dbr: true },
  { name: "reloaded-sign", reload: true, lost: true },
  { name: "overwritten-p", overwrite: true, lost: true },
  {
    name: "incomplete-word",
    compare: true,
    operand: 0,
    clobber: true,
  },
];
// Literal selector sets from independent original-value/status integer queries.
const expectedSelectors = {
  "word-nmi": [32],
  "word-irq": [32],
  "word-php": [32],
  "emulation-word": [32],
  "nested-php": [32],
  "repeated-nmi": [32],
  "word-bit": [32],
  "php-word-bit": [32],
  "word-zero": [32],
  "byte-nmi": [32],
  "byte-php": [32],
  "emulation-byte": [32],
  "byte-zero": [32],
  "php-byte-zero": [32],
  "word-compare-zero": [32],
  "word-compare-order": [32],
  "byte-compare": [32],
  "live-carry-swap": [32],
  "word-sign-dbr": [32],
  "reloaded-sign": [32, 160],
  "overwritten-p": [32],
  "incomplete-word": [32],
};
function program(p) {
  const bank = p.emu ? 0 : 0x80,
    fun = (bank << 16) | 0x8a80,
    hbank = p.emu ? 0 : 0x7f,
    handlerAt = (hbank << 16) | 0xe00;
  const body = p.byte
    ? [
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        0x80,
        ...(!p.zero && !p.compare ? [0x09, 1] : []),
      ]
    : p.emu
      ? [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0xeb, 0xa9, 1]
      : [
          0xc2,
          0x20,
          0xaf,
          0x40,
          0x21,
          0,
          0x29,
          p.zero || p.compare ? 255 : 0,
          0x80,
          0x09,
          p.zero || p.compare ? 0 : 1,
          0,
        ];
  let producer = fun + body.length - (p.byte ? 2 : 0),
    nProducer = producer;
  if (!p.byte) {
    producer = fun + body.length;
    body.push(0x5b);
    nProducer = producer;
  }
  if (p.bit) {
    producer = fun + body.length;
    body.push(0x89, 0, 0x80);
  }
  if (p.compare) {
    producer = fun + body.length;
    body.push(
      p.byte ? 0xc9 : 0xc9,
      p.operand & 255,
      ...(!p.byte ? [p.operand >>> 8] : []),
    );
  }
  if (!p.byte && !p.emu) body.push(0xe2, 0x20);
  const handler = [0xf4, 0x40, 0, 0x2b, 0xeb, ...(p.byte ? [0xa9, 0x40] : [])];
  if (p.dbr) handler.push(0x48, 0xab, 0xa9, 0);
  if (p.reload) handler.push(0xaf, 0x40, 0x21, 0, 0x29, 0x80);
  if (p.clobber) handler.push(0xa9, 0x40);
  if (p.overwrite) handler.push(...store(0x1fea, 0x30));
  const phps = [],
    plps = [];
  if (p.live) body.push(...handler);
  else if (p.php) {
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
  body.push(
    p.live ? 0xb0 : p.compare || p.zero || p.bit ? 0xf0 : 0x10,
    1,
    0xdb,
  );
  if (p.dbr) body.push(0x8b, 0x68);
  else if (p.byte || p.repeat || (p.compare && !p.live)) body.push(0xeb);
  body.push(
    0x29,
    0x80,
    ...(p.live || (p.byte && p.compare) ? [0x49, 0x80] : []),
    0x09,
    0x20,
    0xaa,
  );
  const indirect = fun + body.length;
  body.push(0xfc, 0, 0x12, 0x6b);
  const prefix = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e12a0, [0, 0x0d]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(0x7e0d00, [0x60]),
    ...(!p.php && !p.live
      ? copy(((hbank || 0x7e) << 16) | 0xe00, handler)
      : []),
  ];
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, hbank], 512 + 0x3000);
  for (const v of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (v & 0x7fff));
  return {
    bytes,
    producer,
    nProducer,
    fun,
    branch,
    indirect,
    handlerAt,
    rtiAt: p.php || p.live ? null : handlerAt + handler.length - 1,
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
      interrupt_events:
        p.php || p.live
          ? []
          : [
              { before_address: branch, kind: p.kind ?? "nmi" },
              ...(p.repeat ? [{ before_address: branch, kind: "nmi" }] : []),
            ],
    },
  };
}

const at = (g, address) =>
    g.states.find((s) => s.status === "decoded" && s.address === address),
  proved = (g) =>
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
  const restores = g.states.filter(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === (p.php ? "PLP" : "RTI"),
  );
  const restored = p.live ? at(g, c.branch).facts : restores.at(-1).facts_after;
  if (p.clobber) {
    assert.deepEqual(
      restored.condition_compare,
      {
        register: null,
        width: false,
        origin_state: at(g, c.producer).index,
        byte_sources: { low: "a_high", high: null },
        input_snapshot: { known_mask: 0x7f00, value: 0 },
        operand: { known_mask: 65535, value: 0 },
        active_flags: { negative: true, zero: true, carry: false },
      },
      p.name,
    );
    assert.equal(restored.condition_value, null, p.name);
  } else if (p.lost) {
    assert.equal(restored.condition_compare, null, p.name);
    assert.equal(restored.condition_value, null, p.name);
  } else if (p.compare) {
    const compare = restored.condition_compare;
    assert.ok(compare, p.name);
    assert.equal(compare.register, "a");
    assert.equal(compare.width, !!p.byte);
    assert.equal(compare.byte_swap, true);
    assert.equal(compare.origin_state, at(g, c.producer).index);
    assert.equal(compare.operand.value, p.operand);
    if (p.live) assert.equal(compare.active_flags.carry, true);
  } else {
    const expected = {
      register: p.dbr ? "dbr" : "a",
      width: !!p.byte,
      origin_state: at(g, c.producer).index,
      value_snapshot: {
        known_mask: p.byte ? 0x7f : p.zero ? 0x7f00 : 0x7fff,
        value: p.zero ? 0 : 1,
      },
      negative: !p.bit,
      zero: p.bit
        ? restored.condition_value.zero
        : p.zero
          ? { known_mask: 65535, value: 0 }
          : null,
      ...(!p.repeat ? { byte_swap: true } : {}),
      ...(p.bit
        ? {
            negative_source: {
              register: "a",
              width: false,
              origin_state: at(g, c.nProducer).index,
              value_snapshot: { known_mask: 0x7fff, value: 1 },
              byte_swap: true,
            },
          }
        : {}),
    };
    if (p.bit)
      assertMaskedZero(
        expected.zero,
        { known_mask: 65535, value: 0x8000 },
        expected.value_snapshot,
        false,
      );
    assert.deepEqual(restored.condition_value, expected, p.name);
  }
  if (p.repeat) {
    assert.equal(restores.length, 2);
    assert.equal(restores[0].facts_after.condition_value.byte_swap, true);
  }
  const frames = p.overwrite
    ? [2]
    : p.php || p.live
      ? [1, 0]
      : p.repeat
        ? [1, 2, 3, 0]
        : selectors.length === 2
          ? [1, 2, 3, 0, 0]
          : [1, 2, 0];
  assert.deepEqual(
    proved(g).map((e) => e.frame_index),
    frames,
    p.name,
  );
  for (const e of proved(g)) {
    const frame = g.call_frames[e.frame_index];
    assert.deepEqual(e.stack_reads, [...frame.stack_indices].reverse(), p.name);
    if (p.overwrite) assert.equal(frame.parent_frame, null, p.name);
    assert.equal(e.target_address, g.call_frames[e.frame_index].return_address);
    assert.equal(e.admission, "followed");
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
/** Independent literal byte layouts and original saved status; no production register/flag solvers. */
export async function verifyPackageSnesByteProjection(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(
      workspace,
      `literal-byte-projection-${p.name}${suffix}.smc`,
    );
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
      p.name === "word-nmi"
        ? [c.rtiAt, c.code]
        : p.name === "byte-php"
          ? [c.plps[0]]
          : p.name === "word-compare-order"
            ? [c.rtiAt]
            : p.name === "live-carry-swap"
              ? [c.branch]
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
        proved(g).some((e) => e.frame_index === 0),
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
