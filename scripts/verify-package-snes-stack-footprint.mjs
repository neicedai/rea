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
const jump = (at) => [0x5c, at & 255, (at >>> 8) & 255, at >>> 16];
const call = (at) => [0x22, at & 255, (at >>> 8) & 255, at >>> 16];
const setup = (sp) => [0xc2, 0x20, 0xa9, sp & 255, sp >>> 8, 0x1b, 0xe2, 0x30];
const partial = (item) => [
  0xc2,
  0x20,
  0xad,
  0x40,
  0x21,
  0x29,
  item.sparse ? 0xf0 : item.top ? 0x0f : 0xff,
  0,
  0x09,
  item.sparse ? 8 : item.top ? 0xf0 : 0,
  item.high ?? (item.top ? 0x1f : 0x18),
  0x1b,
  0xe2,
  0x30,
];
const cases = [
  { name: "php", op: [0x08] },
  { name: "pha-byte", op: [0x48] },
  { name: "pha-word", prepare: [0xc2, 0x20], op: [0x48], count: 2 },
  { name: "phx-word", prepare: [0xc2, 0x10], op: [0xda], count: 2 },
  { name: "phy-byte", op: [0x5a] },
  { name: "phb", op: [0x8b] },
  { name: "phk", op: [0x4b] },
  { name: "phd", op: [0x0b], count: 2 },
  { name: "pea", op: [0xf4, 0x34, 0x12], count: 2 },
  { name: "per", op: [0x62, 0, 0], count: 2 },
  { name: "pei", op: [0xd4, 0x10], count: 2 },
  {
    name: "unknown-m",
    prepare: [0x28],
    op: [0x48],
    count: 2,
    low: 0x1800,
    highEnd: 0x1901,
  },
  {
    name: "unknown-x",
    prepare: [0x28],
    op: [0xda],
    count: 2,
    low: 0x1800,
    highEnd: 0x1901,
  },
  { name: "sparse-word", sparse: true, op: [0xf4, 0x34, 0x12], count: 2 },
  { name: "sparse-call", sparse: true, ramCall: true },
  { name: "sparse-indexed", sparse: true, ramCall: true, indexed: true },
  {
    name: "sparse-alias",
    sparse: true,
    op: [0x08],
    target: 0x7e1808,
    blocked: true,
  },
  {
    name: "top-wram",
    top: true,
    op: [0xf4, 0x34, 0x12],
    count: 2,
    target: 0x7e2000,
    low: 0x1fef,
    highEnd: 0x2000,
  },
  { name: "zero-byte", high: 0, op: [0x08], low: 0, highEnd: 0x100 },
  {
    name: "zero-underflow",
    high: 0,
    op: [0xf4, 0x34, 0x12],
    count: 2,
    blocked: true,
    unmodeled: true,
  },
  {
    name: "possible-io",
    high: 0x21,
    op: [0x08],
    blocked: true,
    unmodeled: true,
  },
  { name: "mixed-jsr", mixed: true, op: [0x20, 0, 0xa0], count: 2 },
  { name: "mixed-pea", mixed: true, op: [0xf4, 0x34, 0x12], count: 2 },
  { name: "emulation-opaque", emulation: true, op: [0x08], target: 0x120 },
  { name: "fresh-frame", op: [0x08], fresh: true },
  { name: "dma-preserved", op: [0x08], dma: true, fresh: true },
  { name: "hdma-preserved", op: [0x08], hdma: true, fresh: true },
  { name: "ram-pointer", op: [0x08], pointer: true },
  { name: "nmi-handler", interrupt: "nmi", handler: true, ramCall: true },
  { name: "irq-handler", interrupt: "irq", handler: true, ramCall: true },
  { name: "nmi-partial-entry", interrupt: "nmi" },
  { name: "irq-partial-entry", interrupt: "irq" },
  { name: "brk-partial-entry", interrupt: "brk", op: [0, 0x55] },
  { name: "cop-partial-entry", interrupt: "cop", op: [2, 0x66] },
];

