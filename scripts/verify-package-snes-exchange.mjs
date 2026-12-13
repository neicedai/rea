import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "native" },
  { name: "word", wide: true },
  { name: "index-x", register: "x" },
  { name: "index-y", register: "y" },
  { name: "rom", rom: true },
  { name: "known-clear", c: false },
  { name: "known-set", c: true },
  { name: "clc", forced: false },
  { name: "sec", forced: true },
  { name: "emulation", e: true },
  { name: "emulation-clear", e: true, c: false },
  { name: "emulation-set", e: true, c: true },
  { name: "unknown-e-clear", e: null, c: false },
  { name: "unknown-e-set", e: null, c: true },
  { name: "unknown-both", e: null },
  { name: "hidden-a", hidden: true, page: true },
  { name: "sp-copy", spCopy: true, page: true },
  ...["nmi", "irq"].flatMap((hardware) => [
    { name: `${hardware}-native`, hardware },
    { name: `${hardware}-word`, hardware, savedWord: true },
    { name: `${hardware}-emulation`, hardware, e: true },
  ]),
];
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const returns = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.admission === "followed");
const plan = (p) => {
  const e = p.e === undefined ? false : p.e;
  const prefix = [
    [0x600, p.register ? 0xdb : 0x6b],
    [0x700, 0x60],
    [0xc00, 0],
    [0xc01, 6],
    [0xd00, 0],
    [0xd01, 7],
  ].flatMap(([a, v]) => store(0x7e0000 + a, v));
  const prep = [
    ...(p.hardware
      ? [0xe2, 0x30, 0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xe2, 0x30]
      : []),
    ...(p.forced !== undefined ? [p.forced ? 0x38 : 0x18] : []),
    ...(p.wide ? [0xc2, 0x30] : []),
    ...(p.register ? [0xc2, 0x10, p.register === "x" ? 0xa2 : 0xa0, 0, 1] : []),
    ...(p.hidden ? [0xc2, 0x20, 0xa9, 0x80, 0x6b] : []),
    ...(p.spCopy ? [0x3b] : []),
  ];
  const end = p.hardware
    ? [0x38, ...(e ? [0x5c, 0, 0xb1, 0x80] : [0x40])]
    : [0x6b];
  const gateSpan = 4 + end.length;
  const tail = p.hardware
    ? [e ? 0x90 : 0xb0, gateSpan, 0x22, 0, 6, 0x7e, ...end, 0xdb]
    : p.register
      ? [
          0xc2,
          0x10,
          ...(p.register === "y" ? [0xbb] : []),
          0xfc,
          0,
          0x0c,
          ...end,
        ]
      : p.hidden
        ? [0xe2, 0x20, 0xeb, 0x8f, 0, 6, 0x7e, 0x22, 0, 6, 0x7e, ...end]
        : [
            ...(p.wide ? [0xe2, 0x30] : []),
            ...(p.spCopy ? [0x1b] : []),
            ...end,
          ];
  const body = [...prep, 0xfb, 0xfb, ...tail],
    bodyAddress = p.rom ? 0x808200 : 0x7e0b00;
  if (!p.rom) prefix.push(...copy(bodyAddress, body));
  const continuation =
    0x808000 + prefix.length + (p.hardware ? 2 + (p.savedWord ? 2 : 0) : 0) + 4;
  const target = p.hardware ? 0x808100 : bodyAddress;
  const pieces = [
    [
      0x808000,
      [
        ...prefix,
        ...(p.hardware
          ? [0x58, 0xb8, ...(p.savedWord ? [0xc2, 0x30] : [])]
          : []),
        0x22,
        target & 255,
        (target >>> 8) & 255,
        target >>> 16,
        0xdb,
      ],
    ],
    ...(p.rom ? [[bodyAddress, body]] : []),
    ...(p.hardware
      ? [
          [0x808100, [0x6b]],
          [0xb000, [0x5c, 0, 0x0b, 0x7e]],
          [
            p.hardware === "nmi" ? (e ? 0xfffa : 0xffea) : e ? 0xfffe : 0xffee,
            [0, 0xb0],
          ],
          ...(e ? [[0x80b100, [0x40]]] : []),
        ]
      : []),
  ];
  return {
    first: bodyAddress + prep.length,
    continuation,
    pieces,
    roots: [
      {
        address: 0x808000,
        initial_cpu: {
          e,
          m: true,
          x: true,
          c: p.hardware ? false : (p.c ?? null),
        },
        initial_stack_pointer: e !== false || p.page ? 0x1f0 : 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_decimal_mode: p.hardware ? true : false,
        initial_interrupt_disable: false,
        interrupt_events: p.hardware
          ? [{ before_address: 0x808100, kind: p.hardware }]
          : [],
        hdma_events: [],
      },
    ],
  };
};

