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
const copy = (at, bytes) =>
  bytes.flatMap((value, offset) => store(at + offset, value));
const cases = [
  { name: "ppu", sp: 0x2104 },
  { name: "apu", sp: 0x2142 },
  { name: "cpu", sp: 0x420a },
  { name: "dma-defined", sp: 0x4306, raw: true },
  { name: "dma-undefined", sp: 0x430e },
  { name: "dma-alias", sp: 0x430f },
  { name: "mdma-zero", sp: 0x420b, bankZero: true },
  { name: "hdma-zero", sp: 0x420c, bankZero: true, at: 1, noSchedule: true },
  { name: "hdma-qualified", sp: 0x420c, at: 1 },
  {
    name: "hdma-unqualified",
    sp: 0x420c,
    at: 1,
    noSchedule: true,
    blocked: true,
  },
  { name: "port-registers", sp: 0x2183, generated: true },
  { name: "port-data", sp: 0x2180, port: 0x900, rom: true },
  { name: "port-partial", sp: 0x2180, partial: true, rom: true },
  { name: "port-domain", sp: 0x2180, domain: true, rom: true },
  { name: "port-alias", sp: 0x2180, port: 0x503, blocked: true },
  { name: "port-unknown", sp: 0x2180, blocked: true },
  { name: "ram-alias", sp: 0x503, staged: true },
  { name: "unknown-sp", blocked: true },
  { name: "unmodeled", sp: 0x3000, blocked: true },
  { name: "rom-ignored", sp: 0xa100 },
  { name: "unmapped", sp: 0x6000, blocked: true },
  { name: "indexed-apu", sp: 0x2142, indexed: true },
  { name: "indexed-ppu", sp: 0x2104, indexed: true },
  { name: "indexed-cpu", sp: 0x420a, indexed: true },
  { name: "indexed-dma", sp: 0x4306, indexed: true, raw: true },
  { name: "indexed-port-registers", sp: 0x2182, indexed: true },
  { name: "indexed-port-data", sp: 0x2181, indexed: true, port: 0x700 },
  {
    name: "indexed-port-retarget",
    sp: 0x2181,
    indexed: true,
    port: 0x600,
    retarget: true,
  },
  {
    name: "indexed-port-alias",
    sp: 0x2181,
    indexed: true,
    at: 0x503,
    port: 0x500,
    blocked: true,
  },
  { name: "indexed-hdma", sp: 0x420d, indexed: true },
  {
    name: "indexed-hdma-unqualified",
    sp: 0x420d,
    indexed: true,
    noSchedule: true,
    blocked: true,
  },
  { name: "indexed-ram-first", sp: 0x502, indexed: true, staged: true },
  { name: "indexed-ram-second", sp: 0x503, indexed: true, staged: true },
  { name: "later-ram-alias", sp: 0x505, later: true },
  { name: "nmi", sp: 0x2142, interrupt: "nmi" },
  { name: "irq", sp: 0x2142, interrupt: "irq" },
];

