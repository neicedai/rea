import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "phd" },
  { name: "pea", pea: true },
  { name: "native", e: false },
  { name: "unknown", e: null },
  { name: "same", overwrite: 0x80 },
  { name: "different", overwrite: 0 },
  { name: "nmi", hardware: "nmi" },
  { name: "irq", hardware: "irq" },
  { name: "nmi-wrap", hardware: "nmi", wrap: true },
  { name: "irq-wrap", hardware: "irq", wrap: true },
  { name: "fresh-call", fresh: true },
  { name: "fresh-opaque", fresh: true, opaque: true },
  { name: "nmi-fresh", fresh: true, hardware: "nmi" },
  { name: "irq-fresh", fresh: true, hardware: "irq" },
  { name: "nmi-opaque", fresh: true, hardware: "nmi", opaque: true },
  { name: "irq-opaque", fresh: true, hardware: "irq", opaque: true },
  { name: "ram-long", staged: true },
  { name: "native-handoff", handoff: true },
];
const states = (g, a) =>
  g.states.filter((s) => s.status === "decoded" && s.address === a);
const returned = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.admission === "followed");
const operation = (g, a) =>
  g.states.filter(
    (s) =>
      s.address === a &&
      (s.status === "decoded" ||
        (s.status === "stack-step" && s.stack_action === "control")),
  );
