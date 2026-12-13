import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const profiles = [
  {
    name: "nmi-zero-low",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
  },
  {
    name: "nmi-zero-high",
    zero: true,
    maskLow: 0,
    maskHigh: 0x80,
    reloadLow: true,
    high: true,
  },
  {
    name: "irq-zero-low",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
    kind: "irq",
  },
  {
    name: "php-zero-low",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
    php: true,
  },
  {
    name: "nested-php-zero-high",
    zero: true,
    maskLow: 0,
    maskHigh: 0x80,
    reloadLow: true,
    high: true,
    php: true,
    nested: true,
  },
  {
    name: "nmi-bit-low",
    bit: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
  },
  {
    name: "nmi-bit-high",
    bit: true,
    maskLow: 0,
    maskHigh: 0x80,
    reloadLow: true,
    high: true,
  },
  {
    name: "irq-bit-high",
    bit: true,
    maskLow: 0,
    maskHigh: 0x80,
    reloadLow: true,
    high: true,
    kind: "irq",
  },
  {
    name: "php-bit-low",
    bit: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
    php: true,
  },
  {
    name: "partial-operand-high",
    bit: true,
    partialOperand: true,
    maskLow: 0,
    maskHigh: 0x80,
    orValue: 0x100,
    reloadLow: true,
    high: true,
  },
  {
    name: "scalar-n-low-replaced",
    zero: true,
    maskLow: 0,
    maskHigh: 0x80,
    scalarHigh: true,
    high: true,
  },
  {
    name: "known-replacement-high",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
    reloadKnownHigh: 0x80,
  },
  {
    name: "unknown-lost-high",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0x80,
    reloadHigh: true,
    unresolved: true,
  },
  {
    name: "unknown-lost-bit-high",
    bit: true,
    maskLow: 0x80,
    maskHigh: 0x80,
    reloadHigh: true,
    unresolved: true,
  },
  {
    name: "nonzero-lost-high",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    orValue: 0x100,
    reloadHigh: true,
    unresolved: true,
  },
  {
    name: "nonzero-tested-high",
    bit: true,
    maskLow: 0x80,
    maskHigh: 0,
    orValue: 0x8001,
    reloadHigh: true,
    unresolved: true,
  },
  {
    name: "unknown-operand-low",
    bit: true,
    partialOperand: true,
    maskLow: 0x80,
    maskHigh: 0x80,
    reloadLow: true,
    high: true,
    unresolved: true,
  },
  {
    name: "queried-low-replaced",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadLow: true,
    unresolved: true,
  },
  {
    name: "both-bytes-lost",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
    reloadLow: true,
    unresolved: true,
  },
  {
    name: "overwritten-p",
    zero: true,
    maskLow: 0x80,
    maskHigh: 0,
    reloadHigh: true,
    overwrite: true,
    unresolved: true,
  },
];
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
  let producer = fun + body.length;
  body.push(0x5b); // Actual fixed-word TCD N/Z and an explicit full D copy.
  if (p.bit) {
    producer = fun + body.length;
    body.push(...(p.partialOperand ? [0x2c, 0, 9] : [0x89, 0x80, 0x80]));
  } else if (!p.zero) {
    producer = fun + body.length;
    if (p.unknownOperand) body.push(0xcf, 0x42, 0x21, 0);
    else
      body.push(0xc9, (p.operand ?? 0x8081) & 255, (p.operand ?? 0x8081) >>> 8);
  }
  if (!p.emu) body.push(0xe2, 0x20);
  const handler = [...(!p.intact ? [0xf4, 0x40, 0, 0x2b] : [])];
  if (p.scalarHigh) handler.push(0xa9, 1);
  else if (p.reverse) handler.push(0x48, 0xab, 0xeb, 0xaa);
  else handler.push(0xaa, 0xeb, ...(p.xy ? [0xa8] : [0x48, 0xab]));
  if (!p.scalarHigh) handler.push(0xa9, 0, 0xeb, 0xa9, 0x40); // Destroy both original A bytes.
  if (p.reloadLow) handler.push(0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xaa);
  if (p.reloadHigh)
    handler.push(
      ...(p.reloadKnownHigh !== undefined
        ? [0xa9, p.reloadKnownHigh]
        : [0xaf, 0x41, 0x21, 0, 0x29, 0x80]),
      0x48,
      0xab,
    );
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
  const branch = fun + body.length;
  body.push(0xd0, 1, 0xdb);
  const useDbr = (p.reverse && !p.high) || (!p.reverse && p.high && !p.xy);
  body.push(
    ...(p.scalarHigh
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
    fun,
    checkpoint,
    branch,
    indirect,
    handlerAt,
    rtiAt: p.php || p.live ? null : handlerAt + handler.length - 1,
    phps,
    plps,
    code: (bank << 16) | 0xd00,
    alternate: (bank << 16) | 0xc00,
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
function verifySelectorPaths(g, p, c) {
  const selectors = p.unresolved ? [0x20, 0xa0] : [0xa0];
  assert.ok(at(g, c.code), p.name);
  assert.equal(at(g, c.alternate) !== undefined, p.unresolved === true, p.name);
  assert.ok(at(g, c.continuation), p.name);
  const conditions = g.states.filter(
    (s) => s.status === "index-value-condition" && s.address === c.indirect,
  );
  assert.equal(conditions.length, p.unresolved ? 1 : 0, p.name);
  assert.equal(g.coverage.index_states ?? 0, conditions.length, p.name);
  for (const condition of conditions) {
    assert.equal(condition.register, "x");
    assert.equal(condition.bit_index, 7);
    assert.equal(condition.facts.x_value, null);
    assert.deepEqual(condition.facts_after, condition.facts);
    assert.deepEqual(
      condition.source_bytes.map((b) => b.value),
      [0xfc],
    );
    assert.deepEqual(condition.data_reads, []);
    assert.deepEqual(condition.ram_writes, []);
    assert.equal(
      g.call_frames.some((f) => f.call_state === condition.index),
      false,
    );
    const choices = g.edges.filter((e) => e.from_state === condition.index);
    assert.deepEqual(
      choices.map((e) => e.kind),
      ["index-bit-clear", "index-bit-set"],
    );
    assert.deepEqual(
      choices.map((e) => g.states[e.to_state].facts.x_value),
      selectors,
    );
  }
  assert.deepEqual(
    g.indirect_pointers.map((pointer) => pointer.x_value),
    selectors,
  );
  for (const pointer of g.indirect_pointers) {
    const target = pointer.x_value === 0x20 ? c.alternate : c.code;
    assert.equal(
      pointer.base_address,
      (c.indirect & 0xff0000) | (0x1200 + pointer.x_value),
    );
    assert.equal(pointer.target_address, target);
    assert.deepEqual(
      pointer.source_bytes.map((b) => [b.cpu_address, b.value]),
      [
        [pointer.base_address, 0],
        [pointer.base_address + 1, (target >>> 8) & 255],
      ],
    );
    assert.equal(g.states[pointer.state_index].facts.x_value, pointer.x_value);
    const byte = at(g, target).instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(
      g.ram_writes[byte.write_index].cpu_address,
      target === c.code ? 0x7e0d00 : 0x7e0c00,
    );
  }
}
// Decode the returned expression as a truth set, independently of the
// production projector. Original read values and snapshots remain separate.
function zeroContributions(zero, original, negative, overflow) {
  if (zero.kind !== "bit-joint") {
    const definite = zero.kind === "bit-test" ? zero.value : 65535,
      possible =
        zero.kind === "bit-test" ? zero.value | ~zero.known_mask : 65535;
    return original & definite ? 2 : original & possible ? 3 : 1;
  }
  let allZero = true,
    anyNonzero = false;
  for (const [offset, entry] of zero.tables.entries()) {
    const table =
        typeof entry === "number"
          ? entry
          : entry[Number(offset === 6 ? overflow : negative)],
      row =
        ((original >>> offset) & 1) | (((original >>> (offset + 8)) & 1) << 1),
      choices = (table >>> (2 * row)) & 3;
    if (choices === 0) return 0;
    allZero &&= (choices & 1) !== 0;
    anyNonzero ||= (choices & 2) !== 0;
  }
  return Number(allZero) | (Number(anyNonzero) << 1);
}
function verifyOriginalBitTruth(zero, p, mask, orValue) {
  for (let original = 0; original <= 65535; original++) {
    if ((original & ~mask & 65535) !== orValue) continue;
    let expected = 0;
    for (let low = 0; low < (p.partialOperand ? 256 : 1); low++) {
      const operand = p.partialOperand ? 0x8000 | low : 0x8080;
      expected |= original & operand ? 2 : 1;
    }
    assert.equal(
      zeroContributions(
        zero,
        original,
        p.partialOperand || (original & 0x8000) !== 0,
        false,
      ),
      expected,
      p.name + " original AND truth at " + original,
    );
  }
}
function verify(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const code = !p.unresolved;
  verifySelectorPaths(g, p, c);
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
  if (
    p.overwrite ||
    (p.reloadLow && p.reloadHigh) ||
    ["nonzero-lost-high", "nonzero-tested-high"].includes(p.name)
  ) {
    assert.equal(restored.condition_value, null, p.name);
  } else {
    const highOnly = p.reloadLow,
      mask = (p.maskLow ?? 0x80) | ((p.maskHigh ?? 0x80) << 8),
      orValue = p.orValue ?? (p.bit ? 0x0101 : 0),
      carrier = p.scalarHigh
        ? { register: null, byte_sources: { low: null, high: "a_high" } }
        : highOnly
          ? { register: "dbr", byte_swap: true }
          : { register: null, byte_sources: { low: "x_low", high: null } },
      origin = at(g, c.producer).index,
      snapshot = { known_mask: (~mask | orValue) & 65535, value: orValue },
      n = highOnly && p.bit && !p.partialOperand && (mask & 0x8000) !== 0;
    const { zero, ...owner } = restored.condition_value;
    assert.deepEqual(
      owner,
      {
        ...carrier,
        width: false,
        origin_state: origin,
        value_snapshot: snapshot,
        negative: !!(p.zero && (mask & 0x8000) !== 0),
        ...(n
          ? {
              negative_source: {
                register: "dbr",
                width: false,
                byte_swap: true,
                origin_state: at(g, c.producer - 1).index,
                value_snapshot: snapshot,
              },
            }
          : {}),
      },
      p.name,
    );
    if (p.bit) verifyOriginalBitTruth(zero, p, mask, orValue);
    else assert.deepEqual(zero, { known_mask: 65535, value: 0 }, p.name);
  }
  const frames = code
    ? p.php
      ? [1, 0]
      : [1, 2, 0]
    : p.overwrite
      ? [2, 3]
      : [1, 2, 3, 0, 0];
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
    assert.deepEqual(edge.stack_reads, frame.stack_indices.toReversed());
    if (frame.kind === "rts") {
      assert.equal(g.states[frame.call_state].address, c.indirect);
      assert.equal(frame.parent_frame, p.overwrite ? null : 0);
      assert.equal(frame.return_address, c.indirect + 3);
    }
  }
  if (p.overwrite) {
    assert.equal(restored.frame_index, null);
    const raw = g.edges.filter(
      (e) => e.kind === "return" && e.frame_index === null,
    );
    assert.deepEqual(
      raw.map((e) => e.target_address),
      [c.checkpoint, c.continuation, c.continuation],
    );
    assert.ok(raw.every((e) => e.admission === "followed"));
    assert.equal(
      proved(g).some((e) => [0, 1].includes(e.frame_index)),
      false,
    );
  }
  if (p.scalarHigh) {
    assert.equal(restored.a_low, 1, p.name);
    assert.equal(at(g, c.branch).facts.a_low, 1, p.name);
  }
  if (p.reloadKnownHigh !== undefined) {
    assert.equal(restored.dbr_value, p.reloadKnownHigh, p.name);
    assert.equal(at(g, c.branch).facts.dbr_value, p.reloadKnownHigh, p.name);
  }
  if (code) {
    const byte = at(g, c.code).instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0d00);
    assert.equal(at(g, c.indirect).facts.x_value, 0xa0);
  }
  // The original bus witnesses are still unknown after a later branch selects a byte.
  const inputReads = g.states
    .flatMap((s) =>
      s.status === "decoded" && s.address >= c.fun && s.address <= c.producer
        ? s.data_reads
        : [],
    )
    .filter((r) => r.cpu_address === 0x2140 || r.cpu_address === 0x2141);
  assert.equal(inputReads.length, 2, p.name);
  for (const read of inputReads) {
    assert.equal(read.value, null);
    assert.equal(read.source, "unavailable");
  }
  if (!p.overwrite) {
    const originalP =
      p.name === "nonzero-lost-high"
        ? 0x38
        : p.name === "nonzero-tested-high"
          ? 0xb8
          : null;
    assert.equal(restore.data_reads[0].value, originalP, p.name);
    const savedP = g.ram_writes[restore.data_reads[0].write_index];
    assert.equal(savedP.value, originalP, p.name);
    if (originalP === null)
      assert.equal(savedP.byte_facts.known_mask & 2, 0, p.name);
    else assert.equal(savedP.byte_facts, null, p.name);
  }
  if (p.partialOperand) {
    // The effective tested expression is derived; original operand reads stay unknown.
    assert.deepEqual(
      at(g, c.producer).facts_after.condition_value.zero,
      restored.condition_value.zero,
      p.name,
    );
    const reads = at(g, c.producer).data_reads;
    assert.deepEqual(
      reads.map((r) => [r.cpu_address, r.value]),
      [
        [0x900, null],
        [0x901, 0x80],
      ],
      p.name,
    );
    assert.equal(g.ram_writes[reads[0].write_index].value, null, p.name);
    assert.equal(g.ram_writes[reads[0].write_index].byte_facts, null, p.name);
  }
}
/** Literal programs use historical tested values without assigning their lost bytes to current replacements. */
export async function verifyPackageSnesValueSnapshot(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(
      workspace,
      `literal-value-snapshot-${p.name}${suffix}.smc`,
    );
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
      for (const byte of [
        ...(s.status === "decoded" ? s.instruction.source_bytes : []),
        ...("data_reads" in s ? s.data_reads : []),
      ])
        if (byte.file_offset !== undefined)
          assert.equal(c.bytes[byte.file_offset], byte.value);
    return g;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    verify(g, p, c);
    if (
      [
        "nmi-zero-low",
        "nmi-bit-high",
        "php-zero-low",
        "scalar-n-low-replaced",
        "partial-operand-high",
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
