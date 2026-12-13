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
const unknownM = (high = 0x6b) => [
  0xc2,
  0x20,
  0xa9,
  0xea,
  high,
  0xe2,
  0x10,
  0xae,
  0x40,
  0x21,
  0xda,
  0x28,
  0xe2,
  0x10,
];
const statesAt = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const stateAt = (g, address, narrow) => {
  const s = statesAt(g, address).find((s) => s.context.m === narrow);
  assert.ok(
    s,
    `Missing ${narrow ? "byte" : "word"} state $${address.toString(16)}`,
  );
  return s;
};
const returns = (g, state) =>
  g.edges.filter(
    (e) =>
      e.from_state === state.index &&
      e.kind === "return" &&
      e.admission === "followed",
  );
const checkpointAt = (g, address) => {
  const s = g.states.find(
    (s) => s.status === "mode-condition" && s.address === address,
  );
  assert.ok(s, `Missing operand checkpoint $${address.toString(16)}`);
  assert.equal(s.cause, "operand-width");
  assert.equal(s.flag, "m");
  assert.equal(s.context.m, null);
  assert.equal(s.facts.ram_version, s.facts_after.ram_version);
  assert.deepEqual(s.facts_after, s.facts);
  assert.equal(
    g.ram_writes.some((w) => w.state_index === s.index),
    false,
  );
  for (const kind of ["width-byte", "width-word"])
    assert.ok(
      g.edges.some(
        (e) =>
          e.from_state === s.index &&
          e.kind === kind &&
          e.admission === "followed",
      ),
    );
  return s;
};
const child = (g, address, narrow, op) => {
  const s = stateAt(g, address, narrow);
  assert.equal(s.instruction.mnemonic, op);
  const b = s.instruction.source_bytes[0];
  assert.equal(b.source, "ram");
  assert.equal(g.ram_writes[b.write_index].value, b.value);
  return s;
};

