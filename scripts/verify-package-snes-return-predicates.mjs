import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
import { assertSnesPendingRegisterDispatch } from "./lib/snes-register-flow.mjs";
const profiles = [
  { name: "native-cpx-control", reg: "x", plain: true },
  { name: "native-cpx-nmi", reg: "x", kind: "nmi" },
  { name: "native-cpy-irq", reg: "y", kind: "irq" },
  { name: "emulation-cpx-nmi", reg: "x", emu: true, kind: "nmi" },
  { name: "native-cmp-nmi", reg: "a", kind: "nmi" },
  { name: "native-cpx-brk", reg: "x", software: "brk" },
  { name: "emulation-cpy-cop", reg: "y", emu: true, software: "cop" },
  {
    name: "native-nz-clobber",
    reg: "x",
    kind: "nmi",
    handler: [0xaf, 0x40, 0x21, 0, 0x40],
  },
  {
    name: "native-register-replaced",
    reg: "x",
    kind: "nmi",
    lost: true,
    handler: [0xae, 0x40, 0x21, 0x40],
  },
  {
    name: "native-comparison-replaced",
    reg: "x",
    kind: "nmi",
    handler: [0xe0, 0x20, 0x40],
  },
  {
    name: "native-status-alias",
    reg: "x",
    kind: "nmi",
    lost: true,
    alias: true,
    handler: [0xa9, 0x32, 0x8f, 0xea, 0x1f, 0, 0x40],
  },
  { name: "native-nested", reg: "x", kind: "nmi", nested: true },
  { name: "emulation-nested", reg: "x", emu: true, kind: "nmi", nested: true },
  { name: "native-value-zero", reg: "a", value: "zero", kind: "nmi" },
  {
    name: "emulation-value-zero",
    reg: "a",
    value: "zero",
    emu: true,
    kind: "irq",
  },
  { name: "native-bit-test", reg: "a", value: "bit", kind: "nmi" },
  {
    name: "native-value-split",
    reg: "a",
    value: "split",
    kind: "irq",
    handler: [0x89, 0x0f, 0x40],
  },
  { name: "native-word", reg: "x", word: true, kind: "nmi" },
  {
    name: "native-word-truncated",
    reg: "x",
    word: true,
    kind: "irq",
    handler: [0xe2, 0x10, 0x40],
    partial: true,
  },
  {
    name: "native-all-flags-clobbered",
    reg: "x",
    kind: "nmi",
    handler: [0xe2, 0x83, 0x40],
  },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
function program(p) {
  const bank = p.emu ? 0 : 0x80,
    base = (bank << 16) | 0x8000,
    fun = (bank << 16) | 0x8a80,
    handler = p.emu ? 0xe00 : 0x7f0e00;
  const body = [
      ...(p.reg === "a"
        ? [0xaf, 0x40, 0x21, 0]
        : [p.reg === "x" ? 0xae : 0xac, 0x40, 0x21]),
    ],
    producer = fun + (p.value === "split" ? 0 : body.length);
  if (p.value) {
    if (p.value !== "split")
      body.push(p.value === "bit" ? 0x89 : 0x29, p.value === "bit" ? 0x1f : 1);
  } else
    body.push(
      p.reg === "a" ? 0xc9 : p.reg === "x" ? 0xe0 : 0xc0,
      0x20,
      ...(p.word ? [0] : []),
    );
  if (p.software) body.push(p.software === "brk" ? 0 : 2, 0xa5);
  const branch = fun + body.length;
  body.push(
    0xf0,
    1,
    0xdb,
    ...(p.value ? [0x09, p.value === "bit" ? 0xe0 : 0x20] : []),
    ...(p.reg === "a" ? [0xaa] : p.reg === "y" ? [0xbb] : []),
  );
  const indirect = fun + body.length;
  body.push(0xfc, 0, 0x12, 0x6b);
  const prefix = [
    ...copy(p.value === "bit" ? 0x7e12e0 : 0x7e1220, [0, 0x0c]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(
      p.emu ? 0x7e0e00 : handler,
      p.nested ? [0x58, 0xea, 0x40] : (p.handler ?? [0x40]),
    ),
    ...(p.nested ? copy(p.emu ? 0x7e0f00 : 0x7f0f00, [0x40]) : []),
  ];
  assert.ok(prefix.length + 5 < 0xa80);
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, p.emu ? 0 : 0x7f], 512 + 0x3000);
  bytes.set([0x5c, 0, 0x0f, p.emu ? 0 : 0x7f], 512 + 0x3100);
  for (const a of [0xffea, 0xfffa]) bytes.set([0, 0xb0], 512 + (a & 0x7fff));
  for (const a of [0xffe6, 0xffe4, 0xfff4])
    bytes.set([0, 0xb0], 512 + (a & 0x7fff));
  for (const a of [0xffee, 0xfffe])
    bytes.set([0, p.nested ? 0xb1 : 0xb0], 512 + (a & 0x7fff));
  return {
    bytes,
    producer,
    branch,
    indirect,
    code: (bank << 16) | 0xc00,
    continuation: base + prefix.length + 4,
    root: {
      address: base,
      initial_cpu: { e: !!p.emu, m: true, x: !p.word, c: false },
      initial_stack_pointer: p.emu ? 0x1f0 : 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: true,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events:
        p.plain || p.software
          ? []
          : [
              { before_address: branch, kind: p.kind },
              ...(p.nested
                ? [{ before_address: handler + 1, kind: "irq" }]
                : []),
            ],
    },
  };
}

