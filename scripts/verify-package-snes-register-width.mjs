import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const profiles = [
  {
    name: "txa",
    opcode: 0x8a,
    flag: "m",
    register: "a",
    byte: 0x1200,
    word: 0x1300,
  },
  {
    name: "tya",
    opcode: 0x98,
    flag: "m",
    register: "a",
    byte: 0x1200,
    word: 0x1300,
  },
  {
    name: "tax",
    opcode: 0xaa,
    flag: "x",
    register: "x",
    byte: 0,
    word: 0x1300,
  },
  {
    name: "tay",
    opcode: 0xa8,
    flag: "x",
    register: "y",
    byte: 0,
    word: 0x1300,
  },
  {
    name: "txy",
    opcode: 0x9b,
    flag: "x",
    register: "y",
    byte: 0x80,
    word: 0x80,
    sign: true,
  },
  {
    name: "tyx",
    opcode: 0xbb,
    flag: "x",
    register: "x",
    byte: 0x80,
    word: 0x80,
    sign: true,
  },
  {
    name: "tsx",
    opcode: 0xba,
    flag: "x",
    register: "x",
    byte: 0xf0,
    word: 0x1ff0,
    stack: true,
  },
  {
    name: "inx",
    opcode: 0xe8,
    flag: "x",
    register: "x",
    byte: 0,
    word: 0x100,
    step: true,
  },
  {
    name: "iny",
    opcode: 0xc8,
    flag: "x",
    register: "y",
    byte: 0,
    word: 0x100,
    step: true,
  },
  {
    name: "dex",
    opcode: 0xca,
    flag: "x",
    register: "x",
    byte: 0xff,
    word: 0xffff,
    step: true,
  },
  {
    name: "dey",
    opcode: 0x88,
    flag: "x",
    register: "y",
    byte: 0xff,
    word: 0xffff,
    step: true,
  },
  {
    name: "mvn",
    opcode: 0x54,
    flag: "x",
    block: true,
    start: 0xff,
    secondByte: 0,
    secondWord: 0x100,
    resultByte: 1,
    resultWord: 0x101,
  },
  {
    name: "mvp",
    opcode: 0x44,
    flag: "x",
    block: true,
    start: 0,
    secondByte: 0xff,
    secondWord: 0xffff,
    resultByte: 0xfe,
    resultWord: 0xfffe,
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
const register = (facts, name) =>
  name === "a" ? facts.a_low | (facts.a_high << 8) : facts[`${name}_value`];
const plan = (p, hardware, known) => {
  const child = p.block ? 0x7f0000 | p.secondWord : 0x7e0600;
  const prefix = [...store(0x7e0601, 0xdb), ...store(0x7e0602, 0xdb)];
  let body, writerOffset;
  if (p.block) {
    prefix.push(
      ...store(0x7e0000 | p.start, 0xea),
      ...store(0x7e0000 | p.secondByte, 0xdb),
      ...store(0x7e0000 | p.secondWord, 0x6b),
      ...store(child, 0xdb),
    );
    body = [
      p.opcode,
      0x7f,
      0x7e,
      0x22,
      child & 255,
      (child >>> 8) & 255,
      child >>> 16,
      0xdb,
    ];
  } else if (p.sign) {
    body = [
      p.opcode,
      0x10,
      1,
      0xdb,
      0xe2,
      0x20,
      0xa9,
      0x6b,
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
    writerOffset = 8;
  } else if (p.flag === "m") {
    body = [
      p.opcode,
      0x8f,
      0,
      0x10,
      0x7e,
      0xe2,
      0x20,
      0xeb,
      0x49,
      0x78,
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
    writerOffset = 10;
  } else {
    body = [
      p.opcode,
      p.register === "x" ? 0x8e : 0x8c,
      0,
      0x10,
      0xc2,
      0x20,
      p.register === "x" ? 0x8a : 0x98,
      0xeb,
      0xe2,
      0x20,
      ...(p.step || p.stack ? [0x29, 1] : []),
      0x49,
      p.step || p.stack ? 0x6a : 0x78,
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
    writerOffset = p.step || p.stack ? 14 : 12;
  }
  if (hardware) prefix.push(...body.flatMap((v, i) => store(0x7e0b00 + i, v)));
  if (p.flag === "m")
    prefix.push(
      0xc2,
      0x20,
      0xa9,
      0,
      0x12,
      0xae,
      0x40,
      0x21,
      0xda,
      0x28,
      0xc2,
      0x10,
      p.name === "tya" ? 0xa0 : 0xa2,
      0,
      0x13,
    );
  else if (p.name === "tax" || p.name === "tay")
    prefix.push(
      0xc2,
      0x20,
      0xa9,
      0,
      0x13,
      0xac,
      0x40,
      0x21,
      0x5a,
      0x28,
      0xc2,
      0x20,
    );
  else {
    if (p.step || p.sign || p.block)
      prefix.push(
        p.sign
          ? p.opcode === 0xbb
            ? 0xa0
            : 0xa2
          : p.register === "y"
            ? 0xa0
            : 0xa2,
        p.block
          ? p.start
          : p.sign
            ? 0x80
            : [0xe8, 0xc8].includes(p.opcode)
              ? 255
              : 0,
      );
    if (p.block) prefix.push(0xa0, p.start);
    prefix.push(0xad, 0x40, 0x21, 0x48, 0x28, 0xc2, 0x20);
    if (p.block) prefix.push(0xa9, 1, 0);
  }
  prefix.push(0x18);
  if (known !== undefined)
    prefix.push(known ? 0xe2 : 0xc2, p.flag === "m" ? 0x20 : 0x10);
  const point = hardware ? 0x7e0b00 : 0x808000 + prefix.length;
  const main = hardware
    ? [...prefix, 0x58, 0xd8, 0xb8, 0x22, 0, 0x81, 0x80, 0xdb]
    : [...prefix, ...body];
  return {
    point,
    child,
    writer: writerOffset === undefined ? null : point + writerOffset,
    continuation: point + body.length - 1,
    pieces: [
      [0x808000, main],
      ...(hardware
        ? [
            [0x808100, [0x6b]],
            [0xb000, [0x5c, 0, 0x0b, 0x7e]],
            [hardware === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
          ]
        : []),
    ],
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

/** Literal destination-width results, copy addresses and protected returns; no production CPU/dataflow imports. */
export async function verifyPackageSnesRegisterWidth(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0,
    cutoff;
  const run = async (name, p, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of p.pieces)
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-register-width-${name}.smc`);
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
  for (const p of [
    ...profiles,
    { ...profiles[0], name: "nmi", hardware: "nmi" },
    { ...profiles[7], name: "irq", hardware: "irq" },
    ...[true, false].map((known) => ({
      ...profiles[0],
      name: `txa-${known ? "byte" : "word"}-control`,
      known,
    })),
  ]) {
    const program = plan(p, p.hardware, p.known),
      g = await run(p.name, program);
    const check = g.states.find(
      (s) => s.status === "mode-condition" && s.address === program.point,
    );
    if (p.known === undefined) {
      assert.ok(check, p.name);
      assert.equal(check.cause, "register-width");
      assert.equal(check.flag, p.flag);
      assert.equal(check.context[p.flag], null);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        p.block ? [p.opcode, 0x7f, 0x7e] : [p.opcode],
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
    assert.equal(
      ops.length,
      p.block ? 4 : p.known === undefined ? 2 : 1,
      p.name,
    );
    for (const s of ops) {
      const narrow = s.context[p.flag];
      assert.notEqual(narrow, null);
      assert.equal(s.instruction.context_after.c, false);
      if (p.block) continue;
      const value = narrow ? p.byte : p.word;
      if (p.register === "a")
        assert.deepEqual(
          [s.facts_after.a_low, s.facts_after.a_high],
          [value & 255, value >>> 8],
        );
      else assert.equal(register(s.facts_after, p.register), value, p.name);
      assert.equal(
        s.facts_after.condition_flags.negative,
        (value & (narrow ? 128 : 32768)) !== 0,
      );
      assert.equal(
        s.facts_after.condition_flags.zero,
        (value & (narrow ? 255 : 65535)) === 0,
      );
      assert.deepEqual(s.data_reads, []);
      assert.deepEqual(s.ram_writes, []);
      assert.equal(s.data_pointer, null);
      if (p.stack)
        assert.deepEqual(s.facts_after.stack_pointer_copies.x, {
          width: narrow ? 8 : 16,
          offset: 0,
          origin_state: s.index,
        });
      if (!p.sign) {
        const spill = at(g, program.point + 1).find(
          (t) => t.context[p.flag] === narrow,
        );
        assert.ok(spill);
        assert.deepEqual(
          spill.ram_writes.map((i) => [
            g.ram_writes[i].ram_offset,
            g.ram_writes[i].value,
            g.ram_writes[i].definite,
          ]),
          narrow
            ? [[0x1000, value & 255, true]]
            : [
                [0x1000, value & 255, true],
                [0x1001, value >>> 8, true],
              ],
        );
      }
    }
    if (p.block) {
      for (const narrow of [true, false]) {
        const steps = ops.filter((s) => s.context.x === narrow);
        assert.deepEqual(
          steps.map((s) => s.data_reads[0].cpu_address),
          [
            0x7e0000 | p.start,
            0x7e0000 | (narrow ? p.secondByte : p.secondWord),
          ],
        );
        assert.deepEqual(
          steps.flatMap((s) =>
            s.ram_writes.map((i) => [
              g.ram_writes[i].cpu_address,
              g.ram_writes[i].value,
            ]),
          ),
          [
            [0x7f0000 | p.start, 0xea],
            [
              0x7f0000 | (narrow ? p.secondByte : p.secondWord),
              narrow ? 0xdb : 0x6b,
            ],
          ],
        );
        const last = steps[1];
        assert.equal(
          last.facts_after.x_value,
          narrow ? p.resultByte : p.resultWord,
        );
        assert.equal(
          last.facts_after.y_value,
          narrow ? p.resultByte : p.resultWord,
        );
        assert.deepEqual(
          [last.facts_after.a_low, last.facts_after.a_high],
          [255, 255],
        );
      }
    }
    const rtl = at(g, program.child).find(
      (s) => s.instruction.mnemonic === "RTL",
    );
    if (p.known === true) assert.equal(rtl, undefined);
    else {
      assert.ok(rtl, p.name);
      const edge = returned(g, rtl);
      assert.ok(edge);
      assert.equal(edge.target_address, program.continuation);
      assert.equal(g.call_frames[edge.frame_index].kind, "rtl");
      const b = rtl.instruction.source_bytes[0];
      assert.equal(b.source, "ram");
      const writer = g.ram_writes[b.write_index];
      assert.equal(writer.value, 0x6b);
      assert.equal(
        g.states[writer.state_index].address,
        p.block ? program.point : program.writer,
      );
    }
    if (p.hardware) {
      const rti = at(g, program.continuation).find((s) => returned(g, s));
      assert.ok(rti);
      assert.equal(rti.instruction.mnemonic, "RTI");
      assert.equal(returned(g, rti).target_address, 0x808100);
      assert.equal(
        g.call_frames[rtl.facts.frame_index].parent_frame,
        rti.facts.frame_index,
      );
      assert.equal(rti.instruction.context_after[p.flag], null);
      const resumed = at(g, 0x808100)[0];
      assert.equal(resumed.context[p.flag], null);
      assert.equal(resumed.facts.a_low, 0x6b);
      assert.equal(resumed.facts.condition_value, null);
      assert.equal(resumed.facts.condition_compare, null);
      assert.equal(returned(g, resumed).frame_index, 0);
    }
    for (const s of g.states)
      for (const f of [s.facts, ...("facts_after" in s ? [s.facts_after] : [])])
        if (f.condition_value !== null) {
          assert.equal(typeof f.condition_value.width, "boolean");
          assert.equal("width_flag" in f.condition_value, false);
        }
    if (p.name === "txa")
      cutoff = { program, check, word: ops.find((s) => s.context.m === false) };
  }
  for (const boundary of [cutoff.check.index, cutoff.word.index])
    for (const after of [false, true]) {
      const budget = boundary + Number(after),
        g = await run("txa-cutoff", cutoff.program, budget);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(
        g.ram_writes.some(
          (w) => w.cpu_address === 0x7e1000 || w.cpu_address === 0x7e0600,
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
