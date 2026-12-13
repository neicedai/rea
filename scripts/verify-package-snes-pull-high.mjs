import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, bytes) => bytes.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "plain" },
  { name: "nmi", kind: "nmi" },
  { name: "irq", kind: "irq" },
  { name: "high-only", source: "high" },
  { name: "nmi-high-only", kind: "nmi", source: "high" },
  { name: "irq-high-only", kind: "irq", source: "high" },
  { name: "direct-page", kind: "nmi", source: "d" },
  { name: "unrelated", kind: "nmi", source: "unknown" },
  { name: "overwritten", kind: "nmi", overwritten: true },
];
export const snesPullHighProgram = (p) => {
  const targetCode = [
    0x5c,
    ...(p.kind ? [0x80, 0x0c, 0x7f] : [0x80, 0x84, 0x80]),
  ];
  const prep = p.prep ?? [
    0xc2,
    0x20,
    0x3b,
    ...(p.source === "high" ? [0xe2, 0x20, 0xa9, 0x55, 0xc2, 0x20] : []),
    ...(p.source === "unknown" ? [0xaf, 0x40, 0x21, 0] : []),
    ...(p.source === "d" ? [0x5b, 0x0b] : [0x48]),
    0x3b,
    0xc9,
    0xff,
    0xff,
    0xf0,
    1,
    0xdb,
    0xe2,
    0x20,
    0xab,
    ...copy(0x7e0084, targetCode),
    ...(p.overwritten ? store(0x7e0001, 0) : []),
  ];
  const prefix = [
    ...copy(0x7e0084, targetCode),
    ...(p.kind
      ? [
          ...copy(0x7f0c00, [...prep, 0x5c, 0, 0x84, 0x80]),
          ...copy(0x7f0c80, [0x40]),
        ]
      : []),
    0xc2,
    0x20,
    0xaf,
    0x40,
    0x21,
    0,
    0x29,
    p.kind ? 0xf8 : 0xfc,
    0x1f,
    0x09,
    p.kind ? 7 : 3,
    0,
    0x1b,
    0xe2,
    0x20,
  ];
  const call = 0x808000 + prefix.length;
  return {
    continuation: call + 3,
    pieces: [
      [0x808000, [...prefix, 0x20, p.kind ? 0x80 : 0, 0x84, 0xdb]],
      [0x808400, [...(p.kind ? [] : prep), 0x20, 0, 0x86, 0xdb]],
      [0x808480, [0x60]],
      [0x808600, [0xab, 0xc2, 0x20, 0x68, 0x8f, 0, 2, 0x7e, 0x6c, 0, 2]],
      ...(p.kind
        ? [
            [p.kind === "nmi" ? 0xffea : 0xffee, [0, 0xb0]],
            [0xb000, [0x5c, 0, 0x0c, 0x7f]],
          ]
        : []),
    ],
    roots: [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: p.source === "high",
        hdma_events: [],
        interrupt_events: p.kind
          ? [{ before_address: 0x808480, kind: p.kind }]
          : [],
      },
    ],
  };
};
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const run = async (invoke, workspace, name, program, budget = 512) => {
  const rom = snesCartridgeFixture("headered");
  for (const [a, bytes] of program.pieces) rom.set(bytes, 512 + (a & 0x7fff));
  const path = join(workspace, `literal-pull-high-${name}.smc`);
  await writeFile(path, rom);
  const input = { path, roots: program.roots, max_work_items: budget };
  const e = await invoke("discover-snes-code", input);
  assert.equal(e.parameters.path, path);
  assert.deepEqual(e.parameters.roots, program.roots);
  assert.equal(e.parameters.max_work_items, budget);
  const digest = createHash("sha256").update(rom).digest("hex");
  assert.equal(e.subject.digest.sha256, digest);
  assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
  assert.deepEqual(await readFile(path), rom);
  const g = e.normalized_result.discovery;
  assert.equal(g.status, "derived");
  return g;
};
const verify = (g, p, program) => {
  assert.equal(g.termination, "queue-exhausted", p.name);
  const pulled = at(g, 0x808603),
    store = at(g, 0x808604);
  assert.equal(pulled.facts.sp_value, 65535);
  assert.equal(pulled.facts_after.sp_value, 1);
  assert.equal(pulled.data_reads.length, 2);
  assert.equal(pulled.data_reads[0].cpu_address, 0);
  assert.equal(pulled.data_reads[0].source, "ram");
  assert.equal(pulled.data_reads[0].value, 0x84);
  assert.equal(pulled.data_reads[1].cpu_address, 1);
  assert.equal(pulled.facts_after.a_low, 0x84);
  assert.equal(pulled.facts_after.stack_pointer_copies?.a ?? null, null);
  const proven = p.source !== "unknown" && !p.overwritten;
  const high = pulled.facts_after.stack_pointer_copies?.a_high;
  if (proven) {
    assert.equal(pulled.data_reads[1].source, "stack");
    assert.equal(pulled.data_reads[1].value, null);
    assert.equal(pulled.facts_after.a_high, p.source === "d" ? 0 : null);
    if (p.source === "d") {
      // CMP SP=$FFFF fixes the untouched saved D=SP+2=$0001, without rewriting its old raw read.
      assert.equal(pulled.facts.d_value, 1);
      assert.deepEqual(pulled.facts_after.register_aliases, {
        d_high: "a_high",
      });
    }
    assert.deepEqual(high, {
      width: 16,
      offset: 0,
      origin_state: pulled.index,
    });
    const byte = g.stack_bytes[pulled.data_reads[1].stack_index];
    assert.equal(byte.physical_address, null);
    assert.equal(byte.role, "data");
    assert.equal(byte.frame_index, null);
    assert.equal(
      byte.parent_index,
      g.states[byte.origin_state].facts.stack_index,
    );
    assert.equal(store.facts.a_high, 0);
    assert.equal(pulled.facts_after.stack_height, p.kind ? 6 : 2);
    assert.equal(pulled.facts_after.frame_index, p.kind ? 1 : 0);
  } else {
    assert.equal(high, undefined);
    assert.equal(pulled.facts_after.frame_index, p.overwritten ? null : 1);
  }
  const resolved = p.source !== "unknown";
  const pointer = g.indirect_pointers[0];
  assert.equal(pointer.base_address, 0x200);
  assert.equal(pointer.target_address, resolved ? 0x800084 : null);
  assert.deepEqual(
    pointer.source_bytes.map((b) => b.value),
    [0x84, resolved ? 0 : null],
  );
  assert.equal(at(g, 0x800084) !== undefined, resolved);
  const returns = g.edges.filter(
    (e) => e.kind === "return" && e.frame_index !== null,
  );
  assert.equal(returns.length, proven ? (p.kind ? 2 : 1) : 0);
  assert.equal(at(g, program.continuation) !== undefined, proven);
  if (p.kind && proven) {
    const rti = at(g, 0x7f0c80),
      resumed = at(g, 0x808480);
    assert.equal(rti.facts.interrupt_disable, true);
    assert.equal(rti.facts.decimal_mode, false);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, p.source === "high");
    assert.equal(rti.facts_after.frame_index, 0);
    assert.equal(resumed.facts.stack_height, 2);
    assert.deepEqual(
      returns.map((e) => e.frame_index),
      [1, 0],
    );
    assert.deepEqual(
      returns.map((e) => e.target_address),
      [0x808480, program.continuation],
    );
  }
};

/** Actual raw low-byte reads and saved high identities; no production decoder/planner imports. */
export async function verifyPackageSnesPullHigh(invoke, workspace) {
  const cuts = [];
  for (const p of profiles) {
    const program = snesPullHighProgram(p),
      g = await run(invoke, workspace, p.name, program);
    verify(g, p, program);
    if (p.name === "nmi")
      for (const address of [0x808603, 0x7f0c80])
        cuts.push({ program, boundary: at(g, address).index });
  }
  let cutoff_workflows = 0;
  for (const { program, boundary } of cuts)
    for (const after of [false, true]) {
      const budget = boundary + Number(after),
        g = await run(
          invoke,
          workspace,
          `cut-${cutoff_workflows}`,
          program,
          budget,
        );
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(
        g.edges.some((e) => e.kind === "return" && e.frame_index === 0),
        false,
      );
      cutoff_workflows++;
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows: profiles.length + cutoff_workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
