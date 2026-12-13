import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "plain", kind: null },
  { name: "nmi", kind: "nmi" },
  { name: "irq", kind: "irq" },
  ...[
    "word-x",
    "word-y",
    "word-d",
    "save-a",
    "save-x",
    "save-y",
    "save-d",
    "byte-m",
    "neutral",
    "qualify",
    "clobber",
    "unrelated",
    "byte-write",
    "index-truncate",
    "nonneutral",
    "pivot",
  ].map((name) => ({ name, kind: "nmi" })),
];
const negative = new Set([
  "clobber",
  "unrelated",
  "byte-write",
  "nonneutral",
  "pivot",
]);
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);

// Literal CPU programs and independent expected byte/stack values. No production
// decoder, copy helper, register solver or frame planner supplies this oracle.
export function snesXbaCopyProgram(p) {
  const body = [],
    emit = (...bytes) => {
      const a = 0x7f0c00 + body.length;
      body.push(...bytes);
      return a;
    };
  emit(0xc2, 0x30, 0x3b);
  emit(...(p.setup ?? []));
  if (p.name === "unrelated") emit(0xad, 0x40, 0x21);
  if (p.name === "byte-m") emit(0xe2, 0x20);
  const first = emit(0xeb);
  const variants = {
    "word-x": [0xaa, 0xad, 0x40, 0x21, 0x8a],
    "word-y": [0xa8, 0xad, 0x40, 0x21, 0x98],
    "word-d": [0x5b, 0xad, 0x40, 0x21, 0x7b],
    "save-a": [0x48, 0xad, 0x40, 0x21, 0x68],
    "save-x": [0xaa, 0xda, 0xae, 0x40, 0x21, 0xfa, 0x8a],
    "save-y": [0xa8, 0x5a, 0xac, 0x40, 0x21, 0x7a, 0x98],
    "save-d": [0x5b, 0x0b, 0xad, 0x40, 0x21, 0x2b, 0x7b],
    neutral: [0x18, 0x69, 0, 0],
    qualify: [0xc9, 0, 1, 0xf0, 1, 0xdb],
    clobber: [0xad, 0x40, 0x21],
    "byte-write": [0xe2, 0x20, 0xad, 0x40, 0x21, 0xc2, 0x20],
    "index-truncate": [0xaa, 0xe2, 0x10, 0xc2, 0x10, 0x8a],
    nonneutral: [0x1a],
    pivot: [0x1b],
  };
  emit(...(p.between ?? variants[p.name] ?? []));
  const second = emit(p.second === false ? 0xea : 0xeb);
  emit(0xc2, 0x20);
  const saved = emit(0x48);
  const afterSave = p.after_save_sp ?? 65535;
  emit(
    0x3b,
    0xc9,
    afterSave & 255,
    afterSave >>> 8,
    0xf0,
    1,
    0xdb,
    0xe2,
    0x20,
    0x68,
  );
  // Consume the original low byte, then push a distinct constant. The word pull
  // must recover only the still-owned original high, with no invented full copy.
  emit(0xa9, 0x84, 0x48, 0xc2, 0x20);
  const pulled = emit(0x68),
    pointerStore = emit(0x8f, 0, 2, 0x7e),
    jump = emit(0x6c, 0, 2);
  const target = [0x5c, ...(p.kind ? [0x80, 0x0c, 0x7f] : [0x80, 0x84, 0x80])];
  const targetAddress = p.target_address ?? 0x7f0084;
  const prefix = [
    ...copy(0x7f0c00, body),
    ...copy(0x7f0c80, [0x40]),
    ...copy(targetAddress, target),
    0xc2,
    0x20,
    0xaf,
    0x40,
    0x21,
    0,
    0x29,
    p.kind ? 0xf8 : 0xfc,
    0x1f,
    0x09,
    p.kind ? 7 : 3,
    0,
    0x1b,
    0xe2,
    0x20,
  ];
  const continuation = 0x808000 + prefix.length + 3;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x20, p.kind ? 0x80 : 0, 0x84, 0xdb], 512);
  bytes.set([0x5c, 0, 0x0c, 0x7f], 512 + 0x400);
  bytes.set([0x60], 512 + 0x480);
  bytes.set([0x5c, 0, 0x0c, 0x7f], 512 + 0x3000);
  for (const v of [0xffea, 0xffee]) bytes.set([0, 0xb0], 512 + (v & 0x7fff));
  return {
    bytes,
    first,
    second,
    saved,
    pulled,
    pointerStore,
    jump,
    continuation,
    targetAddress,
    root: {
      address: 0x808000,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      hdma_events: [],
      interrupt_events: p.kind
        ? [{ before_address: 0x808480, kind: p.kind }]
        : [],
    },
  };
}

