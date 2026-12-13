import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const asm = (base) => {
  const bytes = [],
    holes = [];
  return {
    bytes,
    emit(...values) {
      const at = base + bytes.length;
      bytes.push(...values);
      return at;
    },
    branch(opcode) {
      const at = base + bytes.length;
      bytes.push(opcode, 0);
      holes.push(bytes.length - 1);
      return at;
    },
    finish() {
      const stop = base + bytes.length;
      bytes.push(0xdb);
      for (const i of holes) bytes[i] = (stop - base - i - 1) & 255;
    },
  };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const op = (g, mnemonic) =>
  g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
const tail = (code, address = 0x7e0600) => {
  const write = code.emit(
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  );
  const call = code.emit(
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  );
  return { write, call };
};
const generated = (g, address = 0x7e0600) => {
  const child = at(g, address);
  assert.equal(child?.instruction.mnemonic, "RTL");
  const source = child.instruction.source_bytes[0];
  assert.equal(source.source, "ram");
  assert.equal(g.ram_writes[source.write_index].value, 0x6b);
  const edge = g.edges.find(
    (e) => e.from_state === child.index && e.kind === "return",
  );
  assert.equal(edge.admission, "followed");
  assert.notEqual(edge.frame_index, null);
};
const unproven = (g, address = 0x7e0600) => {
  assert.equal(at(g, address), undefined);
  assert.ok(
    g.ram_writes.some(
      (w) => w.ram_offset === (address & 0x1ffff) && w.value === null,
    ),
  );
};
const prepareA = (code, zero = false) =>
  code.emit(0xad, 0x40, 0x21, 0x29, zero ? 4 : 1, 0x09, zero ? 0x6b : 0x6a);
const root = (extra = {}) => ({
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
});

function assertMaskedZero(zero, operand, snapshot, width, memoryFlags = false) {
  assert.ok(zero);
  const cell = (table, pair) => (table >>> (2 * pair)) & 3;
  for (let n = 0; n < 2; n++)
    for (let v = 0; v < 2; v++) {
      const flagMask = memoryFlags ? (width ? 0xc0 : 0xc000) : 0,
        flagValue = memoryFlags
          ? (n << (width ? 7 : 15)) | (v << (width ? 6 : 14))
          : 0;
      if (((operand.value ^ flagValue) & operand.known_mask & flagMask) !== 0)
        continue;
      for (let bit = 0; bit < 8; bit++)
        for (let pair = 0; pair < 4; pair++) {
          const mask = (1 << bit) | (width ? 0 : 1 << (bit + 8)),
            a = ((pair & 1) << bit) | (width ? 0 : (pair >>> 1) << (bit + 8));
          if (((a ^ snapshot.value) & snapshot.known_mask & mask) !== 0)
            continue;
          let expected = 0;
          for (let b = 0; b < (width ? 2 : 4); b++) {
            const value =
              ((b & 1) << bit) | (width ? 0 : (b >>> 1) << (bit + 8));
            if (
              ((value ^ operand.value) & operand.known_mask & mask) !== 0 ||
              ((value ^ flagValue) & flagMask & mask) !== 0
            )
              continue;
            expected |= (a & value) === 0 ? 1 : 2;
          }
          let actual;
          if ("kind" in zero && zero.kind === "bit-joint") {
            const entry = zero.tables[bit];
            actual = cell(
              typeof entry === "number" ? entry : entry[bit === 6 ? v : n],
              pair,
            );
          } else {
            const definite = "kind" in zero ? zero.value : 65535,
              possible = "kind" in zero ? zero.value | ~zero.known_mask : 65535;
            actual =
              (a & definite & mask) !== 0
                ? 2
                : (a & possible & mask) !== 0
                  ? 3
                  : 1;
          }
          assert.equal(
            actual,
            expected,
            "Original masked zero term " +
              bit +
              "/" +
              pair +
              "/N" +
              n +
              "/V" +
              v,
          );
        }
    }
}

/** Literal 65C816 programs; expected bytes/branches do not use the production value solver. */
export async function verifyPackageSnesBitPredicates(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0;
  const run = async (name, pieces, roots = [root()], max_work_items = 512) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(code, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-bit-predicate-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items,
    });
    workflows++;
    if (max_work_items === 512) programs++;
    else cutoff_workflows++;
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, max_work_items);
    assert.deepEqual(await readFile(path), bytes);
    const g = evidence.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const s of g.states) {
      if (s.status !== "decoded") continue;
      for (const b of [...s.instruction.source_bytes, ...s.data_reads])
        if (b.file_offset !== undefined)
          assert.equal(bytes[b.file_offset], b.value);
    }
    return g;
  };
  for (const name of [
    "immediate-one",
    "immediate-zero",
    "multi-bit",
    "memory-one",
    "memory-unknown",
    "memory-unknown-nonzero",
    "memory-unknown-zero",
    "tsb",
    "trb",
  ]) {
    const code = asm(0x808000),
      zero = name === "immediate-zero" || name === "memory-unknown-zero";
    if (name === "memory-unknown") code.emit(0xad, 0x40, 0x21, 0x8d, 0, 9);
    else if (name.startsWith("memory-unknown"))
      code.emit(0xad, 0x40, 0x21, 0x29, 1, 0x8d, 0, 9);
    if (name === "tsb" || name === "trb") code.emit(0xa9, 1, 0x8d, 0, 9);
    if (name === "memory-unknown") code.emit(0xad, 0x40, 0x21, 0x29, 1);
    else prepareA(code, name === "immediate-zero");
    const bit = code.emit(
      ...(name === "tsb"
        ? [0x0c, 0, 9]
        : name === "trb"
          ? [0x1c, 0, 9]
          : name.startsWith("memory-unknown")
            ? [0x2c, 0, 9]
            : name === "memory-one"
              ? [0x2c, 0, 0x90]
              : [0x89, name === "multi-bit" ? 3 : zero ? 4 : 1]),
    );
    code.branch(zero ? 0xd0 : 0xf0);
    if (name === "memory-unknown") code.emit(0x09, 0x6a);
    const output = tail(code);
    code.emit(0xdb);
    code.finish();
    const g = await run(name, [
      [0x808000, code.bytes],
      [0x809000, [1]],
    ]);
    if (name === "multi-bit" || name === "memory-unknown-zero") unproven(g);
    else generated(g);
    if (name.startsWith("memory-unknown")) {
      const read = at(g, bit).data_reads[0];
      assert.equal(read.value, null);
      const original = g.ram_writes[read.write_index];
      assert.deepEqual(
        original.byte_facts ?? null,
        name === "memory-unknown"
          ? null
          : {
              known_mask: 0xfe,
              value: 0,
              origin_state: op(g, "AND").index,
              origin_byte: 0,
            },
      );
      assert.equal(original.value, null);
      assertMaskedZero(
        at(g, bit).facts_after.condition_value.zero,
        { known_mask: name === "memory-unknown" ? 0 : 0xfe, value: 0 },
        { known_mask: 0xfe, value: name === "memory-unknown" ? 0 : 0x6a },
        true,
        true,
      );
    }
    if (name === "tsb" || name === "trb") {
      assert.equal(at(g, bit).data_reads[0].value, 1);
      const write = g.ram_writes.find(
        (w) => w.state_index === at(g, bit).index,
      );
      assert.equal(write.value, name === "tsb" ? 0x6b : null);
      assert.equal(at(g, output.write).facts.a_low, 0x6b);
    }
  }
  const split = (base, truncate = false) => {
    const code = asm(base);
    prepareA(code);
    code.emit(0xae, 0x40, 0x21);
    const bit = code.emit(0x89, 1);
    if (truncate) code.emit(0xe2, 0x10);
    const n = code.branch(0x10),
      z = code.branch(0xf0);
    const first = tail(code);
    code.emit(0x8a, 0x29, 0x80, 0x49, 0xeb);
    tail(code, 0x7e0601);
    return { code, bit, n, z, first };
  };
  const selected = split(0x808000);
  selected.code.emit(0xdb);
  selected.code.finish();
  const pieces = [[0x808000, selected.code.bytes]],
    roots = [root()];
  const splitGraph = await run("split-n-z", pieces, roots);
  generated(splitGraph);
  generated(splitGraph, 0x7e0601);
  const predicate = at(splitGraph, selected.bit).facts_after.condition_value;
  assert.equal(predicate.register, "a");
  assert.equal(predicate.negative, false);
  assertMaskedZero(
    predicate.zero,
    { known_mask: 255, value: 1 },
    { known_mask: 0xfe, value: 0x6a },
    true,
  );
  assert.equal(predicate.negative_source.register, "x");
  assert.equal(
    predicate.negative_source.origin_state,
    op(splitGraph, "LDX").index,
  );
  assert.equal(
    at(splitGraph, selected.z).facts_after.register_byte_facts.x_low.known_mask,
    128,
  );
  assert.equal(
    at(splitGraph, selected.z).facts_after.register_byte_facts.x_low.value,
    128,
  );
  for (const address of [selected.bit, selected.n, selected.z]) {
    const boundary = at(splitGraph, address),
      limit = boundary.index + 1;
    const g = await run("split-n-z", pieces, roots, limit);
    assert.equal(g.termination, "work-limit");
    assert.equal(g.coverage.examined_states, limit);
    assert.equal(g.ram_writes.length, 0);
    assert.equal(
      g.edges.some((e) => e.kind === "return"),
      false,
    );
    const pending = g.states.find(
      (s) =>
        s.status === "pending" &&
        s.address === boundary.instruction.next_address,
    );
    assert.ok(pending);
    assert.equal(
      pending.facts.condition_flags.negative,
      address === selected.bit ? null : true,
    );
  }
  for (const kind of ["nmi", "irq"]) {
    const h = split(0x00b000);
    h.code.emit(0xe0, 0);
    const rti = h.code.emit(0x40);
    h.code.finish();
    const g = await run(
      `split-${kind}-rti`,
      [
        [0x808000, [0xa9, 0, 0x22, 0, 0x81, 0x80, 0xdb]],
        [0x808100, [0x10, 1, 0xdb, 0x6b]],
        [kind === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
        [0xb000, h.code.bytes],
      ],
      [root({ interrupt_events: [{ before_address: 0x808100, kind }] })],
    );
    generated(g);
    generated(g, 0x7e0601);
    const ret = at(g, rti),
      resumed = at(g, 0x808100);
    assert.equal(ret.facts.condition_flags.negative, true);
    assert.equal(ret.facts.condition_flags.zero, false);
    assert.equal(resumed.facts.condition_flags.negative, false);
    assert.equal(resumed.facts.condition_flags.zero, true);
    assert.equal(resumed.facts.condition_value, null);
    assert.equal(resumed.facts.register_byte_facts.x_low.known_mask, 128);
    assert.equal(resumed.facts.register_byte_facts.x_low.value, 128);
    for (const address of [rti, 0x808103])
      assert.ok(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.from_state === at(g, address).index &&
            e.admission === "followed",
        ),
      );
    assert.equal(at(g, 0x808006).instruction.mnemonic, "STP");
  }
  {
    const code = asm(0x808000);
    code.emit(
      0xc2,
      0x20,
      0xa9,
      0,
      0xff,
      0xe2,
      0x20,
      0xad,
      0x40,
      0x21,
      0x29,
      0x80,
      0xc2,
      0x20,
    );
    const bit = code.emit(0x89, 0, 0x80);
    code.branch(0x10);
    const flip = code.emit(0x49, 0xeb, 0xff);
    tail(code);
    code.emit(0xdb);
    code.finish();
    const g = await run("older-byte-n-word-bit", [[0x808000, code.bytes]]);
    assert.equal(at(g, bit).facts.condition_value.width, true);
    assert.equal(at(g, flip).facts.a_low, 128);
    assert.equal(at(g, flip).facts.a_high, 255);
    generated(g);
  }
  for (const retired of [false, true]) {
    const code = asm(0x808000);
    code.emit(0x7b);
    const bit = code.emit(0x2c, 0, 0x90);
    if (retired) code.emit(0xe2, 0x20);
    code.branch(0xf0);
    const flip = code.emit(...(retired ? [0x49, 0x6b] : [0x49, 0x6b, 1]));
    tail(code);
    code.emit(0xdb);
    code.finish();
    const g = await run(
      `unknown-m-${retired ? "retired" : "qualified"}`,
      [
        [0x808000, code.bytes],
        [0x809000, [0, 1]],
      ],
      [
        root({
          initial_cpu: { e: false, m: null, x: true, c: false },
          initial_direct_page: 0x100,
        }),
      ],
    );
    const checkpoint = g.states.find(
      (s) => s.status === "mode-condition" && s.address === bit,
    );
    assert.equal(checkpoint.cause, "operand-width");
    assert.equal(checkpoint.flag, "m");
    for (const narrow of [true, false]) {
      const state = g.states.find(
        (s) =>
          s.status === "decoded" && s.address === bit && s.context.m === narrow,
      );
      assert.deepEqual(
        state.data_reads.map((b) => b.value),
        narrow ? [0] : [0, 1],
      );
      assert.equal(state.facts_after.condition_flags.zero, narrow);
    }
    assert.equal(at(g, flip).context.m, retired);
    generated(g);
  }
  {
    const p = split(0x808000, true);
    p.code.emit(0xdb);
    p.code.finish();
    const g = await run(
      "truncated-x-n",
      [[0x808000, p.code.bytes]],
      [root({ initial_cpu: { e: false, m: true, x: false, c: false } })],
    );
    generated(g);
    unproven(g, 0x7e0601);
    assert.equal(
      op(g, "SEP").facts_after.condition_value?.negative_source,
      undefined,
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