const fixture = (item) => {
  const original = snesCartridgeFixture("headered");
  const put = (at, bytes) => original.set(bytes, 512 + (at & 0x7fff));
  const target = item.target ?? 0x7e0700;
  const at = item.sparse ? 0x7e18a0 : 0x7e0500;
  const prefix = [
    ...copy(target, item.emulation ? [0x20, 0, 7, 0xdb] : [0xdb]),
    ...copy(0x7e1800, [0xea]),
    ...copy(0x7e1700, [0x6b]),
    ...copy(0x7e0010, [0, 7, 0x7e]),
    ...store(0x2181, 0),
    ...store(0x2182, 0x12),
    ...store(0x2183, 0),
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, item.hdma ? 0x93 : 0x92),
    ...store(0x4304, 0x80),
    ...store(0x4305, 1),
    ...store(0x4306, 0),
  ];
  if (item.hdma) prefix.push(...store(0x420c, 1));
  if (item.ramCall)
    prefix.push(
      ...copy(at, item.indexed ? [0xfc, 0, 6] : call(0x80a000)),
      ...copy(0x7e0600, [0, 7]),
      0xa2,
      0,
    );
  if (item.emulation) prefix.push(...copy(0x700, [0x60]));
  const position = item.mixed
    ? [0x7b, 0x1b]
    : item.emulation
      ? [0xad, 0x40, 0x21, 0x29, 0x0f, 0x09, 0xf0, 0x1b]
      : partial(item);
  const tail = item.emulation
    ? jump(target)
    : item.fresh
      ? [
          ...setup(0x1ff0),
          ...(item.dma ? store(0x420b, 1) : []),
          ...call(item.dma || item.hdma ? 0x7e1200 : 0x7e1700),
          0xdb,
        ]
      : item.pointer
        ? [0xdc, 0x10, 0]
        : item.ramCall
          ? jump(at)
          : jump(target);
  const action = item.op ?? [];
  let focus =
    0x808000 + prefix.length + position.length + (item.prepare?.length ?? 0);
  const root = {
    address: 0x808000,
    initial_cpu: {
      e: item.mixed ? null : !!item.emulation,
      m: true,
      x: true,
      c: false,
    },
    ...(!item.mixed && !item.emulation
      ? { initial_stack_pointer: 0x1ff0 }
      : {}),
    initial_data_bank: 0,
    initial_direct_page: item.mixed ? 0x100 : 0,
    initial_interrupt_disable: item.interrupt === "irq" ? false : true,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    interrupt_events: [],
    hdma_events: [],
  };
  let checkpoint;
  if (item.handler) {
    checkpoint = 0x808000 + prefix.length;
    put(0x808000, [...prefix, 0xdb]);
    focus = 0x9000 + position.length;
    put(0x9000, [...position, ...tail]);
    put(0xa000, [...setup(0x1fec), ...call(0x7e1700), 0x40]);
    root.interrupt_events.push({
      before_address: checkpoint,
      kind: item.interrupt,
    });
  } else {
    put(0x808000, [
      ...prefix,
      ...position,
      ...(item.prepare ?? []),
      ...action,
      ...tail,
    ]);
    put(0xa000, item.mixed ? jump(target) : [0xdb]);
    if (item.interrupt) {
      checkpoint = focus;
      if (item.interrupt === "nmi" || item.interrupt === "irq")
        root.interrupt_events.push({
          before_address: checkpoint,
          kind: item.interrupt,
        });
      put(0x9000, jump(target));
    }
  }
  if (item.hdma)
    root.hdma_events.push(
      ...["frame-start", "scanline"].map((kind) => ({
        before_address: focus + action.length,
        kind,
      })),
    );
  put(0x9200, [0x6b]);
  put(0x9300, [0x81, 0x6b, 0]);
  for (const vector of [0xffea, 0xffee, 0xffe6, 0xffe4]) put(vector, [0, 0x90]);
  return { original, root, target, at, focus, checkpoint };
};
const decodedAt = (graph, at) =>
  graph.states.find((s) => s.status === "decoded" && s.address === at);

