import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "jsr-wrap", kind: "call", short: true },
  { name: "jsl-wrap", kind: "call" },
  { name: "jsr-common", kind: "call", short: true, common: true },
  { name: "jsl-common", kind: "call", common: true },
  { name: "jsr-opaque", kind: "call", short: true, opaque: true },
  ...["a", "x", "y", "b", "k"].map((r) => ({
    name: `push-${r}`,
    kind: "push",
    register: r,
  })),
  { name: "push-opaque", kind: "push", register: "a", opaque: true },
  ...["phd", "pea", "per", "pei"].map((op) => ({
    name: `push-${op}`,
    kind: "word",
    op,
  })),
  ...["a", "x", "y", "b", "d"].map((r) => ({
    name: `pull-${r}`,
    kind: "pull",
    register: r,
  })),
  { name: "return-rts", kind: "return", short: true },
  { name: "return-rtl", kind: "return" },
  { name: "return-common-rts", kind: "return", short: true, common: true },
  { name: "return-common-rtl", kind: "return", common: true },
  { name: "call-indexed", kind: "call", indexed: true },
  { name: "late-indexed", kind: "late", indexed: true },
  { name: "late-jsl", kind: "late" },
  { name: "nmi-push", kind: "hardware", hardware: "nmi" },
  { name: "irq-push", kind: "hardware", hardware: "irq" },
  { name: "unknown-width", kind: "width" },
  { name: "jsr-native", kind: "call", short: true, e: false },
  { name: "jsr-emulation", kind: "call", short: true, e: true },
  { name: "opaque-native", kind: "call", short: true, e: false, opaque: true },
  {
    name: "opaque-emulation",
    kind: "call",
    short: true,
    e: true,
    opaque: true,
  },
];
const decoded = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const returns = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.admission === "followed");
const operationStates = (g, address) =>
  g.states.filter(
    (s) =>
      s.address === address &&
      (s.status === "decoded" ||
        (s.status === "stack-step" && s.stack_action === "control")),
  );
const callReturns = (g, program) =>
  returns(g).filter(
    (e) =>
      e.frame_index !== null &&
      g.states[g.call_frames[e.frame_index].call_state].address ===
        program.callAt,
  );
