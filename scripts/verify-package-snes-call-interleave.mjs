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
const cases = [
  { name: "jsl-zero" },
  { name: "jsl-high-mirror", bank: 0x80 },
  { name: "jsl-wram", bank: 0x7e },
  { name: "emulation", e: true, offset: 0x180 },
  { name: "emulation-wram", e: true, bank: 0x7e, offset: 0x180 },
  { name: "emulation-wrap", e: true, offset: 0xfd, wrap: true },
  { name: "mixed-e-wrap", e: null, offset: 0xfd, wrap: true },
  { name: "indexed-first", indexed: true },
  { name: "indexed-second", indexed: true, second: true },
  { name: "indexed-mirror", indexed: true, bank: 0x7e },
  { name: "indexed-unknown-x", indexed: true, unknownX: true },
  {
    name: "indexed-unknown-table",
    indexed: true,
    second: true,
    unknownTable: true,
  },
  { name: "nonreturning", stop: true },
  { name: "outer-call", outer: true },
  { name: "nmi", interrupt: "nmi" },
  { name: "irq", interrupt: "irq" },
  { name: "dma-code", dma: true },
  { name: "hdma-code", hdma: true },
  { name: "interleaved-roots", multi: true },
];
const fixture = (item) => {
  const original = snesCartridgeFixture("headered");
  const put = (at, bytes) => original.set(bytes, 512 + (at & 0x7fff));
  const bank = item.bank ?? 0;
  const offset =
    item.offset ?? (item.interrupt ? 0x1fe9 : item.outer ? 0x1fea : 0x500);
  const at = (bank << 16) | offset;
  const code = item.indexed
    ? [0xfc, 0, 6, 0xdb, 0, 0xdb]
    : [0x22, 0, 0x90, 0x80, 0xdb];
  let prefix =
    item.dma || item.hdma
      ? [
          ...copy(0x7e0000 + offset + 4, [0xdb]),
          ...store(0x2181, offset & 255),
          ...store(0x2182, offset >>> 8),
          ...store(0x2183, 0),
          ...store(0x4300, 0),
          ...store(0x4301, 0x80),
          ...store(0x4302, 0),
          ...store(0x4303, item.hdma ? 0x93 : 0x92),
          ...store(0x4304, 0x80),
          ...store(0x4305, 4),
          ...store(0x4306, 0),
          ...store(item.hdma ? 0x420c : 0x420b, 1),
        ]
      : copy(
          0x7e0000 + offset,
          item.outer || item.interrupt ? code.slice(0, 4) : code,
        );
  if (item.indexed) {
    if (!item.unknownX) prefix.push(0xa2, 0);
    prefix.push(...copy(0x7e02fc, [0x60]), ...copy(0x7e0700, [0x60]));
    if (item.second && !item.unknownTable)
      prefix.push(...copy(0x7e0200, [0, 7]));
  }
  if (!item.indexed && bank === 0x7e) prefix.push(...copy(0x7e9000, [0x6b]));
  if (item.wrap) prefix.push(...copy(0x7e01fe, [0, 1, 0]));
  put(0x9200, code.slice(0, 4));
  put(0x9300, [0x84, ...code.slice(0, 4), 0]);
  put(0x9000, [item.stop ? 0xdb : 0x6b]);
  const root = {
    address: 0x808000,
    initial_cpu: { e: item.e ?? false, m: true, x: true, c: false },
    initial_stack_pointer:
      item.outer || item.interrupt
        ? 0x1ff0
        : offset + (item.indexed && !item.second ? 2 : 3),
    initial_data_bank: 0,
    initial_direct_page: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: {
      negative: false,
      zero: false,
      overflow: !!item.interrupt,
    },
    interrupt_events: [],
    hdma_events: [],
  };
  if (item.e === null) {
    root.initial_cpu.e = null;
    delete root.initial_stack_pointer;
    root.initial_direct_page = 0x100;
    prefix.push(0x7b, 0x1b);
  }
  let checkpoint;
  if (item.outer) {
    assert.ok(prefix.length < 0x68);
    put(0x808000, [
      ...prefix,
      ...Array(0x68 - prefix.length).fill(0xea),
      0x22,
      0,
      0x94,
      0x80,
      0xdb,
    ]);
    put(0x9400, jump(at));
    checkpoint = 0x80806c;
  } else if (item.interrupt) {
    prefix.push(0xc2, 0x30, 0xa9, 1, 0);
    checkpoint = 0x808000 + prefix.length;
    put(0x808000, [...prefix, 0xdb]);
    put(0x9400, jump(at));
    put(0xffea, [0, 0x94]);
    put(0xffee, [0, 0x94]);
    root.interrupt_events = [
      { before_address: checkpoint, kind: item.interrupt },
    ];
  } else put(0x808000, [...prefix, ...jump(at)]);
  if (item.hdma)
    root.hdma_events = ["frame-start", ...Array(4).fill("scanline")].map(
      (kind) => ({ before_address: at, kind }),
    );
  const roots = [root];
  if (item.multi) {
    put(0x8400, [...Array(12).fill(0xea), 0x20, 0, 0x94, 0xdb]);
    put(0x9400, [0x60]);
    roots.push({ ...root, address: 0x808400, initial_stack_pointer: 0x1ff0 });
  }
  return { original, roots, at, checkpoint };
};

