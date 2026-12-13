import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
import { snesPullHighProgram } from "./verify-package-snes-pull-high.mjs";

const registers = [
  {
    r: "d",
    pull: 0x2b,
    push: 0x0b,
    transfer: 0x7b,
    replace: [0xa9, 0x44, 0, 0x5b],
  },
  { r: "x", pull: 0xfa, push: 0xda, transfer: 0x8a, replace: [0xa2, 0x44, 0] },
  { r: "y", pull: 0x7a, push: 0x5a, transfer: 0x98, replace: [0xa0, 0x44, 0] },
];
const profiles = [
  ...registers.flatMap((p) =>
    [undefined, "nmi", "irq"].map((kind) => ({
      ...p,
      kind,
      name: `${kind ?? "plain"}-${p.r}`,
    })),
  ),
  ...registers.map((p) => ({
    ...p,
    kind: "nmi",
    source: "high",
    name: `saved-high-${p.r}`,
  })),
  ...registers.map((p) => ({
    ...p,
    kind: "nmi",
    deferred: true,
    name: `deferred-${p.r}`,
  })),
  ...registers.slice(1).map((p) => ({
    ...p,
    kind: "irq",
    deferred: true,
    clear: true,
    name: `width-${p.r}`,
  })),
  {
    ...registers[0],
    kind: "nmi",
    deferred: true,
    replaced: true,
    name: "replaced-d",
  },
  ...registers.map((p) => ({
    ...p,
    kind: "irq",
    resave: true,
    name: `resave-${p.r}`,
  })),
];
const copyTarget = [
  0xa9, 0x5c, 0x8f, 0x84, 0, 0x7f, 0xa9, 0x80, 0x8f, 0x85, 0, 0x7f, 0xa9, 0x0c,
  0x8f, 0x86, 0, 0x7f, 0xa9, 0x7f, 0x8f, 0x87, 0, 0x7f,
];
const program = (p) => {
  let pullAt = 0x808603,
    restoreAt = pullAt,
    transferAt,
    clearAt;
  let prep;
  if (p.deferred) {
    prep = [
      0xc2,
      0x30,
      0x3b,
      0x48,
      0xe2,
      0x20,
      0xab,
      0xa9,
      0x84,
      0x48,
      0xc2,
      0x30,
      p.pull,
    ];
    pullAt = restoreAt = 0x7f0c0c;
    clearAt = 0x7f0c00 + prep.length;
    if (p.clear) prep.push(0xe2, 0x10, 0xc2, 0x10);
    if (p.replaced) {
      prep.push(...p.replace);
      clearAt = 0x7f0c00 + prep.length - 1;
    }
    prep.push(
      0x3b,
      0xc9,
      1,
      0,
      0xf0,
      1,
      0xdb,
      0xe2,
      0x20,
      ...copyTarget,
      0xc2,
      0x20,
    );
    transferAt = 0x7f0c00 + prep.length;
    prep.push(p.transfer, 0x8f, 0, 2, 0x7e, 0x6c, 0, 2);
  }
  const literal = snesPullHighProgram({
    kind: p.kind,
    source: p.source,
    ...(prep ? { prep } : {}),
  });
  if (!p.deferred) {
    const body = [0xab, 0xc2, 0x30, p.pull];
    if (p.resave) {
      body.push(p.push, ...p.replace, p.pull);
      restoreAt = 0x808600 + body.length - 1;
    }
    transferAt = 0x808600 + body.length;
    body.push(p.transfer, 0x8f, 0, 2, 0x7e, 0x6c, 0, 2);
    literal.pieces = literal.pieces.map(([a, b]) => [
      a,
      a === 0x808600 ? body : b,
    ]);
  }
  return { ...literal, pullAt, restoreAt, transferAt, clearAt };
};
const at = (g, a) =>
  g.states.find((s) => s.status === "decoded" && s.address === a);
