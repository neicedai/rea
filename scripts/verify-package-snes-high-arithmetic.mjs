import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
import { snesPullHighProgram } from "./verify-package-snes-pull-high.mjs";

const registers = [
  { r: "a", pull: 0x68, inc: 0x1a, dec: 0x3a, transfer: 0x7b },
  { r: "x", pull: 0xfa, inc: 0xe8, dec: 0xca, transfer: 0x8a },
  { r: "y", pull: 0x7a, inc: 0xc8, dec: 0x88, transfer: 0x98 },
];
const profiles = [
  ...registers.flatMap((p) =>
    ["inc", "dec", "carry", "borrow", "partial", "ambiguous"].map((mode) => ({
      ...p,
      mode,
      name: `${p.r}-${mode}`,
    })),
  ),
  ...["adc", "sbc", "decimal", "byte-inc", "byte-borrow"].map((mode) => ({
    ...registers[0],
    mode,
    name: `a-${mode}`,
  })),
  ...registers
    .slice(1)
    .flatMap((p) =>
      ["mvn", "mvp"].map((mode) => ({ ...p, mode, name: `${p.r}-${mode}` })),
    ),
];
const program = (p) => {
  const byte = p.mode.startsWith("byte-"),
    block = p.mode === "mvn" || p.mode === "mvp";
  const down = ["dec", "borrow", "sbc", "byte-borrow", "mvp"].includes(p.mode);
  const ambiguous = p.mode === "ambiguous" || p.mode === "decimal",
    partial = p.mode === "partial";
  const sp = p.mode === "borrow" ? 0x101 : 1,
    low =
      p.mode === "borrow" || p.mode === "byte-borrow"
        ? 0
        : p.mode === "carry"
          ? 255
          : 0x84;
  const target =
    p.mode === "carry"
      ? 0x100
      : p.mode === "borrow" || p.mode === "byte-borrow"
        ? 0xff
        : down
          ? 0x83
          : 0x85;
  const prep = [
    0xc2,
    0x30,
    0x3b,
    0x48,
    0xe2,
    0x20,
    0xab,
    ...(partial || p.mode === "ambiguous"
      ? [
          0xaf,
          0x40,
          0x21,
          0,
          0x29,
          partial ? 0x0f : 1,
          0x09,
          partial ? 0x80 : 0xfe,
        ]
      : [0xa9, low]),
    0x48,
    0xc2,
    0x30,
    p.pull,
  ];
  if (byte) prep.push(0xe2, 0x20);
  if (block) prep.push(0xa9, 0, 0, p.r === "x" ? 0xa0 : 0xa2, 0x80, 0);
  if (p.mode === "adc" || p.mode === "decimal")
    prep.push(...(p.mode === "decimal" ? [0xf8] : []), 0x18);
  if (p.mode === "sbc") prep.push(0x38);
  const arithmeticAt = 0x7f0c00 + prep.length;
  prep.push(
    ...(block
      ? [p.mode === "mvn" ? 0x54 : 0x44, 0x7f, 0x80]
      : p.mode === "adc" || p.mode === "decimal"
        ? [0x69, 1, 0]
        : p.mode === "sbc"
          ? [0xe9, 1, 0]
          : [down ? p.dec : p.inc]),
  );
  if (p.r === "a") prep.push(0x5b, ...(byte ? [0xc2, 0x20] : []));
  prep.push(0x3b, 0xc9, sp & 255, sp >>> 8, 0xf0, 1, 0xdb, 0xe2, 0x20);
  for (const [i, v] of [0x5c, 0x80, 0x0c, 0x7f].entries())
    prep.push(0xa9, v, 0x8f, (target + i) & 255, (target + i) >>> 8, 0x7f);
  prep.push(0xc2, 0x20, p.transfer);
  if (partial) prep.push(0xe2, 0x20, 0xc9, 0x85, 0xf0, 1, 0xdb, 0xc2, 0x20);
  const storeAt = 0x7f0c00 + prep.length;
  prep.push(0x8f, 0, 2, 0x7e, 0x6c, 0, 2);
  return {
    ...snesPullHighProgram({ kind: p.r === "y" ? "irq" : "nmi", prep }),
    arithmeticAt,
    storeAt,
    sp,
    target,
    ambiguous,
    partial,
    byte,
    block,
    highOffset: p.mode === "carry" ? 256 : p.mode === "borrow" ? 65280 : 0,
  };
};
const at = (g, a) =>
  g.states.find((s) => s.status === "decoded" && s.address === a);
