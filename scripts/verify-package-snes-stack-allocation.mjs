import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const profiles = [
  { name: "physical-nmi", physical: true },
  { name: "partial-nmi" },
  { name: "partial-irq", kind: "irq" },
  { name: "partial-child", child: true },
  { name: "physical-child", physical: true, child: true },
  { name: "partial-nested", child: true, nested: true },
  { name: "physical-nested", physical: true, child: true, nested: true },
  { name: "partial-locals", locals: true },
  { name: "physical-locals", physical: true, locals: true },
  { name: "same-value-status", alias: 9, lost: true },
  { name: "physical-status", physical: true, alias: 9, lost: true },
  { name: "parent-alias", alias: 13, parentLost: true },
  { name: "gap-pull", pull: true },
  { name: "unreleased", unreleased: true, lost: true },
  {
    name: "native-underflow",
    physical: true,
    sp: 7,
    rejected: true,
    remaining: 6,
    retainedFrame: 1,
  },
  { name: "emulation-wrap", emulation: true },
  { name: "emulation-txs", emulation: true, txs: true },
  { name: "native-txs", txs: true },
  {
    name: "emulation-capacity",
    emulation: true,
    reserve: 252,
    rejected: true,
    remaining: 1,
    lost: true,
  },
  { name: "mode-transition", mode: true },
];
const store = (at, value) => [
  0xa9,
  value,
  0x8f,
  at & 255,
  (at >>> 8) & 255,
  at >>> 16,
];
const copy = (at, bytes) => bytes.flatMap((value, i) => store(at + i, value));
const reserve = (p, count, release = false) =>
  p.txs
    ? [0xba, ...Array(count).fill(release ? 0xe8 : 0xca), 0x9a]
    : [
        0x3b,
        release ? 0x18 : 0x38,
        release ? 0x69 : 0xe9,
        count & 255,
        ...(p.emulation ? [] : [count >>> 8]),
        0x1b,
      ];