const plan = (p) => {
  const pieces = [];
  const handler = p.fresh
    ? [0x20, 0, 0x0d, 0x5c, 0, 0xb1, 0x80]
    : [0x22, 0, 8, 0x7e, 0x5c, 0, 0xb1, 0x80];
  const prefix = [
    ...store(0x7e0800, 0x6b),
    ...(p.hardware
      ? [...copy(0x7e0c00, handler), ...store(0x7e0d00, 0x60)]
      : []),
    ...(p.staged
      ? [
          ...copy(0x7e0b00, [0x22, 0, 9, 0x7e, 0xdb]),
          ...copy(0x7e0900, [0x7b, 0x1b, 0x5c, 0, 0x83, 0x80]),
        ]
      : []),
  ];
  if (p.handoff) prefix.push(...store(0x7e0d00, 0x60));
  const callAt = 0x808000 + prefix.length;
  let body,
    at,
    restore = null,
    returnAt,
    childAt;
  if (p.handoff) {
    body = [...Array(253).fill(0x48), 0x38, 0xfb, 0x48, 0x20, 0, 0x0d, 0xdb];
    at = 0x8082ff;
    childAt = 0x808300;
    returnAt = null;
  } else if (p.fresh) {
    const fill = Array(253).fill(0x48);
    at = 0x808200 + fill.length;
    body = [...fill, ...(p.hardware ? [0xea, 0xdb] : [0x20, 0, 0x84, 0xdb])];
    pieces.push([0x808400, [0x60]]);
    returnAt = null;
    childAt = at;
  } else if (p.staged) {
    body = [...Array(126).fill(0x0b), 0x5c, 0, 0x0b, 0x7e];
    at = 0x7e0b00;
    restore = 0x7e0901;
    childAt = 0x808300;
    returnAt = 0x808304;
    pieces.push([0x808300, [0x22, 0, 8, 0x7e, 0x6b]]);
  } else {
    const prep = p.overwrite === undefined ? [] : [0xa9, p.overwrite];
    const fill = Array.from({ length: 126 }, () =>
      p.pea ? [0xf4, 0xfc, 1] : [0x0b],
    ).flat();
    at =
      0x808200 +
      prep.length +
      fill.length +
      (p.overwrite === undefined ? 0 : 1);
    const save =
      p.overwrite === undefined
        ? p.pea
          ? [0xf4, 0xfc, 1]
          : [0x0b]
        : [0x08, 0x48];
    restore = 0x808200 + prep.length + fill.length + save.length + 1;
    const repair = p.wrap
      ? [
          ...store(0x7e01fd, (callAt + 3) & 255),
          ...store(0x7e01fe, ((callAt + 3) >>> 8) & 255),
          ...store(0x7e01ff, 0x80),
        ]
      : [];
    childAt = restore + 2 + repair.length;
    returnAt = childAt + 4;
    body = [
      ...prep,
      ...fill,
      ...save,
      0x7b,
      0x1b,
      0xea,
      ...repair,
      0x22,
      0,
      8,
      0x7e,
      0x6b,
    ];
  }
  pieces.push(
    [
      0x808000,
      [...prefix, ...(p.fresh ? [0x20, 0, 0x82] : [0x22, 0, 0x82, 0x80]), 0xdb],
    ],
    [0x808200, body],
  );
  if (p.hardware)
    pieces.push(
      [0xb000, [0x5c, 0, 0x0c, 0x7e]],
      [0x80b100, [0x40]],
      [p.hardware === "nmi" ? 0xfffa : 0xfffe, [0, 0xb0]],
    );
  const root = {
    address: 0x808000,
    initial_cpu: {
      e: p.handoff ? false : p.e === undefined ? true : p.e,
      m: true,
      x: true,
      c: false,
    },
    ...(!p.opaque ? { initial_stack_pointer: p.handoff ? 0x2ff : 0x1ff } : {}),
    initial_direct_page: 0x1fc,
    initial_data_bank: 0,
    initial_decimal_mode: true,
    initial_interrupt_disable: false,
    hdma_events: [],
    interrupt_events: p.hardware
      ? [
          {
            before_address: p.fresh ? at : p.wrap ? restore - 1 : restore + 1,
            kind: p.hardware,
          },
        ]
      : [],
  };
  return { pieces, roots: [root], at, restore, callAt, childAt, returnAt };
};
const run = async (invoke, workspace, name, program, budget = 512) => {
  const rom = snesCartridgeFixture("headered");
  for (const [a, b] of program.pieces) rom.set(b, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-stack-collision-${name}.smc`);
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
  if (p.handoff) {
    const saved = states(g, program.at)[0];
    assert.equal(saved.context.e, true);
    assert.equal(saved.facts.stack_height, 256);
    assert.equal(saved.facts_after.stack_height, 257);
    assert.equal(saved.facts_after.frame_index, 0);
    const child = states(g, 0x800d00)[0];
    assert.equal(child.instruction.mnemonic, "RTS");
    assert.equal(child.facts.stack_height, 259);
    assert.equal(g.call_frames[1].parent_frame, 0);
    assert.equal(g.call_frames[1].caller_stack_height, 257);
    assert.equal(returned(g).length, 1);
    assert.equal(returned(g)[0].frame_index, 1);
    assert.ok(
      g.edges.some(
        (e) =>
          e.kind === "call-continuation" &&
          e.frame_index === 0 &&
          e.admission === "unresolved",
      ),
    );
    return;
  }
  const ops =
    p.fresh && p.hardware
      ? g.states.filter(
          (s) => s.status === "interrupt-entry" && s.address === program.at,
        )
      : operation(g, program.at);
  assert.equal(ops.length, p.e === null ? 2 : 1, p.name);
  for (const s of ops) {
    assert.equal(s.facts.stack_height, p.overwrite !== undefined ? 256 : 255);
    assert.equal(
      s.facts_after.stack_height,
      p.fresh ? 256 : p.overwrite !== undefined ? 256 : p.staged ? 258 : 257,
    );
    assert.equal(
      s.facts_after.frame_index,
      p.fresh ? 1 : p.overwrite !== undefined ? null : p.staged ? 1 : 0,
    );
  }
  const outer = returned(g).filter((e) => e.frame_index === 0);
  assert.equal(
    outer.length,
    !p.fresh && !p.wrap && p.overwrite === undefined
      ? p.e === null
        ? 2
        : 1
      : 0,
    p.name,
  );
  for (const e of outer) {
    assert.equal(e.target_address, program.callAt + 4);
    assert.equal(g.states[e.from_state].address, program.returnAt);
  }
  if (p.restore !== null)
    for (const s of states(g, program.restore)) {
      assert.equal(s.instruction.mnemonic, "TCS");
      assert.equal(s.facts_after.sp_value, 0x1fc);
      assert.equal(
        s.facts_after.frame_index,
        p.wrap || p.overwrite !== undefined ? null : 0,
      );
      assert.equal(
        s.facts_after.stack_height,
        p.wrap ? 250 : p.overwrite !== undefined ? 2 : 3,
      );
      assert.deepEqual(s.data_reads, []);
    }
  for (const e of returned(g)) {
    if (e.frame_index === null) continue;
    const frame = g.call_frames[e.frame_index];
    assert.equal(g.states[e.to_state].facts.frame_index, frame.parent_frame);
  }
  if (p.fresh) {
    const newest = g.call_frames.find(
      (f) => f.index !== 0 && f.kind === (p.hardware ? "rti" : "rts"),
    );
    assert.equal(newest.parent_frame, null);
    assert.equal(newest.caller_stack_height, p.hardware ? 253 : 254);
    assert.ok(returned(g).some((e) => e.frame_index === newest.index));
    assert.equal(returned(g).length, p.hardware ? 2 : 1);
    assert.ok(
      g.edges.some(
        (e) =>
          e.kind === "call-continuation" &&
          e.frame_index === 0 &&
          e.admission === "unresolved",
      ),
    );
  } else {
    const modes =
      p.e === null ? [false, true] : [p.e === undefined ? true : p.e];
    for (const e of modes) {
      const callee = states(g, 0x7e0800).find(
        (s) =>
          s.context.e === e &&
          s.facts.frame_index !== null &&
          g.states[g.call_frames[s.facts.frame_index].call_state].address ===
            program.childAt,
      );
      assert.ok(callee);
      assert.equal(callee.instruction.source_bytes[0].source, "ram");
      const frame = g.call_frames[callee.facts.frame_index];
      assert.equal(g.states[frame.call_state].address, program.childAt);
    }
    if (p.wrap || p.overwrite !== undefined) {
      assert.ok(
        g.edges.some(
          (e) =>
            e.kind === "call-continuation" &&
            e.frame_index === 0 &&
            e.admission === "unresolved",
        ),
      );
      assert.ok(returned(g).some((e) => e.frame_index === null));
    }
  }
  if (p.hardware) {
    const rti = states(g, 0x80b100)[0];
    assert.ok(rti);
    assert.equal(rti.instruction.mnemonic, "RTI");
    const edge = returned(g).find((e) => e.from_state === rti.index);
    assert.notEqual(edge.frame_index, null);
    const frame = g.call_frames[edge.frame_index];
    assert.equal(frame.kind, "rti");
    assert.equal(frame.parent_frame, p.wrap || p.fresh ? null : 0);
    assert.equal(rti.facts_after.decimal_mode, true);
    assert.equal(rti.facts_after.interrupt_disable, false);
  }
  if (p.staged) {
    assert.equal(g.call_frames[1].stack_indices.length, 3);
    assert.ok(
      g.edges.some(
        (e) =>
          e.kind === "call-continuation" &&
          e.frame_index === 1 &&
          e.admission === "unresolved",
      ),
    );
    assert.equal(
      returned(g).some((e) => e.frame_index === 1),
      false,
    );
  }
};

/** Literal complete saves and real overlaps; no production planner, ownership or decoder imports. */
export async function verifyPackageSnesStackCollision(invoke, workspace) {
  let programs = 0,
    cutoff_workflows = 0;
  const cuts = [];
  for (const p of profiles) {
    const program = plan(p),
      g = await run(invoke, workspace, p.name, program);
    verify(g, p, program);
    programs++;
    if (["phd", "fresh-call", "nmi-fresh"].includes(p.name))
      cuts.push({
        program,
        boundary: p.hardware
          ? g.states.find((s) => s.status === "interrupt-entry").index
          : operation(g, program.at)[0].index,
      });
  }
  for (const cut of cuts)
    for (const after of [false, true]) {
      const budget = cut.boundary + Number(after),
        g = await run(
          invoke,
          workspace,
          `cutoff-${cut.boundary}-${after}`,
          cut.program,
          budget,
        );
      cutoff_workflows++;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(returned(g).length, 0);
    }
  return {
    ok: true,
    workflows: programs + cutoff_workflows,
    programs,
    cutoff_workflows,
    original_unchanged: true,
  };
}
