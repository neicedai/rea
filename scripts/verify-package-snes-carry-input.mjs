import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const adc = {
  code: [0x69, 0],
  a: 0x6a,
  values: [0x6a, 0x6b],
  outputs: [false, false],
  preferred: true,
};
const sbc = {
  code: [0xe9, 0],
  a: 0x6b,
  values: [0x6a, 0x6b],
  outputs: [true, true],
  preferred: true,
};
const rol = {
  code: [0x2a],
  a: 0xb5,
  values: [0x6a, 0x6b],
  outputs: [true, true],
  preferred: true,
  rotate: true,
};
const ror = {
  code: [0x6a],
  a: 0xd6,
  values: [0x6b, 0xeb],
  outputs: [false, false],
  preferred: false,
  rotate: true,
};
const profiles = [
  {
    ...adc,
    name: "adc-clear",
    a: 0x6b,
    values: [0x6b, 0x6c],
    preferred: false,
  },
  { ...adc, name: "adc-set" },
  {
    ...sbc,
    name: "sbc-clear",
    a: 0x6c,
    values: [0x6b, 0x6c],
    preferred: false,
  },
  { ...sbc, name: "sbc-set" },
  { ...rol, name: "rol" },
  { ...ror, name: "ror" },
  { ...adc, name: "adc-word", wide: true, code: [0x69, 0, 0] },
  { ...sbc, name: "sbc-word", wide: true, code: [0xe9, 0, 0] },
  { ...rol, name: "rol-word", wide: true, a: 0x8035 },
  {
    ...ror,
    name: "ror-word",
    wide: true,
    values: [0x6b, 0x806b],
    high: true,
    xor: 0x6b,
  },
  {
    ...rol,
    name: "memory-rol",
    code: [0x2e, 0, 7],
    memory: true,
    read: 0x700,
    initial: [0xb5],
    child: 0x7e0700,
  },
  {
    ...rol,
    name: "memory-rol-word",
    wide: true,
    a: 0x8035,
    code: [0x2e, 0, 7],
    memory: true,
    read: 0x700,
    initial: [0x35, 0x80],
    child: 0x7e0700,
  },
  {
    ...ror,
    name: "memory-ror",
    code: [0x6e, 0, 7],
    memory: true,
    read: 0x700,
    initial: [0xd6],
    child: 0x7e0700,
  },
  {
    ...ror,
    name: "memory-ror-word",
    wide: true,
    code: [0x6e, 0, 7],
    values: [0x6b, 0x806b],
    memory: true,
    read: 0x700,
    initial: [0xd6, 0],
    child: 0x7e0700,
    preferred: "both",
  },
  { ...adc, name: "adc-memory", code: [0x6d, 0, 7], read: 0x700, initial: [0] },
  {
    ...sbc,
    name: "sbc-memory",
    code: [0xef, 0, 7, 0x7e],
    read: 0x7e0700,
    initial: [0],
  },
  {
    ...adc,
    name: "adc-port",
    code: [0x6f, 0x80, 0x21, 0],
    a: 0x69,
    read: 0x2180,
    initial: [1],
    port: true,
  },
  {
    ...rol,
    name: "rol-port",
    code: [0x2e, 0x80, 0x21],
    memory: true,
    read: 0x2180,
    initial: [0xb5],
    port: true,
    child: 0x7e0701,
  },
  {
    ...adc,
    name: "pointer",
    a: 0x0a,
    values: [0x0a, 0x0b],
    pointer: true,
    preferred: false,
  },
  {
    ...adc,
    name: "jsr",
    a: 0x0a,
    values: [0x0a, 0x0b],
    jsr: true,
    preferred: false,
  },
  { ...rol, name: "repeat-output", repeat: true, preferred: "both" },
  { ...adc, name: "hidden-high", hidden: true, preferred: "both" },
  {
    ...adc,
    name: "decimal-joint",
    a: 9,
    code: [0x69, 1],
    values: [0x0a, 0x0b],
    decimal: true,
    preferred: false,
    xor: 0x61,
  },
  {
    ...adc,
    name: "known-clear",
    a: 0x6b,
    values: [0x6b, 0x6c],
    known: false,
    preferred: false,
  },
  { ...rol, name: "known-set", known: true },
  {
    ...adc,
    name: "clc",
    a: 0x6b,
    values: [0x6b, 0x6c],
    forced: false,
    preferred: false,
  },
  { ...sbc, name: "sec", forced: true },
  {
    ...adc,
    name: "compare",
    code: [0xc9, 0],
    a: 0x6b,
    control: true,
    preferred: "both",
    values: [0x6b, 0x6b],
    outputs: [true, true],
  },
  ...[false, true].flatMap((entryE) =>
    [false, true].flatMap((preferred) =>
      ["nmi", "irq"].map((hardware) => ({
        ...(preferred ? rol : ror),
        name: `${hardware}-${entryE ? "emulation" : "native"}-${preferred ? "set" : "clear"}`,
        hardware,
        entryE,
        preferred,
        savedWord: !entryE && preferred,
      })),
    ),
  ),
  ...[false, true].map((hdma) => ({
    ...adc,
    name: hdma ? "hdma" : "dma",
    code: [0x69, 0],
    a: 0,
    values: [0, 1],
    device: true,
    hdma,
  })),
  { ...adc, name: "partial", partial: true, a: null },
  { ...adc, name: "missing", read: 0x700, code: [0x6d, 0, 7], missing: true },
  {
    ...adc,
    name: "compared",
    compared: true,
    code: [0x69, 0x6b],
    values: [0x6b, null],
    preferred: false,
  },
];
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const returned = (g, s) =>
  g.edges.find(
    (e) =>
      e.from_state === s.index &&
      e.kind === "return" &&
      e.admission === "followed",
  );

