import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "native-emulation" },
  { name: "emulation-native", emulation: true },
  { name: "outside", base: 0x209, target: 0x207, matchedReads: 0 },
  { name: "straddle", base: 0x200, target: 0x1fe, matchedReads: 1 },
  {
    name: "ring",
    emulation: true,
    base: 0x100,
    target: 0x1fe,
    matchedReads: 1,
  },
  { name: "mixed-nmi", mixed: true, kind: "nmi" },
  { name: "mixed-irq", mixed: true, kind: "irq" },
  { name: "native-nmi", interrupt: true, kind: "nmi" },
  { name: "native-irq", interrupt: true, kind: "irq" },
  { name: "emulation-nmi", interrupt: true, emulation: true, kind: "nmi" },
  { name: "emulation-irq", interrupt: true, emulation: true, kind: "irq" },
  { name: "anchored", anchored: true },
  { name: "anchored-same", anchored: true, same: true },
];
const qualify = (emulation, target) =>
  emulation
    ? [0xba, 0xe0, target & 255, 0xf0, 1, 0xdb]
    : [
        0xc2,
        0x20,
        0x3b,
        0xc9,
        target & 255,
        target >>> 8,
        0xf0,
        1,
        0xdb,
        0xe2,
        0x20,
      ];
const plan = (p) => {
  const target =
    p.target ?? (p.interrupt ? (p.emulation ? 0x1f6 : 0x1f5) : 0x1f7);
  const base = p.base ?? 0x1f9;
  const prep = qualify(!!p.emulation, target);
  const flip = p.emulation ? 0x18 : 0x38;
  const handlerPrefix = p.interrupt ? prep : [];
  const handler = [
    ...handlerPrefix,
    flip,
    0xfb,
    0x22,
    0,
    8,
    0x7e,
    p.emulation ? 0x38 : 0x18,
    0xfb,
    0x5c,
    0,
    0xb1,
    0x80,
  ];
  const prefix = [
    ...(p.kind ? [...copy(0x7e0c00, handler), ...store(0x7e0800, 0x6b)] : []),
    ...(p.emulation
      ? [0xaf, 0x40, 0x21, 0, 0x29, 2, 9, base & 255, 0x1b]
      : [
          0xc2,
          0x20,
          0xaf,
          0x40,
          0x21,
          0,
          0x29,
          2,
          0,
          9,
          base & 255,
          base >>> 8,
          0x1b,
          0xe2,
          0x20,
        ]),
  ];
  const mainAt = 0x808000 + prefix.length;
  const at = p.kind
    ? 0x7e0c00 + handlerPrefix.length + 1
    : 0x808200 + prep.length + (p.anchored ? 256 + (p.same ? 6 : 0) : 1);
  const body = [
    ...prep,
    ...(p.mixed
      ? [0xea, 0x60]
      : [
          ...(p.anchored
            ? [...Array(251).fill(0x0b), 0x8b, 0x0b, 0x7b, 0x1b]
            : []),
          ...(p.same ? store(0x7e01f8, (mainAt + 2) & 255) : []),
          flip,
          0xfb,
          0x60,
        ]),
  ];
  const operation = p.interrupt ? mainAt : 0x808200 + prep.length;
  const pieces = [
    [0x808000, [...prefix, ...(p.interrupt ? [0xea] : [0x20, 0, 0x82]), 0xdb]],
    [0x808200, body],
    ...(p.kind
      ? [
          [0xb000, [0x5c, 0, 0x0c, 0x7e]],
          [0x80b100, [0x40]],
          [
            p.emulation
              ? p.kind === "nmi"
                ? 0xfffa
                : 0xfffe
              : p.kind === "nmi"
                ? 0xffea
                : 0xffee,
            [0, 0xb0],
          ],
        ]
      : []),
  ];
  return {
    pieces,
    mainAt,
    at,
    operation,
    target,
    roots: [
      {
        address: 0x808000,
        initial_cpu: { e: !!p.emulation, m: true, x: true, c: false },
        initial_direct_page: 0x1f7,
        initial_data_bank: 0,
        initial_decimal_mode: true,
        initial_interrupt_disable: false,
        hdma_events: [],
        interrupt_events: p.kind
          ? [{ before_address: operation, kind: p.kind }]
          : [],
      },
    ],
  };
};
const decoded = (g, at) =>
  g.states.filter((s) => s.status === "decoded" && s.address === at);
