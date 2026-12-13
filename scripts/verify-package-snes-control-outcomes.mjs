import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const raw = [
  { name: "stop", code: [0xdb], flow: "stop" },
  {
    name: "fallthrough",
    code: [0xea, 0xdb],
    flow: "fallthrough",
    target: 0x808001,
    extra: 0x808001,
  },
  {
    name: "direct-jump",
    code: [0x4c, 0, 0x83],
    flow: "jump",
    target: 0x808300,
    extra: 0x808300,
  },
  {
    name: "long-jump",
    code: [0x5c, 0, 0x83, 0x80],
    flow: "jump",
    target: 0x808300,
    extra: 0x808300,
  },
  {
    name: "short-branch",
    code: [0x80, 0x1e],
    flow: "branch",
    target: 0x808020,
    extra: 0x808020,
  },
  {
    name: "long-branch",
    code: [0x82, 0xfd, 2],
    flow: "branch",
    target: 0x808300,
    extra: 0x808300,
  },
  {
    name: "short-pointer",
    code: [0x6c, 0, 0x84],
    flow: "jump",
    target: 0x808300,
    extra: 0x808300,
    pointer: [0x8400, 0x8401],
  },
  {
    name: "long-pointer",
    code: [0xdc, 0, 0x84],
    flow: "jump",
    target: 0x808300,
    extra: 0x808300,
    pointer: [0x8400, 0x8401, 0x8402],
  },
  {
    name: "indexed-pointer",
    code: [0xa2, 0, 0x7c, 0, 0x84],
    at: 0x808002,
    flow: "jump",
    target: 0x808300,
    extra: 0x808300,
    pointer: [0x808400, 0x808401],
  },
  {
    name: "unknown-index",
    code: [0x7c, 0, 0x84],
    flow: "jump",
    target: null,
    pointer: [],
  },
  {
    name: "unknown-pointer",
    code: [0x6c, 0, 7],
    flow: "jump",
    target: null,
    pointer: [0x700, 0x701],
  },
  {
    name: "wai-unqualified",
    code: [0xcb, 0xdb],
    flow: "wait",
    extra: 0x808001,
  },
  { name: "wai-empty", code: [0xcb, 0xdb], flow: "wait", events: [] },
  {
    name: "stop-next-event",
    code: [0xdb],
    flow: "stop",
    events: [{ before_address: 0x808001, kind: "nmi" }],
  },
];
const waits = [
  { name: "wai-nmi-native", kind: "nmi", i: false },
  { name: "wai-nmi-emulation", kind: "nmi", i: false, e: true },
  { name: "wai-irq-masked", kind: "irq", i: true, seed: true },
  { name: "wai-irq-unknown", kind: "irq", i: null, seed: true, change: true },
  { name: "wai-budget-1", kind: "nmi", i: false, budget: 1 },
  { name: "wai-budget-2", kind: "nmi", i: false, budget: 2 },
];
const initial = (address, item = {}) => ({
  address,
  initial_cpu: { e: item.e ?? false, m: true, x: true, c: false },
  initial_stack_pointer: item.e ? 0x1f0 : 0x1ff0,
  initial_direct_page: 0,
  initial_data_bank: 0,
  initial_decimal_mode: false,
  initial_interrupt_disable: item.i === undefined ? false : item.i,
  initial_condition_flags: { negative: false, zero: false, overflow: false },
});
const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];