const plan = (p) => {
  const prefix = [
    [0x600, p.device ? 0x6b : 0xdb],
    [0x60a, 0x6b],
    [0x60b, 0xdb],
    [0x800, 0xdb],
    [0x807, 0xdb],
    ...(p.jsr
      ? [
          [0x700, 0x60],
          [0xc0a, 0],
          [0xc0b, 7],
          [0xc0c, 8],
        ]
      : []),
  ].flatMap(([a, v]) => store(0x7e0000 + a, v));
  if (p.initial) prefix.push(...copy(0x7e0700, p.initial));
  if (p.device) prefix.push(...store(0x7e0700, 0xdb));
  if (p.pointer) prefix.push(...store(0x7e0021, 6), ...store(0x7e0022, 0x7e));
  if (p.port || p.device)
    prefix.push(
      ...store(0x2181, p.device ? (p.hdma ? 7 : 5) : 0),
      ...store(0x2182, p.device ? 0x0b : 7),
      ...store(0x2183, 0),
    );
  if (p.device)
    prefix.push(
      ...[
        [0x420c, 0],
        [0x4300, p.hdma ? 2 : 0],
        [0x4301, 0x80],
        [0x4302, 0],
        [0x4303, p.hdma ? 0x93 : 0x92],
        [0x4304, 0x80],
        [0x4305, 4],
        [0x4306, 0],
      ].flatMap(([a, v]) => store(a, v)),
    );
  const prep = p.device
    ? []
    : [
        ...(p.hardware
          ? [0xe2, 0x30, 0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xe2, 0x30]
          : []),
        ...(p.forced !== undefined ? [p.forced ? 0x38 : 0x18] : []),
        ...(p.hidden
          ? [0xc2, 0x20, 0xa9, 0x6a, 0x6b, 0xe2, 0x20]
          : p.compared
            ? [0xaf, 0x40, 0x21, 0, 0x29, 15, 0xc9, 1]
            : p.partial
              ? [0xaf, 0x40, 0x21, 0, 0x29, 0xf0]
              : [
                  ...(p.wide ? [0xc2, 0x20] : []),
                  0xa9,
                  p.memory ? 0xcc : p.a & 255,
                  ...(p.wide ? [p.memory ? 0 : p.a >>> 8] : []),
                ]),
      ];
  const end = p.hardware ? (p.entryE ? [0x5c, 0, 0xb1, 0x80] : [0x40]) : [0xdb];
  const tail = p.device
    ? [0x8d, p.hdma ? 0x0c : 0x0b, 0x42, 0x22, 0, 7, 0x7e, 0x6b]
    : p.pointer
      ? [0x8f, 0x20, 0, 0x7e, 0xdc, 0x20, 0]
      : p.jsr
        ? [0xaa, 0xfc, 0, 0x0c, 0x6b]
        : p.memory
          ? [0x22, (p.child ?? 0x7e0700) & 255, 7, 0x7e, ...end]
          : [
              ...(p.repeat ? [0x6a, 0x49, 0xde] : []),
              ...(p.high || p.hidden ? [0xeb] : []),
              ...(p.wide ? [0xe2, 0x20] : []),
              ...(p.xor !== undefined ? [0x49, p.xor] : []),
              0x8f,
              0,
              6,
              0x7e,
              0x22,
              0,
              6,
              0x7e,
              ...end,
            ];
  const body = [...prep, ...p.code, ...tail],
    ram = p.hardware || p.jsr || p.device;
  if (ram) prefix.push(...copy(0x7e0b00, body));
  if (p.device) prefix.push(0xa9, 0);
  const point = ram
    ? 0x7e0b00 + prep.length
    : p.pointer
      ? 0x808100 + prep.length
      : 0x808000 + prefix.length + prep.length;
  const main = p.hardware
    ? [
        ...prefix,
        0x58,
        0xb8,
        ...(p.savedWord ? [0xc2, 0x30] : []),
        0x22,
        0,
        0x81,
        0x80,
        0xdb,
      ]
    : p.jsr || p.device
      ? [...prefix, 0x22, 0, 0x0b, 0x7e, 0xdb]
      : p.pointer
        ? [...prefix, 0x22, 0, 0x81, 0x80, 0xdb]
        : [...prefix, ...body];
  const vector =
    p.hardware === "nmi"
      ? p.entryE
        ? 0xfffa
        : 0xffea
      : p.entryE
        ? 0xfffe
        : 0xffee;
  const pieces = [
    [0x808000, main],
    ...(p.pointer ? [[0x808100, body]] : []),
    ...(p.device
      ? [
          [
            p.hdma ? 0x809300 : 0x809200,
            p.hdma ? [1, 6, 0x7e, 0] : [0xdb, 0, 6, 0x7e],
          ],
        ]
      : []),
    ...(p.hardware
      ? [
          [0x808100, [0x6b]],
          [0xb000, [0x5c, 0, 0x0b, 0x7e]],
          [vector, [0, 0xb0]],
          ...(p.entryE ? [[0x80b100, [0x40]]] : []),
        ]
      : []),
  ];
  return {
    point,
    pieces,
    child: p.child ?? (p.pointer ? 0x7e060a : p.jsr ? 0x7e0700 : 0x7e0600),
    roots: [
      {
        address: 0x808000,
        initial_cpu: {
          e: p.hardware ? p.entryE : false,
          m: true,
          x: true,
          c: p.hardware ? !p.preferred : (p.known ?? null),
        },
        initial_decimal_mode: p.hardware
          ? true
          : p.rotate || p.control || p.decimal
            ? null
            : false,
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        interrupt_events: p.hardware
          ? [{ before_address: 0x808100, kind: p.hardware }]
          : [],
        hdma_events: p.hdma
          ? ["frame-start", "scanline"].map((kind) => ({
              before_address: 0x7e0b05,
              kind,
            }))
          : [],
      },
    ],
  };
};