const run = async (invoke, workspace, name, program, budget = 512) => {
  const rom = snesCartridgeFixture("headered");
  for (const [a, b] of program.pieces) rom.set(b, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-located-mode-${name}.smc`);
  await writeFile(path, rom);
  const e = await invoke("discover-snes-code", {
    path,
    roots: program.roots,
    max_work_items: budget,
  });
  const sha = createHash("sha256").update(rom).digest("hex");
  assert.equal(e.subject.digest.sha256, sha);
  assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
  assert.equal(e.parameters.path, path);
  assert.deepEqual(e.parameters.roots, program.roots);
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
const verify = (g, p, program) => {
  const s = decoded(g, program.at)[0];
  assert.ok(s, p.name);
  assert.equal(s.instruction.mnemonic, "XCE");
  const original = g.call_frames[0];
  assert.equal(
    original.model,
    p.emulation ? "opaque-emulation" : "opaque-native",
  );
  assert.ok(
    original.stack_indices.every(
      (i) => g.stack_bytes[i].physical_address === null,
    ),
  );
  const height = p.same
    ? 0
    : p.mixed
      ? 6
      : p.interrupt
        ? p.emulation
          ? 3
          : 4
        : 2;
  assert.equal(s.facts.sp_value, p.mixed ? 0x1f3 : program.target);
  assert.equal(s.facts.stack_height, height);
  assert.equal(
    s.facts_after.sp_value,
    p.name === "outside" ? 0x107 : s.facts.sp_value,
  );
  assert.equal(s.facts_after.stack_height, height);
  assert.equal(s.facts_after.frame_index, p.same ? null : p.mixed ? 1 : 0);
  assert.equal(s.instruction.context_after.e, !p.emulation);
  assert.deepEqual(s.ram_writes, []);
  assert.deepEqual(s.data_reads, []);
  if (p.matchedReads !== undefined)
    assert.deepEqual(s.facts_after.stack_anchor, {
      sp_value: program.target,
      e: !!p.emulation,
      stack_index: s.facts.stack_index,
      stack_height: height,
      origin_state: s.index,
    });
  else assert.deepEqual(s.facts_after.stack_anchor, s.facts.stack_anchor);
  if (p.anchored && !p.same) {
    assert.equal(s.facts.stack_anchor.sp_value, 0);
    assert.equal(s.facts.stack_anchor.stack_height, 505);
  }
  const returns = g.edges.filter((e) => e.kind === "return");
  if (p.matchedReads !== undefined || p.same) {
    assert.equal(returns.length, 1);
    assert.equal(returns[0].admission, "unresolved");
    assert.equal(returns[0].target_address, null);
    assert.equal(returns[0].frame_index, null);
    assert.equal(returns[0].stack_reads.length, p.matchedReads ?? 0);
    return;
  }
  const outer = returns.find((e) => e.frame_index === 0);
  assert.ok(outer, p.name);
  assert.equal(outer.admission, "followed");
  assert.equal(outer.target_address, program.mainAt + (p.interrupt ? 0 : 3));
  assert.equal(
    outer.stack_reads.length,
    p.interrupt ? (p.emulation ? 3 : 4) : 2,
  );
  const returned = g.states[outer.from_state];
  assert.equal(returned.instruction.mnemonic, p.interrupt ? "RTI" : "RTS");
  assert.ok(returned.data_reads.every((b) => b.source === "stack"));
  if (p.kind) {
    assert.equal(returns.length, p.mixed ? 3 : 2);
    const childFrame = g.call_frames[p.mixed ? 2 : 1];
    assert.equal(childFrame.parent_frame, p.mixed ? 1 : 0);
    assert.equal(childFrame.caller_stack_height, height);
    const child = decoded(g, 0x7e0800)[0];
    assert.equal(child.instruction.source_bytes[0].source, "ram");
    assert.ok(
      returns.some(
        (e) =>
          e.from_state === child.index && e.frame_index === childFrame.index,
      ),
    );
    const rti = decoded(g, 0x80b100)[0];
    assert.equal(rti.instruction.mnemonic, "RTI");
    assert.equal(rti.instruction.context_after.e, !!p.emulation);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, true);
    assert.equal(rti.instruction.context_after.c, !!p.mixed);
    assert.equal(rti.facts_after.frame_index, p.mixed ? 0 : null);
  }
};

/** Literal narrowed SP, mode projections, real old saved identities and RAM interrupt returns. */
export async function verifyPackageSnesLocatedMode(invoke, workspace) {
  const cuts = [];
  for (const p of profiles) {
    const program = plan(p),
      g = await run(invoke, workspace, p.name, program);
    verify(g, p, program);
    if (["native-emulation", "native-nmi", "anchored"].includes(p.name))
      cuts.push({ program, boundary: decoded(g, program.at)[0].index });
  }
  let cutoff_workflows = 0;
  for (const { program, boundary } of cuts)
    for (const after of [false, true]) {
      const budget = boundary + Number(after),
        g = await run(
          invoke,
          workspace,
          `cut-${cutoff_workflows}`,
          program,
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
