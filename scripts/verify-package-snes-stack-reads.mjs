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
const copy = (at, bytes) => bytes.flatMap((v, i) => store(at + i, v));
const decoded = (g, at) =>
  g.states.find((s) => s.status === "decoded" && s.address === at);
const cursor = (facts) => [
  facts.wram_address_low,
  facts.wram_address_mid,
  facts.wram_address_high,
  facts.wram_address_domain,
];
const scenarios = [
  { name: "data-byte", op: [0xa3, 0x82] },
  { name: "data-word", op: [0xa3, 0x82], width: "word" },
  { name: "data-optional", op: [0xa3, 0x82], width: "unknown" },
  { name: "data-first-possible", op: [0xa3, 0x81], reads: "optional" },
  { name: "data-high-absent", op: [0xa3, 0x7f] },
  {
    name: "data-high-possible",
    op: [0xa3, 0x7f],
    width: "word",
    reads: "optional",
  },
  {
    name: "data-high-optional",
    op: [0xa3, 0x7f],
    width: "unknown",
    reads: "optional",
  },
  { name: "data-wrap-word", op: [0xa3, 0x81], width: "word", wrap: true },
  {
    name: "data-wrap-optional",
    op: [0xa3, 0x81],
    width: "unknown",
    wrap: true,
  },
  { name: "pointer-byte", op: [0xb3, 0x82], pointer: true },
  {
    name: "pointer-optional",
    op: [0xb3, 0x82],
    width: "unknown",
    pointer: true,
  },
  {
    name: "pointer-always",
    op: [0xb3, 0x80],
    pointer: true,
    reads: 1,
  },
  {
    name: "pointer-high-possible",
    op: [0xb3, 0x7f],
    pointer: true,
    reads: "optional",
  },
  { name: "pla-byte", op: [0x68] },
  { name: "pla-word", op: [0x68], width: "word" },
  { name: "pla-optional", op: [0x68], width: "unknown" },
  { name: "plx-word", op: [0xfa], width: "word" },
  { name: "plx-optional", op: [0xfa], width: "unknown" },
  { name: "ply-byte", op: [0x7a] },
  { name: "ply-optional", op: [0x7a], width: "unknown" },
  { name: "plp", op: [0x28] },
  { name: "plb", op: [0xab] },
  { name: "pld", op: [0x2b] },
  { name: "rts", op: [0x60], terminal: true },
  { name: "rtl", op: [0x6b], terminal: true },
  { name: "rti", op: [0x40], terminal: true },
  { name: "pla-wrap-optional", op: [0x68], width: "unknown", wrap: true },
  ...["nmi", "irq", "brk", "cop"].map((interrupt) => ({
    name: interrupt,
    op: [0xa3, 0x82],
    width: "unknown",
    interrupt,
  })),
  { name: "data-word-always", op: [0xa3, 0x80], width: "word", reads: 1 },
  {
    name: "data-optional-overlap",
    op: [0xa3, 0x80],
    width: "unknown",
    reads: "optional",
  },
  {
    name: "pointer-always-optional",
    op: [0xb3, 0x80],
    width: "unknown",
    pointer: true,
    reads: 1,
  },
  { name: "pld-always", op: [0x2b], sp: 0x217e, reads: 1 },
  { name: "pla-word-always", op: [0x68], width: "word", sp: 0x217e, reads: 1 },
  { name: "plx-word-always", op: [0xfa], width: "word", sp: 0x217e, reads: 1 },
  {
    name: "pla-optional-overlap",
    op: [0x68],
    width: "unknown",
    sp: 0x217e,
    reads: "optional",
  },
  ...[
    ["rts", 0x60],
    ["rtl", 0x6b],
    ["rti", 0x40],
  ].map(([name, opcode]) => ({
    name: `${name}-always`,
    op: [opcode],
    sp: 0x217e,
    reads: 1,
    terminal: true,
  })),
  {
    name: "pointer-store-always",
    op: [0x93, 0x80],
    pointer: true,
    reads: 1,
    lostCode: true,
  },
  ...["nmi", "irq", "brk", "cop"].map((interrupt) => ({
    name: `${interrupt}-always`,
    interrupt,
    op: [0xa3, 0x80],
    width: "word",
    reads: 1,
  })),
  { name: "dma-always", op: [0xa3, 0x80], width: "word", reads: 1, dma: true },
  {
    name: "hdma-always",
    op: [0xa3, 0x80],
    width: "word",
    reads: 1,
    hdma: true,
  },
  { name: "dma", op: [0xa3, 0x82], dma: true },
  { name: "hdma", op: [0xa3, 0x82], hdma: true },
];