const fixture = (item) => {
  const original = snesCartridgeFixture("headered");
  const put = (at, bytes) => original.set(bytes, 512 + (at & 0x7fff));
  const offset = item.at ?? 0x500;
  const at = (item.bankZero ? 0 : 0x7e0000) | offset;
  const target = item.indexed
    ? item.retarget
      ? 0x7e0702
      : 0x7e0700
    : item.generated || item.rom || item.interrupt
      ? 0x80a000
      : 0x7e0700;
  const code = item.indexed
    ? [0xfc, item.retarget ? 5 : 0, 6, 0xdb]
    : [0x22, target & 255, (target >>> 8) & 255, target >>> 16, 0xdb];
  const prefix = [
    ...copy(0x7e0000 + offset, code),
    ...copy(0x7e0700, [item.retarget ? 0xdb : item.indexed ? 0x60 : 0x6b]),
  ];
  if (item.indexed)
    prefix.push(...copy(item.retarget ? 0x7e0605 : 0x7e0600, [0, 7]), 0xa2, 0);
  if (item.retarget) prefix.push(...copy(0x7e0702, [0x60]));
  if (item.name === "rom-ignored") prefix.push(...copy(0x7e0701, [0xdb]));
  if (item.port !== undefined)
    prefix.push(
      ...[
        [0x2181, item.port & 255],
        [0x2182, (item.port >>> 8) & 255],
        [0x2183, item.port >>> 16],
      ].flatMap(([at, value]) => store(at, value)),
    );
  if (item.partial) prefix.push(...store(0x2182, 0x40));
  if (item.domain)
    prefix.push(...store(0x2181, 255), ...store(0x2183, 0), 0xbd, 0x7f, 0x21);
  if (item.generated || item.interrupt)
    prefix.push(...copy(0x7e0801, [1, 0xdb, 0x6b]));
  const checkpoint = 0x808000 + prefix.length;
  put(0x808000, [
    ...prefix,
    ...(item.interrupt
      ? [0xdb]
      : [0x5c, at & 255, (at >>> 8) & 255, at >>> 16]),
  ]);
  const setupStack = (sp) => [
    0xc2,
    0x30,
    0xa9,
    sp & 255,
    sp >>> 8,
    0x1b,
    0xe2,
    0x30,
  ];
  if (item.interrupt) {
    put(0x9000, [
      ...setupStack(item.sp),
      0x5c,
      at & 255,
      (at >>> 8) & 255,
      at >>> 16,
    ]);
    put(0xa000, [
      ...setupStack(0x1fec),
      ...copy(0x7e0800, [0x6b]),
      0x22,
      0,
      8,
      0x7e,
      0x40,
    ]);
  } else if (item.generated) {
    put(0xa000, [
      ...setupStack(0x1ff0),
      0xad,
      0x80,
      0x21,
      0x8f,
      0,
      8,
      0x7e,
      0x22,
      0,
      8,
      0x7e,
      0xdb,
    ]);
  } else put(0xa000, [0xdb]);
  put(0xffea, [0, 0x90]);
  put(0xffee, [0, 0x90]);
  if (item.name === "rom-ignored") put(0xa0fe, [0, 7, 0x7e]);
  const root = {
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_direct_page: 0,
    initial_data_bank: 0,
    ...(item.sp !== undefined
      ? { initial_stack_pointer: item.interrupt ? 0x1ff0 : item.sp }
      : {}),
    initial_interrupt_disable: item.interrupt === "irq" ? null : true,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    interrupt_events: item.interrupt
      ? [{ before_address: checkpoint, kind: item.interrupt }]
      : [],
    ...(!item.noSchedule ? { hdma_events: [] } : {}),
  };
  return {
    original,
    root,
    at,
    target,
    checkpoint,
    late: at + (item.indexed ? 2 : 3),
  };
};