const program = (p) => {
  const count = p.reserve ?? 8,
    frameBytes = p.emulation ? 5 : 6;
  const rootAddress = p.emulation ? 0x008000 : 0x808000;
  const bodyAddress = p.emulation ? 0x000c00 : 0x7f0c00;
  const body = [0xc2, 0x30, ...reserve(p, count)];
  const allocationAt = bodyAddress + body.length - 1;
  let aliasAt = null,
    readAt = null;
  if (p.locals) {
    body.push(0xa9, 0xcd, 0xab, 0x83, 1, 0x83, 7);
    readAt = bodyAddress + body.length;
    body.push(0xa3, 9);
  }
  if (p.alias) {
    body.push(0xe2, 0x20, 0xa9, p.alias === 9 ? 0x38 : 0);
    aliasAt = bodyAddress + body.length;
    body.push(0x83, p.alias, 0xc2, 0x20);
  }
  if (p.mode) body.push(0x38, 0xfb, 0x18, 0xfb, 0xc2, 0x30);
  if (p.child) body.push(0x22, 0, 0x0d, 0x7f);
  if (p.pull) body.push(0x68);
  if (!p.unreleased) body.push(...reserve(p, count - (p.pull ? 2 : 0), true));
  const releaseAt = p.unreleased ? null : bodyAddress + body.length - 1;
  const returnAt = bodyAddress + body.length;
  body.push(0x40);
  const child = p.nested
    ? [0xc2, 0x30, ...reserve({}, 4), 0x48, 0x68, ...reserve({}, 4, true), 0x6b]
    : [0x6b];
  const prefix = [
    ...copy(p.emulation ? 0x7e0c00 : bodyAddress, body),
    ...(p.child ? copy(0x7f0d00, child) : []),
    ...(p.physical || p.emulation
      ? []
      : [
          0xc2,
          0x20,
          0xaf,
          0x40,
          0x21,
          0,
          0x29,
          p.mode ? 0x70 : 0x78,
          p.mode ? 0 : 0x1f,
          0x09,
          0x87,
          p.mode ? 1 : 0,
          0x1b,
          0xe2,
          0x30,
        ]),
  ];
  const continuation = rootAddress + prefix.length + 3;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x20, 0x80, 0x84, 0xdb], 512);
  bytes.set([0x60], 512 + 0x480);
  bytes.set([0x5c, 0, 0x0c, p.emulation ? 0 : 0x7f], 512 + 0x3000);
  for (const a of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (a & 0x7fff));
  return {
    bytes,
    count,
    frameBytes,
    allocationAt,
    releaseAt,
    returnAt,
    aliasAt,
    readAt,
    continuation,
    root: {
      address: rootAddress,
      initial_cpu: { e: p.emulation ?? false, m: true, x: true, c: false },
      ...(p.physical ? { initial_stack_pointer: p.sp ?? 0x1ff0 } : {}),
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
      interrupt_events: [
        { before_address: rootAddress + 0x480, kind: p.kind ?? "nmi" },
      ],
    },
  };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const verify = (g, p, c) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const allocation = at(g, c.allocationAt);
  assert.ok(allocation, p.name);
  assert.equal(allocation.facts.stack_height, c.frameBytes);
  assert.equal(
    allocation.facts_after.stack_height,
    p.rejected ? (p.remaining ?? 0) : c.frameBytes,
    p.name,
  );
  assert.equal(allocation.facts_after.stack_gap ?? 0, p.rejected ? 0 : c.count);
  assert.equal(
    allocation.facts_after.frame_index,
    p.rejected ? (p.retainedFrame ?? null) : 1,
  );
  assert.equal(g.call_frames.length, p.child ? 3 : 2);
  assert.equal(
    g.stack_bytes.length,
    c.frameBytes + (p.child ? 3 : 0) + (p.nested ? 2 : 0),
  );
  const protectedReturns = g.edges.filter(
    (e) => e.kind === "return" && e.frame_index !== null,
  );
  const expected = [
    ...(p.child ? [2] : []),
    ...(!p.lost ? [1] : []),
    ...(!p.lost && !p.parentLost ? [0] : []),
  ];
  assert.deepEqual(
    protectedReturns.map((e) => e.frame_index),
    expected,
    p.name,
  );
  for (const e of protectedReturns)
    assert.equal(e.target_address, g.call_frames[e.frame_index].return_address);
  if (p.child) {
    assert.equal(g.call_frames[2].parent_frame, 1);
    assert.equal(g.stack_bytes[c.frameBytes].parent_gap, c.count);
    const rtl = at(g, 0x7f0d00 + (p.nested ? 16 : 0));
    assert.ok(rtl);
    assert.equal(rtl.instruction.mnemonic, "RTL");
    assert.equal(rtl.facts_after.stack_gap, c.count);
    assert.equal(rtl.facts_after.frame_index, 1);
  }
  if (p.locals) {
    const read = at(g, c.readAt);
    assert.ok(read);
    assert.equal(read.data_reads[0].value, 0x38);
    assert.equal(read.data_reads[1].value, 0x80);
    assert.equal(read.facts.frame_index, 1);
    if (!p.physical) {
      assert.ok(
        read.data_reads.every(
          (b) => b.source === "stack-relative" && b.cpu_address === null,
        ),
      );
      const writes = g.states.filter(
        (s) =>
          s.status === "decoded" &&
          s.instruction.addressing_mode === "stack-relative" &&
          s.instruction.mnemonic === "STA",
      );
      assert.deepEqual(
        writes.flatMap((s) =>
          s.ram_invalidations.map((v) => v.stack_relative_displacement),
        ),
        [1, 2, 7, 8],
      );
    }
  }
  if (p.alias) {
    const alias = at(g, c.aliasAt);
    assert.equal(alias.facts_after.stack_height, p.parentLost ? 4 : 0);
    assert.equal(alias.facts_after.frame_index, p.parentLost ? 1 : null);
  }
  if (!p.lost) {
    const rti = at(g, c.returnAt);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, true);
    assert.deepEqual(rti.instruction.context_after, {
      e: p.emulation ?? false,
      m: true,
      x: true,
      c: false,
    });
    assert.equal(rti.facts_after.stack_height, p.parentLost ? 0 : 2);
    if (!p.parentLost) assert.ok(at(g, c.continuation));
  }
};

// Fixed machine bytes and literal ownership expectations are independent of the production planners.
export async function verifyPackageSnesStackAllocation(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(
      workspace,
      `literal-stack-allocation-${p.name}${suffix}.smc`,
    );
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget };
    const e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), c.bytes);
    assert.equal(e.normalized_result.discovery.status, "derived");
    return e.normalized_result.discovery;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    verify(g, p, c);
    if (
      [
        "partial-nmi",
        "partial-child",
        "partial-locals",
        "same-value-status",
      ].includes(p.name)
    )
      for (const address of [
        c.allocationAt,
        p.alias ? c.aliasAt : c.releaseAt,
        c.returnAt,
      ])
        cuts.push({
          p,
          c,
          address,
          index: at(g, address).index,
          total: g.coverage.examined_states,
        });
    if (p.name === "physical-child")
      for (const address of [c.allocationAt + 1, 0x7f0d00])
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
      if (budget === total)
        assert.equal(
          g.states.some((s) => s.status === "pending"),
          false,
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
