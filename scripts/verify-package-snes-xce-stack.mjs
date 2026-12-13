import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const profiles = [
  { name: "physical-native-nmi", physical: true, kind: "nmi" },
  { name: "partial-native-nmi", kind: "nmi" },
  { name: "partial-native-irq-gap", kind: "irq", gap: 8 },
  { name: "partial-native-plain" },
  { name: "physical-native-plain-gap", physical: true, gap: 8 },
  { name: "partial-emulation-nmi", emu: true, kind: "nmi" },
  { name: "partial-emulation-irq-gap", emu: true, kind: "irq", gap: 8 },
  { name: "physical-emulation-nmi", emu: true, physical: true, kind: "nmi" },
  {
    name: "unreturned",
    physical: true,
    kind: "nmi",
    skipRestore: true,
    lost: true,
  },
  {
    name: "physical-status-alias",
    physical: true,
    kind: "nmi",
    alias: 0x1feb,
    lost: true,
  },
  { name: "partial-status-alias", kind: "nmi", alias: 0x1feb, lost: true },
  { name: "partial-new-page", kind: "nmi", alias: 0x1eb },
  { name: "unlocated", kind: "nmi", unlocated: true, lost: true },
  { name: "large-physical", physical: true, locals: 300 },
  { name: "large-partial", locals: 300 },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const adjust = (p, n, release = false) => [
  0x3b,
  release ? 0x18 : 0x38,
  release ? 0x69 : 0xe9,
  n & 255,
  ...(p.emu ? [] : [n >>> 8]),
  0x1b,
];
const program = (p) => {
  const base = p.emu ? 0x008000 : 0x808000;
  const bodyAt = p.emu ? 0x000c00 : 0x7f0c00;
  const sp = p.kind ? (p.emu ? 0x1fb : 0x1fea) : 0x1fed;
  const qualify =
    p.physical || p.unlocated
      ? []
      : p.emu
        ? [0xba, 0xe0, sp & 255, 0xf0, 1, 0xdb]
        : [0x3b, 0xc9, sp & 255, sp >>> 8, 0xf0, 1, 0xdb];
  const body = [
    0xc2,
    0x30,
    ...qualify,
    ...(p.locals ? [0xa9, 0, 0, ...Array(p.locals / 2).fill(0x48)] : []),
    ...(p.gap ? adjust(p, p.gap) : []),
    0x3b,
    0x5b,
    p.emu ? 0x18 : 0x38,
  ];
  const firstFlip = bodyAt + body.length;
  body.push(0xfb);
  let aliasAt = null;
  if (p.alias) {
    body.push(0xa9, 0x38);
    aliasAt = bodyAt + body.length;
    body.push(0x8f, p.alias & 255, p.alias >>> 8, 0);
  }
  const childAt = bodyAt + body.length;
  body.push(0x22, 0, 0x0d, 0x7f, p.emu ? 0x38 : 0x18);
  const secondFlip = bodyAt + body.length;
  body.push(0xfb, ...(!p.emu ? [0xc2, 0x30] : []));
  let restoreAt = null;
  if (!p.skipRestore) {
    body.push(0x7b);
    restoreAt = bodyAt + body.length;
    body.push(0x1b);
  }
  if (p.gap) body.push(...adjust(p, p.gap, true));
  if (p.locals) body.push(...adjust(p, p.locals, true));
  const returnAt = bodyAt + body.length;
  body.push(p.kind ? 0x40 : 0x6b);
  const prefix = [
    ...copy(p.emu ? 0x7e0c00 : bodyAt, body),
    ...copy(0x7f0d00, [0x6b]),
    ...(!p.physical
      ? p.emu
        ? [0xaf, 0x40, 0x21, 0, 0x29, 2, 9, 0, 0x1b]
        : [
            0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 2, 0, 9, 0xf0, 0x1f, 0x1b,
            0xe2, 0x30,
          ]
      : []),
  ];
  const call = p.kind ? [0x20, 0x80, 0x84] : [0x22, 0, 0x0c, 0x7f];
  const continuation = base + prefix.length + call.length;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, ...call, 0xdb], 512);
  bytes.set([0x60], 512 + 0x480);
  bytes.set([0x5c, 0, 0x0c, p.emu ? 0 : 0x7f], 512 + 0x3000);
  for (const a of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (a & 0x7fff));
  return {
    bytes,
    firstFlip,
    childAt,
    secondFlip,
    restoreAt,
    aliasAt,
    returnAt,
    continuation,
    frameBytes: p.kind ? (p.emu ? 5 : 6) : 3,
    root: {
      address: base,
      initial_cpu: { e: !!p.emu, m: true, x: true, c: false },
      ...(p.physical ? { initial_stack_pointer: p.emu ? 0x100 : 0x1ff0 } : {}),
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: !!p.kind,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: p.kind
        ? [{ before_address: base + 0x480, kind: p.kind }]
        : [],
    },
  };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const verify = (g, p, c) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const first = at(g, c.firstFlip),
    second = at(g, c.secondFlip);
  assert.ok(first, p.name);
  assert.ok(second, p.name);
  const height = c.frameBytes + (p.locals ?? 0),
    original = p.kind ? 1 : 0;
  assert.equal(first.facts.stack_height, height);
  assert.equal(first.facts_after.stack_height, p.unlocated ? 0 : height);
  assert.equal(first.facts_after.frame_index, p.unlocated ? null : original);
  assert.equal(first.instruction.context_after.e, !p.emu);
  assert.equal(second.instruction.context_after.e, !!p.emu);
  assert.deepEqual(first.ram_writes, []);
  assert.deepEqual(first.data_reads, []);
  if (!p.physical && !p.unlocated) {
    const anchor = first.facts_after.stack_anchor;
    assert.ok(anchor, p.name);
    assert.equal(anchor.sp_value, first.facts.sp_value);
    assert.equal(anchor.e, !!p.emu);
    assert.equal(anchor.stack_index, first.facts.stack_index);
    assert.equal(anchor.stack_height, height);
    assert.equal(anchor.head_gap ?? 0, p.gap ?? 0);
    assert.equal(anchor.origin_state, first.index);
  } else assert.equal(first.facts_after.stack_anchor, null);
  assert.equal(g.stack_bytes.length, height + 3);
  assert.equal(g.call_frames.length, p.kind ? 3 : 2);
  const child = g.call_frames.at(-1);
  const clobbered = p.alias === 0x1feb;
  assert.equal(child.parent_frame, p.unlocated || clobbered ? null : original);
  assert.equal(
    child.caller_stack_height,
    p.unlocated || clobbered ? 0 : height,
  );
  const returns = g.edges.filter(
    (e) => e.kind === "return" && e.frame_index !== null,
  );
  assert.deepEqual(
    returns.map((e) => e.frame_index),
    [child.index, ...(!p.lost ? (p.kind ? [1, 0] : [0]) : [])],
    p.name,
  );
  for (const edge of returns)
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
  if (!p.lost) {
    assert.ok(at(g, c.continuation), p.name);
    assert.equal(at(g, c.returnAt).facts.stack_height, c.frameBytes);
    if (p.kind) {
      const rti = at(g, c.returnAt);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.deepEqual(rti.instruction.context_after, {
        e: !!p.emu,
        m: true,
        x: true,
        c: false,
      });
    }
  }
  if (p.alias) {
    const written = at(g, c.aliasAt);
    assert.equal(written.facts_after.stack_height, clobbered ? 0 : height);
    assert.equal(written.facts_after.frame_index, clobbered ? null : original);
    const write = g.ram_writes[written.ram_writes[0]];
    assert.equal(write.cpu_address, p.alias);
    assert.equal(write.value, 0x38);
    assert.equal(g.stack_bytes[5].role, "interrupt-status");
    assert.equal(g.stack_bytes[5].value, 0x38);
  }
  if (p.skipRestore) {
    assert.equal(at(g, c.returnAt).facts.frame_index, 1);
    assert.equal(at(g, c.returnAt).facts_after.interrupt_disable, null);
    assert.equal(at(g, c.returnAt).facts_after.decimal_mode, null);
  }
  if (clobbered) {
    const rti = at(g, c.returnAt);
    assert.equal(rti.data_reads[0].value, 0x38);
    assert.equal(rti.facts_after.decimal_mode, true);
    assert.equal(rti.facts_after.interrupt_disable, false);
  }
};

// Fixed CPU bytes, bank-zero physical coordinates and original frame relationships;
// no production decoder, SP projection, stack or mode planner supplies the oracle.
export async function verifyPackageSnesXceStack(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = p.locals ? 1024 : 512, suffix = "") => {
    const path = join(workspace, `literal-xce-stack-${p.name}${suffix}.smc`);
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
    const selected =
      p.name === "partial-native-irq-gap"
        ? [c.firstFlip, c.childAt, c.secondFlip, c.restoreAt, c.returnAt]
        : p.name === "partial-emulation-irq-gap"
          ? [c.firstFlip, c.secondFlip, c.restoreAt, c.returnAt]
          : ["partial-native-plain", "unreturned"].includes(p.name)
            ? [c.returnAt]
            : [];
    for (const address of selected)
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
        p.name === "partial-native-plain" && after,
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
