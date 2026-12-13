import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const profiles = [
  { name: "native-physical", physical: true, kind: "nmi" },
  { name: "native-opaque", kind: "nmi" },
  { name: "emulation-physical", physical: true, emu: true, kind: "irq" },
  { name: "emulation-opaque", emu: true, kind: "irq" },
  { name: "emulation-wrap", emu: true, wrap: true, kind: "nmi" },
  { name: "native-irq", kind: "irq" },
  { name: "native-triple", triple: true, kind: "nmi" },
  { name: "emulation-triple", triple: true, emu: true, kind: "irq" },
  { name: "native-gap", gap: 8, kind: "irq" },
  { name: "emulation-gap", gap: 8, emu: true, kind: "nmi" },
  { name: "native-relative", relative: true, kind: "nmi" },
  { name: "emulation-relative", relative: true, emu: true, kind: "irq" },
  { name: "native-old-alias", alias: "old", kind: "nmi" },
  { name: "emulation-old-alias", alias: "old", emu: true, kind: "irq" },
  { name: "native-new-alias", alias: "new", kind: "irq" },
  { name: "native-unlocated", unlocated: true, kind: "nmi" },
  { name: "emulation-unlocated", unlocated: true, emu: true, kind: "irq" },
  { name: "emulation-unrestored", unrestored: true, emu: true, kind: "nmi" },
  { name: "native-balanced-loop", loop: true, kind: "irq" },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const qualify = (emu, sp, useA = false) =>
  emu && !useA
    ? [0xba, 0xe0, sp & 255, 0xf0, 1, 0xdb]
    : [0x3b, 0xc9, sp & 255, ...(!emu ? [sp >>> 8] : []), 0xf0, 1, 0xdb];
const target = (emu, page, low) => [
  ...(!emu ? [0xa9, 0, page, 0xe2, 0x20] : []),
  0xaf,
  0x40,
  0x21,
  0,
  0x29,
  2,
  0x09,
  low,
  ...(!emu ? [0xc2, 0x30] : []),
  0x1b,
];
const move = (emu, count, release) => [
  0x3b,
  release ? 0x18 : 0x38,
  release ? 0x69 : 0xe9,
  count,
  ...(!emu ? [0] : []),
  0x1b,
];

const program = (p) => {
  const emu = !!p.emu,
    base = emu ? 0x008000 : 0x808000,
    bodyAt = emu ? 0xc00 : 0x7f0c00,
    oldSp = emu ? (p.wrap ? 0x1fb : 0x1eb) : 0x1fea,
    firstSp = (emu ? 0x19d : 0x10ed) - (p.gap ?? 0),
    body = [
      0xc2,
      0x30,
      ...(!p.physical ? qualify(emu, oldSp) : []),
      0x3b,
      0x5b,
    ],
    loopStart = bodyAt + body.length;
  body.push(...target(emu, 0x10, emu ? 0xa0 : 0xf0));
  const firstSavedLow = (bodyAt + body.length + 3) & 255;
  body.push(0x22, 0, 0x0d, 0x7f, 0x7b, 0x1b);
  const rtiAt = bodyAt + body.length;
  if (p.loop) body.push(0x80, (loopStart - (rtiAt + 2)) & 255);
  else body.push(0x40);
  const child = [
    0xc2,
    0x30,
    ...(!p.unlocated ? qualify(emu, firstSp + (p.gap ?? 0)) : []),
    ...(p.gap ? move(emu, p.gap, false) : []),
    0xba,
    ...target(emu, 8, emu ? 0x60 : 0xf0),
  ];
  const pivotAt = 0x7f0d00 + child.length - 1;
  let aliasAt = null;
  if (p.alias) {
    child.push(
      0xe2,
      0x20,
      0xa9,
      p.alias === "old" ? (emu ? 0xa8 : 0x38) : firstSavedLow,
    );
    aliasAt = 0x7f0d00 + child.length;
    const address = p.alias === "old" ? oldSp + 1 : firstSp + 1;
    child.push(0x8f, address & 255, address >>> 8, 0, 0xc2, 0x30);
  }
  if (p.relative)
    while (((0x7f0d00 + child.length + 3) & 255) !== 0x6b) child.push(0xea);
  child.push(0x22, 0, 0x0e, 0x7f);
  const restoreAt = 0x7f0d00 + child.length;
  if (!p.unrestored) child.push(0x9a);
  if (p.gap) child.push(...move(emu, p.gap, true));
  const childReturnAt = 0x7f0d00 + child.length;
  child.push(0x6b);
  let thirdPivotAt = null,
    relativeAt = null,
    oldReadAt = null,
    firstReadAt = null;
  const grandchild = [];
  if (p.triple) {
    grandchild.push(
      0xc2,
      0x30,
      ...qualify(emu, emu ? 0x15d : 0x08ed, true),
      0xa8,
      ...target(emu, 4, emu ? 0x20 : 0xf0),
    );
    thirdPivotAt = 0x7f0e00 + grandchild.length - 1;
    grandchild.push(0x22, 0, 0x0f, 0x7f, 0x98, 0x1b);
  }
  if (p.relative) {
    grandchild.push(0xe2, 0x20);
    oldReadAt = 0x7f0e00 + grandchild.length;
    grandchild.push(
      0xaf,
      (oldSp + 1) & 255,
      (oldSp + 1) >>> 8,
      0,
      0x8f,
      0,
      0x11,
      0x7f,
    );
    firstReadAt = 0x7f0e00 + grandchild.length;
    grandchild.push(
      0xaf,
      (firstSp + 1) & 255,
      (firstSp + 1) >>> 8,
      0,
      0x8f,
      1,
      0x11,
      0x7f,
    );
    relativeAt = 0x7f0e00 + grandchild.length;
    grandchild.push(
      0xa3,
      1,
      0x8f,
      0,
      0x10,
      0x7f,
      0x22,
      0,
      0x10,
      0x7f,
      0xc2,
      0x20,
    );
  }
  const grandReturnAt = 0x7f0e00 + grandchild.length;
  grandchild.push(0x6b);
  const rootLow = p.wrap ? 0 : 0xf0,
    prefix = [
      ...copy(emu ? 0x7e0c00 : bodyAt, body),
      ...copy(0x7f0d00, child),
      ...copy(0x7f0e00, grandchild),
      ...(p.triple ? copy(0x7f0f00, [0x6b]) : []),
      ...(!p.physical
        ? emu
          ? [0xaf, 0x40, 0x21, 0, 0x29, 2, 0x09, rootLow, 0x1b]
          : [
              0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 2, 0, 0x09, 0xf0, 0x1f,
              0x1b, 0xe2, 0x30,
            ]
        : []),
    ];
  assert.ok(prefix.length + 4 < 0xa80, p.name);
  assert.ok(
    body.length < 256 && child.length < 256 && grandchild.length < 256,
    p.name,
  );
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x20, 0x80, 0x8a, 0xdb], 512);
  bytes.set([0x60], 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0c, emu ? 0 : 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  return {
    bytes,
    pivotAt,
    thirdPivotAt,
    restoreAt,
    childReturnAt,
    grandReturnAt,
    rtiAt,
    relativeAt,
    oldReadAt,
    firstReadAt,
    firstSavedLow,
    aliasAt,
    oldSp,
    firstSp,
    continuation: base + prefix.length + 3,
    root: {
      address: base,
      initial_cpu: { e: emu, m: true, x: true, c: false },
      ...(p.physical ? { initial_stack_pointer: emu ? 0x1f0 : 0x1ff0 } : {}),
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
      interrupt_events: [{ before_address: base + 0xa80, kind: p.kind }],
    },
  };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const returns = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.frame_index !== null);
