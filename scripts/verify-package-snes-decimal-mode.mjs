import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const adc = {
  code: [0x69, 1],
  a: 9,
  results: [0x0a, 0x10],
  masks: [0x61, 0x7b],
  carries: [false, false],
};
const sbc = {
  code: [0xe9, 1],
  a: 0x10,
  results: [15, 9],
  masks: [0x64, 0x62],
  carries: [true, true],
  subtract: true,
};
const profiles = [
  ...[false, true].flatMap((preferred) => [
    { ...adc, name: `adc-${preferred ? "decimal" : "binary"}`, preferred },
    { ...sbc, name: `sbc-${preferred ? "decimal" : "binary"}`, preferred },
    {
      ...adc,
      name: `adc-word-${preferred ? "decimal" : "binary"}`,
      preferred,
      wide: true,
      high: true,
      a: 0x99,
      code: [0x69, 1, 0],
      results: [0x9a, 0x100],
      masks: [0x6b, 0x6a],
    },
    {
      ...sbc,
      name: `sbc-word-${preferred ? "decimal" : "binary"}`,
      preferred,
      wide: true,
      a: 0x100,
      code: [0xe9, 1, 0],
      results: [0xff, 0x99],
      masks: [0x94, 0xf2],
    },
  ]),
  {
    ...adc,
    name: "invalid-digit",
    a: 15,
    results: [0x10, 0x16],
    masks: [0x7b, 0x7d],
  },
  {
    ...adc,
    name: "decimal-carry",
    a: 0x99,
    results: [0x9a, 0],
    masks: [0xf1, 0x6b],
    carries: [false, true],
    preferred: true,
  },
  { ...adc, name: "repeat", repeat: true, masks: [0x60, 0x7a] },
  {
    ...adc,
    name: "hidden-high",
    hidden: true,
    preferred: "both",
    masks: [0, 0],
  },
  {
    ...adc,
    name: "memory-direct",
    code: [0x65, 0x20],
    read: 0x20,
    values: [[0x20, 1]],
  },
  {
    ...adc,
    name: "memory-absolute",
    code: [0x6d, 0, 7],
    read: 0x700,
    values: [[0x700, 1]],
  },
  {
    ...adc,
    name: "memory-long",
    code: [0x6f, 0, 7, 0x7e],
    read: 0x7e0700,
    values: [[0x700, 1]],
  },
  {
    ...adc,
    name: "memory-x",
    code: [0x7d, 0xff, 6],
    read: 0x700,
    indexed: true,
    values: [[0x700, 1]],
  },
  {
    ...adc,
    name: "memory-pointer",
    code: [0x72, 0x20],
    read: 0x700,
    dataPointer: true,
    values: [
      [0x20, 0],
      [0x21, 7],
      [0x700, 1],
    ],
  },
  {
    ...sbc,
    name: "sbc-memory",
    code: [0xef, 0, 7, 0x7e],
    read: 0x7e0700,
    values: [[0x700, 1]],
  },
  {
    ...adc,
    name: "port",
    code: [0x6f, 0x80, 0x21, 0],
    read: 0x2180,
    port: true,
    values: [[0x700, 1]],
  },
  { ...adc, name: "pointer", pointer: true },
  { ...adc, name: "jsr", jsr: true },
  { ...adc, name: "partial", partial: true, masks: [0, 0] },
  {
    ...adc,
    name: "missing-data",
    code: [0x6d, 0, 7],
    read: 0x700,
    missing: true,
  },
  ...[false, true].flatMap((known) => [
    { ...adc, name: `known-${known}`, known, preferred: known },
    {
      ...adc,
      name: known ? "sed" : "cld",
      forced: known,
      flagOpcode: true,
      preferred: known,
    },
    {
      ...adc,
      name: known ? "sep-d" : "rep-d",
      forced: known,
      statusOperand: true,
      preferred: known,
    },
  ]),
  {
    ...adc,
    name: "compare",
    code: [0xc9, 1],
    nonArithmetic: true,
    masks: [0x62, 0x62],
    preferred: "both",
  },
  ...[false, true].flatMap((entryE) =>
    [false, true].flatMap((preferred) =>
      ["nmi", "irq"].map((hardware) => ({
        ...adc,
        name: `${hardware}-${entryE ? "emulation" : "native"}-${preferred ? "decimal" : "binary"}`,
        hardware,
        entryE,
        preferred,
        savedWord: !entryE && preferred,
      })),
    ),
  ),
];
const returned = (g, s) =>
  g.edges.find(
    (e) =>
      e.from_state === s.index &&
      e.kind === "return" &&
      e.admission === "followed",
  );
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);

