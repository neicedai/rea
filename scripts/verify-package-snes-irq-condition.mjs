import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal IRQ alternatives and path-local RAM programs; no production IRQ interpreter. */
export async function verifyPackageSnesIrqCondition(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = [...store(0x7e0400, 0x6b), ...store(0x7e0401, 0x6b)];
  const run = async (name, option = {}, budget = 256) => {
    const original = snesCartridgeFixture("headered");
    const transferSetup =
      option.dma || option.hdma
        ? [
            ...store(0x2181, 0),
            ...store(0x2182, 4),
            ...store(0x2183, 0),
            ...store(0x4300, 0),
            ...store(0x4301, 0x80),
            ...store(0x4302, 0),
            ...store(0x4303, 0x92),
            ...store(0x4304, 0x80),
            ...(option.hdma
              ? [...store(0x4307, 0), ...store(0x420c, 1)]
              : [
                  ...store(0x4305, 1),
                  ...store(0x4306, 0),
                  ...store(0x420c, 0),
                  ...store(0x420b, 1),
                ]),
          ]
        : [];
    const programPrefix = [...prefix, ...transferSetup];
    const extra = option.word
      ? [0xc2, 0x30]
      : option.pulled
        ? [0xaf, 0, 9, 0x7e, 0x48, 0x28]
        : [];
    const outer = option.wait || option.nosp ? false : true;
    const start = 0x808000 + programPrefix.length + extra.length;
    const boundary = outer ? 0x808100 : start + (option.wait ? 1 : 0);
    const body = outer
      ? [0x20, 0, 0x81, 0xdb]
      : [...(option.wait ? [0xcb] : []), 0x22, 0, 4, 0x7e, 0xdb];
    const stop = start + (outer ? 3 : option.wait ? 5 : 4);
    const kind = option.kind ?? "irq";
    const events = option.nested
      ? [
          { before_address: boundary, kind: "nmi" },
          { before_address: 0x900e, kind: "irq" },
        ]
      : option.sequence
        ? option.sequence.map((kind) => ({ before_address: boundary, kind }))
        : [{ before_address: boundary, kind }];
    const irqTarget = option.missing ? 0x1234 : 0x9100;
    const nested = [
      0xaf,
      0,
      9,
      0x7e,
      0x48,
      0x28,
      0xe2,
      0x30,
      ...store(0x7e0400, 0xea),
      0xea,
      0x40,
    ];
    for (const [address, bytes] of [
      [0x808000, [...programPrefix, ...extra, ...body]],
      [0x808100, [0x22, 0, 4, 0x7e, 0x60]],
      [
        0x9000,
        option.nested ? nested : [0xe2, 0x30, ...store(0x7e0400, 0xea), 0x40],
      ],
      [
        0x9100,
        option.unchanged
          ? [0x40]
          : [0xe2, 0x30, ...store(0x7e0400, option.revert ? 0x6b : 0xea), 0x40],
      ],
      [0xffea, [0, 0x90]],
      [0xfffa, [0, 0x90]],
      [0xffee, [irqTarget & 255, irqTarget >>> 8]],
      [0xfffe, [irqTarget & 255, irqTarget >>> 8]],
      [0x9200, option.hdma ? [0x81, 0xea, 0] : [0xea]],
    ])
      original.set(
        bytes,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const roots = [
      Object.fromEntries(
        Object.entries({
          address: 0x808000,
          initial_cpu: {
            e: option.e === undefined ? false : option.e,
            m: true,
            x: true,
            c: false,
          },
          initial_stack_pointer: option.nosp ? undefined : 0x1f0,
          initial_interrupt_disable: option.omitted
            ? undefined
            : option.i === undefined
              ? null
              : option.i,
          initial_decimal_mode: option.decimal ?? false,
          initial_condition_flags: {
            negative: null,
            zero: null,
            overflow: false,
          },
          interrupt_events: events,
          hdma_events: option.hdma
            ? ["frame-start", "scanline"].map((kind) => ({
                before_address: boundary,
                kind,
              }))
            : [],
        }).filter(([, value]) => value !== undefined),
      ),
    ];
    const path = join(workspace, `literal-irq-condition-${name}.smc`);
    await writeFile(path, original);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    const check = (byte) => {
      if (byte.file_offset !== undefined)
        assert.equal(original[byte.file_offset], byte.value);
    };
    for (const state of graph.states) {
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(check);
      state.data_reads?.forEach(check);
      state.data_pointer?.source_bytes.forEach(check);
    }
    for (const pointer of graph.indirect_pointers)
      pointer.source_bytes.forEach(check);
    assert.deepEqual(await readFile(path), original);
    for (const state of graph.states.filter(
      (state) =>
        state.status === "interrupt-entry" &&
        state.interrupt_outcome === "conditional",
    )) {
      assert.equal(state.interrupt_kind, "irq");
      assert.equal(state.facts.interrupt_disable, null);
      assert.deepEqual(state.facts_after, state.facts);
      assert.deepEqual(state.data_reads, []);
      assert.deepEqual(state.ram_writes, []);
      assert.equal(state.interrupt_frame, null);
      assert.equal(state.vector_address, null);
      assert.equal(state.handler_address, null);
      const edges = graph.edges.filter(
        (edge) => edge.from_state === state.index,
      );
      assert.deepEqual(
        edges.map((edge) => [
          edge.kind,
          edge.admission,
          edge.target_address,
          edge.frame_index,
        ]),
        [
          ["interrupt-i-clear", "followed", state.address, null],
          ["interrupt-i-set", "followed", state.address, null],
        ],
      );
      for (const [index, edge] of edges.entries())
        assert.deepEqual(graph.states[edge.to_state].facts, {
          ...state.facts,
          interrupt_disable: index === 1,
        });
    }
    for (const state of graph.states.filter(
      (state) =>
        state.status === "interrupt-entry" &&
        state.interrupt_kind === "irq" &&
        state.interrupt_outcome === "entered",
    )) {
      assert.equal(state.facts.interrupt_disable, false);
      assert.equal(
        state.facts_after.interrupt_event_index,
        state.facts.interrupt_event_index + 1,
      );
      if (state.interrupt_frame !== null) {
        const frame = graph.call_frames[state.interrupt_frame];
        assert.equal(
          graph.stack_bytes[frame.stack_indices.at(-1)]
            .status_interrupt_disable,
          false,
        );
      }
    }
    return { graph, stop, boundary };
  };
  const decoded = (graph, address) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
  const split = (graph) =>
    graph.states.filter(
      (state) =>
        state.status === "interrupt-entry" &&
        state.interrupt_outcome === "conditional",
    );
  const endFlags = ({ graph, stop }) =>
    graph.states
      .filter(
        (state) =>
          state.status === "decoded" &&
          state.instruction.mnemonic === "STP" &&
          (state.address & 65535) === (stop & 65535),
      )
      .map((state) => state.facts.interrupt_disable)
      .sort();
  const ramKinds = (graph) =>
    decoded(graph, 0x7e0400)
      .map((state) => [
        state.facts.interrupt_disable,
        state.instruction.mnemonic,
      ])
      .sort();
  for (const [name, option] of [
    ["native", {}],
    ["emulation", { e: true }],
    ["omitted-i", { omitted: true }],
    ["decimal", { decimal: true }],
    ["word", { word: true }],
    ["pulled-i", { pulled: true, i: true }],
  ]) {
    const result = await run(name, option);
    assert.equal(split(result.graph).length, 1);
    assert.deepEqual(ramKinds(result.graph), [
      [false, "NOP"],
      [true, "RTL"],
    ]);
    assert.deepEqual(endFlags(result), [false, true]);
    assert.equal(
      result.graph.edges.filter(
        (edge) => edge.kind === "return" && edge.frame_index === 0,
      ).length,
      2,
    );
    if (option.e === true) {
      assert.equal(
        decoded(result.graph, result.stop)[0].facts.interrupt_disable,
        true,
      );
      assert.equal(
        decoded(result.graph, result.stop & 65535)[0].facts.interrupt_disable,
        false,
      );
    }
    if (option.decimal)
      assert.ok(
        split(result.graph).every(
          (state) => state.facts_after.decimal_mode === true,
        ),
      );
  }
  for (const [name, option] of [
    ["unknown-e", { e: null }],
    ["wai-unknown-e", { e: null, wait: true }],
  ]) {
    const result = await run(name, option);
    assert.equal(split(result.graph).length, 1);
    assert.deepEqual(ramKinds(result.graph), [
      [false, "NOP"],
      [false, "NOP"],
      [true, "RTL"],
    ]);
    assert.deepEqual(endFlags(result), [false, false, true]);
    assert.equal(result.graph.coverage.mode_states, 1);
    assert.ok(
      !result.graph.frontiers.some(
        (frontier) => frontier.reason === "interrupt-target",
      ),
    );
  }
  const noStack = await run("unknown-stack", { nosp: true });
  assert.equal(split(noStack.graph).length, 1);
  assert.equal(decoded(noStack.graph, 0x7e0400).length, 0);
  assert.ok(
    noStack.graph.frontiers.some(
      (frontier) => frontier.reason === "return-target",
    ),
  );
  const missing = await run("missing-handler", { missing: true });
  assert.deepEqual(endFlags(missing), [true]);
  assert.ok(
    missing.graph.frontiers.some((frontier) => frontier.address === 0x1234),
  );
  for (const i of [false, true]) {
    const result = await run(`known-i-${i}`, { i });
    assert.equal(split(result.graph).length, 0);
    assert.deepEqual(ramKinds(result.graph), [[i, i ? "RTL" : "NOP"]]);
    assert.deepEqual(endFlags(result), [i]);
  }
  const nmi = await run("nmi-unknown-i", { kind: "nmi" });
  assert.equal(split(nmi.graph).length, 0);
  assert.deepEqual(ramKinds(nmi.graph), [[null, "NOP"]]);
  assert.deepEqual(endFlags(nmi), [null]);
  const wait = await run("wai", { wait: true });
  assert.deepEqual(ramKinds(wait.graph), [
    [false, "NOP"],
    [true, "RTL"],
  ]);
  assert.deepEqual(endFlags(wait), [false, true]);
  const sequence = await run("after-nmi", {
    sequence: ["nmi", "irq"],
    revert: true,
  });
  assert.equal(split(sequence.graph).length, 1);
  assert.deepEqual(ramKinds(sequence.graph), [
    [false, "RTL"],
    [true, "NOP"],
  ]);
  assert.deepEqual(endFlags(sequence), [false, true]);
  const nested = await run("nested-irq", { nested: true, revert: true });
  assert.equal(split(nested.graph).length, 1);
  assert.deepEqual(ramKinds(nested.graph), [
    [null, "NOP"],
    [null, "RTL"],
  ]);
  assert.deepEqual(endFlags(nested), [null, null]);
  const nestedEntry = nested.graph.states.find(
    (state) =>
      state.status === "interrupt-entry" &&
      state.interrupt_kind === "irq" &&
      state.interrupt_outcome === "entered",
  );
  assert.notEqual(
    nested.graph.call_frames[nestedEntry.interrupt_frame].parent_frame,
    null,
  );
  const adjacent = await run("adjacent", { sequence: ["irq", "irq"] });
  assert.equal(split(adjacent.graph).length, 1);
  assert.deepEqual(endFlags(adjacent), [false, true]);
  const equal = await run("equal-ram", { unchanged: true });
  assert.deepEqual(ramKinds(equal.graph), [
    [false, "RTL"],
    [true, "RTL"],
  ]);
  assert.deepEqual(endFlags(equal), [false, true]);
  for (const transfer of ["dma", "hdma"]) {
    const result = await run(`${transfer}-before-condition`, {
      [transfer]: true,
      revert: true,
    });
    assert.equal(split(result.graph).length, 1);
    assert.deepEqual(ramKinds(result.graph), [
      [false, "RTL"],
      [true, "NOP"],
    ]);
    assert.deepEqual(endFlags(result), [false, true]);
    const writes = result.graph.ram_writes.filter(
      (write) =>
        write.ram_offset === 0x400 &&
        result.graph.states[write.state_index].status ===
          (transfer === "dma" ? "dma-transfer" : "hdma-step"),
    );
    assert.equal(writes.length, 1);
    assert.equal(writes[0].value, 0xea);
    const maskedCode = decoded(result.graph, 0x7e0400).find(
      (state) => state.facts.interrupt_disable === true,
    );
    assert.equal(
      maskedCode.instruction.source_bytes[0].write_index,
      writes[0].index,
    );
    if (transfer === "hdma")
      assert.equal(split(result.graph)[0].facts.hdma_event_index, 2);
  }
  for (const budget of [5, 6, 7, 8]) {
    const result = await run(`budget-${budget}`, {}, budget);
    assert.equal(result.graph.coverage.examined_states, budget);
    assert.equal(split(result.graph).length, budget === 5 ? 0 : 1);
    assert.equal(
      result.graph.states.filter((state) => state.status === "pending").length,
      budget === 5 ? 1 : 2,
    );
    assert.equal(decoded(result.graph, 0x7e0400).length, 0);
    assert.ok(
      !result.graph.states.some(
        (state) =>
          state.status === "decoded" &&
          (state.address === 0x9100 || state.address === result.boundary),
      ),
    );
  }
  return { ok: true, workflows, original_unchanged: true };
}
