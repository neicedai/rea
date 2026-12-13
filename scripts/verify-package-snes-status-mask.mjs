import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "pair", mask: 0x30 },
  { name: "m-only", mask: 0x20 },
  { name: "x-only", mask: 0x10 },
  { name: "all-flags", mask: 0xff, flags: true },
  { name: "native", mask: 0x30, e: false },
  { name: "emulation", mask: 0x30, e: true },
  { name: "zero", mask: 0 },
  { name: "other-flags", mask: 0xcf, flags: true },
  { name: "sep-pair", mask: 0x30, set: true },
  { name: "sep-m", mask: 0x20, set: true },
  { name: "sep-x", mask: 0x10, set: true },
  { name: "repeat", mask: 0x30, repeat: true },
  { name: "roundtrip", mask: 0x30, roundtrip: true },
  { name: "rom", mask: 0x30, rom: true },
  { name: "opaque", mask: 0x30, direct: true },
  { name: "outside-page", mask: 0x30, direct: true, sp: 0x2f0 },
  { name: "nmi", mask: 0x30, hardware: "nmi" },
  { name: "irq", mask: 0x30, hardware: "irq" },
  { name: "nmi-before", mask: 0x30, hardware: "nmi", before: true },
  { name: "irq-before", mask: 0x30, hardware: "irq", before: true },
  { name: "nested", mask: 0x30, hardware: "nmi", nested: true },
];
const decoded = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const returned = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.admission === "followed");
const plan = (p) => {
  const bodyAt = p.rom || p.direct ? 0x808200 : 0x7e0b00;
  const op = p.set ? 0xe2 : 0xc2;
  const extra = p.repeat
    ? [op, p.mask]
    : p.roundtrip
      ? [0xe2, 0x30, op, p.mask]
      : [];
  const body = [
    0xa2,
    0x6b,
    op,
    p.mask,
    ...extra,
    0xda,
    0x68,
    0x8f,
    0,
    8,
    0x7e,
    0xe2,
    0x30,
    0x22,
    0,
    8,
    0x7e,
    0x6b,
  ];
  const handler = [
    0xe2, 0x30, 0x58, 0xa9, 0x6b, 0x8f, 0, 9, 0x7e, 0x22, 0, 9, 0x7e, 0x40,
  ];
  const operation = bodyAt + 2,
    push = operation + 2 + extra.length;
  const prefix = [
    ...(!p.rom && !p.direct ? copy(bodyAt, body) : []),
    ...store(0x7e0800, 0xdb),
    ...(p.hardware ? copy(0x7e0c00, handler) : []),
  ];
  const callAt = 0x808000 + prefix.length;
  const root = {
    address: p.direct ? bodyAt : 0x808000,
    initial_cpu: {
      e: p.e === undefined ? null : p.e,
      m: true,
      x: true,
      c: true,
    },
    ...(!p.direct || p.sp !== undefined
      ? { initial_stack_pointer: p.sp ?? 0x1f0 }
      : {}),
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_decimal_mode: true,
    initial_interrupt_disable: !!p.flags,
    hdma_events: [],
    interrupt_events: p.hardware
      ? [
          { before_address: p.before ? operation : push, kind: p.hardware },
          ...(p.nested ? [{ before_address: 0x7e0c09, kind: "irq" }] : []),
        ]
      : [],
  };
  return {
    operation,
    push,
    outerReturn: push + 12,
    childCall: push + 8,
    callAt,
    roots: [root],
    pieces: p.direct
      ? [[bodyAt, [0xc2, p.mask, 0xdb]]]
      : [
          [
            0x808000,
            [
              ...prefix,
              0x22,
              bodyAt & 255,
              (bodyAt >>> 8) & 255,
              bodyAt >>> 16,
              0xdb,
            ],
          ],
          ...(p.rom ? [[bodyAt, body]] : []),
          ...(p.hardware
            ? [
                [0xb000, [0x5c, 0, 0x0c, 0x7e]],
                ...[
                  p.hardware === "nmi" ? 0xffea : 0xffee,
                  p.hardware === "nmi" ? 0xfffa : 0xfffe,
                  ...(p.nested ? [0xffee, 0xfffe] : []),
                ].map((a) => [a, [0, 0xb0]]),
              ]
            : []),
        ],
    ...(p.direct ? { operation: bodyAt } : {}),
  };
};
const expectedModes = (p) =>
  p.e !== undefined
    ? [p.e]
    : p.set || !(p.mask & 0x30)
      ? [null]
      : p.sp > 0x1ff
        ? [false]
        : [false, true];