const plan = (p) => {
  const prefix = [
    [0x600, 0xdb],
    [0x60a, 0x6b],
    [0x610, 0xdb],
    [0x800, 0xdb],
    ...(p.values ?? []),
    ...(p.jsr
      ? [
          [0x700, 0x60],
          [0xc0a, 0],
          [0xc0b, 7],
          [0xc10, 0],
          [0xc11, 8],
        ]
      : []),
  ].flatMap(([a, v]) => store(0x7e0000 + a, v));
  if (p.pointer) prefix.push(...store(0x7e0021, 6), ...store(0x7e0022, 0x7e));
  if (p.port)
    prefix.push(...store(0x2181, 0), ...store(0x2182, 7), ...store(0x2183, 0));
  const prep = [
    ...(p.hardware
      ? [0xe2, 0x30, 0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xe2, 0x30]
      : []),
    ...(p.flagOpcode
      ? [p.forced ? 0xf8 : 0xd8]
      : p.statusOperand
        ? [p.forced ? 0xe2 : 0xc2, 8]
        : []),
    ...(p.indexed ? [0xa2, 1] : []),
    ...(p.hidden
      ? [0xc2, 0x20, 0xa9, 9, 0x6b, 0xe2, 0x20]
      : p.partial
        ? [0xaf, 0x40, 0x21, 0, 0x29, 15]
        : [
            ...(p.wide ? [0xc2, 0x20] : []),
            0xa9,
            p.a & 255,
            ...(p.wide ? [p.a >>> 8] : []),
          ]),
    p.subtract ? 0x38 : 0x18,
  ];
  const end = p.hardware ? (p.entryE ? [0x5c, 0, 0xb1, 0x80] : [0x40]) : [0xdb];
  const mask = p.masks[p.preferred === true ? 1 : 0];
  const tail = p.pointer
    ? [0x8f, 0x20, 0, 0x7e, 0xdc, 0x20, 0]
    : p.jsr
      ? [0xaa, 0xfc, 0, 0x0c, 0x6b]
      : [
          ...(p.repeat ? p.code : []),
          ...(p.high || p.hidden ? [0xeb] : []),
          ...(p.wide ? [0xe2, 0x20] : []),
          0x49,
          mask,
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
    ram = p.hardware || p.jsr;
  if (ram) prefix.push(...copy(0x7e0b00, body));
  const point = ram
    ? 0x7e0b00 + prep.length
    : p.pointer
      ? 0x808100 + prep.length
      : 0x808000 + prefix.length + prep.length;
  const main = p.hardware
    ? [
        ...prefix,
        0x58,
        0x18,
        0xb8,
        ...(p.savedWord ? [0xc2, 0x30] : []),
        0x22,
        0,
        0x81,
        0x80,
        0xdb,
      ]
    : p.jsr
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
    child: p.pointer ? 0x7e060a : p.jsr ? 0x7e0700 : 0x7e0600,
    roots: [
      {
        address: 0x808000,
        initial_cpu: {
          e: p.hardware ? p.entryE : false,
          m: true,
          x: true,
          c: false,
        },
        initial_decimal_mode: p.hardware ? !p.preferred : (p.known ?? null),
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        interrupt_events: p.hardware
          ? [{ before_address: 0x808100, kind: p.hardware }]
          : [],
        hdma_events: [],
      },
    ],
  };
};