const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const proven = (g) =>
  g.edges.filter((e) => e.kind === "return" && e.frame_index !== null);
/** Literal interrupted predicates and indirect RAM callers; no production condition or stack solvers. */
export async function verifyPackageSnesReturnPredicates(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(
      workspace,
      `literal-return-predicates-${p.name}${suffix}.smc`,
    );
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const s of g.states)
      for (const b of [
        ...("source_bytes" in s ? s.source_bytes : []),
        ...(s.status === "decoded" ? s.instruction.source_bytes : []),
        ...("data_reads" in s ? s.data_reads : []),
      ])
        if (b.file_offset !== undefined)
          assert.equal(c.bytes[b.file_offset], b.value);
    return g;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    assert.equal(
      g.termination,
      p.lost ? "work-limit" : "queue-exhausted",
      p.name,
    );
    const branch = at(g, c.branch);
    assert.ok(branch, p.name);
    const rtis = g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
    );
    assert.equal(rtis.length, p.plain ? 0 : p.nested ? 2 : 1);
    for (const s of rtis) {
      assert.equal(s.facts_after.interrupt_disable, false);
      assert.equal(
        s.facts_after.decimal_mode,
        p.nested && s === rtis[0] ? false : p.alias ? false : true,
      );
    }
    const pointer = g.indirect_pointers[0];
    assert.ok(pointer, p.name);
    if (p.lost)
      assertSnesPendingRegisterDispatch(g, c, { known_mask: 65280, value: 0 });
    else {
      assert.equal(
        pointer.base_address,
        (c.root.address & 0xff0000) |
          (0x1200 + (p.value === "bit" ? 0xe0 : 0x20)),
        p.name,
      );
      assert.equal(pointer.target_address, c.code, p.name);
    }
    assert.equal(at(g, c.code) !== undefined, !p.lost, p.name);
    assert.equal(at(g, c.continuation) !== undefined, !p.lost, p.name);
    if (p.lost) {
      assert.equal(branch.facts.condition_compare, null);
      assert.equal(branch.facts.condition_value, null);
      assert.deepEqual(
        proven(g).map((e) => e.frame_index),
        p.alias ? [] : [1],
      );
    } else {
      const key = p.value ? "condition_value" : "condition_compare",
        predicate = branch.facts[key];
      assert.ok(predicate, p.name);
      assert.equal(predicate.origin_state, at(g, c.producer).index);
      assert.equal(predicate.register, p.partial ? null : p.reg);
      if (p.partial) {
        assert.deepEqual(predicate.byte_sources, { low: "x_low", high: null });
        assert.equal(predicate.input_snapshot, undefined);
      }
      assert.equal(predicate.width, !p.word);
      if (!p.value) {
        assert.deepEqual(predicate.operand, {
          known_mask: p.word ? 65535 : 255,
          value: 0x20,
        });
        assert.deepEqual(predicate.active_flags, {
          negative: true,
          zero: true,
          carry: true,
        });
      }
      for (const s of rtis) {
        const saved =
          g.states[
            g.call_frames[
              g.edges.find(
                (e) => e.kind === "return" && e.from_state === s.index,
              ).frame_index
            ].call_state
          ].facts[key];
        if (p.partial)
          assert.deepEqual(s.facts_after[key], {
            register: null,
            width: false,
            origin_state: saved.origin_state,
            byte_sources: { low: "x_low", high: null },
            operand: saved.operand,
            active_flags: saved.active_flags,
          });
        else assert.deepEqual(s.facts_after[key], saved);
      }
      const call = at(g, c.indirect);
      assert.equal(call.facts.x_value, p.value === "bit" ? 0xe0 : 0x20);
      assert.deepEqual(
        pointer.source_bytes.map((b) => b.value),
        [0, 0x0c],
      );
      assert.equal(at(g, c.code).instruction.mnemonic, "RTS");
      assert.equal(at(g, c.code).instruction.source_bytes[0].source, "ram");
      const code = at(g, c.code).instruction.source_bytes[0],
        writer = g.ram_writes[code.write_index];
      assert.equal(writer.cpu_address, 0x7e0c00);
      assert.equal(writer.value, 0x60);
      assert.deepEqual(
        proven(g).map((e) => e.frame_index),
        p.plain ? [1, 0] : p.nested ? [2, 1, 3, 0] : [1, 2, 0],
        p.name,
      );
    }
    for (const edge of proven(g)) {
      assert.equal(edge.admission, "followed");
      assert.equal(
        edge.target_address,
        g.call_frames[edge.frame_index].return_address,
      );
    }
    if (
      ["native-cpx-nmi", "native-nested", "native-value-split"].includes(p.name)
    )
      for (const address of [rtis[0].address, c.indirect, c.code])
        cuts.push({ p, c, address, index: at(g, address).index });
  }
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      if (!after)
        assert.ok(
          g.states.some((s) => s.status === "pending" && s.address === address),
        );
      assert.equal(
        proven(g).some((e) => e.frame_index === 0),
        false,
      );
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
