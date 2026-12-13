import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesXbaCopyProgram } from "./verify-package-snes-xba-copy.mjs";

const relation = (width, offset, swapped = true) => ({
  width,
  offset,
  ...(swapped ? { byte_swapped: true } : {}),
});
const stamp = (r, state) => (r === null ? null : { ...r, origin_state: state });
const highSetup = [0xe2, 0x20, 0xad, 0x40, 0x21];
const partialSetup = (mask, value, low) => [
  0xaa,
  0xe2,
  0x20,
  0xad,
  0x40,
  0x21,
  0x29,
  mask,
  0x09,
  value,
  0x8f,
  1,
  3,
  0x7e,
  0xa9,
  low,
  0x8f,
  0,
  3,
  0x7e,
  0xc2,
  0x20,
  0x8a,
];
const profiles = [
  ...[null, "nmi", "irq"].map((kind) => ({
    name: `and-high-${kind ?? "plain"}`,
    kind,
    between: [0x29, 0, 255],
    second: false,
    target_address: 0x7f0184,
    low: null,
    high: relation(16, 0),
    restored: relation(16, 0),
  })),
  ...["nmi", "irq"].map((kind) => ({
    name: `or-high-${kind}`,
    kind,
    between: [0x09, 255, 0],
    second: false,
    target_address: 0x7f0184,
    low: null,
    high: relation(16, 0),
    restored: relation(16, 0),
  })),
  ...["nmi", "irq"].map((kind) => ({
    name: `xor-high-${kind}`,
    kind,
    between: [0x49, 0, 128],
    second: false,
    target_address: 0x7f8184,
    low: relation(8, 0),
    high: relation(16, 128),
    restored: relation(16, 128),
  })),
  ...["nmi", "irq"].map((kind) => ({
    name: `xor-low-${kind}`,
    kind,
    setup: highSetup,
    between: [0x49, 128],
    target_address: 0x7f8084,
    low: relation(8, 32768),
    high: null,
    restored: relation(16, 32768, false),
  })),
  {
    name: "and-already-clear",
    kind: "nmi",
    setup: highSetup,
    between: [0x29, 127],
    low: relation(8, 0),
    high: null,
    restored: relation(16, 0, false),
  },
  {
    name: "or-forced-top",
    kind: "nmi",
    setup: highSetup,
    between: [0x09, 128],
    target_address: 0x7f8084,
    low: relation(8, 32768),
    high: null,
    restored: relation(16, 32768, false),
  },
  {
    name: "xor-known-one",
    kind: "nmi",
    between: [0x49, 0, 1],
    second: false,
    low: relation(8, 0),
    high: relation(16, 255),
    restored: relation(16, 255),
  },
  {
    name: "xor-known-zero",
    kind: "irq",
    between: [0x49, 0, 2],
    second: false,
    target_address: 0x7f0384,
    low: relation(8, 0),
    high: relation(16, 2),
    restored: relation(16, 2),
  },
  {
    name: "or-already-set",
    kind: "nmi",
    between: [0x09, 0, 1],
    second: false,
    target_address: 0x7f0184,
    low: relation(16, 0),
    high: null,
    restored: relation(16, 0),
  },
  {
    name: "and-known-one",
    kind: "irq",
    between: [0x29, 255, 254],
    second: false,
    low: relation(8, 0),
    high: relation(16, 255),
    restored: relation(16, 255),
  },
  {
    name: "partial-and",
    kind: "nmi",
    setup: partialSetup(6, 249, 255),
    between: [0x2f, 0, 3, 0x7e],
    second: false,
    target_address: 0x7f0184,
    low: relation(16, 0),
    high: null,
    restored: relation(16, 0),
    operand: { mask: 249, value: 249, low: 255 },
  },
  {
    name: "partial-or",
    kind: "irq",
    setup: partialSetup(1, 0, 0),
    between: [0x0f, 0, 3, 0x7e],
    second: false,
    target_address: 0x7f0184,
    low: relation(16, 0),
    high: null,
    restored: relation(16, 0),
    operand: { mask: 254, value: 0, low: 0 },
  },
  {
    name: "variable-and",
    kind: "nmi",
    between: [0x29, 255, 127],
    second: false,
    low: relation(8, 0),
    high: null,
    restored: null,
    blocked: true,
  },
  {
    name: "variable-or",
    kind: "irq",
    between: [0x09, 0, 128],
    second: false,
    low: relation(8, 0),
    high: null,
    restored: null,
    blocked: true,
  },
  {
    name: "variable-xor",
    kind: "nmi",
    setup: highSetup,
    between: [0x49, 1],
    low: null,
    high: null,
    restored: null,
    blocked: true,
  },
  {
    name: "partial-xor",
    kind: "irq",
    setup: partialSetup(1, 0, 0),
    between: [0x4f, 0, 3, 0x7e],
    second: false,
    low: relation(8, 0),
    high: null,
    restored: null,
    blocked: true,
    operand: { mask: 254, value: 0, low: 0 },
  },
  {
    name: "constant-and",
    kind: "nmi",
    setup: highSetup,
    between: [0x29, 0],
    low: null,
    high: null,
    restored: null,
  },
  {
    name: "constant-unowned",
    kind: "irq",
    setup: [0xad, 0x40, 0x21],
    between: [0x09, 0, 255],
    second: false,
    target_address: 0x7fff84,
    low: null,
    high: null,
    restored: null,
  },
];
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const verifyOperation = (g, p, c) => {
  const op = at(g, c.first + 1);
  assert.ok(op, p.name);
  assert.equal(
    op.instruction.mnemonic,
    {
      0x29: "AND",
      0x2f: "AND",
      0x09: "ORA",
      0x0f: "ORA",
      0x49: "EOR",
      0x4f: "EOR",
    }[p.between[0]],
  );
  assert.deepEqual(
    op.facts_after.stack_pointer_copies?.a ?? null,
    stamp(p.low, op.index),
  );
  assert.deepEqual(
    op.facts_after.stack_pointer_copies?.a_high ?? null,
    stamp(p.high, op.index),
  );
  for (const field of [
    "sp_value",
    "stack_index",
    "stack_height",
    "frame_index",
  ])
    assert.equal(op.facts_after[field], op.facts[field]);
  assert.deepEqual(op.ram_writes, []);
  if (p.operand) {
    assert.deepEqual(
      op.data_reads.map((b) => b.cpu_address),
      [0x7e0300, 0x7e0301],
    );
    assert.equal(op.data_reads[0].value, p.operand.low);
    const high = op.data_reads[1];
    assert.equal(high.source, "ram");
    assert.equal(high.value, null);
    const bits = g.ram_writes[high.write_index].byte_facts;
    assert.equal(bits.known_mask, p.operand.mask);
    assert.equal(bits.value, p.operand.value);
  }
};
const verify = (g, p, c) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  verifyOperation(g, p, c);
  const pulled = at(g, c.pulled),
    pointer = g.indirect_pointers.find(
      (x) => x.state_index === at(g, c.jump).index,
    );
  assert.ok(pulled && pointer, p.name);
  assert.equal(pulled.facts_after.stack_pointer_copies?.a ?? null, null);
  assert.deepEqual(
    pulled.facts_after.stack_pointer_copies?.a_high ?? null,
    stamp(p.restored, pulled.index),
  );
  assert.equal(pointer.target_address, p.blocked ? null : c.targetAddress);
  const returned = g.edges.filter((e) => e.kind === "return");
  assert.deepEqual(
    returned.map((e) => e.frame_index),
    p.blocked ? [] : p.kind ? [1, 0] : [0],
  );
  if (p.blocked) {
    assert.equal(at(g, c.continuation), undefined);
    return;
  }
  assert.deepEqual(
    returned.map((e) => e.target_address),
    p.kind ? [0x808480, c.continuation] : [c.continuation],
  );
  assert.ok(at(g, c.continuation));
  const target = at(g, c.targetAddress);
  assert.ok(target);
  assert.deepEqual(
    target.instruction.source_bytes.map((b) => b.value),
    [0x5c, ...(p.kind ? [0x80, 0x0c, 0x7f] : [0x80, 0x84, 0x80])],
  );
  for (const byte of target.instruction.source_bytes) {
    assert.equal(byte.source, "ram");
    const written = g.ram_writes[byte.write_index];
    assert.equal(written.value, byte.value);
    assert.equal(written.ram_offset, byte.ram_offset);
    assert.equal(g.states[written.state_index].instruction.mnemonic, "STA");
  }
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
};

// Authored CPU bytes and literal byte-difference expectations. The shared
// fixture constructs ROM setup only; no production ALU or copy helper is used.
export async function verifyPackageSnesLogicalCopy(invoke, workspace) {
  let workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-logical-copy-${p.name}${suffix}.smc`);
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
    return g;
  };
  for (const p of profiles) {
    const c = snesXbaCopyProgram(p),
      g = await run(p, c);
    verify(g, p, c);
    const addresses =
      p.name === "partial-and"
        ? [c.first + 1, c.pulled, 0x7f0c80]
        : p.name === "xor-high-nmi"
          ? [c.first + 1, c.pulled]
          : p.name === "constant-and"
            ? [c.first + 1]
            : [];
    for (const address of addresses)
      cuts.push({ p, c, address, index: at(g, address).index });
  }
  let cutoff_workflows = 0;
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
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
      else if (address === c.first + 1) verifyOperation(g, p, c);
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