/** Literal opcode-owned outcomes and WAI/RAM/RTI paths, independent of the production control interpreter. */
export async function verifyPackageSnesControlOutcomes(invoke, workspace) {
  let workflows = 0;
  const run = async (item, roots, populate, budget = 96) => {
    const original = snesCartridgeFixture("headered");
    const put = (address, bytes) =>
      original.set(bytes, 512 + (address & 0x7fff));
    populate(put);
    const path = join(workspace, `literal-control-${item.name}.smc`);
    await writeFile(path, original);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(
      graph.coverage.examined_states,
      graph.states.filter((s) => s.status !== "pending").length,
    );
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    return graph;
  };
  for (const item of raw) {
    const roots = [initial(0x808000), initial(0x808100)];
    if (item.extra !== undefined) roots.push(initial(item.extra));
    if (item.events !== undefined) roots[0].interrupt_events = item.events;
    const graph = await run(item, roots, (put) => {
      put(0x8000, item.code);
      put(0x8020, [0xdb]);
      put(0x8100, [0x20, 0, 0x82, 0xdb]);
      put(0x8200, [0x60]);
      put(0x8300, [0xdb]);
      put(0x8400, [0, 0x83, 0x80]);
    });
    const unknownIndex = item.name === "unknown-index";
    assert.equal(
      graph.termination,
      unknownIndex ? "work-limit" : "queue-exhausted",
    );
    const source = graph.states.find(
      (s) =>
        s.status === (unknownIndex ? "index-value-condition" : "decoded") &&
        s.address === (item.at ?? 0x808000),
    );
    assert.ok(source, item.name);
    const edges = graph.edges.filter((e) => e.from_state === source.index);
    if (unknownIndex) {
      assert.equal(graph.coverage.examined_states, 96);
      assert.ok(graph.coverage.pending_states > 0);
      assert.ok(graph.coverage.index_states > 0);
      assert.equal(source.register, "x");
      assert.equal(source.bit_index, 0);
      assert.deepEqual(
        source.source_bytes.map((b) => b.value),
        [0x7c],
      );
      assert.deepEqual(source.facts_after, source.facts);
      assert.deepEqual(source.data_reads, []);
      assert.deepEqual(source.ram_writes, []);
      assert.deepEqual(
        edges.map((e) => [
          e.kind,
          e.target_address,
          e.frame_index,
          e.pointer_index,
        ]),
        [
          ["index-bit-clear", source.address, null, null],
          ["index-bit-set", source.address, null, null],
        ],
      );
      assert.equal(graph.indirect_pointers.length, 0);
    } else if (item.flow === "stop") assert.deepEqual(edges, []);
    else {
      assert.equal(edges.length, 1);
      const edge = edges[0];
      assert.equal(
        edge.kind,
        item.flow === "branch" ? "branch-taken" : item.flow,
      );
      assert.equal(
        edge.admission,
        item.flow === "wait" || item.target === null
          ? "unresolved"
          : "followed",
      );
      assert.equal(
        edge.target_address,
        item.flow === "wait" ? null : item.target,
      );
      assert.equal(edge.frame_index, null);
      assert.deepEqual(edge.stack_reads, []);
      if (item.pointer) {
        const pointer = graph.indirect_pointers.find(
          (p) => p.state_index === source.index,
        );
        assert.ok(pointer);
        assert.equal(edge.pointer_index, pointer.index);
        assert.deepEqual(
          pointer.source_bytes.map((b) => b.cpu_address),
          item.pointer,
        );
        assert.equal(pointer.target_address, item.target);
        assert.equal(edge.reason, pointer.reason);
      } else assert.equal(edge.pointer_index, null);
    }
    const boundaries = graph.frontiers.filter(
      (f) => f.state_index === source.index,
    );
    assert.equal(
      boundaries.length,
      !unknownIndex && (item.flow === "wait" || item.target === null) ? 1 : 0,
    );
    if (item.flow === "wait") {
      assert.equal(boundaries[0].reason, "wait-resume");
      assert.equal(boundaries[0].address, source.address);
      assert.deepEqual(
        boundaries[0].source_bytes,
        source.instruction.source_bytes,
      );
    }
    assert.ok(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index === 0 &&
          e.target_address === 0x808103,
      ),
    );
    assert.equal(
      graph.states.some((s) => s.status === "interrupt-entry"),
      false,
    );
  }
  for (const item of waits) {
    const root = initial(item.budget ? 0x80a000 : 0x808000, item);
    root.interrupt_events = [{ before_address: 0x80a001, kind: item.kind }];
    root.hdma_events = [];
    const prefix = item.seed
      ? [...store(0x7e0400, 0x6b), ...store(0x7e0401, 0x6b)]
      : [];
    const graph = await run(
      item,
      [root],
      (put) => {
        put(0x8000, [...prefix, 0x20, 0, 0xa0, 0xdb]);
        put(0xa000, [0xcb, 0x22, 0, 4, 0x7e, 0x60]);
        put(0x9000, [
          ...store(0x7e0400, item.change ? 0xea : 0x6b),
          0x5c,
          0x0a,
          0x90,
          0x80,
          0x40,
        ]);
        for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
          put(vector, [0, 0x90]);
      },
      item.budget ?? 96,
    );
    const wait = graph.states.find(
      (s) => s.status === "decoded" && s.address === 0x80a000,
    );
    assert.ok(wait, item.name);
    const edge = graph.edges.find((e) => e.from_state === wait.index);
    assert.equal(edge.kind, "wait");
    assert.equal(edge.admission, "followed");
    assert.equal(edge.target_address, 0x80a001);
    assert.equal(edge.frame_index, null);
    assert.equal(wait.facts_after.interrupt_event_index, 0);
    assert.equal(
      graph.frontiers.some((f) => f.reason === "wait-resume"),
      false,
    );
    if (item.budget) {
      assert.equal(graph.termination, "work-limit");
      assert.equal(graph.coverage.examined_states, item.budget);
      assert.equal(
        graph.states.at(-1).address,
        item.budget === 1 ? 0x80a001 : 0x9000,
      );
      assert.equal(graph.states.at(-1).status, "pending");
      assert.equal(graph.coverage.interrupt_states, item.budget - 1);
      continue;
    }
    assert.equal(graph.termination, "queue-exhausted");
    const ram = graph.states.filter(
      (s) => s.status === "decoded" && s.address === 0x7e0400,
    );
    assert.deepEqual(
      ram.map((s) => s.instruction.mnemonic).sort(),
      item.change ? ["NOP", "RTL"] : ["RTL"],
    );
    assert.ok(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index === 0 &&
          e.target_address === 0x808000 + prefix.length + 3,
      ),
    );
    const entries = graph.states.filter((s) => s.status === "interrupt-entry");
    assert.deepEqual(
      entries.map((s) => s.interrupt_outcome).sort(),
      item.i === true
        ? ["masked"]
        : item.i === null
          ? ["conditional", "entered", "masked"]
          : ["entered"],
    );
    for (const entry of entries.filter(
      (s) => s.interrupt_outcome === "entered",
    ))
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === entry.interrupt_frame &&
            e.target_address === 0x80a001,
        ),
      );
    if (item.i === true)
      assert.equal(
        graph.states.some(
          (s) => s.status === "decoded" && s.address === 0x9000,
        ),
        false,
      );
  }
  return { ok: true, workflows, original_unchanged: true };
}
