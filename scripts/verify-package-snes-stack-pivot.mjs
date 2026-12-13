import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const profiles = [
  ...[false, true].flatMap((emu) =>
    [false, true].flatMap((partial) =>
      ["TCS", "TXS"].map((op) => ({
        name: `${emu ? "emulation" : "native"}-${partial ? "located" : "physical"}-${op.toLowerCase()}`,
        emu,
        partial,
        op,
        kind: op === "TCS" ? "nmi" : "irq",
      })),
    ),
  ),
  { name: "native-located-gap", partial: true, gap: 8, op: "TCS", kind: "irq" },
  {
    name: "native-located-relative",
    partial: true,
    relative: true,
    op: "TCS",
    kind: "nmi",
  },
  { name: "large-physical", locals: 300, op: "TCS", kind: "nmi" },
  {
    name: "emulation-located-relative",
    emu: true,
    partial: true,
    relative: true,
    boundedTarget: true,
    op: "TXS",
    kind: "irq",
  },
  { name: "large-located", partial: true, locals: 300, op: "TXS", kind: "irq" },
  {
    name: "physical-status-alias",
    alias: true,
    op: "TCS",
    kind: "nmi",
    lost: true,
  },
  {
    name: "located-status-alias",
    partial: true,
    alias: true,
    op: "TXS",
    kind: "irq",
    lost: true,
  },
  {
    name: "physical-unreturned",
    skipRestore: true,
    op: "TCS",
    kind: "nmi",
    lost: true,
  },
  {
    name: "located-unreturned",
    partial: true,
    skipRestore: true,
    op: "TXS",
    kind: "irq",
    lost: true,
  },
  {
    name: "native-unlocated",
    partial: true,
    unlocated: true,
    op: "TCS",
    kind: "nmi",
    lost: true,
  },
  {
    name: "emulation-unlocated",
    emu: true,
    partial: true,
    unlocated: true,
    op: "TXS",
    kind: "irq",
    lost: true,
  },
  { name: "unbounded-target", fullTarget: true, op: "TCS", kind: "nmi" },
  {
    name: "existing-anchor",
    partial: true,
    existingAnchor: true,
    op: "TCS",
    kind: "nmi",
  },
  { name: "physical-plain", plain: true, op: "TCS" },
  { name: "located-plain", plain: true, partial: true, op: "TXS" },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const move = (count, release) => [
  0x3b,
  release ? 0x18 : 0x38,
  release ? 0x69 : 0xe9,
  count & 255,
  count >>> 8,
  0x1b,
];
const program = (p) => {
  const base = p.emu ? 0x008000 : 0x808000,
    bodyAt = p.emu ? 0x000e00 : 0x7f0e00,
    oldSp = p.plain ? 0x1fed : p.emu ? 0x1eb : 0x1fea;
  const qualify =
    !p.partial || p.unlocated
      ? []
      : p.emu
        ? [0xba, 0xe0, oldSp & 255, 0xf0, 1, 0xdb]
        : [0x3b, 0xc9, oldSp & 255, oldSp >>> 8, 0xf0, 1, 0xdb];
  const body = [
    0xc2,
    0x30,
    ...qualify,
    ...(p.locals ? [0xa9, 0, 0, ...Array(p.locals / 2).fill(0x48)] : []),
    ...(p.gap ? move(p.gap, false) : []),
    0x3b,
    0x5b,
    ...(p.existingAnchor
      ? [0x38, 0xfb, 0x18, 0xfb, 0xc2, 0x30, 0x7b, 0x1b]
      : []),
    ...(!p.emu && !p.fullTarget ? [0xa9, 0, 0x10, 0xe2, 0x20] : []),
    0xaf,
    0x40,
    0x21,
    0,
    ...(p.boundedTarget ? [0x29, 2, 0x09, 0xa0] : []),
    ...(!p.emu ? [0xc2, 0x30] : []),
    ...(p.op === "TXS" ? [0xaa] : []),
  ];
  if (p.relative)
    while (((bodyAt + body.length + 4) & 255) !== 0x6b) body.push(0xea);
  const pivotAt = bodyAt + body.length;
  body.push(p.op === "TCS" ? 0x1b : 0x9a);
  let aliasAt = null;
  if (p.alias) {
    body.push(0xe2, 0x20, 0xa9, 0x38);
    aliasAt = bodyAt + body.length;
    body.push(0x8f, 0xeb, 0x1f, 0, 0xc2, 0x30);
  }
  const hasChild = (!p.emu || p.relative) && !p.fullTarget;
  if (hasChild) body.push(0x22, 0, 0x0f, 0x7f);
  let restoreAt = null;
  if (!p.skipRestore) {
    body.push(0x7b, ...(p.op === "TXS" ? [0xaa] : []));
    restoreAt = bodyAt + body.length;
    body.push(p.op === "TCS" ? 0x1b : 0x9a);
  }
  if (p.gap || p.locals)
    body.push(...move((p.gap ?? 0) + (p.locals ?? 0), true));
  const returnAt = bodyAt + body.length;
  body.push(p.plain ? 0x6b : 0x40);
  const child = p.relative
    ? [
        0xe2, 0x20, 0xa3, 1, 0x8f, 0, 0x10, 0x7f, 0x22, 0, 0x10, 0x7f, 0xc2,
        0x20, 0x6b,
      ]
    : [0x6b];
  const prefix = [
    ...copy(p.emu ? 0x7e0e00 : bodyAt, body),
    ...copy(0x7f0f00, child),
    ...(p.partial
      ? p.emu
        ? [0xaf, 0x40, 0x21, 0, 0x29, 2, 9, 0xf0, 0x1b]
        : [
            0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 2, 0, 9, 0xf0, 0x1f, 0x1b,
            0xe2, 0x30,
          ]
      : []),
  ];
  const call = p.plain ? [0x22, 0, 0x0e, 0x7f] : [0x20, 0x80, 0x8a];
  assert.ok(body.length <= 0x100, "RAM body must precede the child at $0F00");
  assert.ok(
    prefix.length + call.length + 1 <= 0xa80,
    "Setup must precede the suspended routine",
  );
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, ...call, 0xdb], 512);
  bytes.set([0x60], 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, p.emu ? 0 : 0x7f], 512 + 0x3000);
  for (const a of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (a & 0x7fff));
  return {
    bytes,
    pivotAt,
    restoreAt,
    returnAt,
    aliasAt,
    hasChild,
    oldSp,
    frameBytes: p.plain ? 3 : p.emu ? 5 : 6,
    continuation: base + prefix.length + call.length,
    root: {
      address: base,
      initial_cpu: { e: !!p.emu, m: true, x: true, c: false },
      ...(!p.partial ? { initial_stack_pointer: p.emu ? 0x1f0 : 0x1ff0 } : {}),
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: !p.plain,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: p.plain
        ? []
        : [{ before_address: base + 0xa80, kind: p.kind }],
    },
  };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const verify = (g, p, c) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const pivot = at(g, c.pivotAt),
    height = c.frameBytes + (p.locals ?? 0),
    original = p.plain ? 0 : 1;
  assert.ok(pivot, p.name);
  assert.equal(pivot.instruction.mnemonic, p.op);
  assert.equal(pivot.facts.stack_height, height);
  assert.equal(pivot.facts.frame_index, original);
  assert.equal(pivot.facts_after.stack_height, p.unlocated ? 0 : height);
  assert.equal(pivot.facts_after.frame_index, p.unlocated ? null : original);
  assert.equal(pivot.facts_after.sp_value, null);
  assert.deepEqual(pivot.data_reads, []);
  assert.deepEqual(pivot.ram_writes, []);
  if (p.partial && !p.unlocated) {
    const anchor = pivot.facts_after.stack_anchor;
    assert.ok(anchor, p.name);
    if (p.existingAnchor) assert.deepEqual(anchor, pivot.facts.stack_anchor);
    else
      assert.deepEqual(anchor, {
        sp_value: c.oldSp - (p.locals ?? 0) - (p.gap ?? 0),
        e: !!p.emu,
        stack_index: pivot.facts.stack_index,
        stack_height: height,
        origin_state: pivot.index,
        ...(p.gap ? { head_gap: p.gap } : {}),
      });
  } else assert.equal(pivot.facts_after.stack_anchor, null);
  const saved = c.continuation - 1;
  const values = [
    ...(p.plain ? [0x80] : []),
    (saved >>> 8) & 255,
    saved & 255,
    ...(!p.plain
      ? [
          ...(!p.emu ? [0x80] : []),
          0x8a,
          0x80,
          p.emu ? (p.partial ? 0xa8 : 0x28) : 0x38,
        ]
      : []),
  ];
  for (let i = 0; i < c.frameBytes; i++) {
    assert.equal(
      g.stack_bytes[i].value,
      values[i],
      `${p.name} saved byte ${i}`,
    );
    assert.equal(
      g.stack_bytes[i].physical_address,
      p.partial ? null : (p.emu ? 0x1f0 : 0x1ff0) - i,
    );
  }
  assert.equal(
    g.stack_bytes.length,
    height + (c.hasChild ? 3 : 0) + (p.relative ? 3 : 0),
  );
  const childIndex = p.plain ? 1 : 2;
  if (c.hasChild) {
    const child = g.call_frames[childIndex];
    assert.equal(child.model, p.emu ? "opaque-emulation" : "opaque-native");
    assert.equal(child.parent_frame, p.unlocated || p.alias ? null : original);
    assert.equal(
      child.caller_stack_height,
      p.unlocated || p.alias ? 0 : height,
    );
    assert.ok(
      child.stack_indices.every(
        (i) => g.stack_bytes[i].physical_address === null,
      ),
    );
  }
  const proven = g.edges.filter(
    (e) => e.kind === "return" && e.frame_index !== null,
  );
  assert.deepEqual(
    proven.map((e) => e.frame_index),
    [
      ...(p.relative ? [3] : []),
      ...(c.hasChild ? [childIndex] : []),
      ...(!p.lost ? (p.plain ? [0] : [1, 0]) : []),
    ],
    p.name,
  );
  for (const edge of proven) {
    assert.equal(edge.admission, "followed");
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
  }
  const returned = at(g, c.returnAt);
  assert.ok(returned, p.name);
  if (!p.lost) {
    assert.ok(at(g, c.continuation), p.name);
    assert.equal(returned.facts.stack_height, c.frameBytes);
    if (!p.plain) {
      assert.equal(returned.facts_after.interrupt_disable, false);
      assert.equal(returned.facts_after.decimal_mode, true);
      assert.deepEqual(returned.instruction.context_after, {
        e: !!p.emu,
        m: true,
        x: true,
        c: false,
      });
    }
  }
  if (p.alias) {
    const alias = at(g, c.aliasAt),
      write = g.ram_writes[alias.ram_writes[0]];
    assert.equal(write.cpu_address, 0x1feb);
    assert.equal(write.value, 0x38);
    assert.equal(alias.facts_after.stack_height, 0);
    assert.equal(alias.facts_after.frame_index, null);
  }
  if (p.skipRestore || p.unlocated) {
    assert.equal(returned.facts_after.interrupt_disable, null);
    assert.equal(returned.facts_after.decimal_mode, null);
  }
  if (p.relative) {
    const read = at(g, 0x7f0f02),
      written = at(g, 0x7f0f04),
      code = at(g, 0x7f1000);
    assert.equal(read.facts.sp_value, null);
    assert.equal(read.data_reads.length, 1);
    assert.equal(read.data_reads[0].source, "stack-relative");
    assert.equal(read.data_reads[0].displacement, 1);
    assert.equal(
      read.data_reads[0].stack_index,
      g.call_frames[2].stack_indices.at(-1),
    );
    assert.equal(read.data_reads[0].value, 0x6b);
    const write = g.ram_writes[written.ram_writes[0]];
    assert.equal(write.cpu_address, 0x7f1000);
    assert.equal(write.value, 0x6b);
    assert.equal(code.instruction.mnemonic, "RTL");
    assert.equal(code.instruction.source_bytes[0].source, "ram");
    assert.equal(code.instruction.source_bytes[0].write_index, write.index);
    assert.equal(g.call_frames[3].parent_frame, 2);
    assert.equal(g.call_frames[3].caller_stack_height, height + 3);
  }
};

/** Literal stack replacement, old source coordinates and fresh RAM callees; no production planners. */
export async function verifyPackageSnesStackPivot(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = p.locals ? 1024 : 512, suffix = "") => {
    const path = join(workspace, `literal-stack-pivot-${p.name}${suffix}.smc`);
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
    if (
      [
        "native-located-tcs",
        "emulation-located-txs",
        "native-located-relative",
      ].includes(p.name)
    )
      for (const address of [
        c.pivotAt,
        c.restoreAt,
        c.returnAt,
        ...(p.relative ? [0x7f1000] : []),
      ])
        cuts.push({
          p,
          c,
          address,
          index: at(g, address).index,
          total: g.coverage.examined_states,
        });
  }
  for (const { p, c, address, index, total } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(
        g.termination,
        budget === total ? "queue-exhausted" : "work-limit",
      );
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      if (!after)
        assert.ok(
          g.states.some((s) => s.status === "pending" && s.address === address),
        );
      assert.equal(
        g.edges.some((e) => e.kind === "return" && e.frame_index === 0),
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
