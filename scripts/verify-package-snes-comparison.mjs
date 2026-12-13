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
    emit(...v) {
      const at = base + bytes.length;
      bytes.push(...v);
      return at;
    },
    branch(op) {
      const at = base + bytes.length;
      bytes.push(op, 0);
      holes.push(bytes.length - 1);
      return at;
    },
    finish() {
      const stop = base + bytes.length;
      bytes.push(0xdb);
      for (const i of holes) bytes[i] = stop - base - i - 1;
    },
  };
};
const store = (at, v) => [0xa9, v, 0x8f, at & 255, (at >>> 8) & 255, at >>> 16];
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const generated = (g, address = 0x7e0600) => {
  const child = at(g, address);
  assert.equal(child?.instruction.mnemonic, "RTL");
  const b = child.instruction.source_bytes[0];
  assert.equal(b.source, "ram");
  assert.equal(g.ram_writes[b.write_index].value, 0x6b);
  assert.ok(
    g.edges.some(
      (e) =>
        e.from_state === child.index &&
        e.kind === "return" &&
        e.admission === "followed",
    ),
  );
};
const roots = (extra = {}) => [
  {
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  },
];
const tail = (c) => {
  const write = c.emit(0x8f, 0, 6, 0x7e),
    call = c.emit(0x22, 0, 6, 0x7e);
  return { write, call };
};
const basic = (name) => {
  const hardware = name === "nmi" || name === "irq",
    c = asm(hardware ? 0x7e0900 : 0x808000);
  const reg =
    name === "cmp" || name === "word" || name === "bit-preserves-n"
      ? "a"
      : name === "cpy"
        ? "y"
        : "x";
  if (name === "word") c.emit(0xc2, 0x20);
  if (name === "truncated-x") c.emit(0xc2, 0x10);
  c.emit(reg === "a" ? 0xad : reg === "x" ? 0xae : 0xac, 0x40, 0x21);
  const compare = c.emit(
    ...(name === "word"
      ? [0xc9, 0, 0x80]
      : name === "truncated-x"
        ? [0xe0, 0, 0x80]
        : [reg === "a" ? 0xc9 : reg === "x" ? 0xe0 : 0xc0, 0x80]),
  );
  let replaced;
  if (name === "clc" || name === "negative-after-clc") replaced = c.emit(0x18);
  if (name === "rep-c") replaced = c.emit(0xc2, 1);
  if (name === "nz-preserves-c") replaced = c.emit(0xad, 0x40, 0x21);
  if (name === "truncated-x") replaced = c.emit(0xe2, 0x10);
  if (name === "bit-preserves-n") {
    replaced = c.emit(0x89, 0x80);
    c.branch(0xf0);
  }
  const branch = c.branch(
    name === "clc" || name === "rep-c"
      ? 0xb0
      : name === "negative-after-clc"
        ? 0x10
        : 0x90,
  );
  if (reg !== "a") c.emit(reg === "x" ? 0x8a : 0x98);
  if (name === "word") c.emit(0xe2, 0x20, 0xeb);
  c.emit(0x29, 0x80, 0x49, name === "negative-after-clc" ? 0x6b : 0xeb);
  const output = tail(c),
    ret = c.emit(hardware ? 0x40 : 0xdb);
  c.finish();
  if (!hardware)
    return {
      pieces: [[0x808000, c.bytes]],
      roots: roots(),
      compare,
      branch,
      replaced,
      ...output,
      ret,
    };
  const prefix = c.bytes.flatMap((v, i) => store(0x7e0900 + i, v));
  prefix.push(0xa9, 0, 0x22, 0, 0x81, 0x80, 0xdb);
  return {
    pieces: [
      [0x808000, prefix],
      [0x808100, [0x6b]],
      [0x80b000, [0x5c, 0, 9, 0x7e]],
      [name === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
    ],
    roots: roots({
      interrupt_events: [{ before_address: 0x808100, kind: name }],
    }),
    compare,
    branch,
    replaced,
    ...output,
    ret,
    resume: 0x808100,
    continuation: 0x808000 + prefix.length - 1,
  };
};

/** Literal comparison programs and native/MCP/CLI evidence assertions; no production solver imports. */
export async function verifyPackageSnesComparison(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0;
  const run = async (name, p, max_work_items = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of p.pieces)
      original.set(code, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-comparison-${name}.smc`);
    await writeFile(path, original);
    const e = await invoke("discover-snes-code", {
      path,
      roots: p.roots,
      max_work_items,
    });
    workflows++;
    if (max_work_items === 512) programs++;
    else cutoff_workflows++;
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, p.roots);
    assert.equal(e.parameters.max_work_items, max_work_items);
    assert.deepEqual(await readFile(path), original);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const s of g.states)
      if (s.status === "decoded")
        for (const b of [...s.instruction.source_bytes, ...s.data_reads])
          if (b.file_offset !== undefined)
            assert.equal(original[b.file_offset], b.value);
    return g;
  };
  let cut;
  for (const name of [
    "cmp",
    "cpx",
    "cpy",
    "word",
    "nmi",
    "irq",
    "clc",
    "rep-c",
    "nz-preserves-c",
    "negative-after-clc",
    "bit-preserves-n",
    "truncated-x",
  ]) {
    const p = basic(name),
      g = await run(name, p);
    if (["clc", "rep-c", "truncated-x"].includes(name)) {
      assert.equal(at(g, 0x7e0600), undefined);
      assert.equal(at(g, p.write).facts.a_low, null);
    } else generated(g);
    const comparison = at(g, p.compare).facts_after.condition_compare;
    assert.equal(
      comparison.register,
      name === "cmp" || name === "word" || name === "bit-preserves-n"
        ? "a"
        : name === "cpy"
          ? "y"
          : "x",
    );
    assert.equal(comparison.active_flags.carry, true);
    if (name === "clc" || name === "rep-c")
      assert.equal(
        at(g, p.replaced).facts_after.condition_compare.active_flags.carry,
        false,
      );
    if (name === "nz-preserves-c")
      assert.deepEqual(
        at(g, p.replaced).facts_after.condition_compare.active_flags,
        { negative: false, zero: false, carry: true },
      );
    if (name === "bit-preserves-n") {
      assert.equal(
        at(g, p.replaced).facts_after.condition_compare.active_flags.zero,
        false,
      );
      assert.ok(
        g.edges.some(
          (e) =>
            e.from_state === at(g, p.branch).index &&
            e.kind === "branch-taken" &&
            e.admission === "excluded",
        ),
      );
      assert.equal(at(g, p.branch).facts.condition_flags.negative, false);
    }
    if (name === "nmi" || name === "irq") {
      const resumed = at(g, p.resume);
      assert.equal(resumed.context.c, false);
      assert.equal(resumed.facts.condition_compare, null);
      assert.equal(resumed.facts.condition_flags.negative, false);
      assert.equal(resumed.facts.condition_flags.zero, true);
      assert.equal(resumed.facts.register_byte_facts.x_low.known_mask, 128);
      assert.equal(resumed.facts.register_byte_facts.x_low.value, 128);
      for (const address of [p.ret, p.resume])
        assert.ok(
          g.edges.some(
            (e) =>
              e.from_state === at(g, address).index &&
              e.kind === "return" &&
              e.admission === "followed",
          ),
        );
      assert.equal(at(g, p.continuation).instruction.mnemonic, "STP");
    }
    if (name === "cpx") cut = { p, g };
  }
  for (const impossible of [false, true]) {
    const c = asm(0x808000);
    c.emit(0xad, 0x40, 0x21, 0x29, 1, 0x8d, 0, 9, 0xad, 0x41, 0x21, 0x29, 1);
    const compare = c.emit(0xcd, 0, 9);
    c.branch(impossible ? 0xb0 : 0x90);
    const zero = c.branch(impossible ? 0xd0 : 0xf0);
    c.emit(0x09, 0x6a);
    const out = tail(c);
    c.emit(0xdb);
    c.finish();
    const p = {
      pieces: [[0x808000, c.bytes]],
      roots: roots(),
      compare,
      ...out,
    };
    const g = await run(impossible ? "impossible-cz" : "partial-cz", p);
    if (impossible) {
      assert.equal(at(g, p.write), undefined);
      assert.ok(
        g.edges.some(
          (e) =>
            e.from_state === at(g, zero).index &&
            e.kind === "branch-not-taken" &&
            e.admission === "excluded",
        ),
      );
    } else {
      generated(g);
      assert.equal(at(g, zero).context.c, true);
      assert.equal(at(g, p.write).facts.a_low, 0x6b);
    }
    const read = at(g, compare).data_reads[0],
      writer = g.ram_writes[read.write_index];
    assert.equal(read.value, null);
    assert.equal(writer.value, null);
    assert.equal(writer.byte_facts.known_mask, 254);
  }
  for (const retired of [false, true]) {
    const c = asm(0x808000);
    c.emit(0x7b);
    const compare = c.emit(0xcd, 0, 0x90);
    if (retired) c.emit(0xe2, 0x20);
    c.branch(0xb0);
    const flip = c.emit(...(retired ? [0x49, 0x6b] : [0x49, 0x6b, 1]));
    tail(c);
    c.emit(0xdb);
    c.finish();
    const p = {
      pieces: [
        [0x808000, c.bytes],
        // A=$0100: word CMP $0200 can take C=false; byte CMP $00 cannot.
        [0x809000, [0, 2]],
      ],
      roots: roots({
        initial_cpu: { e: false, m: null, x: true, c: false },
        initial_direct_page: 0x100,
      }),
    };
    const g = await run(retired ? "retired-m" : "unknown-m", p);
    generated(g);
    const checkpoint = g.states.find(
      (s) => s.address === compare && s.status === "mode-condition",
    );
    assert.equal(checkpoint.cause, "operand-width");
    assert.equal(checkpoint.flag, "m");
    for (const narrow of [true, false]) {
      const state = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address === compare &&
          s.context.m === narrow,
      );
      assert.deepEqual(
        state.data_reads.map((b) => b.value),
        narrow ? [0] : [0, 2],
      );
      assert.equal(state.instruction.context_after.c, narrow);
    }
    assert.equal(at(g, flip).context.m, retired);
    if (!retired) {
      for (const narrow of [false, true]) {
        const concrete = {
          pieces: p.pieces,
          roots: roots({
            initial_cpu: { e: false, m: narrow, x: true, c: false },
            initial_direct_page: 0x100,
          }),
        };
        const known = await run(
          narrow ? "known-byte-control" : "known-word-control",
          concrete,
        );
        assert.deepEqual(
          at(known, compare).data_reads.map((b) => b.value),
          narrow ? [0] : [0, 2],
        );
        assert.equal(at(known, compare).instruction.context_after.c, narrow);
        if (narrow) {
          assert.equal(at(known, 0x7e0600), undefined);
          assert.equal(known.ram_writes.length, 0);
        } else generated(known);
      }
    }
  }
  {
    const c = asm(0x808000);
    c.emit(
      ...store(0x7e3000, 0x6b),
      0xc2,
      0x10,
      0xae,
      0x40,
      0x21,
      0xe0,
      0,
      0x20,
    );
    c.branch(0xb0);
    c.emit(0xa9, 0);
    const write = c.emit(0x9d, 0, 0);
    c.emit(0x22, 0, 0x30, 0x7e, 0xdb);
    c.finish();
    const g = await run("indexed-wram", {
      pieces: [[0x808000, c.bytes]],
      roots: roots(),
    });
    generated(g, 0x7e3000);
    assert.equal(
      g.ram_writes.some((w) => w.state_index === at(g, write).index),
      false,
    );
    assert.ok(
      at(g, write).ram_invalidations.some(
        (i) => i.start === 0 && i.end === 0x2000,
      ),
    );
  }
  {
    const c = asm(0x808000);
    c.emit(0xc2, 0x30, 0xad, 0x40, 0x21, 0xc9, 1, 0);
    c.branch(0xb0);
    c.emit(0xa2, 0, 0x90, 0xa0, 0, 6);
    const move = c.emit(0x54, 0x7e, 0x80);
    c.emit(0x22, 0, 6, 0x7e, 0xdb);
    c.finish();
    const g = await run("mvn-counter", {
      pieces: [
        [0x808000, c.bytes],
        [0x809000, [0x6b]],
      ],
      roots: roots(),
    });
    generated(g);
    const state = at(g, move);
    assert.equal(state.facts.a_low, 0);
    assert.equal(state.facts.a_high, 0);
    assert.equal(
      g.states.filter((s) => s.status === "decoded" && s.address === move)
        .length,
      1,
    );
    assert.equal(state.facts_after.a_low, 255);
    assert.equal(state.facts_after.a_high, 255);
    assert.equal(state.facts_after.condition_compare, null);
  }
  for (const address of [
    cut.p.compare,
    cut.p.branch,
    cut.p.write,
    cut.p.call,
  ]) {
    const boundary = at(cut.g, address),
      limit = boundary.index + 1,
      g = await run("cpx", cut.p, limit);
    assert.equal(g.termination, "work-limit");
    assert.equal(g.coverage.examined_states, limit);
    assert.equal(at(g, 0x7e0600), undefined);
    assert.equal(
      g.edges.some((e) => e.kind === "return"),
      false,
    );
    assert.ok(
      g.states.some(
        (s) =>
          s.status === "pending" &&
          s.address ===
            (address === cut.p.call
              ? 0x7e0600
              : boundary.instruction.next_address),
      ),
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