/** Authored stack ranges, sparse holes and independent RAM/control targets; no production planner imports. */
export async function verifyPackageSnesStackFootprint(invoke, workspace) {
  let workflows = 0,
    base;
  for (const item of cases) {
    const sample = fixture(item),
      { original, root, focus, target, at, checkpoint } = sample;
    const path = join(workspace, `literal-stack-footprint-${item.name}.smc`);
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
    if (item.name === "php")
      base = { input, examined: graph.coverage.examined_states };
    if (item.ramCall) {
      const called = decodedAt(graph, at);
      assert.ok(called, `${item.name}: disjoint late RAM operand was lost`);
      const edge = graph.edges.find(
        (e) => e.from_state === called.index && e.kind === "call",
      );
      assert.equal(edge.admission, "followed");
      assert.notEqual(edge.frame_index, null);
      assert.equal(graph.call_frames[edge.frame_index].model, "opaque-native");
      assert.ok(decodedAt(graph, item.indexed ? 0x7e0700 : 0x80a000));
      assert.equal(called.ram_writes.length, 0);
      if (!item.handler) {
        assert.deepEqual(
          called.ram_invalidations[0].domain,
          item.indexed
            ? { known_mask: 0x1ff0e, offset: 0x1807, span: 0 }
            : { known_mask: 0x1ff0e, offset: 0x1806, span: 1 },
        );
        assert.equal(called.facts_after.wram_address_mid, 0x12);
        assert.equal(called.dma_invalidation, null);
        assert.equal(
          graph.stack_bytes.filter((b) => b.origin_state === called.index)
            .length,
          item.indexed ? 2 : 3,
        );
        continue;
      }
    } else if (item.fresh) {
      assert.ok(
        decodedAt(graph, item.dma || item.hdma ? 0x7e1200 : 0x7e1700),
        item.name,
      );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index !== null,
        ),
        item.name,
      );
    } else {
      assert.equal(
        !!decodedAt(graph, target),
        !item.blocked,
        `${item.name}: wrong disjoint/alias RAM coverage`,
      );
    }
    if (item.handler) {
      const rti = graph.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
      );
      assert.ok(rti, item.name);
      const returned = graph.edges.find(
        (e) => e.from_state === rti.index && e.kind === "return",
      );
      assert.equal(returned.admission, "followed");
      assert.equal(returned.target_address, checkpoint);
      assert.equal(returned.frame_index, null);
      assert.ok(decodedAt(graph, checkpoint));
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
      continue;
    }
    const pushed =
      item.interrupt === "nmi" || item.interrupt === "irq"
        ? graph.states.find((s) => s.status === "interrupt-entry")
        : decodedAt(graph, focus);
    assert.ok(pushed, item.name);
    assert.equal(pushed.io_writes.length, 0, item.name);
    assert.equal(pushed.other_writes.length, 0, item.name);
    if (item.name === "unknown-m" || item.name === "unknown-x") {
      const flag = item.name === "unknown-m" ? "m" : "x";
      const checkpoint = graph.states.find(
        (s) => s.status === "mode-condition" && s.address === focus,
      );
      assert.equal(checkpoint.cause, "stack-width");
      assert.equal(checkpoint.flag, flag);
      const alternatives = graph.states.filter(
        (s) => s.status === "decoded" && s.address === focus,
      );
      assert.equal(alternatives.length, 2);
      for (const operation of alternatives) {
        const count = operation.context[flag] ? 1 : 2;
        assert.deepEqual(
          operation.ram_invalidations.map(({ start, end }) => [start, end]),
          [[count === 1 ? 0x1801 : 0x1800, 0x1901]],
          item.name,
        );
        assert.equal(operation.facts_after.stack_height, count);
        assert.equal(operation.facts_after.frame_index, null);
        assert.equal(operation.facts_after.wram_address_mid, 0x12);
        assert.equal(operation.dma_invalidation, null);
        assert.equal(
          graph.stack_bytes.filter((b) => b.origin_state === operation.index)
            .length,
          count,
        );
      }
      continue;
    }
    if (item.mixed) {
      if (item.name === "mixed-jsr") {
        const calls = graph.states.filter(
          (s) => s.status === "decoded" && s.address === focus,
        );
        assert.deepEqual(
          calls.map((s) => [
            s.context.e,
            s.facts_after.sp_value,
            s.facts_after.frame_index,
          ]),
          [
            [false, 0xfe, 0],
            [true, 0x1fe, 1],
          ],
        );
        for (const call of calls) {
          assert.deepEqual(call.ram_invalidations, []);
          assert.deepEqual(
            call.ram_writes.map((i) => {
              const w = graph.ram_writes[i];
              return [w.ram_offset, w.value, w.source.kind];
            }),
            [
              [0x100, 0x80, "stack"],
              [call.context.e ? 0x1ff : 0xff, (focus + 2) & 255, "stack"],
            ],
          );
        }
        assert.equal(graph.stack_bytes.length, 4);
        assert.deepEqual(
          graph.call_frames.map((f) => [
            f.model,
            f.parent_frame,
            f.return_address,
          ]),
          [
            ["physical-wram", null, focus + 3],
            ["physical-wram", null, focus + 3],
          ],
        );
      } else {
        const pushes = graph.states.filter(
          (s) => s.status === "decoded" && s.address === focus,
        );
        assert.deepEqual(
          pushes.map((s) => [
            s.context.e,
            s.facts_after.sp_value,
            s.facts_after.stack_height,
          ]),
          [
            [false, 0xfe, 2],
            [true, 0x1fe, 2],
          ],
        );
        for (const push of pushes) {
          assert.deepEqual(
            push.ram_writes.map((i) => {
              const w = graph.ram_writes[i];
              return [w.ram_offset, w.value, w.source.kind];
            }),
            [
              [0x100, 0x12, "stack"],
              [0xff, 0x34, "stack"],
            ],
          );
          assert.deepEqual(push.ram_invalidations, []);
        }
        assert.equal(graph.stack_bytes.length, 4);
        assert.equal(graph.call_frames.length, 0);
      }
      continue;
    }

    assert.equal(pushed.facts.sp_value, null);
    assert.equal(pushed.ram_writes.length, 0);
    if (item.unmodeled) {
      assert.deepEqual(
        pushed.ram_invalidations.map(({ start, end }) => [start, end]),
        [[0, 0x20000]],
      );
      assert.notEqual(pushed.dma_invalidation, null);
      continue;
    }
    if (item.sparse) {
      if (item.count === 2)
        assert.deepEqual(pushed.ram_invalidations[0].domain, {
          known_mask: 0x1ff0e,
          offset: 0x1807,
          span: 0,
        });
      else
        assert.deepEqual(
          [
            pushed.ram_invalidations[0].known_mask,
            pushed.ram_invalidations[0].value,
          ],
          [0x1ff0f, 0x1808],
        );
    } else if (item.emulation) {
      assert.deepEqual(
        pushed.ram_invalidations.map(({ start, end }) => [start, end]),
        [[0x1f0, 0x200]],
      );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.frame_index !== null &&
            e.admission === "followed",
        ),
      );
    } else {
      assert.deepEqual(
        pushed.ram_invalidations.map(({ start, end }) => [start, end]),
        [
          [
            item.low ?? 0x1800 - (item.interrupt ? 3 : (item.count ?? 1) - 1),
            item.highEnd ?? 0x1900,
          ],
        ],
        item.name,
      );
    }
    assert.equal(pushed.facts_after.wram_address_mid, 0x12);
    assert.equal(pushed.dma_invalidation, null);
    assert.equal(
      pushed.facts_after.frame_index,
      item.interrupt && !item.handler ? 0 : null,
    );
    if (!item.fresh && !item.emulation)
      assert.equal(
        graph.stack_bytes.filter((b) => b.origin_state === pushed.index).length,
        item.mixed || item.name.startsWith("unknown-")
          ? 0
          : item.interrupt
            ? 4
            : (item.count ?? 1),
        item.name,
      );
  }
  for (const limit of [base.examined - 2, base.examined - 1]) {
    const evidence = await invoke("discover-snes-code", {
      ...base.input,
      max_work_items: limit,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(evidence.parameters.max_work_items, limit);
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, limit);
    assert.equal(
      graph.states.some(
        (s) => s.status === "decoded" && s.address === 0x7e0700,
      ),
      false,
    );
    assert.ok(graph.states.some((s) => s.status === "pending"));
  }
  return { ok: true, workflows, original_unchanged: true };
}