/** Literal physical candidate pairs and port effects, without production address/planner imports. */
export async function verifyPackageSnesStackReads(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  for (const item of scenarios) {
    const original = snesCartridgeFixture("headered");
    const put = (at, bytes) =>
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const prefix = [
      ...(item.dma || item.hdma
        ? []
        : copy(0x7e0600, item.reads === 1 ? [0xdb, 0x6b] : [0x6b])),
      ...store(0x2181, 0),
      ...store(0x2182, 6),
      ...store(0x2183, 0),
      ...(item.dma || item.hdma
        ? [
            [0x4300, 0],
            [0x4301, 0x80],
            [0x4302, 0],
            [0x4303, 0x94],
            [0x4304, 0x80],
            [0x4305, 1],
            [0x4306, 0],
            ...(item.hdma ? [[0x420c, 1]] : []),
          ].flatMap(([at, v]) => store(at, v))
        : []),
    ];
    // Three pulls after a bit-product pivot retain {$20FF,$2100}, or {$FFFF,$0000}.
    const preparation =
      item.sp !== undefined
        ? [
            0xc2,
            0x20,
            0xaf,
            0x40,
            0x21,
            0,
            0x29,
            1,
            0,
            0x09,
            item.sp & 255,
            item.sp >>> 8,
            0x5b,
            0xa9,
            0xf0,
            1,
            0x1b,
            0xe2,
            0x30,
            0x28,
            0x7b,
            0x1b,
            ...(item.width === "unknown"
              ? []
              : item.width === "word"
                ? [0xc2, 0x30]
                : [0xe2, 0x30]),
          ]
        : [
            0xc2,
            0x20,
            0xaf,
            0x40,
            0x21,
            0,
            0x29,
            1,
            0,
            0x09,
            0xfc,
            item.wrap ? 0xff : 0x20,
            0x1b,
            0xe2,
            0x30,
            0x28,
            0x2b,
            ...(item.width === "unknown"
              ? []
              : item.width === "word"
                ? [0xc2, 0x30]
                : [0xe2, 0x30]),
          ];
    const child =
      item.dma || item.hdma ? 0x7e0600 + (item.reads === 1 ? 1 : 0) : 0x7e0700;
    const tail = [
      0xe2,
      0x30,
      ...(item.dma
        ? store(0x420b, 1)
        : item.hdma
          ? []
          : [0xaf, 0x80, 0x21, 0, 0x8f, 0, 7, 0x7e]),
      0xc2,
      0x20,
      0xa9,
      0xec,
      1,
      0x1b,
      0xe2,
      0x30,
      0x22,
      child & 255,
      (child >>> 8) & 255,
      child >>> 16,
      item.interrupt ? 0x40 : 0xdb,
    ];
    const body = [...preparation, ...item.op, ...tail];
    if (item.dma || item.hdma) put(0x809400, item.hdma ? [1, 0x6b, 0] : [0x6b]);
    let main = [...prefix, ...body];
    const software = item.interrupt === "brk" || item.interrupt === "cop";
    if (item.interrupt) {
      main = [
        ...prefix,
        ...copy(0x7e0800, body),
        ...(software ? [item.interrupt === "brk" ? 0 : 2, 0x55] : []),
        0xdb,
      ];
      put(
        { nmi: 0xffea, irq: 0xffee, brk: 0xffe6, cop: 0xffe4 }[item.interrupt],
        [0, 8],
      );
    }
    put(0x808000, main);
    const target = item.interrupt
      ? 0x800 + preparation.length
      : 0x808000 + prefix.length + preparation.length;
    const checkpoint = item.interrupt
      ? 0x808000 + prefix.length + body.length * 6
      : null;
    const continuation = target + item.op.length + tail.length - 1;
    const hdmaAt = target + item.op.length;
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0x7e,
        initial_interrupt_disable: false,
        initial_decimal_mode: true,
        initial_condition_flags: {
          negative: false,
          zero: false,
          overflow: true,
        },
        ...(item.interrupt ? { initial_stack_pointer: 0x1f0 } : {}),
        interrupt_events:
          item.interrupt && !software
            ? [{ before_address: checkpoint, kind: item.interrupt }]
            : [],
        hdma_events: item.hdma
          ? ["frame-start", "scanline"].map((kind) => ({
              before_address: hdmaAt,
              kind,
            }))
          : [],
      },
    ];
    const path = join(workspace, `literal-stack-reads-${item.name}.smc`);
    await writeFile(path, original);
    const input = {
      path,
      roots,
      max_file_bytes: original.length,
      max_work_items: 256,
    };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.deepEqual(evidence.parameters, input);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted", item.name);
    const state = decoded(graph, target);
    assert.ok(state, item.name);
    if (item.sp !== undefined) {
      assert.equal(state.facts.sp_domain, null);
      assert.deepEqual(
        [state.facts.sp_bits.known_mask, state.facts.sp_bits.value],
        [0xfffe, item.sp],
      );
    } else
      assert.deepEqual(state.facts.sp_domain, {
        width: 16,
        known_mask: 0xfffe,
        offset: item.wrap ? 0xffff : 0x20ff,
        span: 0,
        origin_state: state.facts.sp_domain.origin_state,
      });
    assert.equal(state.facts.sp_value, null);
    assert.deepEqual(cursor(state.facts), [0, 6, 0, null], item.name);
    const memoryWidths = graph.states.filter(
      (s) => s.status === "decoded" && s.address === target,
    );
    const splitWidth =
      item.width === "unknown" && ["LDA"].includes(state.instruction.mnemonic);
    for (const path of memoryWidths)
      assert.deepEqual(
        cursor(path.facts_after),
        ["data-optional-overlap", "pla-optional-overlap"].includes(item.name) &&
          path.context.m === false
          ? [1, 6, 0, null]
          : item.reads === "optional" &&
              !(item.name === "data-high-optional" && path.context.m === true)
            ? [null, 6, 0, { known_mask: 0x1fffe, offset: 0x600, span: 0 }]
            : [item.reads === 1 ? 1 : 0, 6, 0, null],
        item.name,
      );
    if (splitWidth) {
      assert.deepEqual(memoryWidths.map((s) => s.context.m).sort(), [
        false,
        true,
      ]);
      assert.equal(
        graph.states.find(
          (s) => s.status === "mode-condition" && s.address === target,
        ).cause,
        "operand-width",
      );
    }
    assert.deepEqual(state.data_reads, [], item.name);
    assert.equal(state.facts.frame_index, null, item.name);
    assert.equal(state.facts_after.frame_index, null, item.name);
    assert.equal(state.facts_after.stack_height, 0, item.name);
    if (item.pointer) {
      assert.equal(state.data_pointer.base_address, null);
      assert.deepEqual(state.data_pointer.source_bytes, []);
      assert.equal(state.data_pointer.data_address, null);
    }
    if (item.terminal) {
      const returned = graph.edges.find(
        (e) => e.from_state === state.index && e.kind === "return",
      );
      assert.equal(returned.target_address, null);
      assert.equal(returned.frame_index, null);
      assert.equal(returned.admission, "unresolved");
      assert.deepEqual(returned.stack_reads, []);
      assert.equal(decoded(graph, child), undefined);
    } else if (
      (item.reads === "optional" && item.name !== "data-high-optional") ||
      item.lostCode
    ) {
      assert.equal(decoded(graph, child), undefined);
      assert.equal(decoded(graph, continuation), undefined);
    } else {
      assert.ok(decoded(graph, child), item.name);
      assert.equal(
        decoded(graph, child).instruction.mnemonic,
        "RTL",
        item.name,
      );
      if (item.dma || item.hdma) {
        const writer = graph.ram_writes.find(
          (w) => w.ram_offset === (child & 0x1ffff),
        );
        assert.equal(writer.value, 0x6b);
        assert.deepEqual(writer.source, { kind: "data", read_index: 0 });
        const transfer = graph.states[writer.state_index];
        assert.equal(transfer.status, item.hdma ? "hdma-step" : "dma-transfer");
        assert.deepEqual(
          transfer.data_reads.map((b) => [b.source, b.cpu_address, b.value]),
          [["rom", item.hdma ? 0x809401 : 0x809400, 0x6b]],
        );
        assert.deepEqual(
          transfer.io_writes.map((w) => [
            w.cpu_address,
            w.value,
            w.ram_write_index,
          ]),
          [[0x2180, 0x6b, writer.index]],
        );
      }
      const returned = graph.edges.find(
        (e) => e.kind === "return" && e.target_address === continuation,
      );
      assert.equal(returned.admission, "followed", item.name);
      assert.equal(returned.frame_index, item.interrupt ? 1 : 0, item.name);
      assert.ok(decoded(graph, continuation), item.name);
      if (item.interrupt) {
        const rti = graph.edges.find(
          (e) =>
            e.from_state === decoded(graph, continuation).index &&
            e.kind === "return",
        );
        assert.equal(rti.target_address, checkpoint + (software ? 2 : 0));
        assert.equal(rti.frame_index, null);
        assert.equal(rti.admission, "followed");
        const resumed = decoded(graph, rti.target_address);
        assert.equal(resumed.facts.interrupt_disable, false);
        assert.equal(resumed.facts.decimal_mode, true);
        assert.equal(resumed.context.c, false);
      }
    }
    if (
      [
        "data-byte",
        "pla-optional",
        "nmi",
        "hdma",
        "data-word-always",
        "pld-always",
        "nmi-always",
      ].includes(item.name)
    ) {
      const boundary = item.hdma
        ? graph.states.find(
            (s) => s.status === "hdma-step" && s.hdma_step.kind === "transfer",
          )
        : state;
      assert.ok(boundary, item.name);
      cutoffs.push({ input, graph, boundary, child, name: item.name });
    }
  }
  for (const { input, graph: full, boundary, child, name } of cutoffs)
    for (const limit of [boundary.index, boundary.index + 1]) {
      const evidence = await invoke("discover-snes-code", {
        ...input,
        max_work_items: limit,
      });
      workflows++;
      const graph = evidence.normalized_result.discovery;
      assert.equal(evidence.parameters.max_work_items, limit);
      assert.equal(graph.termination, "work-limit", name);
      assert.equal(graph.coverage.examined_states, limit);
      assert.ok(graph.states.some((s) => s.status === "pending"));
      assert.equal(decoded(graph, child), undefined);
      if (limit > boundary.index)
        assert.deepEqual(
          graph.states[boundary.index].facts_after,
          full.states[boundary.index].facts_after,
        );
    }
  return { ok: true, workflows, original_unchanged: true };
}