/** Literal early/late RAM witnesses and exact saved returns; no production decoder or stack imports. */
export async function verifyPackageSnesCallInterleave(invoke, workspace) {
  let workflows = 0,
    base;
  for (const item of cases) {
    const { original, roots, at, checkpoint } = fixture(item);
    const path = join(workspace, `literal-call-interleave-${item.name}.smc`);
    await writeFile(path, original);
    const input = { path, roots, max_work_items: 256 };
    let evidence;
    try {
      evidence = await invoke("discover-snes-code", input);
    } catch (error) {
      throw new Error(`${item.name}: ${error.message}`, { cause: error });
    }
    workflows++;
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    if (item.unknownX) {
      assert.equal(graph.termination, "work-limit", item.name);
      assert.equal(graph.coverage.examined_states, 256);
      assert.ok(graph.coverage.pending_states > 0);
      const conditions = graph.states.filter(
        (state) =>
          state.status === "index-value-condition" && state.address === at,
      );
      assert.equal(graph.coverage.index_states, conditions.length);
      assert.ok(conditions.length > 0);
      for (const state of conditions) {
        assert.equal(state.register, "x");
        assert.ok(state.bit_index < 8);
        assert.equal(state.facts.sp_value, roots[0].initial_stack_pointer);
        assert.deepEqual(
          state.source_bytes.map((byte) => byte.value),
          [0xfc],
        );
        assert.deepEqual(state.facts_after, state.facts);
        assert.deepEqual(state.ram_writes, []);
      }
      assert.equal(
        graph.states.some(
          (state) => state.status === "stack-step" && state.address === at,
        ),
        false,
      );
      assert.deepEqual(graph.call_frames, []);
      assert.deepEqual(graph.stack_bytes, []);
      assert.deepEqual(graph.indirect_pointers, []);
      assert.equal(
        graph.edges.some(
          (edge) => edge.kind === "call" || edge.kind === "return",
        ),
        false,
      );
      continue;
    }
    assert.equal(graph.termination, "queue-exhausted", item.name);
    const call = graph.states.find(
      (s) =>
        s.status === "stack-step" &&
        s.address === at &&
        s.stack_result?.kind === "call",
    );
    assert.ok(
      call,
      `${item.name}: a real RAM prefix alias still stops before its late operand`,
    );
    const edge = graph.edges.find(
      (e) => e.from_state === call.index && e.kind === "call",
    );
    const unknown = item.unknownX || item.unknownTable;
    const target = unknown
      ? null
      : item.indexed
        ? (at & 0xff0000) | (item.second ? 0x700 : 0x2fc)
        : (at & 0xff0000) | 0x9000;
    assert.equal(edge.target_address, target, item.name);
    assert.equal(edge.admission, unknown ? "unresolved" : "followed");
    if (item.e === null) {
      const controls = graph.states.filter(
        (s) =>
          s.status === "stack-step" &&
          s.address === at &&
          s.stack_action === "control",
      );
      assert.deepEqual(
        controls.map((s) => [
          s.context.e,
          s.facts_after.sp_value,
          s.facts_after.frame_index,
        ]),
        [
          [false, 0xfd, 0],
          [true, 0x1fd, 1],
        ],
      );
      assert.deepEqual(
        graph.call_frames.map((f) => [
          f.sp_before,
          f.sp_after,
          f.return_address,
          f.parent_frame,
        ]),
        [
          [0x100, 0xfd, at + 4, null],
          [0x100, 0x1fd, at + 4, null],
        ],
      );
      for (const control of controls) {
        const pushes = graph.states.filter(
          (s) =>
            s.status === "stack-step" &&
            s.address === at &&
            s.stack_action === "push" &&
            s.context.e === control.context.e,
        );
        assert.deepEqual(
          pushes.map((s) => {
            const w = graph.ram_writes[s.ram_writes[0]];
            return [w.ram_offset, w.value];
          }),
          [
            [0x100, 0],
            [0xff, 1],
            [0xfe, 0],
          ],
        );
        const frame = graph.call_frames[control.facts_after.frame_index];
        assert.deepEqual(
          frame.stack_indices.map((i) => graph.stack_bytes[i].origin_state),
          pushes.map((s) => s.index),
        );
      }
      assert.deepEqual(
        graph.edges
          .filter((e) => e.kind === "return")
          .map((e) => [
            graph.states[e.from_state].context.e,
            e.frame_index,
            e.target_address,
            e.admission,
          ]),
        [
          [false, 0, at + 4, "followed"],
          [true, null, at + 4, "followed"],
        ],
      );
      assert.deepEqual(
        graph.edges
          .filter((e) => e.kind === "call-continuation")
          .map((e) => [e.frame_index, e.admission]),
        [[1, "unresolved"]],
      );
      continue;
    }
    const framed = item.e !== null;
    assert.equal(edge.frame_index !== null, framed, item.name);
    const frame = framed ? graph.call_frames[edge.frame_index] : null;
    const pushes = graph.states.filter(
      (s) =>
        s.status === "stack-step" &&
        s.address === at &&
        s.stack_action === "push",
    );
    assert.equal(pushes.length, item.indexed ? 2 : 3);
    const values = item.indexed
      ? [((at + 2) >>> 8) & 255, (at + 2) & 255]
      : [at >>> 16, ((at + 3) >>> 8) & 255, (at + 3) & 255];
    assert.deepEqual(
      pushes.map((s) => graph.ram_writes[s.ram_writes[0]].value),
      values,
    );
    assert.ok(
      pushes.every(
        (s) =>
          s.ram_writes.length === 1 &&
          s.io_writes.length === 0 &&
          s.other_writes.length === 0,
      ),
    );
    const late = graph.states.find(
      (s) =>
        s.status === "stack-step" &&
        s.address === at &&
        s.stack_action === "fetch-late",
    );
    if (!item.indexed && at >>> 16 === 0x80)
      assert.notEqual(
        late.source_bytes[0].write_index,
        pushes[0].ram_writes[0],
      );
    else
      assert.equal(
        late.source_bytes[0].write_index,
        pushes[item.indexed && item.second ? 1 : 0].ram_writes[0],
        item.name,
      );
    assert.equal(
      call.stack_instruction.source_bytes.at(-1).value,
      item.indexed ? (item.second ? 2 : 5) : at >>> 16,
    );
    if (framed) {
      assert.deepEqual(
        frame.stack_indices.map((i) => graph.stack_bytes[i].origin_state),
        pushes.map((s) => s.index),
      );
      assert.equal(frame.call_state, call.index);
    }
    if (!unknown && !item.stop && item.e !== null) {
      const returned = graph.edges.find(
        (e) =>
          e.kind === "return" &&
          e.from_state > call.index &&
          e.target_address === at + (item.indexed ? 3 : 4),
      );
      assert.ok(returned, item.name);
      assert.equal(returned.admission, "followed");
      assert.equal(returned.frame_index, item.wrap ? null : edge.frame_index);
      if (!item.outer && !item.interrupt) {
        const resumed = graph.states.find(
          (s) =>
            s.status === "decoded" && s.address === returned.target_address,
        );
        assert.equal(resumed.instruction.mnemonic, item.second ? "ORA" : "STP");
      }
    }
    const continuation = graph.edges.filter(
      (e) => e.from_state === call.index && e.kind === "call-continuation",
    );
    assert.equal(
      continuation.length,
      item.stop || unknown || item.wrap ? 1 : 0,
    );
    if (item.outer || item.interrupt) {
      assert.equal(frame.parent_frame, 0);
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === 0 &&
            e.target_address === checkpoint,
        ),
        item.name,
      );
      assert.ok(
        graph.states.some(
          (s) =>
            s.status === "decoded" &&
            s.address === checkpoint &&
            s.instruction.mnemonic === "STP",
        ),
      );
    }
    if (item.dma || item.hdma) {
      const source =
        graph.ram_writes[call.stack_instruction.source_bytes[0].write_index];
      assert.equal(
        graph.states[source.state_index].status,
        item.dma ? "dma-transfer" : "hdma-step",
      );
    }
    if (item.name === "jsl-zero") base = { input, graph, at };
  }
  const admission = base.graph.states.find(
    (s) => s.status === "stack-step" && s.stack_action === "start-instruction",
  );
  const phases = base.graph.states.filter(
    (s) =>
      s.status === "stack-step" &&
      ["push", "fetch-late", "control"].includes(s.stack_action),
  );
  for (const last of [admission, ...phases]) {
    const limit = base.graph.states.filter(
      (s) => s.index <= last.index && s.status !== "pending",
    ).length;
    const evidence = await invoke("discover-snes-code", {
      ...base.input,
      max_work_items: limit,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, limit);
    assert.ok(graph.states.some((s) => s.status === "pending"));
    const completed = last.stack_action === "control";
    assert.equal(graph.call_frames.length, completed ? 1 : 0);
    assert.equal(graph.stack_bytes.length, completed ? 3 : 0);
    assert.equal(
      graph.ram_writes.filter(
        (w) => graph.states[w.state_index].status === "stack-step",
      ).length,
      phases.filter((s) => s.index <= last.index && s.stack_action === "push")
        .length,
    );
    assert.equal(
      graph.states.some((s) => s.status === "decoded" && s.address === 0x9000),
      false,
    );
  }
  return { ok: true, workflows, original_unchanged: true };
}