/** Literal prefix writes, full captured-file provenance and independent call/return expectations. */
export async function verifyPackageSnesCallPrefix(invoke, workspace) {
  let workflows = 0,
    base;
  for (const item of cases) {
    const sample = fixture(item),
      { original, root, at, target, checkpoint, late } = sample;
    const path = join(workspace, `literal-call-prefix-${item.name}.smc`);
    await writeFile(path, original);
    const input = { path, roots: [root], max_work_items: 256 };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.deepEqual(evidence.parameters.roots, [root]);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted", item.name);
    const decoded = graph.states.find(
      (s) => s.status === "decoded" && s.address === at,
    );
    if (item.staged) {
      assert.equal(decoded, undefined);
      const completed = graph.states.find(
        (s) =>
          s.status === "stack-step" &&
          s.address === at &&
          s.stack_result?.kind === "call",
      );
      assert.ok(completed, item.name);
      const edge = graph.edges.find(
        (e) => e.from_state === completed.index && e.kind === "call",
      );
      assert.notEqual(edge.frame_index, null);
      assert.equal(
        edge.target_address,
        item.name === "ram-alias"
          ? 0x7e0700
          : item.name === "indexed-ram-first"
            ? 0x7e02fc
            : null,
      );
      assert.equal(
        edge.admission,
        item.name === "indexed-ram-second" ? "unresolved" : "followed",
      );
      if (item.name === "ram-alias")
        assert.ok(
          graph.edges.some(
            (e) =>
              e.kind === "return" &&
              e.frame_index === edge.frame_index &&
              e.target_address === at + 4,
          ),
        );
      continue;
    }
    if (item.blocked) {
      assert.equal(decoded, undefined, item.name);
      const frontier = graph.states.find(
        (s) => s.status === "frontier" && s.address === at,
      );
      assert.equal(frontier.reason, "instruction-write-alias", item.name);
      assert.equal(frontier.source_bytes.length, item.indexed ? 2 : 3);
      assert.equal(
        graph.edges.some(
          (e) => e.from_state === frontier.index && e.kind === "call",
        ),
        false,
      );
      assert.equal(
        graph.states.some(
          (s) => s.status === "decoded" && s.address === target,
        ),
        false,
      );
      continue;
    }
    assert.ok(
      decoded,
      `${item.name}: RAM call was stopped before its unchanged late operand`,
    );
    assert.equal(decoded.instruction.mnemonic, item.indexed ? "JSR" : "JSL");
    assert.equal(decoded.instruction.source_bytes.at(-1).cpu_address, late);
    assert.equal(
      decoded.instruction.source_bytes.at(-1).value,
      item.indexed ? 6 : target >>> 16,
    );
    const call = graph.edges.find(
      (e) => e.from_state === decoded.index && e.kind === "call",
    );
    assert.equal(call.target_address, target, item.name);
    assert.equal(call.admission, "followed");
    assert.ok(
      graph.states.some((s) => s.status === "decoded" && s.address === target),
    );
    if (item.later) {
      assert.notEqual(call.frame_index, null);
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === at + 4 &&
            e.admission === "followed" &&
            e.frame_index !== null,
        ),
      );
      const resumed = graph.states.find(
        (s) => s.status === "decoded" && s.address === at + 4,
      );
      assert.equal(resumed.instruction.mnemonic, "ORA");
      assert.equal(resumed.instruction.source_bytes[0].value, 5);
    } else {
      assert.equal(call.frame_index, null);
      assert.ok(
        graph.frontiers.some(
          (f) =>
            f.state_index === decoded.index &&
            f.reason === "call-return-context",
        ),
      );
    }
    if (item.raw)
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === at + (item.indexed ? 3 : 4) &&
            e.admission === "followed" &&
            e.frame_index === null,
        ),
      );
    if (item.name === "rom-ignored")
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === 0x7e0701 &&
            e.admission === "followed" &&
            e.frame_index === null,
        ),
      );
    if (item.retarget) {
      assert.equal(decoded.io_writes.length, 2);
      assert.equal(decoded.ram_writes.length, 1);
      const pointer = graph.indirect_pointers[call.pointer_index];
      assert.deepEqual(
        pointer.source_bytes.map((b) => b.value),
        [2, 7],
      );
      assert.equal(pointer.source_bytes[0].write_index, decoded.ram_writes[0]);
      assert.equal(
        graph.states.some(
          (s) => s.status === "decoded" && s.address === 0x7e0700,
        ),
        false,
      );
      const returned = graph.states.find(
        (s) => s.status === "decoded" && s.address === 0x7e0702,
      );
      assert.equal(returned.data_reads[0].ram_offset, 0x606);
    }
    if (item.generated) {
      const load = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "LDA" &&
          s.data_reads.some((b) => b.source === "wram-port"),
      );
      assert.equal(load.data_reads[0].ram_offset, 0x503);
      assert.equal(load.data_reads[0].value, 0x80);
      assert.ok(
        graph.states.some(
          (s) =>
            s.status === "decoded" &&
            s.address === 0x7e0800 &&
            s.instruction.mnemonic === "BRA",
        ),
      );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
    }
    if (item.interrupt) {
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === checkpoint &&
            e.frame_index === 0 &&
            e.admission === "followed",
        ),
      );
      assert.equal(
        graph.edges.some((e) => e.kind === "interrupt-continuation"),
        false,
      );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === 0x80a012 &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
    }
    if (item.domain) assert.notEqual(decoded.facts.wram_address_domain, null);
    if (item.name === "apu") {
      assert.deepEqual(
        decoded.other_writes.map((w) => [
          w.cpu_address,
          w.value,
          w.byte_index,
          w.admission,
        ]),
        [
          [0x2142, 0x7e, 0, "apu-register"],
          [0x2141, 5, 1, "apu-register"],
          [0x2140, 3, 2, "apu-register"],
        ],
      );
      base = { input, graph, decoded };
    }
  }
  for (const state of [
    base.graph.states[base.decoded.index - 1],
    base.decoded,
  ]) {
    const budget = state.index + 1;
    const graph = (
      await invoke("discover-snes-code", {
        ...base.input,
        max_work_items: budget,
      })
    ).normalized_result.discovery;
    workflows++;
    assert.equal(graph.termination, "work-limit");
    assert.deepEqual(
      graph.states.slice(0, budget),
      base.graph.states.slice(0, budget),
    );
    assert.deepEqual(
      graph.states.at(-1).facts,
      base.graph.states[budget].facts,
    );
  }
  return { ok: true, workflows, original_unchanged: true };
}
