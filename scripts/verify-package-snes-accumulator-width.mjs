import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const profiles = [
  {
    name: "inc",
    opcode: 0x1a,
    input: 0x12ff,
    flip: 0x78,
    byte: [0x1200, false, false, true],
    word: [0x1300, false, false, false],
  },
  {
    name: "dec",
    opcode: 0x3a,
    input: 0x1300,
    flip: 0x79,
    byte: [0x13ff, false, true, false],
    word: [0x12ff, false, false, false],
  },
  {
    name: "asl",
    opcode: 0x0a,
    input: 0x6fff,
    flip: 0xb4,
    byte: [0x6ffe, true, true, false],
    word: [0xdffe, false, true, false],
  },
  {
    name: "lsr",
    opcode: 0x4a,
    input: 0xdf15,
    flip: 4,
    byte: [0xdf0a, true, false, false],
    word: [0x6f8a, true, false, false],
  },
  {
    name: "rol",
    opcode: 0x2a,
    input: 0x6fff,
    flip: 0xb4,
    carry: true,
    byte: [0x6fff, true, true, false],
    word: [0xdfff, false, true, false],
  },
  {
    name: "ror",
    opcode: 0x6a,
    input: 0xdf15,
    flip: 4,
    byte: [0xdf0a, true, false, false],
    word: [0x6f8a, true, false, false],
  },
];
const store = (at, v) => [0xa9, v, 0x8f, at & 255, (at >>> 8) & 255, at >>> 16];
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const returned = (g, s) =>
  g.edges.find(
    (e) =>
      e.from_state === s.index &&
      e.kind === "return" &&
      e.admission === "followed",
  );
const plan = (p, hardware, known) => {
  const body = [
    p.opcode,
    0x8f,
    0,
    0x10,
    0x7e,
    0xe2,
    0x20,
    0xeb,
    0x49,
    p.flip,
    0x8f,
    0,
    6,
    0x7e,
    0x22,
    0,
    6,
    0x7e,
    hardware ? 0x40 : 0xdb,
  ];
  const prefix = [...store(0x7e0601, 0xdb), ...store(0x7e0602, 0xdb)];
  if (hardware) prefix.push(...body.flatMap((v, i) => store(0x7e0b00 + i, v)));
  prefix.push(
    0xc2,
    0x20,
    0xa9,
    p.input & 255,
    p.input >>> 8,
    0xe2,
    0x10,
    0xae,
    0x40,
    0x21,
    0xda,
    0x28,
    0xe2,
    0x10,
    p.carry ? 0x38 : 0x18,
  );
  if (known !== undefined) prefix.push(known ? 0xe2 : 0xc2, 0x20);
  const point = hardware ? 0x7e0b00 : 0x808000 + prefix.length;
  const main = hardware
    ? [...prefix, 0xa2, 0, 0x58, 0xd8, 0x18, 0xb8, 0x22, 0, 0x81, 0x80, 0xdb]
    : [...prefix, ...body];
  const pieces = [
    [0x808000, main],
    ...(hardware
      ? [
          [0x808100, [0x6b]],
          [0xb000, [0x5c, 0, 0x0b, 0x7e]],
          [hardware === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
        ]
      : []),
  ];
  return {
    point,
    pieces,
    roots: [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: [],
        interrupt_events: hardware
          ? [{ before_address: 0x808100, kind: hardware }]
          : [],
      },
    ],
  };
};