const verify = (g, p, program) => {
  const modes = expectedModes(p);
  const checks = g.states.filter(
    (s) => s.status === "mode-condition" && s.cause === "status-mask",
  );
  assert.equal(
    checks.length,
    Number(
      p.e === undefined &&
        !(p.sp > 0x1ff) &&
        !p.before &&
        !p.set &&
        !!(p.mask & 0x30),
    ),
    p.name,
  );
  for (const s of checks) {
    assert.equal(s.address, program.operation);
    assert.equal(s.flag, "e");
    assert.equal(s.context.e, null);
    assert.deepEqual(
      s.source_bytes.map((b) => b.value),
      [0xc2, p.mask],
    );
    assert.deepEqual(s.facts_after, s.facts);
    for (const key of ["effects", "data_reads", "ram_writes", "io_writes"])
      assert.deepEqual(s[key], []);
    assert.deepEqual(
      g.edges
        .filter((e) => e.from_state === s.index)
        .map((e) => [e.kind, e.admission]),
      [
        ["mode-native", "followed"],
        ["mode-emulation", p.sp > 0x1ff ? "excluded" : "followed"],
      ],
    );
  }
  const ops = decoded(g, program.operation);
  assert.deepEqual(
    ops.map((s) => s.context.e),
    modes,
    p.name,
  );
  for (const s of ops) {
    const emu = s.context.e === true;
    assert.deepEqual(s.instruction.context_after, {
      e: s.context.e,
      m: p.set || emu || !(p.mask & 0x20),
      x: p.set || emu || !(p.mask & 0x10),
      c: p.mask & 1 ? !!p.set : true,
    });
    assert.equal(
      s.facts_after.interrupt_disable,
      p.mask & 4 ? !!p.set : !!p.flags,
    );
    assert.equal(s.facts_after.decimal_mode, p.mask & 8 ? !!p.set : true);
    assert.equal(s.facts_after.sp_value, s.facts.sp_value);
    assert.equal(s.facts_after.frame_index, s.facts.frame_index);
    assert.deepEqual(s.ram_writes, []);
    assert.deepEqual(s.data_reads, []);
  }
  if (p.direct) {
    assert.equal(g.call_frames.length, 0);
    assert.equal(g.stack_bytes.length, 0);
    assert.equal(returned(g).length, 0);
    return { checks };
  }
  for (const offset of [0, 1]) {
    const states = decoded(g, program.push + offset);
    assert.deepEqual(
      states.map((s) => s.context.e),
      modes,
      p.name,
    );
    for (const s of states) {
      const emu = s.context.e === true;
      assert.equal(s.context.m, p.set || emu || !(p.mask & 0x20));
      assert.equal(s.context.x, p.set || emu || !(p.mask & 0x10));
      const pushCount = s.context.x ? 1 : 2,
        pullCount = s.context.m ? 1 : 2;
      const base = (p.sp ?? 0x1f0) - 3;
      assert.equal(
        s.facts_after.sp_value,
        base - pushCount + (offset ? pullCount : 0),
      );
      if (!offset) {
        assert.equal(s.ram_writes.length, pushCount);
        assert.deepEqual(
          s.ram_writes.map((i) => g.ram_writes[i].value),
          pushCount === 1 ? [0x6b] : [0, 0x6b],
        );
      } else assert.equal(s.facts_after.a_low, 0x6b);
    }
  }
  assert.equal(
    g.states.some(
      (s) => s.status === "mode-condition" && s.cause === "stack-width",
    ),
    false,
    p.name,
  );
  assert.equal(decoded(g, 0x7e0800).length, modes.length);
  for (const s of decoded(g, 0x7e0800)) {
    assert.equal(s.instruction.mnemonic, "RTL");
    assert.equal(s.instruction.source_bytes[0].source, "ram");
    const writer = g.ram_writes[s.instruction.source_bytes[0].write_index];
    assert.equal(writer.value, 0x6b);
    assert.equal(g.states[writer.state_index].address, program.push + 2);
  }
  const outer = returned(g).filter((e) => e.frame_index === 0);
  assert.deepEqual(
    outer.map((e) => g.states[e.from_state].context.e),
    modes.filter(
      (e) =>
        e === true ||
        p.set ||
        Boolean(p.mask & 0x10) === Boolean(p.mask & 0x20),
    ),
    p.name,
  );
  assert.ok(
    outer.every(
      (e) =>
        e.target_address === program.callAt + 4 &&
        g.states[e.from_state].address === program.outerReturn,
    ),
  );
  if (p.hardware) {
    const rtis = decoded(g, 0x7e0c0d);
    assert.equal(rtis.length, modes.length * (p.nested ? 2 : 1));
    for (const s of rtis) {
      const edge = returned(g).find((e) => e.from_state === s.index);
      assert.notEqual(edge?.frame_index, null);
      assert.equal(g.call_frames[edge.frame_index].kind, "rti");
      assert.equal(s.instruction.context_after.e, s.context.e);
      assert.equal(
        s.facts_after.decimal_mode,
        s.facts.frame_index === 0
          ? true
          : g.call_frames[edge.frame_index].parent_frame === 0,
      );
      if (edge.target_address === program.push) {
        assert.equal(s.instruction.context_after.m, s.context.e === true);
        assert.equal(s.instruction.context_after.x, s.context.e === true);
        assert.equal(g.states[edge.to_state].facts.frame_index, 0);
      }
    }
    assert.equal(returned(g).length, modes.length * (p.nested ? 6 : 4));
    assert.equal(g.interrupt_schedules[0].events.length, p.nested ? 2 : 1);
  }
  return { checks };
};
const run = async (invoke, workspace, name, program, budget = 512) => {
  const bytes = snesCartridgeFixture("headered");
  for (const [address, code] of program.pieces)
    bytes.set(code, 512 + (address & 0x7fff));
  const path = join(workspace, `literal-status-mask-${name}.smc`);
  await writeFile(path, bytes);
  const e = await invoke("discover-snes-code", {
    path,
    roots: program.roots,
    max_work_items: budget,
  });
  const sha = createHash("sha256").update(bytes).digest("hex");
  assert.equal(e.subject.digest.sha256, sha);
  assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
  assert.equal(e.parameters.path, path);
  assert.deepEqual(e.parameters.roots, program.roots);
  assert.equal(e.parameters.max_work_items, budget);
  assert.deepEqual(await readFile(path), bytes);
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
        assert.equal(bytes[b.file_offset], b.value);
  return g;
};