const verify = (g, p, c) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const pivot = at(g, c.pivotAt),
    frameBytes = p.emu ? 5 : 6,
    height = frameBytes + 3;
  assert.ok(pivot, p.name);
  assert.equal(pivot.instruction.mnemonic, "TCS");
  assert.equal(pivot.facts.stack_height, height, p.name);
  assert.equal(pivot.facts_after.stack_height, p.unlocated ? 0 : height);
  assert.equal(pivot.facts_after.frame_index, p.unlocated ? null : 2);
  assert.equal(pivot.facts_after.sp_value, null);
  assert.deepEqual(pivot.data_reads, []);
  assert.deepEqual(pivot.ram_writes, []);
  const anchor = pivot.facts_after.stack_anchor;
  if (!p.physical && !p.unlocated) {
    assert.deepEqual(anchor, {
      sp_value: c.firstSp,
      e: !!p.emu,
      stack_index: height - 1,
      stack_height: 3,
      origin_state: pivot.index,
      ...(p.gap ? { head_gap: p.gap } : {}),
      opaque_tail_index: frameBytes,
      older_positions: [pivot.facts.stack_anchor],
    });
    assert.equal(anchor.older_positions[0].sp_value, c.oldSp);
    assert.equal(anchor.older_positions[0].stack_height, frameBytes);
  }
  for (let i = 0; i < height; i++) {
    const byte = g.stack_bytes[i];
    assert.equal(byte.index, i);
    assert.equal(
      byte.physical_address,
      p.physical && i < frameBytes ? (p.emu ? 0x1f0 : 0x1ff0) - i : null,
    );
  }
  assert.deepEqual(
    g.call_frames.slice(0, 3).map((f) => f.parent_frame),
    [null, 0, 1],
  );
  if (p.triple) {
    const third = at(g, c.thirdPivotAt);
    assert.ok(third, p.name);
    assert.equal(third.facts_after.stack_height, height + 3);
    assert.deepEqual(third.facts_after.stack_anchor, {
      sp_value: p.emu ? 0x15d : 0x08ed,
      e: !!p.emu,
      stack_index: height + 2,
      stack_height: 3,
      origin_state: third.index,
      opaque_tail_index: height,
      older_positions: [
        Object.fromEntries(
          Object.entries(anchor).filter(([key]) => key !== "older_positions"),
        ),
        ...anchor.older_positions,
      ],
    });
  }
  const originalReturns = returns(g).map((e) => e.frame_index);
  if (p.loop) {
    assert.ok(originalReturns.length >= 2);
    assert.ok(
      originalReturns.every(
        (frame) => frame > 1 && g.call_frames[frame].kind === "rtl",
      ),
    );
    for (const returned of g.states.filter(
      (s) => s.status === "decoded" && s.address === c.childReturnAt,
    )) {
      assert.equal(returned.facts_after.stack_height, frameBytes);
      assert.equal(returned.facts_after.frame_index, 1);
      assert.deepEqual(
        returned.facts_after.stack_anchor,
        pivot.facts.stack_anchor,
      );
    }
    assert.ok(
      g.coverage.examined_states < 300,
      "Balanced returns must converge within the unchanged 512-item budget",
    );
  } else
    assert.deepEqual(
      originalReturns,
      [
        ...(p.triple || p.relative ? [4] : []),
        3,
        ...(!p.unlocated && !p.unrestored && p.alias !== "new" ? [2] : []),
        ...(!p.unlocated && !p.unrestored && !p.alias ? [1, 0] : []),
      ],
      p.name,
    );
  for (const edge of returns(g)) {
    assert.equal(edge.admission, "followed");
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
  }
  if (!p.alias && !p.unlocated && !p.unrestored && !p.loop) {
    assert.ok(at(g, c.continuation), p.name);
    const childReturn = at(g, c.childReturnAt),
      rti = at(g, c.rtiAt);
    assert.deepEqual(
      childReturn.facts_after.stack_anchor,
      p.physical ? anchor : pivot.facts.stack_anchor,
    );
    assert.ok(rti, p.name);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, true);
    assert.deepEqual(rti.instruction.context_after, {
      e: !!p.emu,
      m: true,
      x: true,
      c: false,
    });
  } else assert.equal(at(g, c.continuation), undefined);
  if (p.alias) {
    const alias = at(g, c.aliasAt),
      write = g.ram_writes[alias.ram_writes[0]];
    assert.equal(
      write.cpu_address,
      p.alias === "old" ? c.oldSp + 1 : c.firstSp + 1,
    );
    assert.equal(
      write.value,
      p.alias === "old" ? (p.emu ? 0xa8 : 0x38) : c.firstSavedLow,
    );
    assert.equal(alias.facts_after.stack_height, p.alias === "old" ? 3 : 0);
    assert.equal(alias.facts_after.frame_index, p.alias === "old" ? 2 : null);
  }
  if (p.relative) {
    for (const [address, index, value] of [
      [c.oldReadAt, frameBytes - 1, p.emu ? 0xa8 : 0x38],
      [c.firstReadAt, height - 1, c.firstSavedLow],
    ]) {
      const read = at(g, address);
      assert.equal(read.facts.sp_value, null);
      assert.equal(read.data_reads[0].source, "stack");
      assert.equal(read.data_reads[0].stack_index, index);
      assert.equal(read.data_reads[0].value, value);
    }
    const read = at(g, c.relativeAt),
      code = at(g, 0x7f1000),
      source = code.instruction.source_bytes[0];
    assert.equal(read.facts.sp_value, null);
    assert.equal(read.data_reads[0].source, "stack-relative");
    assert.equal(read.data_reads[0].displacement, 1);
    assert.equal(read.data_reads[0].stack_index, height + 2);
    assert.equal(read.data_reads[0].value, 0x6b);
    assert.equal(code.instruction.mnemonic, "RTL");
    assert.equal(source.source, "ram");
    const writer = g.ram_writes[source.write_index];
    assert.equal(writer.cpu_address, 0x7f1000);
    assert.equal(writer.value, 0x6b);
    assert.equal(g.call_frames[4].parent_frame, 3);
  }
};

/** Independent literal coordinate spans; no production stack or interrupt planners. */
export async function verifyPackageSnesMultiAnchor(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-multi-anchor-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, input.roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = evidence.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const state of g.states)
      for (const b of [
        ...("source_bytes" in state ? state.source_bytes : []),
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...("data_reads" in state ? state.data_reads : []),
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
      p.name === "native-opaque"
        ? [c.pivotAt, c.grandReturnAt, c.rtiAt]
        : p.name === "native-triple"
          ? [c.thirdPivotAt, 0x7f0f00]
          : p.name === "native-relative"
            ? [0x7f1000]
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