const roots = (p, sp = 0x100) => [
  {
    address: 0x808000,
    initial_cpu: {
      e: p.e ?? null,
      m: p.kind === "width" ? null : true,
      x: true,
      c: false,
    },
    ...(!p.opaque ? { initial_stack_pointer: sp } : {}),
    initial_direct_page: p.op === "phd" ? 0x6b : 0x1f0,
    initial_data_bank: p.register === "b" && p.kind === "push" ? 0x6b : 0,
    initial_decimal_mode: p.kind === "hardware",
    initial_interrupt_disable: false,
    hdma_events: [],
    interrupt_events: [],
  },
];
const callProgram = (p) => {
  const short = p.short || p.indexed;
  const prefix = copy(0x7e0700, [short ? 0x60 : 0x6b]);
  const tail = p.indexed ? [0xa2, 0] : [];
  const seedSize = !p.short && !p.common ? (p.indexed ? 6 : 18) : 0;
  const callAt = 0x808000 + prefix.length + tail.length + seedSize;
  if (seedSize && !p.indexed)
    prefix.push(
      ...store(0x7e01fe, (callAt + 3) & 255),
      ...store(0x7e01ff, ((callAt + 3) >>> 8) & 255),
      ...store(0x7e0200, 0x80),
    );
  if (p.indexed) {
    prefix.push(...store(0x7e01ff, (callAt + 2) & 255));
  }
  const bytes = p.indexed
    ? [0xfc, 0, 0xc0]
    : p.short
      ? [0x20, 0, 7]
      : [0x22, 0, 7, 0x7e];
  return {
    roots: roots(p, p.common ? 0x1f0 : 0x100),
    operation: callAt,
    callAt,
    bytes,
    pieces: [
      [0x808000, [...prefix, ...tail, ...bytes, 0xdb]],
      ...(p.indexed ? [[0x80c000, [0, 7]]] : []),
    ],
    owned: p.opaque
      ? p.e === false
        ? 0
        : 1
      : p.common || p.e !== undefined
        ? 1
        : p.short
          ? 2
          : 1,
    total: p.opaque
      ? p.e === false
        ? 0
        : 1
      : p.common || p.e !== undefined
        ? 1
        : 2,
  };
};
const pushProgram = (p) => {
  const [prep, push, pull, toA] = {
    a: [[0xa9, 0x6b], 0x48, 0x68, []],
    x: [[0xa2, 0x6b], 0xda, 0xfa, [0x8a]],
    y: [[0xa0, 0x6b], 0x5a, 0x7a, [0x98]],
    b: [[], 0x8b, 0x68, []],
    k: [[], 0x4b, 0x68, [0x49, 0xeb]],
  }[p.register];
  const prefix = store(0x7e0700, 0xdb),
    operation = 0x808000 + prefix.length + prep.length;
  const body = [...prep, push, pull, ...toA, 0x8f, 0, 7, 0x7e, 0x7b, 0x1b];
  const callAt = 0x808000 + prefix.length + body.length;
  return {
    roots: roots(p),
    operation,
    callAt,
    bytes: [push],
    pieces: [[0x808000, [...prefix, ...body, 0x22, 0, 7, 0x7e, 0xdb]]],
    owned: p.opaque ? 1 : 2,
    total: p.opaque ? 1 : 2,
  };
};
const wordProgram = (p) => {
  const prefix = [
    ...store(0x7e0700, 0xdb),
    ...store(0x7e01ff, 0xdb),
    ...store(0x7e0200, 0),
    ...(p.op === "pei"
      ? [...store(0x7e01f0, 0x6b), ...store(0x7e01f1, 0)]
      : []),
  ];
  const operation = 0x808000 + prefix.length,
    delta = (0x6b - operation - 3) & 65535;
  const bytes = {
    phd: [0x0b],
    pea: [0xf4, 0x6b, 0],
    per: [0x62, delta & 255, delta >>> 8],
    pei: [0xd4, 0],
  }[p.op];
  const body = [
    ...bytes,
    ...(p.op === "phd" ? [0x2b, 0x7b] : [0x68, 0xab]),
    0x8f,
    0,
    7,
    0x7e,
    ...(p.op === "phd" ? [] : [0x7b, 0x1b]),
  ];
  const callAt = 0x808000 + prefix.length + body.length;
  return {
    roots: roots(p),
    operation,
    callAt,
    bytes,
    pieces: [[0x808000, [...prefix, ...body, 0x22, 0, 7, 0x7e, 0xdb]]],
    owned: 1,
    total: 1,
  };
};
const pullProgram = (p) => {
  const r = p.register,
    word = r === "d",
    bank = r === "b";
  const prefix = [
    ...store(0x7e0700, 0xdb),
    ...(word
      ? [...store(0x7e01ff, 0x6b), ...store(0x7e0200, 0)]
      : bank
        ? store(0x7e0200, 0x6b)
        : [...store(0x7e0100, 0x6b), ...store(0x7e0200, 0xdb)]),
  ];
  const opcode = { a: 0x68, x: 0xfa, y: 0x7a, b: 0xab, d: 0x2b }[r];
  const operation = 0x808000 + prefix.length;
  const body = [
    opcode,
    ...{ a: [], x: [0x8a], y: [0x98], b: [0x8b, 0x68], d: [0x7b] }[r],
    0x8f,
    0,
    7,
    0x7e,
    ...(word ? [] : [0x7b, 0x1b]),
  ];
  const callAt = 0x808000 + prefix.length + body.length;
  return {
    roots: roots(p, word ? 0x1fe : 0x1ff),
    operation,
    callAt,
    bytes: [opcode],
    pieces: [[0x808000, [...prefix, ...body, 0x22, 0, 7, 0x7e, 0xdb]]],
    owned: bank ? 2 : 1,
    total: bank ? 2 : 1,
  };
};
const returnProgram = (p) => {
  const sp = p.common ? 0x1f0 : 0x1fe;
  const prefix = [
    ...store(0x7e0000 + sp + 1, 0xff),
    ...store(0x7e0000 + sp + 2, 0x80),
    ...(!p.short
      ? store(0x7e0000 + sp + 3, 0x80)
      : p.common
        ? []
        : store(0x7e0100, 0x90)),
  ];
  const bytes = [p.short ? 0x60 : 0x6b],
    operation = 0x808000 + prefix.length;
  return {
    roots: roots(p, sp),
    operation,
    callAt: null,
    bytes,
    pieces: [
      [0x808000, [...prefix, ...bytes]],
      [0x808100, [0xdb]],
      [0x809100, [0xdb]],
    ],
    owned: 0,
    total: p.common ? 1 : 2,
  };
};
const hardwareProgram = (p) => {
  const prefix = [
    ...copy(0x7e0b00, [0xa9, 0x6b, 0x48, 0xea, 0x68, 0x6b]),
    ...copy(0x7e0c00, [0xa9, 0x6b, 0x8f, 0, 7, 0x7e, 0x22, 0, 7, 0x7e, 0x40]),
    ...store(0x7e0700, 0xdb),
  ];
  const r = roots(p, 0x103);
  r[0].interrupt_events = [{ before_address: 0x7e0b03, kind: p.hardware }];
  const callAt = 0x808000 + prefix.length;
  return {
    roots: r,
    operation: 0x7e0b02,
    callAt,
    bytes: [0x48],
    pieces: [
      [0x808000, [...prefix, 0x22, 0, 0x0b, 0x7e, 0xdb]],
      [0xb000, [0x5c, 0, 0x0c, 0x7e]],
      ...[
        p.hardware === "nmi" ? 0xffea : 0xffee,
        p.hardware === "nmi" ? 0xfffa : 0xfffe,
      ].map((v) => [v, [0, 0xb0]]),
    ],
    owned: 2,
    total: 6,
  };
};
const lateProgram = (p) => {
  const at = p.indexed ? 0xfe : 0xfd;
  const bytes = p.indexed ? [0xfc, 0, 0x0c] : [0x22, 0, 0x90, 0x80];
  const prefix = [
    ...copy(0x7e0000 + at, [...bytes, p.indexed ? 7 : 0xdb]),
    ...(p.indexed
      ? [...copy(0x7e0701, [0x60]), ...store(0x7e01ff, 0), 0xa2, 0]
      : [...store(0x7e01fe, 0), ...store(0x7e01ff, 1), ...store(0x7e0200, 0)]),
  ];
  return {
    roots: roots(p),
    operation: at,
    callAt: at,
    bytes,
    pieces: [
      [0x808000, [...prefix, 0x5c, at, 0, 0]],
      ...(!p.indexed ? [[0x9000, [0x6b]]] : []),
    ],
    owned: 1,
    total: 2,
  };
};
const programFor = (p) =>
  p.kind === "call"
    ? callProgram(p)
    : p.kind === "push"
      ? pushProgram(p)
      : p.kind === "word"
        ? wordProgram(p)
        : p.kind === "pull"
          ? pullProgram(p)
          : p.kind === "return"
            ? returnProgram(p)
            : p.kind === "hardware"
              ? hardwareProgram(p)
              : p.kind === "late"
                ? lateProgram(p)
                : {
                    roots: roots(p),
                    operation: 0x808000,
                    callAt: null,
                    bytes: [0x48],
                    pieces: [[0x808000, [0x48, 0x68, 0xdb]]],
                    owned: 0,
                    total: 0,
                  };