function verify(g, p, code) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const good = !negative.has(p.name),
    first = at(g, code.first),
    second = at(g, code.second);
  assert.ok(first && second, p.name);
  for (const s of [first, second]) {
    assert.equal(s.instruction.mnemonic, "XBA");
    assert.equal(s.facts_after.sp_value, s.facts.sp_value);
    assert.equal(s.facts_after.stack_index, s.facts.stack_index);
    assert.equal(s.facts_after.stack_height, s.facts.stack_height);
    assert.equal(s.facts_after.frame_index, s.facts.frame_index);
    assert.deepEqual(s.ram_writes, []);
  }
  if (p.name !== "unrelated") {
    assert.deepEqual(first.facts_after.stack_pointer_copies.a, {
      width: 16,
      offset: 0,
      origin_state: first.index,
      byte_swapped: true,
    });
    assert.equal(first.facts_after.sp_value, null);
  } else assert.equal(first.facts_after.stack_pointer_copies?.a ?? null, null);
  if (good) {
    if (p.name === "index-truncate") {
      assert.equal(second.facts_after.stack_pointer_copies.a, null);
      assert.deepEqual(second.facts_after.stack_pointer_copies.a_high, {
        width: 16,
        offset: 0,
        origin_state: second.index,
      });
    } else
      assert.deepEqual(second.facts_after.stack_pointer_copies.a, {
        width: 16,
        offset: 0,
        origin_state: second.index,
      });
    const pulled = at(g, code.pulled),
      stored = at(g, code.pointerStore);
    assert.equal(pulled.facts.sp_value, 65535);
    assert.equal(pulled.facts_after.sp_value, 1);
    assert.equal(pulled.facts_after.a_low, 0x84);
    assert.equal(pulled.facts_after.stack_pointer_copies.a, null);
    assert.deepEqual(pulled.facts_after.stack_pointer_copies.a_high, {
      width: 16,
      offset: 0,
      origin_state: pulled.index,
    });
    assert.equal(stored.facts.a_high, 0);
    const pointer = g.indirect_pointers.find(
      (x) => x.state_index === at(g, code.jump).index,
    );
    assert.equal(pointer.target_address, 0x7f0084);
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.value),
      [0x84, 0],
    );
    const target = at(g, 0x7f0084);
    assert.ok(target);
    assert.deepEqual(
      target.instruction.source_bytes.map((b) => b.value),
      [0x5c, ...(p.kind ? [0x80, 0x0c, 0x7f] : [0x80, 0x84, 0x80])],
    );
    for (const byte of target.instruction.source_bytes) {
      assert.equal(byte.source, "ram");
      const w = g.ram_writes[byte.write_index];
      assert.equal(w.value, byte.value);
      assert.equal(w.ram_offset, byte.ram_offset);
      assert.equal(g.states[w.state_index].instruction.mnemonic, "STA");
    }
  } else assert.equal(at(g, 0x7f0084), undefined);
  const returned = g.edges.filter(
    (e) => e.kind === "return" && e.frame_index !== null,
  );
  assert.equal(returned.length, good ? (p.kind ? 2 : 1) : 0);
  assert.equal(at(g, code.continuation) !== undefined, good);
  if (good) {
    assert.deepEqual(
      returned.map((e) => e.frame_index),
      p.kind ? [1, 0] : [0],
    );
    assert.deepEqual(
      returned.map((e) => e.target_address),
      p.kind ? [0x808480, code.continuation] : [code.continuation],
    );
    assert.ok(
      g.stack_bytes
        .slice(0, p.kind ? 6 : 2)
        .every((b) => b.physical_address === null),
    );
    if (p.kind) {
      const rti = at(g, 0x7f0c80);
      assert.equal(rti.facts_after.frame_index, 0);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, false);
      assert.deepEqual(rti.instruction.context_after, {
        e: false,
        m: true,
        x: true,
        c: false,
      });
    }
  }
}

export async function verifyPackageSnesXbaCopy(invoke, workspace) {
  let workflows = 0;
  const cuts = [];
  const run = async (p, code, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-xba-copy-${p.name}${suffix}.smc`);
    await writeFile(path, code.bytes);
    const input = { path, roots: [code.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(code.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), code.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    return g;
  };
  for (const p of profiles) {
    const code = snesXbaCopyProgram(p),
      g = await run(p, code);
    verify(g, p, code);
    if (p.name === "nmi")
      for (const address of [code.first, code.second, 0x7f0c80])
        cuts.push({ p, code, index: at(g, address).index, address });
  }
  let cutoff_workflows = 0;
  for (const { p, code, index, address } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, code, budget, `-cut-${cutoff_workflows}`);
      cutoff_workflows++;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      assert.equal(
        g.edges.some((e) => e.kind === "return" && e.frame_index === 0),
        false,
      );
      if (!after)
        assert.ok(
          g.states.some((s) => s.status === "pending" && s.address === address),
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
