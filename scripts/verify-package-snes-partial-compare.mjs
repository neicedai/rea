import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "nmi-low", reloadHigh: true },
  { name: "nmi-high", reloadLow: true, high: true },
  { name: "irq-low", reloadHigh: true, kind: "irq" },
  { name: "php-low", reloadHigh: true, php: true },
  {
    name: "nested-php-high",
    reloadLow: true,
    high: true,
    php: true,
    nested: true,
  },
  { name: "live-low", reloadHigh: true, live: true },
  { name: "live-high", reloadLow: true, high: true, live: true },
  { name: "carry-low", reloadHigh: true, carry: true },
  {
    name: "carry-high",
    reloadLow: true,
    high: true,
    carry: true,
    operand: 0x8001,
  },
  {
    name: "unknown-high-bound",
    reloadHigh: true,
    carry: true,
    maskHigh: 255,
    unresolved: true,
  },
  {
    name: "unknown-operand",
    reloadHigh: true,
    unknownOperand: true,
    unresolved: true,
  },
  { name: "lost-query", reloadLow: true, unresolved: true },
  {
    name: "overwritten-p",
    reloadHigh: true,
    overwrite: true,
    unresolved: true,
  },
  {
    name: "lost-both",
    reloadLow: true,
    reloadHigh: true,
    php: true,
    unresolved: true,
  },
  { name: "dbr-low-only", reverse: true, reloadLow: true },
  { name: "fake-rejoin", reloadHigh: true, rejoin: true },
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
        0x80,
        p.maskHigh ?? 0x80,
        ...(!p.zero ? [0x09, 1, p.bit ? 1 : 0] : []),
      ];
  let producer = fun + body.length;
  body.push(0x5b); // Actual fixed-word TCD N/Z and an explicit full D copy.
  if (p.bit) {
    producer = fun + body.length;
    body.push(0x89, 0x80, 0x80);
  } else if (!p.zero) {
    producer = fun + body.length;
    if (p.unknownOperand) body.push(0xcf, 0x42, 0x21, 0);
    else
      body.push(0xc9, (p.operand ?? 0x8081) & 255, (p.operand ?? 0x8081) >>> 8);
  }
  if (!p.emu) body.push(0xe2, 0x20);
  const handler = [...(!p.intact ? [0xf4, 0x40, 0, 0x2b] : [])];
  if (p.reverse) handler.push(0x48, 0xab, 0xeb, 0xaa);
  else handler.push(0xaa, 0xeb, ...(p.xy ? [0xa8] : [0x48, 0xab]));
  handler.push(0xa9, 0, 0xeb, 0xa9, 0x40); // Destroy both original A bytes.
  if (p.reloadLow) handler.push(0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xaa);
  if (p.reloadHigh) handler.push(0xaf, 0x41, 0x21, 0, 0x29, 0x80, 0x48, 0xab);
  if (p.overwrite) handler.push(...store(0x1fea, 0x32));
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
  body.push(p.live || p.rejoin || p.carry ? 0xb0 : 0xf0, 1, 0xdb);
  const useDbr = (p.reverse && !p.high) || (!p.reverse && p.high && !p.xy);
  body.push(
    ...(useDbr ? [0x8b, 0x68] : p.high && p.xy ? [0x98] : [0x8a]),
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
          : [{ before_address: checkpoint, kind: p.kind ?? "nmi" }],
    },
  };
}
const at = (g, address) =>
    g.states.find((s) => s.status === "decoded" && s.address === address),
  proved = (g) =>
    g.edges.filter((e) => e.kind === "return" && e.frame_index !== null);
function verifySelectorPaths(g, p, c) {
  const selectors = p.unresolved ? [0x20, 0xa0] : [0x20];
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
    const target = pointer.x_value === 0x20 ? c.code : c.alternate;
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
      target === c.code ? 0x7e0c00 : 0x7e0d00,
    );
  }
}
function verify(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const code = !p.unresolved;
  verifySelectorPaths(g, p, c);
  const restores = g.states.filter(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === (p.php ? "PLP" : "RTI"),
  );
  const restored = p.live
      ? at(g, c.checkpoint).facts
      : restores.at(-1).facts_after,
    compared = restored.condition_compare;
  if (p.overwrite || (p.reloadLow && p.reloadHigh))
    assert.equal(compared, null, p.name);
  else {
    assert.ok(compared, p.name);
    assert.equal(compared.origin_state, at(g, c.producer).index, p.name);
    assert.equal(compared.width, false, p.name);
    const highOnly = p.reloadLow && !p.reverse,
      lowDbr = p.reverse;
    assert.equal(compared.register, highOnly || lowDbr ? "dbr" : null, p.name);
    assert.deepEqual(
      compared.byte_sources,
      highOnly || lowDbr ? undefined : { low: "x_low", high: null },
      p.name,
    );
    assert.equal(compared.byte_swap, highOnly ? true : undefined, p.name);
    assert.deepEqual(
      compared.input_snapshot,
      { known_mask: p.maskHigh === 255 ? 127 : 0x7f7f, value: 1 },
      p.name,
    );
    assert.deepEqual(
      compared.operand,
      p.unknownOperand
        ? { known_mask: 0, value: 0 }
        : { known_mask: 65535, value: p.operand ?? 0x8081 },
      p.name,
    );
    if (p.live)
      assert.deepEqual(
        compared.active_flags,
        { negative: false, zero: false, carry: true },
        p.name,
      );
  }
  if (p.rejoin) {
    const current = at(g, c.branch).facts.condition_compare;
    assert.ok(current);
    assert.equal(current.register, null);
    assert.deepEqual(current.byte_sources, { low: "x_low", high: null });
    assert.deepEqual(current.input_snapshot, { known_mask: 0x7f7f, value: 1 });
  }
  const frames = code
    ? p.php || p.live
      ? [1, 0]
      : [1, 2, 0]
    : p.overwrite
      ? [2, 3]
      : p.php
        ? [1, 2, 0, 0]
        : [1, 2, 3, 0, 0];
  assert.deepEqual(
    proved(g).map((e) => e.frame_index),
    frames,
    p.name,
  );
  for (const e of proved(g)) {
    assert.equal(e.target_address, g.call_frames[e.frame_index].return_address);
    assert.equal(e.admission, "followed");
    const frame = g.call_frames[e.frame_index];
    assert.deepEqual(e.stack_reads, frame.stack_indices.toReversed());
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
  if (code) {
    const b = at(g, c.code).instruction.source_bytes[0];
    assert.equal(b.source, "ram");
    assert.equal(b.value, 0x60);
    assert.equal(g.ram_writes[b.write_index].cpu_address, 0x7e0c00);
    assert.equal(at(g, c.indirect).facts.x_value, 32);
  }
}
/** Independent fixed byte layouts preserve historical input bounds without assigning lost bytes to replacements. */
export async function verifyPackageSnesPartialCompare(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(
      workspace,
      `literal-partial-compare-${p.name}${suffix}.smc`,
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
      ["nmi-low", "nmi-high", "php-low", "live-low", "fake-rejoin"].includes(
        p.name,
      )
    ) {
      const address = p.live ? c.checkpoint : p.php ? c.plps[0] : c.rtiAt;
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
