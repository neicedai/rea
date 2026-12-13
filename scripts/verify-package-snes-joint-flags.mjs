import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "nmi-low", zero: true, reloadHigh: true },
  { name: "irq-low", zero: true, reloadHigh: true, kind: "irq" },
  { name: "php-low", zero: true, reloadHigh: true, php: true },
  {
    name: "nested-php-low",
    zero: true,
    reloadHigh: true,
    php: true,
    nested: true,
  },
  { name: "emulation-low", zero: true, reloadHigh: true, emu: true },
  { name: "dbr-low", zero: true, reverse: true, loseReverseSign: true },
  { name: "high-physical-low", zero: true, scalarLow: true },
  { name: "resaved-joint", zero: true, reloadHigh: true, preSplit: true },
  {
    name: "negative-high",
    zero: true,
    reloadHigh: true,
    negative: true,
    unresolved: true,
  },
  {
    name: "unknown-high-bits",
    zero: true,
    reloadHigh: true,
    maskHigh: 255,
    unresolved: true,
  },
  {
    name: "overwritten-n",
    zero: true,
    reloadHigh: true,
    flagOverwrite: 0x80,
    unresolved: true,
  },
  {
    name: "overwritten-z",
    zero: true,
    reloadHigh: true,
    flagOverwrite: 2,
    unresolved: true,
  },
  {
    name: "independent-bit",
    bit: true,
    independent: true,
    reloadHigh: true,
    unresolved: true,
  },
  {
    name: "queried-low-replaced",
    zero: true,
    reloadLow: true,
    unresolved: true,
  },
  {
    name: "both-bytes-lost",
    zero: true,
    reloadLow: true,
    reloadHigh: true,
    unresolved: true,
  },
  {
    name: "overwritten-p",
    zero: true,
    reloadHigh: true,
    overwrite: true,
    unresolved: true,
  },
  {
    name: "only-n",
    zero: true,
    reloadHigh: true,
    onlyN: true,
    unresolved: true,
  },
  {
    name: "only-z",
    zero: true,
    reloadHigh: true,
    onlyZ: true,
    unresolved: true,
  },
  {
    name: "zero-then-negative",
    zero: true,
    reloadHigh: true,
    contradiction: "zn",
  },
  {
    name: "negative-then-zero",
    zero: true,
    reloadHigh: true,
    contradiction: "nz",
  },
];
// Literal selectors independently checked from each original-word/status query.
const expectedSelectors = {
  "nmi-low": [0xa0],
  "irq-low": [0xa0],
  "php-low": [0xa0],
  "nested-php-low": [0xa0],
  "emulation-low": [0xa0],
  "dbr-low": [0xa0],
  "high-physical-low": [0xa0],
  "resaved-joint": [0xa0],
  "negative-high": [0x20, 0xa0],
  "unknown-high-bits": [0x20, 0xa0],
  "overwritten-n": [0x20, 0xa0],
  "overwritten-z": [0x20, 0xa0],
  "independent-bit": [0x20, 0xa0],
  "queried-low-replaced": [0x20, 0xa0],
  "both-bytes-lost": [0x20, 0xa0],
  "overwritten-p": [0x20, 0xa0],
  "only-n": [0x20, 0xa0],
  "only-z": [0x20, 0xa0],
  "zero-then-negative": [],
  "negative-then-zero": [],
};
function verifyBitZero(zero, p) {
  assert.equal(zero.kind, "bit-joint", p.name);
  assert.equal(zero.tables.length, 8, p.name);
  assert.ok(
    zero.tables.every((table) => typeof table === "number"),
    p.name,
  );
  // Decode the reported relation independently over every original word.
  // The literal AND bounds admit four words; the immediate BIT tests $8080.
  for (let original = 0; original <= 65535; original++) {
    let contributions = 1;
    for (const [offset, table] of zero.tables.entries()) {
      const row =
          ((original >>> offset) & 1) |
          (((original >>> (offset + 8)) & 1) << 1),
        term = (table >>> (row * 2)) & 3;
      contributions =
        ((contributions & 1) !== 0 ? term : 0) |
        ((contributions & 2) !== 0 && term !== 0 ? 2 : 0);
    }
    const expected =
      (original & 0x7f7f) !== 0 ? 0 : 1 << Number((original & 0x8080) !== 0);
    assert.equal(contributions, expected, `${p.name} original ${original}`);
  }
}
function program(p) {
  const bank = p.emu ? 0 : 0x80,
    hbank = p.emu ? 0 : 0x7f,
    fun = (bank << 16) | 0x8a80,
    handlerAt = (hbank << 16) | 0xe00;
  const body = p.emu
    ? [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0xeb, 0xaf, 0x41, 0x21, 0, 0x29, 0x80]
    : [
        0xc2,
        0x20,
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        p.maskLow ?? 0x80,
        p.maskHigh ?? 0x80,
        ...(p.orValue !== undefined
          ? [0x09, p.orValue & 255, p.orValue >>> 8]
          : !p.zero
            ? [0x09, 1, p.bit ? 1 : 0]
            : []),
      ];
  if (p.partialOperand)
    body.unshift(
      0xc2,
      0x20,
      0xaf,
      0x42,
      0x21,
      0,
      0x29,
      0xff,
      0,
      0x09,
      0,
      0x80,
      0x8f,
      0,
      9,
      0x7e,
    );
  let producer, nProducer;
  if (p.independent) {
    body.splice(
      0,
      body.length,
      0xc2,
      0x20,
      0xaf,
      0x42,
      0x21,
      0,
      0x29,
      0x80,
      0x80,
      0x5b,
      8,
      0xaf,
      0x40,
      0x21,
      0,
      0x29,
      0x80,
      0x80,
      0x28,
    );
    nProducer = fun + 9;
    producer = fun + body.length;
    body.push(0x89, 0x80, 0x80);
  } else {
    producer = fun + body.length;
    nProducer = producer;
    body.push(0x5b);
  }
  if (!p.emu) body.push(0xe2, 0x20);
  if (p.preSplit) body.push(8, 0xa9, 0x40, 0x28);
  const handler = [
    ...(p.preSplit ? [0x7b] : []),
    ...(!p.intact ? [0xf4, 0x40, 0, 0x2b] : []),
  ];
  if (p.scalarLow) handler.push(0xeb, 0xa9, 0x40);
  else if (p.scalarHigh) handler.push(0xa9, 1);
  else if (p.reverse) handler.push(0x48, 0xab, 0xeb, 0xaa);
  else handler.push(0xaa, 0xeb, ...(p.xy ? [0xa8] : [0x48, 0xab]));
  if (!p.scalarHigh && !p.scalarLow) handler.push(0xa9, 0, 0xeb, 0xa9, 0x40); // Destroy both original A bytes.
  if (p.reloadLow) handler.push(0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xaa);
  if (p.reloadHigh)
    handler.push(
      ...(p.reloadKnownHigh !== undefined
        ? [0xa9, p.reloadKnownHigh]
        : [0xaf, 0x41, 0x21, 0, 0x29, 0x80]),
      0x48,
      0xab,
    );
  if (p.loseReverseSign) handler.push(0xaf, 0x41, 0x21, 0, 0x29, 0x80, 0xaa);
  if (p.overwrite) handler.push(...store(0x1fea, 0x30));
  const phps = [],
    plps = [];
  if (p.live) body.push(...handler);
  else if (p.php) {
    phps.push(fun + body.length);
    body.push(8);
    if (p.nested) {
      phps.push(fun + body.length);
      body.push(8);
    }
    body.push(...handler);
    plps.push(fun + body.length);
    body.push(0x28);
    if (p.nested) {
      plps.push(fun + body.length);
      body.push(0x28);
    }
  } else handler.push(0x40);
  const checkpoint = fun + body.length;
  if (p.rejoin) body.push(0x8b, 0x68, 0xeb, 0x8a);
  if (p.flagOverwrite) body.push(0xc2, p.flagOverwrite);
  const branch = fun + body.length;
  if (!p.onlyZ)
    body.push(
      p.contradiction === "zn"
        ? 0xf0
        : p.contradiction === "nz" || p.negative
          ? 0x30
          : 0x10,
      1,
      0xdb,
    );
  if (!p.onlyN)
    body.push(
      p.contradiction === "zn" ? 0x30 : p.contradiction === "nz" ? 0xf0 : 0xd0,
      1,
      0xdb,
    );
  const useDbr = (p.reverse && !p.high) || (!p.reverse && p.high && !p.xy);
  body.push(
    ...(p.scalarLow || p.scalarHigh
      ? [0xeb]
      : useDbr
        ? [0x8b, 0x68]
        : p.high && p.xy
          ? [0x98]
          : [0x8a]),
    0x29,
    0x80,
    ...(!p.zero && !p.bit ? [0x49, 0x80] : []),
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
    ...(!p.live && !p.php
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
    checkpoint,
    branch,
    indirect,
    handlerAt,
    rtiAt: p.php || p.live ? null : handlerAt + handler.length - 1,
    phps,
    plps,
    code: (bank << 16) | (p.contradiction ? 0xc00 : 0xd00),
    alternate: (bank << 16) | (p.contradiction ? 0xd00 : 0xc00),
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
          : [{ before_address: checkpoint, kind: p.kind ?? "nmi" }],
    },
  };
}
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const proved = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.frame_index !== null);
function verify(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const selectors = expectedSelectors[p.name];
  assert.deepEqual(
    g.indirect_pointers.map((pointer) => pointer.x_value).sort((a, b) => a - b),
    selectors,
    p.name,
  );
  assert.equal(at(g, c.code) !== undefined, selectors.includes(0xa0), p.name);
  assert.equal(
    at(g, c.alternate) !== undefined,
    selectors.includes(0x20),
    p.name,
  );
  assert.equal(
    at(g, c.continuation) !== undefined,
    selectors.length !== 0,
    p.name,
  );
  if (p.contradiction) {
    assert.equal(at(g, c.indirect), undefined, p.name);
    assert.equal(g.indirect_pointers.length, 0, p.name);
    const second = at(g, c.branch + 3);
    assert.ok(second, p.name);
    const excluded = g.edges.find(
      (e) => e.from_state === second.index && e.kind === "branch-taken",
    );
    assert.equal(excluded.admission, "excluded", p.name);
    assert.equal(excluded.to_state, null, p.name);
    assert.equal(excluded.target_address, c.branch + 6, p.name);
    assert.equal(at(g, c.branch + 6), undefined, p.name);
  } else {
    for (const pointer of g.indirect_pointers) {
      assert.equal(
        pointer.target_address,
        pointer.x_value === 0xa0 ? c.code : c.alternate,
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
        state.address === c.indirect &&
        state.status === "index-value-condition",
    );
    assert.equal(conditions.length, selectors.length === 2 ? 1 : 0, p.name);
    for (const condition of conditions) {
      assert.equal(condition.bit_index, 7, p.name);
      assert.deepEqual(condition.facts_after, condition.facts, p.name);
      assert.deepEqual(condition.data_reads, [], p.name);
    }
  }
  const restore = g.states
    .filter(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === (p.php ? "PLP" : "RTI"),
    )
    .at(-1);
  assert.ok(restore, p.name);
  const restored = restore.facts_after;
  assert.equal(restored.condition_compare, null, p.name);
  if (p.overwrite || (p.reloadLow && p.reloadHigh))
    assert.equal(restored.condition_value, null, p.name);
  else {
    const carrier = p.reverse
      ? { register: "dbr" }
      : p.reloadLow
        ? { register: "dbr", byte_swap: true }
        : {
            register: null,
            byte_sources: { low: p.scalarLow ? "a_high" : "x_low", high: null },
          };
    const { zero, ...value } = restored.condition_value;
    assert.deepEqual(
      value,
      {
        ...carrier,
        width: false,
        origin_state: at(g, c.producer).index,
        value_snapshot: {
          known_mask:
            ~((p.maskLow ?? 0x80) | ((p.maskHigh ?? 0x80) << 8)) & 65535,
          value: 0,
        },
        negative: !p.independent,
      },
      p.name,
    );
    if (p.bit) {
      verifyBitZero(zero, p);
      assert.deepEqual(
        zero,
        at(g, c.producer).facts_after.condition_value.zero,
        p.name,
      );
    } else assert.deepEqual(zero, { known_mask: 65535, value: 0 }, p.name);
    assert.deepEqual(
      restored.condition_flags,
      { negative: null, zero: null, overflow: false },
      p.name,
    );
  }
  if (p.scalarLow) {
    assert.equal(restored.a_low, 0x40, p.name);
    assert.equal(at(g, c.branch).facts.a_low, 0x40, p.name);
  }
  if (p.flagOverwrite === 0x80)
    assert.equal(at(g, c.branch).facts.condition_value.negative, false, p.name);
  if (p.flagOverwrite === 2)
    assert.equal(at(g, c.branch).facts.condition_value, null, p.name);
  if (p.preSplit) {
    const inner = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    );
    assert.ok(inner, p.name);
    assert.equal(inner.facts_after.a_low, 0x40, p.name);
    assert.equal(
      inner.facts_after.condition_value.origin_state,
      at(g, c.producer).index,
      p.name,
    );
  }
  const frames = p.overwrite
    ? [2, 3]
    : selectors.length === 2
      ? [1, 2, 3, 0, 0]
      : selectors.length === 1
        ? p.php
          ? [1, 0]
          : [1, 2, 0]
        : [1];
  assert.deepEqual(
    proved(g).map((e) => e.frame_index),
    frames,
    p.name,
  );
  for (const edge of proved(g)) {
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
    assert.equal(edge.admission, "followed");
    const frame = g.call_frames[edge.frame_index];
    assert.deepEqual(
      edge.stack_reads,
      [...frame.stack_indices].reverse(),
      p.name,
    );
    if (p.overwrite) assert.equal(frame.parent_frame, null, p.name);
  }
  if (p.overwrite)
    assert.equal(
      g.edges.find(
        (edge) => edge.from_state === restore.index && edge.kind === "return",
      ).frame_index,
      null,
      p.name,
    );
  for (const selector of selectors) {
    const target = selector === 0xa0 ? c.code : c.alternate;
    const byte = at(g, target).instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(
      g.ram_writes[byte.write_index].cpu_address,
      selector === 0xa0 ? 0x7e0d00 : 0x7e0c00,
    );
  }
  // Branch facts never alter the earlier unavailable input or saved P witnesses.
  const reads = g.states
    .flatMap((s) =>
      s.status === "decoded" && s.address >= c.fun && s.address <= c.producer
        ? s.data_reads
        : [],
    )
    .filter((r) => r.cpu_address === 0x2140 || r.cpu_address === 0x2141);
  assert.equal(reads.length, 2, p.name);
  for (const read of reads) {
    assert.equal(read.source, "unavailable");
    assert.equal(read.value, null);
  }
  if (p.independent) {
    const oldReads = g.states
      .flatMap((s) =>
        s.status === "decoded" && s.address >= c.fun && s.address <= c.nProducer
          ? s.data_reads
          : [],
      )
      .filter((r) => r.cpu_address === 0x2142 || r.cpu_address === 0x2143);
    assert.equal(oldReads.length, 2, p.name);
    for (const read of oldReads) {
      assert.equal(read.source, "unavailable");
      assert.equal(read.value, null);
    }
  }
  if (!p.overwrite) {
    assert.equal(restore.data_reads[0].value, null, p.name);
    const saved = g.ram_writes[restore.data_reads[0].write_index];
    assert.equal(saved.value, null, p.name);
    assert.equal(saved.byte_facts.known_mask & 0x82, 0, p.name);
  }
}
/** Fixed original-word programs prove joint flags without inventing a lost sign byte. */
export async function verifyPackageSnesJointFlags(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-joint-flags-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const sha = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, sha);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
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
    if (
      [
        "nmi-low",
        "php-low",
        "emulation-low",
        "high-physical-low",
        "resaved-joint",
      ].includes(p.name)
    ) {
      const address = p.php ? c.plps.at(-1) : c.rtiAt;
      cuts.push({ p, c, address, index: at(g, address).index });
    }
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
      assert.equal(at(g, c.code), undefined);
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