const run = async (invoke, workspace, name, literal, budget = 512) => {
  const rom = snesCartridgeFixture("headered");
  for (const [a, b] of literal.pieces) rom.set(b, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-high-arithmetic-${name}.smc`);
  await writeFile(path, rom);
  const e = await invoke("discover-snes-code", {
    path,
    roots: literal.roots,
    max_work_items: budget,
  });
  assert.equal(e.parameters.path, path);
  assert.deepEqual(e.parameters.roots, literal.roots);
  assert.equal(e.parameters.max_work_items, budget);
  const digest = createHash("sha256").update(rom).digest("hex");
  assert.equal(e.subject.digest.sha256, digest);
  assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
  assert.deepEqual(await readFile(path), rom);
  const g = e.normalized_result.discovery;
  assert.equal(g.status, "derived");
  return g;
};
const verify = (g, p, literal) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const op = at(g, literal.arithmeticAt),
    field = `${p.r}_high`;
  assert.equal(op.facts.sp_value, null);
  assert.equal(op.facts_after.sp_value, null);
  assert.equal(op.facts_after.frame_index, 1);
  assert.equal(op.facts_after.stack_height, 6);
  assert.equal(op.facts.stack_pointer_copies[field].offset, 0);
  if (literal.ambiguous)
    assert.equal(
      op.facts_after.stack_pointer_copies?.[field],
      undefined,
      p.name,
    );
  else
    assert.deepEqual(
      op.facts_after.stack_pointer_copies[field],
      {
        width: 16,
        offset: literal.highOffset,
        origin_state: literal.byte
          ? op.facts.stack_pointer_copies[field].origin_state
          : op.index,
      },
      p.name,
    );
  assert.equal(op.facts_after.stack_pointer_copies?.[p.r] ?? null, null);
  if (literal.block) {
    assert.equal(op.facts_after.stack_pointer_copies?.a_high, undefined);
    assert.equal(op.facts_after.a_low, 255);
    assert.equal(op.facts_after.a_high, 255);
  }
  const stored = at(g, literal.storeAt),
    pointer = g.indirect_pointers[0];
  assert.equal(stored.facts.sp_value, literal.sp);
  assert.equal(
    pointer.target_address,
    literal.ambiguous ? null : 0x7f0000 | literal.target,
  );
  if (!literal.ambiguous) {
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.value),
      [literal.target & 255, literal.target >>> 8],
    );
    assert.ok(at(g, 0x7f0000 | literal.target));
  }
  const returns = g.edges.filter(
    (e) => e.kind === "return" && e.frame_index !== null,
  );
  assert.deepEqual(
    returns.map((e) => e.frame_index),
    literal.ambiguous ? [] : [1, 0],
  );
  assert.equal(at(g, literal.continuation) !== undefined, !literal.ambiguous);
  if (!literal.ambiguous) {
    const rti = at(g, 0x7f0c80);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, false);
    assert.equal(returns[0].target_address, 0x808480);
    assert.equal(returns[1].target_address, literal.continuation);
  }
};

/** Actual word translations, low-byte carry proofs and original opaque interrupt returns. */
export async function verifyPackageSnesHighArithmetic(invoke, workspace) {
  const cuts = [];
  for (const p of profiles) {
    const literal = program(p),
      g = await run(invoke, workspace, p.name, literal);
    verify(g, p, literal);
    if (["a-borrow", "x-partial"].includes(p.name))
      cuts.push({ literal, boundary: at(g, literal.arithmeticAt).index });
    if (p.name === "y-mvn")
      cuts.push({ literal, boundary: at(g, 0x7f0c80).index });
  }
  let cutoff_workflows = 0;
  for (const { literal, boundary } of cuts)
    for (const after of [false, true]) {
      const budget = boundary + Number(after),
        g = await run(
          invoke,
          workspace,
          `cut-${cutoff_workflows}`,
          literal,
          budget,
        );
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(
        g.edges.some((e) => e.kind === "return" && e.frame_index === 0),
        false,
      );
      cutoff_workflows++;
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows: profiles.length + cutoff_workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