const run = async (invoke, workspace, name, literal, budget = 512) => {
  const rom = snesCartridgeFixture("headered");
  for (const [a, b] of literal.pieces) rom.set(b, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-register-high-${name}.smc`);
  await writeFile(path, rom);
  const input = { path, roots: literal.roots, max_work_items: budget };
  const e = await invoke("discover-snes-code", input);
  assert.equal(e.parameters.path, path);
  assert.deepEqual(e.parameters.roots, input.roots);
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
  const pulled = at(g, literal.pullAt),
    restored = at(g, literal.restoreAt);
  const field = `${p.r}_high`;
  assert.deepEqual(pulled.facts_after.stack_pointer_copies[field], {
    width: 16,
    offset: 0,
    origin_state: pulled.index,
  });
  assert.equal(pulled.facts_after.stack_pointer_copies[p.r], null);
  assert.equal(pulled.facts_after.sp_value, p.deferred ? null : 1);
  assert.equal(pulled.facts_after.frame_index, p.kind ? 1 : 0);
  assert.equal(pulled.facts_after.stack_height, p.kind ? 6 : 2);
  if (p.deferred) {
    assert.deepEqual(pulled.data_reads, []);
    assert.ok(g.stack_bytes.every((b) => b.physical_address === null));
  } else {
    assert.deepEqual(
      pulled.data_reads.map((b) => b.cpu_address),
      [0, 1],
    );
    assert.equal(pulled.data_reads[0].source, "ram");
    assert.equal(pulled.data_reads[0].value, 0x84);
    assert.equal(pulled.data_reads[1].source, "stack");
    assert.equal(pulled.data_reads[1].value, null);
  }
  if (p.clear || p.replaced)
    assert.equal(
      at(g, literal.clearAt).facts_after.stack_pointer_copies?.[field],
      undefined,
      p.name,
    );
  if (p.resave) {
    assert.notEqual(restored.index, pulled.index);
    assert.deepEqual(restored.facts_after.stack_pointer_copies[field], {
      width: 16,
      offset: 0,
      origin_state: restored.index,
    });
    assert.equal(restored.facts_after.stack_pointer_copies[p.r], null);
  }
  const transfer = at(g, literal.transferAt);
  assert.equal(transfer.facts.sp_value, 1);
  assert.equal(transfer.facts[`${p.r}_value`], p.replaced ? 0x44 : 0x84);
  assert.equal(transfer.facts_after.a_low, p.replaced ? 0x44 : 0x84);
  assert.equal(transfer.facts_after.a_high, 0);
  if (!p.clear && !p.replaced) {
    assert.deepEqual(transfer.facts_after.stack_pointer_copies.a_high, {
      width: 16,
      offset: 0,
      origin_state: transfer.index,
    });
    assert.equal(transfer.facts_after.stack_pointer_copies.a, null);
  } else
    assert.equal(transfer.facts_after.stack_pointer_copies?.a_high, undefined);
  const pointer = g.indirect_pointers[0];
  assert.equal(
    pointer.target_address,
    (p.deferred ? 0x7f0000 : 0x800000) | (p.replaced ? 0x44 : 0x84),
  );
  assert.deepEqual(
    pointer.source_bytes.map((b) => b.value),
    [p.replaced ? 0x44 : 0x84, 0],
  );
  const returns = g.edges.filter(
    (e) => e.kind === "return" && e.frame_index !== null,
  );
  assert.deepEqual(
    returns.map((e) => e.frame_index),
    p.replaced ? [] : p.kind ? [1, 0] : [0],
  );
  assert.equal(at(g, literal.continuation) !== undefined, !p.replaced);
  if (p.kind && !p.replaced) {
    const rti = at(g, 0x7f0c80);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, p.source === "high");
    assert.equal(rti.facts_after.frame_index, 0);
    assert.equal(rti.facts_after.stack_pointer_copies?.x_high, undefined);
    assert.equal(rti.facts_after.stack_pointer_copies?.y_high, undefined);
  }
};

/** Authored cross-register slices and original opaque returns; no production decoder or planner imports. */
export async function verifyPackageSnesRegisterHigh(invoke, workspace) {
  const cuts = [];
  for (const p of profiles) {
    const literal = program(p),
      g = await run(invoke, workspace, p.name, literal);
    verify(g, p, literal);
    if (p.name === "nmi-d")
      cuts.push({ literal, boundary: at(g, literal.pullAt).index });
    if (p.name === "deferred-x")
      for (const a of [literal.pullAt, 0x7f0c80])
        cuts.push({ literal, boundary: at(g, a).index });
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