/** Literal binary/decimal results and RAM/control effects; imports no production arithmetic or decoder. */
export async function verifyPackageSnesDecimalMode(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0,
    cutoff;
  const run = async (name, p, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of p.pieces)
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-decimal-mode-${name}.smc`);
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
      split =
        p.known === undefined && p.forced === undefined && !p.nonArithmetic;
    const check = g.states.find(
      (s) => s.status === "mode-condition" && s.address === program.point,
    );
    if (split) {
      assert.ok(check, p.name);
      assert.equal(check.cause, "decimal-mode");
      assert.equal(check.flag, "d");
      assert.equal(check.facts.decimal_mode, null);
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
          ["mode-binary", "followed"],
          ["mode-decimal", "followed"],
        ],
      );
    } else assert.equal(check, undefined, p.name);
    const ops = at(g, program.point);
    assert.equal(ops.length, split ? 2 : 1, p.name);
    for (const s of ops) {
      const d = s.facts.decimal_mode;
      if (split) assert.notEqual(d, null);
      if (!p.partial && !p.missing && !p.nonArithmetic) {
        const expected = p.results[Number(d)];
        assert.equal(s.facts_after.a_low, expected & 255, p.name);
        if (p.wide || p.hidden)
          assert.equal(s.facts_after.a_high, p.hidden ? 0x6b : expected >>> 8);
        assert.equal(s.instruction.context_after.c, p.carries[Number(d)]);
        assert.deepEqual(s.facts_after.condition_flags, {
          negative: (expected & (p.wide ? 32768 : 128)) !== 0,
          zero: expected === 0,
          overflow: false,
        });
      } else if (p.nonArithmetic) {
        assert.equal(d, null);
        assert.equal(s.facts_after.a_low, 9);
      } else assert.equal(s.facts_after.a_low, null);
      if (p.read !== undefined) {
        assert.deepEqual(
          s.data_reads.map((b) => [b.cpu_address, b.value]),
          [[p.read, p.missing ? null : 1]],
        );
        if (p.port) {
          assert.equal(s.data_reads[0].source, "wram-port");
          assert.deepEqual(
            [
              s.facts_after.wram_address_low,
              s.facts_after.wram_address_mid,
              s.facts_after.wram_address_high,
            ],
            [1, 7, 0],
          );
        }
        if (p.dataPointer)
          assert.deepEqual(
            s.data_pointer.source_bytes.map((b) => [b.cpu_address, b.value]),
            [
              [0x20, 0],
              [0x21, 7],
            ],
          );
      } else assert.deepEqual(s.data_reads, []);
    }
    if (p.repeat) {
      assert.equal(
        g.states.filter((s) => s.status === "mode-condition" && s.flag === "d")
          .length,
        1,
      );
      for (const s of at(g, program.point + 2))
        assert.equal(s.facts_after.a_low, s.facts.decimal_mode ? 0x11 : 0x0b);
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
    for (const s of children)
      if (p.preferred !== "both")
        assert.equal(s.facts.decimal_mode, p.preferred ?? false);
    if (p.pointer || p.jsr) {
      const pointers = g.indirect_pointers.filter(
        (q) => q.target_address !== null,
      );
      assert.deepEqual(
        pointers.map((q) => q.target_address).sort((a, b) => a - b),
        p.pointer ? [0x7e060a, 0x7e0610] : [0x7e0700, 0x7e0800],
      );
      for (const q of pointers) {
        const d = g.states[q.state_index].facts.decimal_mode;
        assert.deepEqual(
          q.source_bytes.map((b) => b.value),
          p.pointer ? [d ? 0x10 : 0x0a, 6, 0x7e] : [0, d ? 8 : 7],
        );
      }
      if (p.jsr)
        assert.equal(
          g.edges.filter(
            (e) => e.kind === "return" && e.admission === "followed",
          ).length,
          2,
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
      assert.equal(rti.facts.decimal_mode, p.preferred, p.name);
      assert.equal(rti.facts_after.decimal_mode, !p.preferred, p.name);
      assert.equal(
        g.call_frames[children[0].facts.frame_index].parent_frame,
        rti.facts.frame_index,
      );
      assert.equal(
        g.call_frames[rti.facts.frame_index].stack_indices.length,
        p.entryE ? 3 : 4,
      );
      const resumed = at(g, 0x808100)[0];
      assert.equal(resumed.facts.decimal_mode, !p.preferred);
      assert.deepEqual(resumed.context, {
        e: p.entryE,
        m: !p.savedWord,
        x: !p.savedWord,
        c: false,
      });
      assert.equal(returned(g, resumed).frame_index, 0);
      assert.equal(
        g.edges.filter((e) => e.kind === "return" && e.admission === "followed")
          .length,
        3,
      );
    }
    if (p.name === "adc-binary")
      cutoff = {
        program,
        check,
        binary: ops.find((s) => s.facts.decimal_mode === false),
      };
  }
  for (const boundary of [cutoff.check.index, cutoff.binary.index])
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