/** Literal XCE inputs, SP projections and return ownership; no production decoder or stack planner. */
export async function verifyPackageSnesExchange(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0,
    cutoff;
  const run = async (name, p, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of p.pieces)
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-exchange-${name}.smc`);
    await writeFile(path, original);
    const e = await invoke("discover-snes-code", {
      path,
      roots: p.roots,
      max_work_items: budget,
    });
    workflows++;
    if (budget === 512) programs++;
    else cutoff_workflows++;
    const hash = createHash("sha256").update(original).digest("hex");
    assert.equal(e.subject.digest.sha256, hash);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, hash);
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, p.roots);
    assert.equal(e.parameters.max_work_items, budget);
    assert.deepEqual(await readFile(path), original);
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
          assert.equal(original[b.file_offset], b.value);
    return g;
  };
  for (const p of profiles) {
    const program = plan(p),
      g = await run(p.name, program),
      first = at(g, program.first),
      second = at(g, program.first + 1);
    const eUnknown = p.e === null,
      cUnknown = p.c === undefined && p.forced === undefined;
    const count = (eUnknown ? 2 : 1) * (cUnknown ? 2 : 1);
    assert.equal(first.length, count, p.name);
    assert.equal(second.length, count, p.name);
    const checks = g.states.filter(
      (s) => s.status === "mode-condition" && s.cause === "xce",
    );
    assert.equal(
      checks.length,
      Number(eUnknown) + (cUnknown ? (eUnknown ? 2 : 1) : 0),
      p.name,
    );
    assert.ok(checks.every((s) => s.address === program.first));
    for (const s of checks) {
      assert.equal(s.flag, s.context.e === null ? "e" : "c");
      assert.deepEqual(
        s.source_bytes.map((b) => b.value),
        [0xfb],
      );
      assert.deepEqual(s.facts_after, s.facts);
      for (const key of ["effects", "data_reads", "ram_writes", "io_writes"])
        assert.deepEqual(s[key], []);
      const kinds =
        s.flag === "e"
          ? ["mode-native", "mode-emulation"]
          : ["carry-clear", "carry-set"];
      assert.deepEqual(
        g.edges
          .filter((e) => e.from_state === s.index)
          .map((e) => [e.kind, e.admission]),
        kinds.map((kind) => [kind, "followed"]),
      );
    }
    for (const s of [...first, ...second]) {
      const before = s.context,
        after = s.instruction.context_after;
      assert.notEqual(before.e, null);
      assert.notEqual(before.c, null);
      assert.deepEqual(after, {
        e: before.c,
        c: before.e,
        m: before.c ? true : before.m,
        x: before.c ? true : before.x,
      });
      assert.equal(
        s.facts_after.sp_value,
        before.c ? 0x100 | (s.facts.sp_value & 255) : s.facts.sp_value,
      );
      for (const key of [
        "a_low",
        "a_high",
        "condition_flags",
        "decimal_mode",
        "interrupt_disable",
        "ram_version",
      ])
        assert.deepEqual(s.facts_after[key], s.facts[key]);
      assert.deepEqual(s.data_reads, []);
      assert.deepEqual(s.ram_writes, []);
      assert.deepEqual(
        s.instruction.source_bytes.map((b) => b.value),
        [0xfb],
      );
      const b = s.instruction.source_bytes[0];
      if (p.rom) assert.notEqual(b.file_offset, undefined);
      else {
        assert.equal(b.source, "ram");
        assert.equal(g.ram_writes[b.write_index].value, 0xfb);
      }
    }
    for (const s of first) {
      assert.equal(s.facts_after.frame_index, s.facts.frame_index);
      assert.equal(s.facts_after.stack_height, s.facts.stack_height);
      if (p.register)
        assert.equal(
          s.facts_after[`${p.register}_value`],
          s.context.c ? 0 : 0x100,
        );
    }
    const outer = returns(g).filter((edge) => edge.frame_index === 0);
    const expected = p.hardware
      ? 1
      : (p.e !== false && p.e !== undefined) || p.page
        ? count
        : p.c === true || p.forced === true
          ? 0
          : 1;
    assert.equal(outer.length, expected, p.name);
    assert.ok(
      outer.every((edge) => edge.target_address === program.continuation),
    );
    if (p.register) {
      const pointers = g.indirect_pointers.filter(
        (q) => q.target_address !== null,
      );
      assert.deepEqual(
        pointers.map((q) => q.target_address).sort((a, b) => a - b),
        [0x7e0600, 0x7e0700],
      );
      const child = at(g, 0x7e0700).find((s) =>
        returns(g).some((e) => e.from_state === s.index),
      );
      assert.ok(child);
      assert.equal(child.instruction.mnemonic, "RTS");
      assert.equal(returns(g).length, 2);
    }
    if (p.hidden) {
      assert.equal(returns(g).length, 4);
      for (const s of at(g, 0x7e0600))
        assert.equal(s.instruction.mnemonic, "RTL");
    }
    if (p.hardware) {
      assert.equal(returns(g).length, 3);
      const edge = returns(g).find((e) => e.frame_index === 1),
        rti = edge && g.states[edge.from_state];
      assert.ok(rti);
      assert.equal(rti.instruction.mnemonic, "RTI");
      assert.equal(rti.context.c, true);
      assert.equal(rti.instruction.context_after.c, false);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.equal(g.call_frames[1].stack_indices.length, p.e ? 3 : 4);
      const resumed = at(g, 0x808100)[0];
      assert.deepEqual(resumed.context, {
        e: !!p.e,
        m: !p.savedWord,
        x: !p.savedWord,
        c: false,
      });
      assert.equal(resumed.facts.frame_index, 0);
    }
    if (p.name === "native")
      cutoff = {
        program,
        check: checks[0],
        clear: first.find((s) => s.context.c === false),
      };
  }
  for (const boundary of [cutoff.check.index, cutoff.clear.index])
    for (const after of [false, true]) {
      const budget = boundary + Number(after),
        g = await run("cutoff", cutoff.program, budget);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(returns(g).length, 0);
    }
  return {
    ok: true,
    workflows,
    programs,
    cutoff_workflows,
    original_unchanged: true,
  };
}