/** Literal REP/SEP status, bus and frame outcomes without production decoder/planner imports. */
export async function verifyPackageSnesStatusMask(invoke, workspace) {
  let programs = 0,
    cutoff_workflows = 0;
  const cuts = [];
  for (const p of profiles) {
    const program = plan(p),
      g = await run(invoke, workspace, p.name, program);
    programs++;
    const { checks } = verify(g, p, program);
    if (p.name === "pair") {
      cuts.push({ program, boundary: checks[0].index, kind: "check" });
      cuts.push({
        program,
        boundary: decoded(g, program.operation)[0].index,
        kind: "operation",
      });
    }
    if (p.name === "nmi")
      cuts.push({
        program,
        boundary: decoded(g, 0x7e0c0d)[0].index,
        kind: "rti",
      });
  }
  for (const cut of cuts)
    for (const after of [false, true]) {
      const budget = cut.boundary + Number(after),
        g = await run(
          invoke,
          workspace,
          `cutoff-${cut.kind}-${after}`,
          cut.program,
          budget,
        );
      cutoff_workflows++;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      if (cut.kind === "check") {
        assert.equal(decoded(g, cut.program.operation).length, 0);
        assert.equal(g.call_frames.length, 1);
      } else if (cut.kind === "operation")
        assert.equal(decoded(g, cut.program.operation).length, Number(after));
      else
        assert.equal(
          returned(g).filter(
            (e) => g.call_frames[e.frame_index]?.kind === "rti",
          ).length,
          Number(after),
        );
    }
  return {
    ok: true,
    workflows: programs + cutoff_workflows,
    programs,
    cutoff_workflows,
    original_unchanged: true,
  };
}
