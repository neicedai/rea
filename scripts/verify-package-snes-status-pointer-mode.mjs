import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "txs", transfer: "x" },
  { name: "byte-copy", transfer: "x", copy: true },
  { name: "tcs-high", d: 0x21ed },
  { name: "tcs-low", d: 0xed },
  { name: "tcs-equal", d: 0x1ed, same: true },
  { name: "tcs-copy", copy: true, same: true },
  { name: "opaque-zero", copy: true, same: true, opaque: true },
  { name: "independent-unknown", opaque: true, d: null },
  { name: "txs-native", transfer: "x", e: false },
  { name: "txs-emulation", transfer: "x", e: true },
  { name: "tcs-native", d: 0x21ed, e: false },
  { name: "tcs-emulation", d: 0x21ed, e: true },
  { name: "tcs-both-unreturned", d: 0x200 },
  { name: "php-pair", status: "pair" },
  { name: "php-index", status: "index" },
  { name: "php-mvn", status: "mvn" },
  { name: "plp-zero", status: "pull", raw: 0 },
  { name: "plp-byte", status: "pull", raw: 0x30 },
  { name: "plp-unknown", status: "unknown" },
  { name: "nmi-txs", hardware: "nmi", transfer: "x" },
  { name: "irq-tcs", hardware: "irq", d: 0x21ed },
  { name: "nmi-zero", hardware: "nmi", copy: true, same: true },
  { name: "irq-zero", hardware: "irq", copy: true, same: true },
  { name: "nmi-emulation", hardware: "nmi", transfer: "x", e: true },
  { name: "irq-native", hardware: "irq", transfer: "x", e: false },
  { name: "port-pull", d: 0x217f, port: true },
];
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const returns = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.admission === "followed");
const child = [0xea, 0x8f, 0, 8, 0x7e, 0x22, 0, 8, 0x7e, 0x6b];
const root = (p) => ({
  address: p.status === "mvn" ? 0x808100 : 0x808000,
  initial_cpu: {
    e: p.e === undefined ? null : p.e,
    m: p.status === "mvn" ? null : true,
    x: p.status === "index" ? null : true,
    c: p.status === "pair" ? null : false,
  },
  ...(!p.opaque ? { initial_stack_pointer: 0x1f0 } : {}),
  initial_direct_page:
    p.d === undefined ? (p.status === "index" ? 0x6b : 0) : p.d,
  initial_data_bank: 0,
  initial_decimal_mode: p.status === "pair" ? null : !!p.hardware,
  initial_interrupt_disable: false,
  hdma_events: [],
  interrupt_events: [],
});
const statusProgram = (p, r) => {
  if (p.status === "mvn") {
    const prep = [
      0x7b, 0xa2, 0, 0xa0, 0x40, 0x54, 0x7e, 0x40, 0xf4, 0x6b, 0, 0x2b, 0xc2,
      0x84, 0xe2, 0x4b,
    ];
    r.initial_direct_page = child.length - 1;
    const operation = r.address + prep.length;
    return {
      operation,
      callAt: operation + 6,
      pieces: [
        [0x808000, [0xea, 0x8f, 0x80, 0, 0x7e, 0x22, 0x80, 0, 0x7e, 0x6b]],
        [
          r.address,
          [...prep, 0x08, 0x68, 0x8f, 0x40, 0, 0x7e, 0x22, 0x40, 0, 0x7e, 0xdb],
        ],
      ],
    };
  }
  if (p.status === "pair") return { body: [0x08, 0x28, 0x6b], offset: 0 };
  if (p.status === "unknown")
    return { body: [0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0x6b], offset: 5 };
  if (p.status === "pull")
    return {
      body: [
        0xa2,
        0x6b,
        0xf4,
        p.raw,
        0,
        0x28,
        0xab,
        0xda,
        0x68,
        0x8f,
        0,
        7,
        0x7e,
        0x22,
        0,
        7,
        0x7e,
        0x6b,
      ],
      offset: 5,
    };
  return {
    body: [
      0xc2, 0x84, 0xe2, 0x4b, 0x08, 0x68, 0x8f, 0, 7, 0x7e, 0x22, 0, 7, 0x7e,
      0x6b,
    ],
    offset: 4,
    prefix: [...copy(0x7e0700, child), ...store(0x7e0800, 0xdb)],
  };
};
const plan = (p) => {
  const r = root(p);
  if (p.status === "mvn") return { ...statusProgram(p, r), roots: [r] };
  const initial =
    p.transfer === "x"
      ? p.copy
        ? [0xba]
        : [0xa2, 0xed]
      : [p.copy ? 0x3b : 0x7b];
  const basic = {
    body: [
      ...initial,
      p.transfer === "x" ? 0x9a : 0x1b,
      ...(p.hardware ? [0xea] : []),
      ...(p.port ? [0x28, 0xdb] : [p.opaque ? 0xdb : 0x6b]),
    ],
    offset: initial.length,
  };
  const program = p.status ? statusProgram(p, r) : basic;
  if (p.opaque)
    return {
      roots: [r],
      pieces: [[r.address, program.body]],
      operation: r.address + program.offset,
      callAt: null,
    };
  const handler = [0xa9, 0x6b, 0x8f, 0, 7, 0x7e, 0x22, 0, 7, 0x7e, 0x40];
  const prefix = [
    ...copy(0x7e0b00, program.body),
    ...(program.prefix ?? []),
    ...(p.hardware
      ? [...store(0x7e0700, 0xdb), ...copy(0x7e0c00, handler)]
      : []),
    ...(p.port
      ? [
          [0x7e0900, 0],
          [0x2181, 0],
          [0x2182, 9],
          [0x2183, 0],
        ].flatMap(([a, v]) => store(a, v))
      : []),
  ];
  const operation = 0x7e0b00 + program.offset;
  if (p.hardware)
    r.interrupt_events = [{ before_address: operation + 1, kind: p.hardware }];
  return {
    roots: [r],
    operation,
    callAt: r.address + prefix.length,
    pieces: [
      [r.address, [...prefix, 0x22, 0, 0x0b, 0x7e, 0xdb]],
      ...(p.hardware
        ? [
            [0xb000, [0x5c, 0, 0x0c, 0x7e]],
            ...[
              p.hardware === "nmi" ? 0xffea : 0xffee,
              p.hardware === "nmi" ? 0xfffa : 0xfffe,
            ].map((v) => [v, [0, 0xb0]]),
          ]
        : []),
    ],
  };
};
const verifyChecks = (g, p, program) => {
  const checks = g.states.filter(
    (s) => s.status === "mode-condition" && s.cause === "stack-mode",
  );
  assert.equal(checks.length, Number(p.e === undefined && !p.same), p.name);
  for (const s of checks) {
    assert.equal(s.address, program.operation);
    assert.equal(s.flag, "e");
    assert.equal(s.context.e, null);
    assert.deepEqual(s.facts_after, s.facts);
    assert.equal(s.source_bytes.length, 1);
    assert.ok([0x08, 0x28, 0x1b, 0x9a].includes(s.source_bytes[0].value));
    for (const key of ["effects", "data_reads", "ram_writes", "io_writes"])
      assert.deepEqual(s[key], []);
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
const outerReturns = (g, program) =>
  returns(g).filter(
    (e) =>
      e.frame_index !== null &&
      g.states[g.call_frames[e.frame_index].call_state].address ===
        program.callAt,
  );
const verifyPointer = (g, p, program) => {
  for (const s of at(g, program.operation)) {
    const emu = s.context.e === true;
    const expected = p.opaque
      ? null
      : p.same
        ? 0x1ed
        : p.port
          ? emu
            ? 0x17f
            : 0x217f
          : p.d === 0x200
            ? emu
              ? 0x100
              : 0x200
            : emu
              ? 0x1ed
              : (p.d ?? 0xed);
    assert.equal(s.facts_after.sp_value, expected, p.name);
    const relativeMove =
      !p.opaque &&
      (emu || p.same || (!p.port && (p.transfer === "x" || p.d === 0xed)));
    assert.equal(s.facts_after.frame_index, p.opaque ? null : 0, p.name);
    assert.equal(
      s.facts_after.stack_gap ?? 0,
      relativeMove ? (0x1ed - expected) & (emu ? 255 : 65535) : 0,
      p.name,
    );
    assert.deepEqual(s.instruction.context_after, s.context);
    for (const k of [
      "a_low",
      "a_high",
      "x_value",
      "y_value",
      "condition_flags",
      "decimal_mode",
      "interrupt_disable",
    ])
      assert.deepEqual(s.facts_after[k], s.facts[k], `${p.name} ${k}`);
    assert.deepEqual(s.data_reads, []);
  }
  const count =
    p.opaque || p.port || p.d === 0x200 || p.e === false
      ? 0
      : p.same
        ? p.hardware
          ? 2
          : 1
        : 1;
  assert.equal(outerReturns(g, program).length, count, p.name);
};
const verifyStatus = (g, p, program) => {
  const states = at(g, program.operation);
  assert.equal(states.length, 2, p.name);
  assert.deepEqual(
    states.map((s) => s.context.e),
    [false, true],
  );
  if (p.status === "pull") {
    for (const s of states) {
      const byte = s.context.e || p.raw === 0x30;
      assert.deepEqual(s.instruction.context_after, {
        e: s.context.e,
        m: byte,
        x: byte,
        c: false,
      });
      assert.equal(s.facts_after.decimal_mode, false);
      assert.equal(s.facts_after.interrupt_disable, false);
      assert.deepEqual(s.facts_after.condition_flags, {
        negative: false,
        zero: false,
        overflow: false,
      });
      assert.equal(s.data_reads[0].value, p.raw);
    }
    assert.equal(returns(g).length, 4);
    assert.equal(outerReturns(g, program).length, 2);
  } else if (p.status === "unknown") {
    for (const s of states) {
      assert.equal(s.instruction.context_after.m, s.context.e ? true : null);
      assert.equal(s.instruction.context_after.x, s.context.e ? true : null);
      assert.equal(s.instruction.context_after.c, null);
      assert.equal(s.facts_after.decimal_mode, null);
      assert.equal(s.facts_after.interrupt_disable, null);
    }
    assert.equal(outerReturns(g, program).length, 2);
  } else if (p.status === "pair") {
    assert.equal(outerReturns(g, program).length, 2);
    const saved = g.stack_bytes.filter((b) => b.role === "status");
    assert.equal(saved.length, 2);
    assert.deepEqual(
      saved.map((b) => b.status_context.e),
      [false, true],
    );
    assert.ok(
      saved.every(
        (b) =>
          b.value === null &&
          b.status_context.c === null &&
          b.status_decimal_mode === null,
      ),
    );
  } else {
    assert.equal(returns(g).length, p.status === "mvn" ? 2 : 3, p.name);
    assert.equal(outerReturns(g, program).length, 1);
    const entry = p.status === "mvn" ? 0x7e0040 : 0x7e0700;
    const code = at(g, entry);
    assert.equal(code.length, 1);
    assert.equal(code[0].instruction.mnemonic, "TDC");
    assert.equal(code[0].context.e, true);
    const b = code[0].instruction.source_bytes[0];
    assert.equal(b.source, "ram");
    assert.equal(g.ram_writes[b.write_index].value, 0x7b);
  }
};
const verifyInterrupt = (g, p, program) => {
  assert.equal(
    returns(g).length,
    p.same
      ? 6
      : p.e === false
        ? 2
        : p.hardware === "nmi" && p.e === undefined
          ? 5
          : 3,
    p.name,
  );
  const rtis = at(g, 0x7e0c0a);
  assert.equal(
    rtis.length,
    p.same || (p.hardware === "nmi" && p.e === undefined) ? 2 : 1,
    p.name,
  );
  for (const s of rtis) {
    assert.equal(s.instruction.mnemonic, "RTI");
    assert.equal(s.facts.decimal_mode, false);
    assert.equal(s.facts_after.decimal_mode, true);
    assert.equal(s.instruction.context_after.e, s.context.e);
    const edge = returns(g).find((e) => e.from_state === s.index);
    assert.notEqual(edge?.frame_index, null);
    const frame = g.call_frames[edge.frame_index];
    assert.equal(frame.stack_indices.length, s.context.e ? 3 : 4);
    assert.equal(
      frame.parent_frame,
      s.context.e || p.same || p.transfer === "x" ? 0 : null,
    );
    const resumed = g.states[edge.to_state];
    assert.equal(resumed.address, program.operation + 1);
    assert.equal(resumed.facts.frame_index, frame.parent_frame);
  }
  for (const edge of returns(g).filter(
    (e) => g.states[e.from_state].address === 0x7e0700,
  )) {
    const state = g.states[edge.from_state];
    assert.equal(state.instruction.mnemonic, "RTL");
    const byte = state.instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    const writer = g.ram_writes[byte.write_index];
    assert.equal(writer.value, 0x6b);
    assert.equal(g.states[writer.state_index].address, 0x7e0c02);
    const frame = g.call_frames[edge.frame_index];
    assert.equal(g.states[frame.call_state].address, 0x7e0c06);
    assert.equal(g.call_frames[frame.parent_frame].kind, "rti");
    assert.equal(edge.target_address, 0x7e0c0a);
  }
  if (!p.same)
    for (const edge of outerReturns(g, program))
      assert.equal(g.states[edge.from_state].context.e, true);
};
const verifyPort = (g, program) => {
  const pulls = at(g, program.operation + 1);
  assert.equal(pulls.length, 2);
  for (const s of pulls) {
    assert.equal(s.instruction.mnemonic, "PLP");
    assert.deepEqual(
      [
        s.facts_after.wram_address_low,
        s.facts_after.wram_address_mid,
        s.facts_after.wram_address_high,
      ],
      [s.context.e ? 0 : 1, 9, 0],
    );
    assert.equal(s.data_reads[0].value, s.context.e ? null : 0);
    assert.equal(s.instruction.context_after.m, s.context.e);
    assert.equal(s.instruction.context_after.x, s.context.e);
    assert.equal(s.facts_after.frame_index, 0);
    assert.equal(s.facts_after.stack_gap ?? 0, s.context.e ? 0x6d : 0xe06d);
  }
};

/** Literal status bytes, SP positions and caller identities; no production decoder or stack planner. */
export async function verifyPackageSnesStatusPointerMode(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0,
    cutoff;
  const run = async (name, program, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [a, bytes] of program.pieces)
      original.set(bytes, 512 + (a & 0x7fff));
    const path = join(workspace, `literal-status-pointer-${name}.smc`);
    await writeFile(path, original);
    const e = await invoke("discover-snes-code", {
      path,
      roots: program.roots,
      max_work_items: budget,
    });
    workflows++;
    if (budget === 512) programs++;
    else cutoff_workflows++;
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, program.roots);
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
      g = await run(p.name, program);
    const checks = verifyChecks(g, p, program);
    if (p.status) verifyStatus(g, p, program);
    else verifyPointer(g, p, program);
    if (p.hardware) verifyInterrupt(g, p, program);
    if (p.port) verifyPort(g, program);
    if (p.name === "txs")
      cutoff = {
        program,
        check: checks[0],
        first: at(g, program.operation)[0],
      };
  }
  for (const boundary of [cutoff.check.index, cutoff.first.index])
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