/** Literal incoming/outgoing carry, byte/word writes and return evidence; no production ALU/planner imports. */
export async function verifyPackageSnesCarryInput(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0,
    cutoff;
  const run = async (name, p, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of p.pieces)
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-carry-input-${name}.smc`);
    await writeFile(path, original);
    const e = await invoke("discover-snes-code", {
      path,
      roots: p.roots,
      max_work_items: budget,
    });
    workflows++;
    if (budget === 512) programs++;
    else cutoff_workflows++;
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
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
      split = p.known === undefined && p.forced === undefined && !p.control;
    const checks = g.states.filter(
      (s) =>
        s.status === "mode-condition" &&
        s.address === program.point &&
        s.cause === "carry-input",
    );
    assert.equal(checks.length, split ? (p.decimal ? 2 : 1) : 0, p.name);
    for (const check of checks) {
      assert.equal(check.flag, "c");
      assert.equal(check.context.c, null);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        p.code,
      );
      assert.deepEqual(check.facts_after, check.facts);
      for (const key of ["data_reads", "ram_writes", "io_writes", "effects"])
        assert.deepEqual(check[key], []);
      assert.equal(check.data_pointer, null);
      assert.deepEqual(
        g.edges
          .filter((e) => e.from_state === check.index)
          .map((e) => [e.kind, e.admission]),
        [
          ["carry-clear", "followed"],
          ["carry-set", "followed"],
        ],
      );
    }
    const ops = at(g, program.point);
    assert.equal(ops.length, split ? (p.decimal ? 4 : 2) : 1, p.name);
    for (const s of ops) {
      const c = s.context.c,
        position = Number(c);
      if (split) assert.notEqual(c, null);
      const expected =
        p.decimal && s.facts.decimal_mode
          ? c
            ? 0x11
            : 0x10
          : p.values[position];
      if (p.memory) {
        assert.equal(s.facts_after.a_low, 0xcc);
        const destination = p.port ? 0x701 : 0x700;
        assert.deepEqual(
          s.ram_writes.map((i) => [
            g.ram_writes[i].ram_offset,
            g.ram_writes[i].value,
          ]),
          p.wide
            ? [
                [destination + 1, expected >>> 8],
                [destination, expected & 255],
              ]
            : [[destination, expected]],
        );
      } else if (!p.partial && !p.missing && !(p.compared && c)) {
        assert.equal(s.facts_after.a_low, expected & 255, p.name);
        if (p.wide || p.hidden)
          assert.equal(s.facts_after.a_high, p.hidden ? 0x6b : expected >>> 8);
      } else {
        assert.equal(s.facts_after.a_low, null);
        if (p.partial) {
          assert.equal(s.facts_after.register_byte_facts.a_low.known_mask, 15);
          assert.equal(
            s.facts_after.register_byte_facts.a_low.value,
            Number(c),
          );
        }
      }
      assert.equal(
        s.instruction.context_after.c,
        p.missing ? null : p.outputs[position],
      );
      if (p.compared && !c) assert.equal(s.facts.a_low, 0);
      if (p.rotate && !p.hardware)
        assert.equal(s.facts_after.decimal_mode, null);
      if (p.read !== undefined) {
        assert.deepEqual(
          s.data_reads.map((b) => [b.cpu_address, b.value]),
          p.wide
            ? [
                [p.read, p.initial[0]],
                [p.read + 1, p.initial[1]],
              ]
            : [[p.read, p.missing ? null : p.initial[0]]],
        );
        if (p.port) {
          assert.equal(s.data_reads[0].source, "wram-port");
          assert.deepEqual(
            [
              s.facts_after.wram_address_low,
              s.facts_after.wram_address_mid,
              s.facts_after.wram_address_high,
            ],
            [p.memory ? 2 : 1, 7, 0],
          );
        }
      } else assert.deepEqual(s.data_reads, []);
    }
    if (p.repeat) {
      assert.equal(
        g.states.filter((s) => s.status === "mode-condition" && s.flag === "c")
          .length,
        1,
      );
      for (const s of at(g, program.point + 1)) {
        assert.equal(s.context.c, true);
        assert.equal(s.facts_after.a_low, 0xb5);
      }
    }
    const children = at(g, program.child).filter(
      (s) =>
        s.instruction.mnemonic === (p.jsr ? "RTS" : "RTL") && returned(g, s),
    );
    assert.equal(
      children.length,
      p.partial || p.missing ? 0 : p.preferred === "both" && split ? 2 : 1,
      p.name,
    );
    for (const child of children) {
      const byte = child.instruction.source_bytes[0];
      assert.equal(byte.source, "ram");
      assert.equal(g.ram_writes[byte.write_index].value, p.jsr ? 0x60 : 0x6b);
    }
    if (p.pointer || p.jsr) {
      const pointers = g.indirect_pointers.filter(
        (q) => q.target_address !== null,
      );
      assert.deepEqual(
        pointers.map((q) => q.target_address).sort((a, b) => a - b),
        p.pointer ? [0x7e060a, 0x7e060b] : [0x7e0700, 0x7e0807],
      );
      for (const q of pointers)
        assert.deepEqual(
          q.source_bytes.map((b) => b.value),
          p.pointer
            ? q.target_address === 0x7e060a
              ? [0x0a, 6, 0x7e]
              : [0x0b, 6, 0x7e]
            : q.target_address === 0x7e0700
              ? [0, 7]
              : [7, 8],
        );
    }
    if (p.hardware) {
      const rti = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "RTI" &&
          returned(g, s),
      );
      assert.ok(rti, p.name);
      assert.equal(rti.context.c, p.preferred);
      assert.equal(rti.instruction.context_after.c, !p.preferred);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.equal(
        g.call_frames[children[0].facts.frame_index].parent_frame,
        rti.facts.frame_index,
      );
      assert.equal(
        g.call_frames[rti.facts.frame_index].stack_indices.length,
        p.entryE ? 3 : 4,
      );
      const resumed = at(g, 0x808100)[0];
      assert.deepEqual(resumed.context, {
        e: p.entryE,
        m: !p.savedWord,
        x: !p.savedWord,
        c: !p.preferred,
      });
      assert.equal(returned(g, resumed).frame_index, 0);
      assert.equal(
        g.edges.filter((e) => e.kind === "return" && e.admission === "followed")
          .length,
        3,
      );
    }
    if (p.jsr || p.device)
      assert.equal(
        g.edges.filter((e) => e.kind === "return" && e.admission === "followed")
          .length,
        2,
      );
    if (p.device) {
      const enabling = g.states.filter(
        (s) => s.status === "decoded" && s.address === 0x7e0b02,
      );
      assert.deepEqual(
        enabling.map((s) => s.facts.a_low),
        [0, 1],
      );
      const transfers = g.states.filter(
        (s) =>
          s.status === (p.hdma ? "hdma-step" : "dma-transfer") &&
          s.ram_writes.length > 0,
      );
      assert.ok(transfers.length > 0);
      assert.ok(transfers.every((s) => s.context.c === false));
      const changed = g.ram_writes.filter(
        (w) =>
          w.cpu_address >= 0x7e0b05 &&
          w.cpu_address <= 0x7e0b08 &&
          g.states[w.state_index].status ===
            (p.hdma ? "hdma-step" : "dma-transfer"),
      );
      assert.deepEqual(
        changed.map((w) => w.value),
        p.hdma ? [6, 0x7e] : [0xdb, 0, 6, 0x7e],
      );
    }
    if (p.name === "adc-clear")
      cutoff = {
        program,
        check: checks[0],
        clear: ops.find((s) => s.context.c === false),
      };
  }
  for (const boundary of [cutoff.check.index, cutoff.clear.index])
    for (const after of [false, true]) {
      const budget = boundary + Number(after),
        g = await run("cutoff", cutoff.program, budget);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(
        g.ram_writes.some(
          (w) => w.cpu_address === 0x7e0600 && w.value === 0x6b,
        ),
        false,
      );
    }
  return {
    ok: true,
    workflows,
    programs,
    cutoff_workflows,
    original_unchanged: true,
  };
}