/** Literal concrete-width counterexamples, including a RAM handler and an actual WRAM-port read. */
export async function verifyPackageSnesMemoryWidth(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0;
  const run = async (
    name,
    code,
    extra = {},
    pieces = [],
    max_work_items = 512,
  ) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of [[0x808000, code], ...pieces])
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-memory-width-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: [],
        interrupt_events: [],
        ...extra,
      },
    ];
    const e = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items,
    });
    workflows++;
    if (max_work_items === 512) programs++;
    else cutoff_workflows++;
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, roots);
    assert.equal(e.parameters.max_work_items, max_work_items);
    assert.deepEqual(await readFile(path), original);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    if (max_work_items === 512) assert.equal(g.termination, "queue-exhausted");
    for (const s of g.states)
      for (const b of [
        ...("source_bytes" in s ? s.source_bytes : []),
        ...(s.status === "decoded" ? s.instruction.source_bytes : []),
        ...("data_reads" in s ? s.data_reads : []),
        ...("data_pointer" in s && s.data_pointer !== null
          ? s.data_pointer.source_bytes
          : []),
      ])
        if (b.file_offset !== undefined)
          assert.equal(original[b.file_offset], b.value);
    return g;
  };
  for (const larger of [false, true]) {
    const code = [
      0x7b, 0xcd, 0, 0x90, 0xb0, 12, 0x49, 0x6b, 1, 0x8f, 0, 6, 0x7e, 0x22, 0,
      6, 0x7e, 0xdb, 0xdb,
    ];
    const g = await run(
      larger ? "larger" : "same",
      code,
      {
        initial_cpu: { e: false, m: null, x: true, c: false },
        initial_direct_page: 0x100,
      },
      [[0x809000, [0, larger ? 2 : 1]]],
    );
    const check = checkpointAt(g, 0x808001);
    assert.equal(check.source_bytes.length, 3);
    for (const narrow of [true, false]) {
      const s = stateAt(g, 0x808001, narrow);
      assert.deepEqual(
        s.data_reads.map((b) => b.value),
        narrow ? [0] : [0, larger ? 2 : 1],
      );
      assert.equal(s.instruction.context_after.c, narrow || !larger);
    }
    if (larger) {
      assert.equal(returns(g, child(g, 0x7e0600, false, "RTL")).length, 1);
      assert.equal(
        statesAt(g, 0x7e0600).some((s) => s.context.m === true),
        false,
      );
    } else {
      assert.equal(statesAt(g, 0x7e0600).length, 0);
      assert.equal(g.ram_writes.length, 0);
    }
  }
  let cut;
  for (const name of ["store", "rmw", "indirect", "nmi", "irq"]) {
    const hardware = name === "nmi" || name === "irq";
    const seed =
      name === "rmw"
        ? [
            ...store(0x7e0600, 255),
            ...store(0x7e0601, 0x6a),
            ...store(0x7e0602, 0xdb),
          ]
        : [...store(0x7e0601, 0xdb)];
    if (name === "indirect")
      seed.push(...store(0x7e0000, 0), ...store(0x7e0001, 6));
    const body = hardware
      ? [0x8f, 0, 6, 0x7e, 0x22, 0, 6, 0x7e, 0x40]
      : name === "rmw"
        ? [0xee, 0, 6, 0x22, 1, 6, 0x7e, 0xdb]
        : [
            ...(name === "indirect" ? [0x92, 0] : [0x8f, 0, 6, 0x7e]),
            0x22,
            0,
            6,
            0x7e,
            0xdb,
          ];
    if (hardware) seed.push(...body.flatMap((v, i) => store(0x7e0b00 + i, v)));
    const prefix = [...seed, ...unknownM()];
    const address = hardware ? 0x7e0b00 : 0x808000 + prefix.length;
    const code = hardware
      ? [...prefix, 0xa2, 0, 0x58, 0xd8, 0x18, 0xb8, 0x22, 0, 0x81, 0x80, 0xdb]
      : [...prefix, ...body];
    const extra = {
      ...(name === "indirect" ? { initial_data_bank: 0x7e } : {}),
      ...(hardware
        ? { interrupt_events: [{ before_address: 0x808100, kind: name }] }
        : {}),
    };
    const pieces = hardware
      ? [
          [0x808100, [0x6b]],
          [0xb000, [0x5c, 0, 0x0b, 0x7e]],
          [name === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
        ]
      : [];
    const g = await run(name, code, extra, pieces);
    const check = checkpointAt(g, address);
    assert.equal(
      check.source_bytes.length,
      name === "indirect" ? 2 : name === "rmw" ? 3 : 4,
    );
    const byte = stateAt(g, address, true),
      word = stateAt(g, address, false);
    assert.notEqual(byte.facts_after.ram_version, word.facts_after.ram_version);
    const writes = (s) =>
      s.ram_writes.map((i) => {
        const w = g.ram_writes[i];
        return [w.cpu_address, w.value, w.definite, w.byte_index];
      });
    if (name === "rmw") {
      assert.deepEqual(
        byte.data_reads.map((b) => b.value),
        [255],
      );
      assert.deepEqual(
        word.data_reads.map((b) => b.value),
        [255, 0x6a],
      );
      assert.deepEqual(writes(byte), [[0x600, 0, true, 0]]);
      assert.deepEqual(writes(word), [
        [0x601, 0x6b, true, 1],
        [0x600, 0, true, 0],
      ]);
      child(g, 0x7e0601, true, "ROR");
    } else {
      assert.deepEqual(writes(byte), [[0x7e0600, 0xea, true, 0]]);
      assert.deepEqual(writes(word), [
        [0x7e0600, 0xea, true, 0],
        [0x7e0601, 0x6b, true, 1],
      ]);
      child(g, 0x7e0601, true, "STP");
    }
    const rtl = child(g, 0x7e0601, false, "RTL");
    assert.equal(returns(g, rtl).length, 1);
    assert.equal(returns(g, stateAt(g, 0x7e0601, true)).length, 0);
    if (name === "indirect")
      for (const s of [byte, word]) {
        assert.equal(s.data_pointer.value, 0x600);
        assert.deepEqual(
          s.data_pointer.source_bytes.map((b) => b.cpu_address),
          [0, 1],
        );
      }
    if (hardware) {
      const rti = statesAt(g, address + 8).find(
        (s) => returns(g, s).length > 0,
      );
      assert.ok(rti);
      assert.equal(rti.instruction.mnemonic, "RTI");
      assert.equal(rti.context.m, false);
      assert.equal(rti.instruction.context_after.m, null);
      assert.equal(returns(g, rti)[0].target_address, 0x808100);
      const resumed = statesAt(g, 0x808100).find(
        (s) => s.facts.interrupt_event_index === 1,
      );
      assert.ok(resumed);
      assert.equal(resumed.context.m, null);
      assert.equal(returns(g, resumed).length, 1);
      const entry = g.states.find((s) => s.status === "interrupt-entry");
      assert.equal(entry.context.m, null);
      assert.equal(
        g.call_frames[rtl.facts.frame_index].parent_frame,
        rti.facts.frame_index,
      );
      assert.equal(rti.facts.frame_index, 1);
      assert.equal(resumed.facts.frame_index, 0);
    }
    if (name === "store") cut = { code, extra, pieces, g, check, word };
  }
  {
    const prefix = [
      ...store(0x7e0600, 0x6b),
      ...store(0x2181, 0),
      ...store(0x2182, 6),
      ...store(0x2183, 0),
      ...unknownM(0xdb),
    ];
    const address = 0x808000 + prefix.length;
    const g = await run("port", [
      ...prefix,
      0xad,
      0x7f,
      0x21,
      0xe2,
      0x20,
      0xeb,
      0x8f,
      1,
      6,
      0x7e,
      0x22,
      1,
      6,
      0x7e,
      0xdb,
    ]);
    const check = checkpointAt(g, address);
    assert.equal(check.facts.wram_address_low, 0);
    for (const narrow of [true, false]) {
      const s = stateAt(g, address, narrow);
      assert.deepEqual(
        s.data_reads.map((b) => b.cpu_address),
        narrow ? [0x217f] : [0x217f, 0x2180],
      );
      assert.equal(s.facts_after.wram_address_low, narrow ? 0 : 1);
      if (!narrow) {
        assert.equal(s.data_reads[1].source, "wram-port");
        assert.equal(s.data_reads[1].value, 0x6b);
      }
    }
    const children = statesAt(g, 0x7e0601);
    assert.ok(children.some((s) => s.instruction.mnemonic === "STP"));
    assert.ok(
      children.some(
        (s) => s.instruction.mnemonic === "RTL" && returns(g, s).length === 1,
      ),
    );
  }
  for (const boundary of [cut.check.index, cut.word.index])
    for (const after of [false, true]) {
      const budget = boundary + Number(after);
      const g = await run(
        "store-cutoff",
        cut.code,
        cut.extra,
        cut.pieces,
        budget,
      );
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      if (boundary === cut.check.index)
        assert.equal(
          g.ram_writes.some((w) => w.cpu_address === 0x7e0600),
          false,
        );
      if (boundary === cut.check.index && after) {
        const check = g.states.find((s) => s.index === boundary);
        assert.equal(check.status, "mode-condition");
        const edges = g.edges.filter((e) => e.from_state === check.index);
        assert.deepEqual(edges.map((e) => e.kind).sort(), [
          "width-byte",
          "width-word",
        ]);
        assert.ok(
          edges.every(
            (e) =>
              e.admission === "followed" &&
              g.states[e.to_state].status === "pending",
          ),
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
