import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (at, value) => [
  0xa9,
  value,
  0x8f,
  at & 255,
  (at >>> 8) & 255,
  at >>> 16,
];
const profiles = [
  { name: "absolute-x", code: [0xbd, 0, 0x12], index: "x", read: 0x1200 },
  { name: "absolute-y", code: [0xb9, 0, 0x12], index: "y", read: 0x1200 },
  { name: "long-x", code: [0xbf, 0, 0x12, 0x7e], index: "x", read: 0x7e1200 },
  { name: "direct-x", code: [0xb5, 0x10], index: "x", read: 0x1210 },
  {
    name: "direct-y",
    code: [0xb6, 0x10],
    index: "y",
    read: 0x1210,
    loadX: true,
  },
  {
    name: "indirect-x",
    code: [0xa1, 0x10],
    index: "x",
    read: 0x1300,
    pointer: true,
  },
  {
    name: "indirect-y",
    code: [0xb1, 0x10],
    index: "y",
    read: 0x1300,
    pointer: true,
  },
  {
    name: "indirect-long-y",
    code: [0xb7, 0x10],
    index: "y",
    read: 0x7e1300,
    pointer: true,
    long: true,
  },
  {
    name: "stack-indirect-y",
    code: [0xb3, 1],
    index: "y",
    read: 0x1300,
    stackPointer: true,
  },
  { name: "jsr", code: [0xfc, 0, 0x10], index: "x", control: true },
  { name: "jmp", code: [0x7c, 0, 0x10], index: "x", control: true, jump: true },
  { name: "store", code: [0x9f, 0, 6, 0x7e], index: "x", write: true },
  { name: "rmw", code: [0xfe, 0, 6], index: "x", write: true, rmw: true },
  {
    name: "port",
    code: [0xbd, 0x80, 0x21],
    index: "x",
    read: 0x2180,
    port: true,
  },
  {
    name: "data-bank-carry",
    code: [0xbf, 0xff, 0xff, 0x7e],
    index: "x",
    low: 255,
    read: 0x7f00fe,
  },
  {
    name: "control-bank-wrap",
    code: [0xfc, 1, 0xff],
    index: "x",
    low: 255,
    control: true,
    table: 0x7e0000,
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
  const child = p.control
    ? p.alias
      ? 0x7e02fc
      : 0x7e0700
    : p.unknownLow
      ? 0x7e0800
      : 0x7e0600;
  const prefix = [
    ...(p.unknownLow ? [] : store(0x7e1100, p.low ?? 0)),
    ...(p.knownIndex || p.zeroHigh ? store(0x7e1101, 0) : []),
    ...store(0x7e0600, p.rmw ? 0x6a : 0xdb),
    ...store(0x7e0700, p.jump ? 0x6b : 0x60),
    ...store(0x7e0800, 0x6b),
    ...store(0x7e02fc, 0x60),
    ...store(0x7e1000, 0),
    ...store(0x7e1001, 7),
    ...store(0x7e1200, 0x6b),
    ...(p.read === 0x7f00fe ? store(0x7f00fe, 0x6b) : []),
    ...(p.table === 0x7e0000
      ? [...store(0x7e0000, 0), ...store(0x7e0001, 7)]
      : []),
    ...store(0x7e1300, 0x6b),
    ...store(0x7e1210, p.pointer ? 0 : 0x6b),
    ...(p.pointer
      ? [...store(0x7e1211, 0x13), ...(p.long ? store(0x7e1212, 0x7e) : [])]
      : []),
    ...(p.stackPointer
      ? [...store(0x7e1ff1, 0), ...store(0x7e1ff2, 0x13)]
      : []),
    ...(p.port
      ? [...store(0x2181, 0), ...store(0x2182, 0x12), ...store(0x2183, 0)]
      : []),
  ];
  const body = p.missing
    ? [0xbf]
    : p.control
      ? [
          ...p.code,
          ...(p.jump ? [] : [p.hardware ? 0x40 : p.alias ? 0xdb : 0x6b]),
        ]
      : [
          ...p.code,
          ...(p.loadX ? [0x8a] : []),
          ...(p.write ? [] : [0x8f, 0, 6, 0x7e]),
          0x22,
          child & 255,
          (child >>> 8) & 255,
          0x7e,
          0xdb,
        ];
  if (p.control || p.missing)
    prefix.push(...body.flatMap((value, i) => store(0x7e0b00 + i, value)));
  prefix.push(
    0xc2,
    0x10,
    p.index === "y" ? 0xac : 0xae,
    0,
    0x11,
    0xaf,
    0x40,
    0x21,
    0,
    0x48,
    0x28,
    0xe2,
    0x20,
    0x18,
  );
  if (p.write && !p.rmw) prefix.push(0xa9, 0x6b);
  if (p.known !== undefined) prefix.push(p.known ? 0xe2 : 0xc2, 0x10);
  if (p.alias) prefix.push(0xc2, 0x20, 0xa9, 2, 0x0b, 0x1b, 0xe2, 0x20);
  const point = p.control || p.missing ? 0x7e0b00 : 0x808000 + prefix.length;
  const call = 0x808000 + prefix.length + (p.hardware ? 3 : 0);
  const main = p.hardware
    ? [...prefix, 0x58, 0xd8, 0xb8, 0x22, 0, 0x81, 0x80, 0xdb]
    : p.control || p.missing
      ? [...prefix, p.alias || p.missing ? 0x5c : 0x22, 0, 0x0b, 0x7e, 0xdb]
      : [...prefix, ...body];
  return {
    point,
    child,
    call,
    pieces: [
      [0x808000, main],
      ...(p.hardware
        ? [
            [0x808100, [0x6b]],
            [0xb000, [0x5c, 0, 0x0b, 0x7e]],
            [p.hardware === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
          ]
        : []),
    ],
    roots: [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0x1200,
        initial_data_bank: p.rmw ? 0x7e : 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: [],
        interrupt_events: p.hardware
          ? [{ before_address: 0x808100, kind: p.hardware }]
          : [],
      },
    ],
  };
};

/** Literal indexed byte addresses and ordered RAM/stack witnesses, without a production decoder/planner. */
export async function verifyPackageSnesIndexWidth(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0,
    cutoff;
  const run = async (name, p, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of p.pieces)
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-index-width-${name}.smc`);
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
    if (budget === 512) {
      const numeric = g.states.filter(
        (s) => s.status === "index-value-condition",
      );
      assert.equal(
        g.termination,
        numeric.length ? "work-limit" : "queue-exhausted",
        name,
      );
      if (numeric.length) {
        assert.equal(g.coverage.examined_states, budget);
        assert.ok(g.coverage.pending_states > 0);
        assert.equal(g.coverage.index_states, numeric.length);
        for (const s of numeric) {
          assert.equal(s.context.x, false, name + " numeric word branch");
          assert.ok(s.bit_index >= 8);
          assert.deepEqual(
            s.source_bytes.map((b) => b.value),
            [name === "jmp" ? 0x7c : 0xfc],
          );
          assert.deepEqual(s.facts_after, s.facts);
          assert.deepEqual(s.data_reads, []);
          assert.deepEqual(s.ram_writes, []);
          assert.equal(
            g.call_frames.some((f) => f.call_state === s.index),
            false,
          );
        }
      }
    }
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
  const cases = [
    ...profiles,
    ...["nmi", "irq"].map((hardware) => ({
      ...profiles[9],
      name: hardware,
      hardware,
    })),
    { ...profiles[9], name: "late-alias", alias: true },
    { ...profiles[11], name: "bounded-store", unknownLow: true },
    ...[true, false].map((known) => ({
      ...profiles[0],
      name: `known-${known ? "byte" : "word"}`,
      known,
    })),
    { ...profiles[0], name: "known-index", knownIndex: true },
    {
      ...profiles[11],
      name: "zero-high-index",
      unknownLow: true,
      zeroHigh: true,
    },
    {
      name: "unindexed",
      code: [0xaf, 0, 0x12, 0x7e],
      index: "x",
      read: 0x7e1200,
      unindexed: true,
    },
    { ...profiles[2], name: "missing-operands", missing: true },
  ];
  for (const p of cases) {
    const program = plan(p),
      g = await run(p.name, program);
    const check = g.states.find(
      (s) => s.status === "mode-condition" && s.address === program.point,
    );
    const split =
      p.known === undefined && !p.knownIndex && !p.zeroHigh && !p.unindexed;
    if (split) {
      assert.ok(check, p.name);
      assert.equal(check.cause, "index-width");
      assert.equal(check.flag, "x");
      assert.equal(check.context.x, null);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        [p.code[0]],
      );
      assert.deepEqual(check.facts_after, check.facts);
      for (const field of [
        "data_reads",
        "ram_writes",
        "ram_invalidations",
        "io_writes",
        "other_writes",
        "effects",
      ])
        assert.deepEqual(check[field], []);
      assert.equal(check.data_pointer, null);
      assert.equal(
        g.call_frames.some((f) => f.call_state === check.index),
        false,
      );
      assert.deepEqual(
        g.edges
          .filter((e) => e.from_state === check.index)
          .map((e) => [e.kind, e.admission]),
        [
          ["width-byte", "followed"],
          ["width-word", "followed"],
        ],
      );
    } else assert.equal(check, undefined, p.name);
    if (p.missing) {
      const frontiers = g.states.filter(
        (s) => s.status === "frontier" && s.address === program.point,
      );
      assert.equal(frontiers.length, 2);
      for (const s of frontiers) {
        assert.equal(s.reason, "unmapped-source");
        assert.deepEqual(
          s.source_bytes.map((b) => b.value),
          [0xbf],
        );
      }
      continue;
    }
    const ops = at(g, program.point);
    if (p.alias) {
      assert.equal(ops.length, 0);
      const starts = g.states.filter(
        (s) =>
          s.status === "stack-step" &&
          s.address === program.point &&
          s.stack_action === "start-instruction",
      );
      assert.ok(starts.length >= 2);
      assert.equal(starts.filter((s) => s.context.x === true).length, 1);
      for (const s of starts) {
        assert.notEqual(s.context.x, null);
        assert.deepEqual(
          s.source_bytes.map((b) => b.value),
          [0xfc, 0],
        );
      }
      const pointer = g.indirect_pointers.find(
        (q) => q.target_address === 0x7e02fc,
      );
      assert.ok(pointer);
      assert.equal(pointer.base_address, 0x7e0b00);
      assert.deepEqual(
        pointer.source_bytes.map((b) => b.value),
        [0xfc, 2],
      );
      assert.equal(
        g.indirect_pointers.some((q) => q.target_address === 0x7e0700),
        false,
      );
    } else {
      if (p.control && g.coverage.index_states) {
        assert.equal(ops.filter((s) => s.context.x === true).length, 1, p.name);
        for (const s of ops.filter((s) => s.context.x === false)) {
          assert.notEqual(
            s.facts.x_value,
            null,
            p.name + " qualified numeric word X",
          );
          assert.equal(s.facts.x_value & 255, p.low ?? 0);
        }
      } else assert.equal(ops.length, split ? 2 : 1, p.name);
      const byte = ops.find(
        (s) =>
          s.context.x === true || p.knownIndex || p.unindexed || p.zeroHigh,
      );
      if (byte) {
        assert.equal(
          byte.facts[`${p.index}_value`],
          p.unknownLow || p.unindexed ? null : (p.low ?? 0),
          p.name,
        );
        if (p.unindexed || p.knownIndex || p.zeroHigh)
          assert.equal(byte.context.x, null);
        if (p.read !== undefined) {
          assert.deepEqual(
            byte.data_reads.map((b) => [b.cpu_address, b.value]),
            [[p.read, 0x6b]],
          );
          if (p.port) {
            assert.equal(byte.data_reads[0].source, "wram-port");
            assert.deepEqual(
              [
                byte.facts_after.wram_address_low,
                byte.facts_after.wram_address_mid,
                byte.facts_after.wram_address_high,
              ],
              [1, 0x12, 0],
            );
          } else assert.equal(byte.data_reads[0].source, "ram");
        }
        if (p.pointer || p.stackPointer) {
          assert.ok(byte.data_pointer);
          assert.equal(byte.data_pointer.data_address, p.read);
          assert.deepEqual(
            byte.data_pointer.source_bytes.map((b) => b.value),
            p.long ? [0, 0x13, 0x7e] : [0, 0x13],
          );
        }
        if (p.write && !p.unknownLow)
          assert.deepEqual(
            byte.ram_writes.map((i) => [
              g.ram_writes[i].ram_offset,
              g.ram_writes[i].value,
              g.ram_writes[i].definite,
            ]),
            [[0x600, 0x6b, true]],
          );
        if (p.unknownLow) {
          assert.deepEqual(byte.ram_writes, []);
          assert.deepEqual(
            byte.ram_invalidations.map((i) => [i.start, i.end]),
            [[0x600, 0x700]],
          );
        }
      }
      if (p.control) {
        const pointer = g.indirect_pointers.find(
          (q) => q.target_address === 0x7e0700,
        );
        assert.ok(pointer);
        assert.equal(pointer.base_address, p.table ?? 0x7e1000);
        assert.deepEqual(
          pointer.source_bytes.map((b) => b.value),
          [0, 7],
        );
        assert.equal(g.states[pointer.state_index].context.x, true);
      }
      if (p.known === false) {
        assert.equal(
          g.edges.some(
            (e) => e.kind === "return" && e.admission === "followed",
          ),
          false,
        );
        continue;
      }
    }
    const child = at(g, program.child).find((s) => returned(g, s));
    assert.ok(child, p.name);
    assert.equal(
      child.instruction.mnemonic,
      p.control && !p.jump ? "RTS" : "RTL",
    );
    const opcode = child.instruction.source_bytes[0];
    assert.equal(opcode.source, "ram");
    assert.equal(
      g.ram_writes[opcode.write_index].value,
      p.control && !p.jump ? 0x60 : 0x6b,
    );
    if (p.control && !p.jump)
      assert.equal(returned(g, child).target_address, program.point + 3);
    if (p.hardware) {
      const rti = at(g, program.point + 3).find((s) => returned(g, s));
      assert.ok(rti);
      assert.equal(rti.instruction.mnemonic, "RTI");
      assert.equal(rti.instruction.context_after.x, null);
      assert.equal(
        g.call_frames[child.facts.frame_index].parent_frame,
        rti.facts.frame_index,
      );
      assert.equal(returned(g, rti).target_address, 0x808100);
      const resumed = at(g, 0x808100)[0];
      assert.equal(resumed.context.x, null);
      assert.equal(resumed.facts.condition_value, null);
      assert.equal(returned(g, resumed).frame_index, 0);
    }
    if (p.name === "long-x")
      cutoff = { program, check, byte: ops.find((s) => s.context.x === true) };
  }
  for (const boundary of [cutoff.check.index, cutoff.byte.index])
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
      if (boundary === cutoff.check.index && after)
        assert.ok(
          g.edges
            .filter((e) => e.from_state === boundary)
            .every((e) => g.states[e.to_state].status === "pending"),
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
