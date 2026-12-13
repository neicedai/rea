import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "rts" },
  { name: "rtl", long: true },
  { name: "pld", pop: "PLD" },
  { name: "plp", pop: "PLP" },
  { name: "ram-copy", ram: true },
  { name: "opaque", opaque: true },
  { name: "emulation", emulation: true },
  { name: "nmi", kind: "nmi" },
  { name: "irq", kind: "irq" },
  { name: "partial-pop", partial: true },
  { name: "copy-slot", copy: true },
  { name: "mixed", mixed: true },
  { name: "raw-rti", raw: true, kind: "nmi" },
  { name: "same", same: true },
  { name: "opaque-same", same: true, opaque: true },
  { name: "unknown-target", emulation: true, unknown: true },
];
const program = (p) => {
  const handler = p.raw
    ? [0x08, 0x40]
    : [0x22, 0, 0x84, 0x80, 0x5c, 0x10, 0xb1, 0x80];
  const prefix = [
    ...(p.kind ? copy(0x7e0c80, handler) : []),
    ...(p.ram
      ? [
          ...store(0x7e0a01, 0),
          ...store(0x7e0a02, 0x85),
          ...store(0x7e0a03, 0x80),
        ]
      : []),
    ...(p.opaque
      ? [0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 2, 0, 9, 1, 0, 0x1b, 0xe2, 0x20]
      : p.emulation
        ? [0xaf, 0x40, 0x21, 0, 0x29, 2, 9, 1, 0x1b]
        : []),
  ];
  if (p.raw) {
    prefix.push(0xa9, 1, 0xb8, 0xf8, 0x18);
    prefix.push(...Array(0xc0 - prefix.length).fill(0xea));
  }
  const mainAt = 0x808000 + prefix.length;
  const prep = p.opaque
    ? [0xc2, 0x20, 0x3b, 0xc9, 0xff, 0xff, 0xf0, 1, 0xdb, 0xe2, 0x20]
    : p.emulation
      ? [0xba, 0xe0, 0xff, 0xf0, 1, 0xdb]
      : p.mixed
        ? [...Array(254).fill(0x0b), 0x8b]
        : [];
  const body =
    p.pop === "PLD"
      ? [0x0b, 0x2b, 0x60]
      : p.pop === "PLP"
        ? [0x08, 0x28, 0x60]
        : p.ram
          ? [0x48, 0x68, 0x8f, 0, 0x0a, 0x7e, 0x5c, 0, 0x0a, 0x7e]
          : p.emulation
            ? p.unknown
              ? [0x6b]
              : [0x2b, 0xa2, 0xff, 0x9a, 0x60]
            : p.partial
              ? [0x08, 0x2b, 0xa9, (mainAt + 2) & 255, 0x48, 0x60]
              : p.copy
                ? [0x3b, 0x5b, 0x0b, 0x08, 0x68, 0xab, 0x60]
                : p.long
                  ? [0x22, 0, 0x84, 0x80, 0xdb]
                  : [0x20, 0, 0x84, 0xdb];
  const operation = p.raw
    ? 0x7e0c81
    : p.emulation
      ? 0x808200 + prep.length
      : p.pop || p.ram || p.partial
        ? 0x808201
        : p.copy
          ? 0x808204
          : 0x808400 + (p.same ? 6 : 0);
  const pieces = [
    [0x808000, [...prefix, ...(p.kind ? [0xea] : [0x20, 0, 0x82]), 0xdb]],
    [0x808200, [...prep, ...body]],
    [
      0x808400,
      [
        ...(p.same ? store(0x7e0000, (mainAt + 2) & 255) : []),
        p.long || p.kind ? 0x6b : 0x60,
      ],
    ],
    [0x808500, [0x60]],
    [0x808380, [0x7b, 0x1b, 0x60]],
    [
      0xfffe,
      [
        p.kind && !p.raw ? 0x0c : p.long ? 0x84 : 0xff,
        p.kind && !p.raw
          ? 0x7e
          : p.raw
            ? 0xe5
            : p.ram
              ? 0x5c
              : p.copy
                ? 0x6b
                : p.mixed
                  ? 0x7f
                  : p.long
                    ? 0x80
                    : 0x84,
      ],
    ],
    ...(p.long ? [[0xfffd, [0xff]]] : []),
    ...(p.kind
      ? [
          [p.kind === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
          [0xb000, [0x5c, 0x80, 0x0c, 0x7e]],
          [0x80b110, [0x40]],
          ...(p.raw ? [[0x80c038, [0xdb]]] : [[0xfffd, [0x83]]]),
        ]
      : []),
  ];
  const root = {
    address: 0x808000,
    initial_cpu: { e: !!p.emulation, m: !p.copy, x: true, c: false },
    ...(!p.opaque && !p.emulation
      ? { initial_stack_pointer: p.kind || p.copy ? 3 : p.mixed ? 0x1ff : 1 }
      : {}),
    initial_direct_page: p.mixed ? 0x1fd : 0xabcd,
    initial_data_bank: 0,
    initial_decimal_mode: true,
    initial_interrupt_disable: false,
    hdma_events: [],
    interrupt_events: p.kind ? [{ before_address: mainAt, kind: p.kind }] : [],
  };
  return { pieces, roots: [root], mainAt, operation };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const run = async (invoke, workspace, name, literal, budget = 512) => {
  const rom = snesCartridgeFixture("headered");
  for (const [a, b] of literal.pieces) rom.set(b, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-unowned-pull-${name}.smc`);
  await writeFile(path, rom);
  const e = await invoke("discover-snes-code", {
    path,
    roots: literal.roots,
    max_work_items: budget,
  });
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
const verify = (g, p, literal) => {
  const s = at(g, literal.operation);
  assert.ok(s, p.name);
  const returns = g.edges.filter((e) => e.kind === "return");
  const owner = g.call_frames[0];
  const height = p.same
    ? 0
    : p.raw
      ? 1
      : p.kind
        ? 4
        : p.partial
          ? 1
          : p.copy
            ? 3
            : p.mixed
              ? 511
              : 2;
  assert.equal(s.facts_after.stack_height, height, p.name);
  assert.equal(
    s.facts_after.frame_index,
    p.same || p.raw || p.partial ? null : 0,
  );
  assert.equal(
    s.facts_after.sp_value,
    p.raw
      ? 2
      : p.emulation
        ? p.unknown
          ? 0x102
          : 0x101
        : p.partial || p.copy || p.mixed
          ? 0
          : 0xffff,
  );
  if (p.emulation) {
    assert.equal(s.facts_after.stack_anchor.sp_value, 0x1ff);
    assert.equal(s.facts_after.stack_anchor.stack_index, s.facts.stack_index);
    assert.equal(s.facts_after.stack_anchor.origin_state, s.index);
    assert.ok(
      owner.stack_indices.every(
        (i) => g.stack_bytes[i].physical_address === null,
      ),
    );
  }
  if (p.pop === "PLD") assert.equal(s.facts_after.d_value, 0x84ff);
  if (p.pop === "PLP") {
    assert.equal(s.instruction.context_after.m, false);
    assert.equal(s.instruction.context_after.x, false);
    assert.equal(s.facts_after.interrupt_disable, true);
    assert.equal(s.facts_after.decimal_mode, false);
  }
  if (p.copy) {
    assert.equal(s.facts_after.a_low, 0x6b);
    assert.equal(s.facts_after.a_high, 1);
    assert.equal(s.facts_after.stack_pointer_copies?.a ?? null, null);
    assert.equal(s.facts_after.stack_pointer_copies?.a_high ?? null, null);
    assert.deepEqual(
      s.data_reads.map((b) => b.value),
      [0x6b, 1],
    );
  }
  if (p.raw) {
    const e = returns.find((e) => e.from_state === s.index);
    assert.equal(e.target_address, 0x80c038);
    assert.equal(e.frame_index, null);
    assert.equal(e.stack_reads.length, 3);
    assert.equal(s.facts_after.interrupt_disable, true);
    assert.equal(s.facts_after.decimal_mode, false);
    assert.equal(s.instruction.context_after.c, true);
    assert.equal(s.instruction.context_after.x, false);
    return;
  }
  if (p.unknown) {
    assert.equal(returns.length, 1);
    assert.equal(returns[0].target_address, null);
    assert.equal(returns[0].frame_index, null);
    assert.deepEqual(returns[0].stack_reads, []);
    return;
  }
  const original = returns.find(
    (e) =>
      e.frame_index === (p.same || p.partial ? null : 0) &&
      (p.same
        ? g.states[e.from_state].address === 0x808500
        : p.partial
          ? g.states[e.from_state].address === 0x808205
          : true),
  );
  assert.ok(original, p.name);
  assert.equal(
    original.target_address,
    p.opaque && p.same ? null : literal.mainAt + (p.kind ? 0 : 3),
  );
  assert.equal(
    original.admission,
    p.opaque && p.same ? "unresolved" : "followed",
  );
  if (p.same || p.partial)
    assert.equal(
      returns.some((e) => e.frame_index === 0),
      false,
    );
  if (!p.pop && !p.ram && !p.emulation && !p.partial && !p.copy) {
    const raw = returns.find((e) => e.from_state === s.index);
    assert.equal(raw.frame_index, null);
    assert.deepEqual(raw.stack_reads, []);
    assert.equal(s.facts_after.stack_index, s.facts.stack_index);
  }
  if (p.ram) {
    const ram = at(g, 0x7e0a00);
    assert.equal(ram.instruction.mnemonic, "JML");
    assert.equal(ram.instruction.source_bytes[0].source, "ram");
    assert.equal(ram.instruction.source_bytes[0].value, 0x5c);
  }
  if (p.kind) {
    const rti = at(g, 0x80b110);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, true);
    const raw = returns.find((e) => e.from_state === s.index);
    assert.equal(raw.target_address, 0x7e0c84);
    assert.equal(at(g, 0x7e0c80).instruction.source_bytes[0].source, "ram");
    assert.ok(
      g.edges.some(
        (e) =>
          e.kind === "call-continuation" &&
          e.from_state === at(g, 0x7e0c80).index &&
          e.admission === "unresolved" &&
          e.frame_index === null &&
          e.target_address === raw.target_address,
      ),
    );
  }
  if (p.mixed) {
    const restored = at(g, 0x808381);
    assert.equal(restored.instruction.mnemonic, "TCS");
    assert.equal(restored.facts_after.stack_height, 2);
    assert.equal(restored.facts_after.frame_index, 0);
  }
};

/** Literal bus reads across unowned gaps, preserved old identities and real partial consumption. */
export async function verifyPackageSnesUnownedPull(invoke, workspace) {
  const cuts = [];
  for (const p of profiles) {
    const literal = program(p),
      g = await run(invoke, workspace, p.name, literal);
    verify(g, p, literal);
    if (["rts", "copy-slot", "nmi"].includes(p.name))
      cuts.push({ literal, boundary: at(g, literal.operation).index });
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
