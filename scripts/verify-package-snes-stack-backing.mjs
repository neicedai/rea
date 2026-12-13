import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "compact" },
  { name: "word-save", push: true },
  { name: "filled", filled: true },
  { name: "nmi", kind: "nmi" },
  { name: "irq", kind: "irq" },
  { name: "filled-nmi", filled: true, kind: "nmi" },
  { name: "filled-irq", filled: true, kind: "irq" },
  { name: "same", overwrite: "same" },
  { name: "different", overwrite: "different" },
  { name: "unknown", overwrite: "unknown" },
  { name: "opaque", opaque: true },
  { name: "opaque-nmi", opaque: true, kind: "nmi" },
  { name: "opaque-irq", opaque: true, kind: "irq" },
  { name: "opaque-same", opaque: true, overwrite: "same" },
  { name: "rti-nmi", rti: true, kind: "nmi" },
  { name: "rti-irq", rti: true, kind: "irq" },
  { name: "unrestored", unrestored: true },
];
const program = (p) => {
  const handler = p.rti
    ? [0x22, 0, 0x85, 0x80, 0xdb]
    : [
        0x7b,
        0x1b,
        ...(p.filled ? [0x22, 0, 8, 0x7e] : []),
        0x5c,
        0,
        0xb1,
        0x80,
      ];
  const prefix = [
    ...(p.kind ? copy(0x7e0c00, handler) : []),
    ...(p.kind && p.filled ? store(0x7e0800, 0x6b) : []),
    ...(p.opaque
      ? [0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 2, 0, 9, 1, 0, 0x1b, 0xe2, 0x20]
      : []),
  ];
  const callAt = 0x808000 + prefix.length;
  const prep = p.filled
    ? [...Array(254).fill(0x0b), 0x8b]
    : p.opaque
      ? [0xc2, 0x20, 0x3b, 0xc9, 0xff, 0xff, 0xd0, p.kind ? 3 : 5, 0xe2, 0x20]
      : [];
  const operation = p.rti ? 0x7e0c00 : 0x808200 + prep.length;
  const modify = p.overwrite
    ? [
        ...(p.overwrite === "unknown"
          ? [0xaf, 0x40, 0x21, 0]
          : [0xa9, p.overwrite === "same" ? (callAt + 2) & 255 : 6]),
        0x8f,
        0,
        0,
        0x7e,
      ]
    : [];
  const inner = [
    ...modify,
    ...(p.unrestored ? [] : [0x7b, 0x1b]),
    ...(p.rti ? [0x5c, 0, 0xb1, 0x80] : [0x60]),
  ];
  const pieces = [
    [
      0x808000,
      [
        ...prefix,
        ...(p.rti ? [0xea] : [0x20, 0, 0x82]),
        0xdb,
        0xdb,
        0xdb,
        0xdb,
        0xdb,
      ],
    ],
    [
      0x808200,
      [
        ...prep,
        ...(p.kind
          ? [0xea, 0xdb]
          : p.push
            ? [0x0b, 0x7b, 0x1b, 0x60]
            : [0x20, 0, 0x85, 0xdb]),
      ],
    ],
    [0x808500, inner],
    ...(p.kind
      ? [
          [0xb000, [0x5c, 0, 0x0c, 0x7e]],
          [0x80b100, [p.rti ? 0x40 : 0x60]],
          [p.kind === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
        ]
      : []),
  ];
  const root = {
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
    ...(!p.opaque
      ? { initial_stack_pointer: p.rti ? 3 : p.filled ? 0x1ff : 1 }
      : {}),
    initial_direct_page: p.filled ? 0x1fd : 0xffff,
    initial_data_bank: 0,
    initial_decimal_mode: true,
    initial_interrupt_disable: false,
    hdma_events: [],
    interrupt_events: p.kind
      ? [{ before_address: p.rti ? callAt : operation, kind: p.kind }]
      : [],
  };
  return {
    pieces,
    roots: [root],
    callAt,
    operation,
    restore: p.push
      ? operation + 2
      : p.kind && !p.rti
        ? 0x7e0c01
        : 0x808500 + modify.length + 1,
  };
};
const run = async (invoke, workspace, name, literal, budget = 512) => {
  const rom = snesCartridgeFixture("headered");
  for (const [a, bytes] of literal.pieces) rom.set(bytes, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-stack-backing-${name}.smc`);
  await writeFile(path, rom);
  const input = { path, roots: literal.roots, max_work_items: budget };
  const e = await invoke("discover-snes-code", input);
  const sha = createHash("sha256").update(rom).digest("hex");
  assert.equal(e.subject.digest.sha256, sha);
  assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
  assert.equal(e.parameters.path, path);
  assert.deepEqual(e.parameters.roots, literal.roots);
  assert.equal(e.parameters.max_work_items, budget);
  assert.deepEqual(await readFile(path), rom);
  const g = e.normalized_result.discovery;
  assert.equal(g.status, "derived");
  if (budget === 512) assert.equal(g.termination, "queue-exhausted", name);
  for (const s of g.states)
    for (const b of [
      ...("source_bytes" in s ? s.source_bytes : []),
      ...(s.status === "decoded" ? s.instruction.source_bytes : []),
      ...("data_reads" in s ? s.data_reads : []),
    ])
      if (b.file_offset !== undefined)
        assert.equal(rom[b.file_offset], b.value);
  return g;
};
const op = (g, a) =>
  g.states.find(
    (s) =>
      s.address === a &&
      (s.status === "decoded" || s.status === "interrupt-entry"),
  );
const verify = (g, p, literal) => {
  const operation = op(g, literal.operation);
  assert.ok(operation, p.name);
  assert.equal(operation.facts.stack_height, p.rti ? 4 : p.filled ? 511 : 2);
  assert.equal(operation.facts.frame_index, 0);
  assert.equal(
    operation.facts_after.stack_height,
    operation.facts.stack_height,
  );
  assert.equal(operation.facts_after.frame_index, 0);
  assert.equal(
    g.call_frames.filter((f) => f.call_state === operation.index).length,
    0,
  );
  assert.equal(
    g.stack_bytes.filter((b) => b.origin_state === operation.index).length,
    0,
  );
  assert.equal(
    operation.facts_after.sp_value,
    p.filled
      ? p.kind
        ? 0xfffc
        : 0xfffe
      : p.rti
        ? 0xfffc
        : p.kind
          ? 0xfffb
          : 0xfffd,
  );
  const ignored = operation.other_writes.filter(
    (w) => w.admission === "rom-ignored",
  );
  assert.equal(
    ignored.length,
    (p.rti ? 3 : p.kind ? 4 : 2) - Number(!!p.filled),
  );
  assert.ok(ignored.every((w) => w.source.kind === "unowned-stack"));
  assert.equal(operation.facts_after.stack_anchor !== null, !!p.opaque);
  assert.ok(
    g.edges.some(
      (e) =>
        e.from_state === operation.index &&
        e.kind ===
          (p.kind && !p.rti
            ? "interrupt-continuation"
            : p.push
              ? "fallthrough"
              : "call-continuation") &&
        e.admission === (p.push ? "followed" : "unresolved") &&
        e.frame_index === null,
    ),
  );
  if (p.kind && !p.rti) {
    assert.equal(operation.status, "interrupt-entry");
    assert.equal(operation.interrupt_frame, null);
    assert.equal(operation.facts_after.interrupt_disable, true);
    assert.equal(operation.facts_after.decimal_mode, false);
    assert.equal(operation.handler_address, 0xb000);
  }
  const returns = g.edges.filter(
    (e) => e.kind === "return" && e.admission === "followed",
  );
  if (p.unrestored) {
    assert.equal(
      returns.some((e) => e.frame_index === 0),
      false,
    );
    return;
  }
  const restore = op(g, literal.restore);
  assert.equal(restore.instruction.mnemonic, "TCS");
  assert.equal(restore.facts_after.sp_value, p.filled ? 0x1fd : 0xffff);
  assert.equal(
    restore.facts_after.stack_height,
    p.overwrite ? 0 : p.rti ? 4 : 2,
  );
  assert.equal(restore.facts_after.frame_index, p.overwrite ? null : 0);
  const unresolved = p.overwrite === "unknown" || (p.opaque && !!p.overwrite);
  const returned = unresolved
    ? g.edges.find((e) => e.kind === "return" && e.admission === "unresolved")
    : returns.find((e) => e.frame_index === (p.overwrite ? null : 0));
  assert.ok(returned, p.name);
  assert.equal(
    returned.target_address,
    unresolved
      ? null
      : p.rti
        ? literal.callAt
        : p.overwrite === "different"
          ? 0x808007
          : literal.callAt + 3,
  );
  assert.equal(returned.frame_index, p.overwrite ? null : 0);
  const resumed = g.states[returned.from_state];
  assert.equal(resumed.instruction.mnemonic, p.rti ? "RTI" : "RTS");
  assert.equal(resumed.facts_after.interrupt_disable, p.rti ? false : !!p.kind);
  assert.equal(resumed.facts_after.decimal_mode, p.rti || !p.kind);
  if (p.filled && p.kind) {
    assert.equal(g.call_frames[1].parent_frame, 0);
    assert.equal(g.call_frames[1].caller_stack_height, 2);
    const child = op(g, 0x7e0800);
    assert.equal(child.instruction.source_bytes[0].source, "ram");
    assert.ok(
      returns.some((e) => e.from_state === child.index && e.frame_index === 1),
    );
  }
  if (p.opaque) {
    assert.equal(g.call_frames[0].model, "opaque-native");
    assert.ok(
      g.call_frames[0].stack_indices.every(
        (i) => g.stack_bytes[i].physical_address === null,
      ),
    );
    if (!p.overwrite)
      assert.ok(resumed.data_reads.every((b) => b.source === "stack"));
  }
};

/** Literal ignored ROM writes and real WRAM overwrites; no production planner or decoder imports. */
export async function verifyPackageSnesStackBacking(invoke, workspace) {
  const cuts = [];
  for (const p of profiles) {
    const literal = program(p),
      g = await run(invoke, workspace, p.name, literal);
    verify(g, p, literal);
    if (["compact", "opaque-nmi", "rti-irq"].includes(p.name))
      cuts.push({ literal, boundary: op(g, literal.operation).index });
  }
  let cutoff_workflows = 0;
  for (const { literal, boundary } of cuts)
    for (const after of [false, true]) {
      const budget = boundary + Number(after);
      const g = await run(
        invoke,
        workspace,
        `cut-${cutoff_workflows}`,
        literal,
        budget,
      );
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(
        g.states.filter((s) => s.status !== "pending").length,
        budget,
      );
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(
        g.edges.some((e) => e.kind === "return" && e.frame_index === 0),
        false,
      );
      cutoff_workflows++;
    }
  return {
    ok: true,
    workflows: profiles.length + cutoff_workflows,
    programs: profiles.length,
    cutoff_workflows,
    original_unchanged: true,
  };
}