/** Literal WDC accumulator byte/word outcomes and RAM return paths; no production ALU/decoder imports. */
export async function verifyPackageSnesAccumulatorWidth(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0;
  const run = async (name, p, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of p.pieces)
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-accumulator-width-${name}.smc`);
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
    if (budget === 512) assert.equal(g.termination, "queue-exhausted");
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
  let cutoff;
  for (const p of [
    ...profiles,
    ...["nmi", "irq"].map((hardware) => ({
      ...profiles[0],
      name: hardware,
      hardware,
    })),
    ...[true, false].map((known) => ({
      ...profiles[0],
      name: known ? "inc-byte-control" : "inc-word-control",
      known,
    })),
  ]) {
    const program = plan(p, p.hardware, p.known);
    const g = await run(p.name, program);
    const check = g.states.find(
      (s) => s.status === "mode-condition" && s.address === program.point,
    );
    if (p.known === undefined) {
      assert.ok(check);
      assert.equal(check.cause, "accumulator-width");
      assert.equal(check.flag, "m");
      assert.equal(check.context.m, null);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        [p.opcode],
      );
      assert.deepEqual(check.facts, check.facts_after);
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
      assert.deepEqual(
        g.edges
          .filter((e) => e.from_state === check.index)
          .map((e) => [e.kind, e.admission]),
        [
          ["width-byte", "followed"],
          ["width-word", "followed"],
        ],
      );
    } else assert.equal(check, undefined);
    const ops = at(g, program.point);
    assert.equal(ops.length, p.known === undefined ? 2 : 1);
    for (const s of ops) {
      const [value, carry, negative, zero] = s.context.m ? p.byte : p.word;
      assert.deepEqual(
        [s.facts_after.a_low, s.facts_after.a_high],
        [value & 255, value >>> 8],
      );
      assert.equal(s.instruction.context_after.c, carry);
      assert.equal(s.facts_after.condition_flags.negative, negative);
      assert.equal(s.facts_after.condition_flags.zero, zero);
      assert.equal(s.instruction.context_after.m, s.context.m);
      assert.deepEqual(s.data_reads, []);
      assert.deepEqual(s.ram_writes, []);
      assert.equal(s.data_pointer, null);
      assert.deepEqual(
        s.instruction.source_bytes.map((b) => b.value),
        [p.opcode],
      );
      const spill = at(g, program.point + 1).find(
        (state) => state.context.m === s.context.m,
      );
      assert.ok(spill);
      assert.deepEqual(
        spill.ram_writes.map((i) => {
          const w = g.ram_writes[i];
          return [w.cpu_address, w.value, w.definite];
        }),
        s.context.m
          ? [[0x7e1000, value & 255, true]]
          : [
              [0x7e1000, value & 255, true],
              [0x7e1001, value >>> 8, true],
            ],
      );
    }
    assert.equal(
      g.states.some(
        (s) => s.status === "mode-condition" && s.address === program.point + 1,
      ),
      false,
    );
    const children = at(g, 0x7e0600);
    const rtl = children.find((s) => s.instruction.mnemonic === "RTL");
    if (p.known === true) assert.equal(rtl, undefined);
    else {
      assert.ok(rtl);
      const edge = returned(g, rtl);
      assert.ok(edge);
      const frame = g.call_frames[edge.frame_index];
      assert.equal(frame.kind, "rtl");
      assert.equal(edge.target_address, program.point + 18);
      const b = rtl.instruction.source_bytes[0];
      assert.equal(b.source, "ram");
      const writer = g.ram_writes[b.write_index];
      assert.equal(writer.value, 0x6b);
      assert.equal(g.states[writer.state_index].address, program.point + 10);
    }
    if (p.known !== false) {
      const sibling = children.find((s) => s.instruction.mnemonic !== "RTL");
      assert.ok(sibling);
      assert.equal(
        sibling.instruction.mnemonic,
        ["inc", "dec", "nmi", "irq", "inc-byte-control"].includes(p.name)
          ? "ROR"
          : "STP",
      );
      assert.equal(returned(g, sibling), undefined);
    }
    if (p.hardware) {
      const rti = at(g, program.point + 18).find((s) => returned(g, s));
      assert.ok(rti);
      assert.equal(rti.instruction.mnemonic, "RTI");
      assert.equal(rti.context.m, true);
      assert.equal(rti.instruction.context_after.m, null);
      assert.equal(rti.facts.condition_flags.zero, false);
      assert.equal(returned(g, rti).target_address, 0x808100);
      assert.equal(
        g.call_frames[rtl.facts.frame_index].parent_frame,
        rti.facts.frame_index,
      );
      const resumed = at(g, 0x808100)[0];
      assert.equal(resumed.context.m, null);
      assert.equal(resumed.context.c, false);
      assert.equal(resumed.facts.condition_flags.zero, true);
      assert.equal(resumed.facts.a_low, 0x6b);
      assert.equal(resumed.facts.condition_value, null);
      assert.equal(resumed.facts.condition_compare, null);
      assert.equal(returned(g, resumed).frame_index, 0);
    }
    if (p.name === "inc")
      cutoff = { program, check, word: ops.find((s) => s.context.m === false) };
  }
  for (const boundary of [cutoff.check.index, cutoff.word.index])
    for (const after of [false, true]) {
      const budget = boundary + Number(after);
      const g = await run("inc-cutoff", cutoff.program, budget);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(
        g.ram_writes.some(
          (w) => w.cpu_address === 0x7e1000 || w.cpu_address === 0x7e0600,
        ),
        false,
      );
      if (boundary === cutoff.check.index && after) {
        const check = g.states[boundary];
        assert.equal(check.status, "mode-condition");
        assert.equal(check.cause, "accumulator-width");
        assert.deepEqual(check.facts_after, check.facts);
        assert.ok(
          g.edges
            .filter((e) => e.from_state === check.index)
            .every((e) => g.states[e.to_state].status === "pending"),
        );
      }
    }
  return {
    ok: true,
    workflows,
    programs,
    cutoff_workflows,
    original_unchanged: true,
  };
}