const verifyCheckpoints = (g, p, program) => {
  const checks = g.states.filter(
    (s) => s.status === "mode-condition" && s.cause === "stack-mode",
  );
  assert.equal(checks.length, Number(!p.common && p.e === undefined), p.name);
  for (const s of checks) {
    assert.equal(s.address, program.operation);
    assert.equal(s.flag, "e");
    assert.equal(s.context.e, null);
    assert.deepEqual(
      s.source_bytes.map((b) => b.value),
      program.bytes.slice(
        0,
        program.bytes[0] === 0x22 ? 3 : program.bytes[0] === 0xfc ? 2 : 4,
      ),
    );
    assert.deepEqual(s.facts_after, s.facts);
    for (const key of [
      "effects",
      "data_reads",
      "ram_writes",
      "io_writes",
      "ram_invalidations",
    ])
      assert.deepEqual(s[key], []);
    assert.equal(s.data_pointer, null);
    assert.equal(s.dma_invalidation, null);
    assert.deepEqual(
      g.edges
        .filter((e) => e.from_state === s.index)
        .map((e) => [e.kind, e.admission]),
      [
        ["mode-native", "followed"],
        ["mode-emulation", "followed"],
      ],
    );
  }
  return checks;
};
const verifyReturns = (g, p, program) => {
  assert.equal(returns(g).length, program.total, p.name);
  assert.equal(callReturns(g, program).length, program.owned, p.name);
  for (const e of callReturns(g, program)) {
    const frame = g.call_frames[e.frame_index];
    assert.equal(frame.parent_frame, null);
    assert.equal(e.target_address, frame.return_address);
    const current = g.states[e.from_state];
    if (
      p.kind === "word" ||
      (p.kind === "pull" && p.register === "d") ||
      (p.kind === "call" && !p.short && !p.common) ||
      p.kind === "late"
    )
      assert.equal(current.context.e, false, p.name);
    if (
      (p.kind === "pull" && ["a", "x", "y"].includes(p.register)) ||
      (["call", "push"].includes(p.kind) && p.opaque)
    )
      assert.equal(current.context.e, true, p.name);
  }
};
const verifySimpleStack = (g, p, program) => {
  const states = operationStates(g, program.operation);
  if (p.kind === "width") {
    assert.deepEqual(
      states
        .map((s) => [s.context.e, s.context.m, s.facts_after.sp_value])
        .sort(),
      [
        [false, false, 0xfe],
        [false, true, 0xff],
        [true, true, 0x1ff],
      ],
    );
    assert.equal(
      g.states.filter(
        (s) => s.status === "mode-condition" && s.cause === "stack-width",
      ).length,
      1,
    );
    return;
  }
  assert.deepEqual(
    states.map((s) => s.context.e),
    p.e !== undefined ? [p.e] : p.common ? [null] : [false, true],
    p.name,
  );
  if (p.kind === "push" || p.kind === "word" || p.kind === "hardware") {
    assert.deepEqual(
      states.map((s) => s.facts_after.sp_value),
      p.opaque
        ? [null, null]
        : p.kind === "word"
          ? [0xfe, 0x1fe]
          : [0xff, 0x1ff],
    );
    for (const s of states) {
      const writes = s.ram_writes.map((i) => g.ram_writes[i]);
      assert.deepEqual(
        writes.map((w) => w.ram_offset),
        p.opaque ? [] : p.kind === "word" ? [0x100, 0xff] : [0x100],
      );
      assert.deepEqual(s.instruction.context_after, s.context);
    }
  }
  if (p.kind === "pull") {
    assert.deepEqual(
      states.map((s) => s.facts_after.sp_value),
      [0x200, 0x100],
    );
    assert.deepEqual(
      states.map((s) => s.data_reads.map((b) => b.cpu_address)),
      p.register === "d"
        ? [
            [0x1ff, 0x200],
            [0x1ff, 0x200],
          ]
        : p.register === "b"
          ? [[0x200], [0x200]]
          : [[0x200], [0x100]],
    );
  }
};
const verifyLate = (g, p, program) => {
  const controls = operationStates(g, program.operation);
  assert.deepEqual(
    controls.map((s) => [s.context.e, s.facts_after.sp_value]),
    p.indexed
      ? [
          [false, 0xfe],
          [true, 0x1fe],
        ]
      : [
          [false, 0xfd],
          [true, 0x1fd],
        ],
  );
  for (const s of controls) {
    const i = s.stack_instruction;
    assert.equal(i.source_bytes.at(-1).value, p.indexed ? 1 : 0);
    const writes = g.states.filter(
      (a) =>
        a.status === "stack-step" &&
        a.address === program.operation &&
        a.context.e === s.context.e &&
        a.stack_action === "push",
    );
    assert.deepEqual(
      writes.map((a) => g.ram_writes[a.ram_writes[0]].ram_offset),
      p.indexed ? [0x100, 0xff] : [0x100, 0xff, 0xfe],
    );
    assert.equal(i.source_bytes.at(-1).write_index, writes[0].ram_writes[0]);
    assert.notEqual(
      i.source_bytes[p.indexed ? 1 : 2].write_index,
      writes[1].ram_writes[0],
    );
    const frame = g.call_frames[s.facts_after.frame_index];
    assert.equal(frame.call_state, s.index);
    assert.deepEqual(
      frame.stack_indices.map((b) => g.stack_bytes[b].origin_state),
      writes.map((w) => w.index),
    );
  }
  assert.deepEqual(
    returns(g).map((e) => [
      g.states[e.from_state].context.e,
      e.frame_index,
      e.target_address,
    ]),
    [
      [false, 0, 0x101],
      [true, null, 0x101],
    ],
  );
  assert.ok(
    g.edges.some(
      (e) =>
        e.kind === "call-continuation" &&
        e.frame_index === 1 &&
        e.admission === "unresolved",
    ),
  );
};
const verifyHardware = (g, program) => {
  assert.equal(
    g.states.filter(
      (s) => s.status === "mode-condition" && ["nmi", "irq"].includes(s.cause),
    ).length,
    0,
  );
  const rtis = decoded(g, 0x7e0c0a);
  assert.equal(rtis.length, 2);
  for (const s of rtis) {
    const edge = returns(g).find((e) => e.from_state === s.index);
    const frame = g.call_frames[edge.frame_index];
    assert.equal(frame.parent_frame, 0);
    assert.equal(frame.stack_indices.length, s.context.e ? 3 : 4);
    assert.equal(s.facts_after.decimal_mode, true);
    assert.equal(s.instruction.context_after.e, s.context.e);
    assert.equal(g.states[edge.to_state].facts.frame_index, 0);
    assert.equal(g.states[edge.to_state].address, program.operation + 1);
  }
  assert.deepEqual(
    callReturns(g, program).map((e) => e.frame_index),
    [0, 0],
  );
};
const verifyRawReturns = (g, p, program) => {
  const states = operationStates(g, program.operation);
  assert.deepEqual(
    returns(g).map((e) => [e.frame_index, e.target_address]),
    p.short && !p.common
      ? [
          [null, 0x808100],
          [null, 0x809100],
        ]
      : Array(p.common ? 1 : 2).fill([null, 0x808100]),
  );
  assert.deepEqual(
    states.map((s) => s.facts_after.sp_value),
    p.common
      ? [p.short ? 0x1f2 : 0x1f3]
      : p.short
        ? [0x200, 0x100]
        : [0x201, 0x101],
  );
  assert.equal(g.call_frames.length, 0);
};
const runProgram = async (invoke, workspace, name, program, budget = 512) => {
  const bytes = snesCartridgeFixture("headered");
  for (const [a, code] of program.pieces) bytes.set(code, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-stack-access-${name}.smc`);
  await writeFile(path, bytes);
  const e = await invoke("discover-snes-code", {
    path,
    roots: program.roots,
    max_work_items: budget,
  });
  const hash = createHash("sha256").update(bytes).digest("hex");
  assert.equal(e.subject.digest.sha256, hash);
  assert.equal(e.normalized_result.cartridge.artifact.sha256, hash);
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

/** Literal byte/word stack buses and frame identities, independent of the production planner/decoder. */
export async function verifyPackageSnesStackAccessMode(invoke, workspace) {
  let programs = 0,
    cutoff_workflows = 0;
  const cuts = [];
  for (const p of profiles) {
    const program = programFor(p),
      g = await runProgram(invoke, workspace, p.name, program);
    programs++;
    const checks = verifyCheckpoints(g, p, program);
    verifyReturns(g, p, program);
    if (["push", "pull", "word", "width", "hardware"].includes(p.kind))
      verifySimpleStack(g, p, program);
    if (p.kind === "late") verifyLate(g, p, program);
    if (p.kind === "hardware") verifyHardware(g, program);
    if (p.kind === "return") verifyRawReturns(g, p, program);
    if (p.kind === "call") {
      if (p.common) assert.equal(g.call_frames[0].model, "physical-wram");
      if (p.opaque && p.e !== false) {
        assert.equal(g.call_frames[0].model, "opaque-emulation");
        assert.ok(g.stack_bytes.every((b) => b.physical_address === null));
      }
    }
    if (p.name === "jsr-wrap" || p.name === "late-jsl")
      cuts.push({ program, boundary: checks[0].index });
    if (p.name === "late-jsl")
      cuts.push({
        program,
        boundary: g.states.find(
          (s) => s.status === "stack-step" && s.stack_action === "push",
        ).index,
      });
  }
  for (const cut of cuts)
    for (const after of [false, true]) {
      const budget = cut.boundary + Number(after),
        g = await runProgram(invoke, workspace, "cutoff", cut.program, budget);
      cutoff_workflows++;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(returns(g).length, 0);
      assert.equal(g.call_frames.length, 0);
      assert.ok(g.states.some((s) => s.status === "pending"));
    }
  return {
    ok: true,
    workflows: programs + cutoff_workflows,
    programs,
    cutoff_workflows,
    original_unchanged: true,
  };
}
