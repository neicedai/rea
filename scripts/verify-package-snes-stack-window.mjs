import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal saved addresses and owned stack lengths; no production stack helpers. */
export async function verifyPackageSnesStackWindow(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const longCall = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const run = async (name, handler, extra = {}) => {
    const e = extra.e ?? false;
    const source = snesCartridgeFixture("headered");
    const put = (address, bytes) => source.set(bytes, 512 + (address & 0x7fff));
    put(0x8000, [
      ...store(0x7e0600, 0x6b),
      ...(e ? [0x20, 0, 0xa0] : longCall(0xa000)),
      0xdb,
    ]);
    put(
      0xa000,
      extra.subroutine ?? [0xea, ...longCall(0x7e0600), e ? 0x60 : 0x6b],
    );
    put(0x9000, handler);
    put(0x8200, [9]);
    put(0x8300, [0x81, 9, 0]);
    for (const [address, code] of extra.pieces ?? []) put(address, code);
    for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
      put(vector, [0, 0x90]);
    const path = join(workspace, `literal-stack-window-${name}.smc`);
    await writeFile(path, source);
    const roots = [
      {
        address: e ? 0x8000 : 0x808000,
        initial_cpu: { e, m: true, x: true, c: true },
        initial_stack_pointer: e ? 0x1f0 : 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_decimal_mode: false,
        initial_interrupt_disable: false,
        initial_condition_flags: {
          negative: false,
          zero: false,
          overflow: false,
        },
        interrupt_events: extra.interrupt_events ?? [
          { before_address: 0xa000, kind: extra.kind ?? "nmi" },
        ],
        hdma_events: extra.hdma_events ?? [],
      },
    ];
    if (extra.opaque) delete roots[0].initial_stack_pointer;
    if (extra.partialStatus) roots[0].initial_condition_flags.overflow = null;
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 256,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(source).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const state of graph.states)
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...(state.data_reads ?? []),
      ]) {
        if (byte.file_offset !== undefined)
          assert.equal(source[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          const write = graph.ram_writes[byte.write_index];
          assert.equal(write.value, byte.value);
          assert.equal(write.ram_offset, byte.ram_offset);
        }
      }
    assert.deepEqual(await readFile(path), source);
    return graph;
  };
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const returnEdge = (graph, state) =>
    graph.edges.find(
      (edge) => edge.from_state === state.index && edge.kind === "return",
    );
  const check = (
    graph,
    {
      height,
      e = false,
      rti = true,
      target = true,
      retained = 0,
      outer = false,
    },
  ) => {
    assert.equal(graph.termination, "queue-exhausted");
    const writes = graph.states.filter((state) =>
      (state.ram_writes ?? []).some((index) => {
        const write = graph.ram_writes[index];
        return (
          write.source.kind !== "stack" &&
          write.ram_offset === (e ? 0x1ef : 0x1fee)
        );
      }),
    );
    if (height !== undefined) {
      assert.ok(writes.length);
      for (const state of writes) {
        assert.equal(state.facts_after.stack_height, height);
        assert.equal(
          state.facts_after.stack_index,
          height === 0 ? null : state.facts.stack_index,
        );
        assert.equal(state.facts_after.frame_index, rti ? 1 : null);
      }
    }
    const returned = named(graph, "RTI")[0];
    assert.ok(returned);
    const edge = returnEdge(graph, returned);
    assert.equal(edge.admission, "followed");
    assert.equal(edge.target_address, 0xa000);
    assert.equal(edge.frame_index, rti ? 1 : null);
    assert.equal(returned.facts_after.frame_index, outer ? 0 : null);
    assert.equal(returned.facts_after.stack_height, retained);
    assert.equal(returned.instruction.context_after.m, true);
    assert.equal(returned.instruction.context_after.x, true);
    const fresh = named(graph, "RTL").find(
      (state) => state.address === 0x7e0600,
    );
    assert.ok(fresh);
    assert.notEqual(returnEdge(graph, fresh).frame_index, null);
    const last = named(graph, e ? "RTS" : "RTL").find(
      (state) => state.address === 0xa005,
    );
    assert.ok(last);
    const lastEdge = returnEdge(graph, last);
    assert.equal(lastEdge.frame_index, outer ? 0 : null);
    assert.equal(lastEdge.admission, target ? "followed" : "unresolved");
    if (target) assert.equal(lastEdge.target_address, e ? 0x8009 : 0x80800a);
    assert.equal(named(graph, "STP").length, target ? 1 : 0);
    const continuation = graph.edges.find(
      (edge) => edge.kind === "call-continuation" && edge.frame_index === 0,
    );
    if (outer) assert.equal(continuation, undefined);
    else assert.equal(continuation.admission, "unresolved");
  };

  for (const kind of ["nmi", "irq"])
    for (const [address, value, height, retained] of [
      [0x1fee, 9, 4, 0],
      [0x1fef, 0x80, 5, 1],
      [0x1ff0, 0x80, 6, 2],
    ]) {
      const graph = await run(
        `${kind}-native-${address}`,
        [...store(0x7e0000 + address, value), 0x40],
        { kind },
      );
      check(graph, {
        height: address === 0x1fee ? height : undefined,
        retained,
      });
      const write = named(graph, "STA").find(
        (state) => state.address >= 0x9000 && state.address < 0xa000,
      );
      assert.equal(write.facts_after.stack_height, height);
      assert.equal(write.facts_after.stack_index, write.facts.stack_index);
      assert.equal(write.facts_after.frame_index, 1);
      assert.equal(
        returnEdge(
          graph,
          named(graph, "RTL").find((state) => state.address === 0xa005),
        ).stack_reads.length,
        retained,
      );
    }
  for (const [address, value, height] of [
    [0x1fea, 0x31, 0],
    [0x1feb, 0, 1],
    [0x1fec, 0xa0, 2],
    [0x1fed, 0, 3],
  ]) {
    const graph = await run(`native-rti-byte-${address}`, [
      ...store(0x7e0000 + address, value),
      0x40,
    ]);
    check(graph, { rti: false });
    const write = named(graph, "STA").find(
      (state) => state.address >= 0x9000 && state.address < 0xa000,
    );
    assert.equal(write.facts_after.stack_height, height);
    assert.equal(write.facts_after.frame_index, null);
    assert.equal(
      returnEdge(graph, named(graph, "RTI")[0]).stack_reads.length,
      height,
    );
  }
  for (const kind of ["nmi", "irq"])
    for (const [address, value, height, retained] of [
      [0x1ef, 8, 3, 0],
      [0x1f0, 0x80, 4, 1],
    ]) {
      const graph = await run(
        `${kind}-emulation-${address}`,
        [...store(0x7e0000 + address, value), 0x40],
        { e: true, kind },
      );
      check(graph, {
        e: true,
        height: address === 0x1ef ? height : undefined,
        retained,
      });
      const write = named(graph, "STA").find(
        (state) => state.address >= 0x9000 && state.address < 0xa000,
      );
      assert.equal(write.facts_after.stack_height, height);
      assert.equal(write.facts_after.frame_index, 1);
    }
  const unknown = await run(
    "unknown-outer-byte",
    [0xaf, 0x40, 0x21, 0, 0x8f, 0xee, 0x1f, 0x7e, 0x40],
  );
  check(unknown, { height: 4, target: false });
  const restored = await run("restored-byte-and-same-sp", [
    0xaf,
    0x40,
    0x21,
    0,
    0x8f,
    0xee,
    0x1f,
    0x7e,
    ...store(0x7e1fee, 9),
    0x3b,
    0x1b,
    0x40,
  ]);
  check(restored, { height: 4 });
  const partial = await run(
    "partial-status-with-index-change",
    [0xc2, 0x30, 0xa2, 0x34, 0x12, 0xe2, 0x20, ...store(0x7e1fee, 9), 0x40],
    { partialStatus: true },
  );
  check(partial, { height: 4 });
  assert.equal(
    named(partial, "RTI")[0].facts_after.condition_flags.overflow,
    null,
  );
  assert.equal(named(partial, "RTI")[0].facts_after.x_value, 0x34);

  const port = [
    ...store(0x2181, 0xee),
    ...store(0x2182, 0x1f),
    ...store(0x2183, 0),
  ];
  const portWrite = await run("wram-port-outer-byte", [
    ...port,
    ...store(0x2180, 9),
    0x40,
  ]);
  check(portWrite, { height: 4 });
  for (const transfer of ["mdma", "hdma"]) {
    const configuration = [
      ...port,
      ...store(0x4300, 0),
      ...store(0x4301, 0x80),
      ...store(0x4302, 0),
      ...store(0x4303, transfer === "mdma" ? 0x82 : 0x83),
      ...store(0x4304, 0x80),
      ...store(0x4305, 1),
      ...store(0x4306, 0),
      ...store(0x420c, transfer === "mdma" ? 0 : 1),
    ];
    const graph = await run(
      `${transfer}-outer-byte`,
      [
        ...configuration,
        ...(transfer === "mdma" ? store(0x420b, 1) : []),
        0x40,
      ],
      transfer === "hdma"
        ? {
            hdma_events: ["frame-start", "scanline"].map((kind) => ({
              before_address: 0x9000 + configuration.length,
              kind,
            })),
          }
        : {},
    );
    check(graph, { height: 4 });
    assert.ok(
      graph.states.some(
        (state) =>
          state.status === (transfer === "mdma" ? "dma-transfer" : "hdma-step"),
      ),
    );
  }
  for (const opcode of [0x54, 0x44]) {
    const graph = await run(`sparse-outer-byte-${opcode}`, [
      0xc2,
      0x30,
      0xaf,
      0x40,
      0x21,
      0,
      0x29,
      0,
      0xff,
      0x09,
      0xee,
      0,
      0xa8,
      0xa2,
      0,
      0x82,
      0xa9,
      0,
      0,
      opcode,
      0x7e,
      0x80,
      0x40,
    ]);
    check(graph, { target: false });
    const state = named(graph, opcode === 0x54 ? "MVN" : "MVP")[0];
    assert.equal(state.facts_after.stack_height, 4);
    assert.equal(state.facts_after.frame_index, 1);
    assert.deepEqual(
      state.ram_invalidations.map(({ reason, ...pattern }) => pattern),
      [{ known_mask: 0x100ff, value: 0xee, write_position: 0 }],
    );
  }
  const disjoint = await run("disjoint-preserves-all-frames", [
    ...store(0x7e0020, 9),
    0x40,
  ]);
  check(disjoint, { outer: true, retained: 3 });
  const ordinary = await run("ordinary-status-above-interrupt", [
    0x08,
    ...store(0x7e1fee, 9),
    0x28,
    0x40,
  ]);
  check(ordinary, { height: 5 });
  assert.equal(named(ordinary, "PLP")[0].facts_after.stack_height, 4);
  assert.equal(named(ordinary, "PLP")[0].facts_after.frame_index, 1);

  const nested = await run("nested-nmi-frames", [...store(0x7e1fee, 9), 0x40], {
    interrupt_events: [
      { before_address: 0xa000, kind: "nmi" },
      { before_address: 0x9000, kind: "nmi" },
    ],
  });
  assert.equal(named(nested, "RTI").length, 2);
  assert.deepEqual(
    named(nested, "RTI").map((state) => returnEdge(nested, state).frame_index),
    [2, 1],
  );
  assert.deepEqual(
    named(nested, "RTI").map((state) => state.facts_after.stack_height),
    [4, 0],
  );
  assert.deepEqual(
    named(nested, "RTI").map((state) => state.facts_after.frame_index),
    [1, null],
  );
  assert.equal(
    returnEdge(
      nested,
      named(nested, "RTL").find((state) => state.address === 0xa005),
    ).frame_index,
    null,
  );
  assert.equal(
    returnEdge(
      nested,
      named(nested, "RTL").find((state) => state.address === 0x7e0600),
    ).frame_index,
    3,
  );

  const callee = await run(
    "handler-callee-frame",
    [...longCall(0x9100), 0x40],
    {
      pieces: [[0x9100, [...store(0x7e1fee, 9), 0x6b]]],
    },
  );
  check(callee, {});
  const calleeReturn = named(callee, "RTL").find(
    (state) => state.address === 0x9106,
  );
  assert.equal(returnEdge(callee, calleeReturn).frame_index, 2);
  assert.equal(calleeReturn.facts_after.stack_height, 4);
  assert.equal(calleeReturn.facts_after.frame_index, 1);

  for (const rmw of [false, true]) {
    const graph = await run(`word-write-${rmw ? "high-first" : "low-first"}`, [
      0xc2,
      0x20,
      0xa9,
      0,
      rmw ? 0 : 9,
      ...(rmw ? [0x1c, 0xed, 0x1f] : [0x8f, 0xed, 0x1f, 0x7e]),
      0x40,
    ]);
    check(graph, { height: 3, rti: false });
    const writer = named(graph, rmw ? "TRB" : "STA").find(
      (state) => state.address >= 0x9000 && state.address < 0xa000,
    );
    assert.deepEqual(
      writer.ram_writes.map((index) => graph.ram_writes[index].ram_offset),
      rmw ? [0x1fee, 0x1fed] : [0x1fed, 0x1fee],
    );
    assert.equal(
      returnEdge(graph, named(graph, "RTI")[0]).stack_reads.length,
      3,
    );
  }
  const loop = await run(
    "same-value-retirement-loop",
    [0xa9, 9, 0x8f, 0xee, 0x1f, 0x7e, 0x80, 0xfa],
  );
  assert.equal(loop.termination, "queue-exhausted");
  assert.ok(loop.coverage.examined_states < 20);
  assert.deepEqual(
    named(loop, "STA")
      .filter((state) => state.address === 0x9002)
      .map((state) => state.facts_after.stack_height),
    [4, 4],
  );

  for (const alias of [false, true]) {
    const graph = await run(
      `opaque-emulation-${alias ? "possible" : "excluded"}`,
      [...store(alias ? 0x7e01ef : 0x7e0020, 8), 0x40],
      {
        e: true,
        opaque: true,
        subroutine: [0xea, 0x60],
      },
    );
    const edge = returnEdge(graph, named(graph, "RTI")[0]);
    assert.equal(edge.frame_index, alias ? null : 1);
    assert.equal(edge.admission, alias ? "unresolved" : "followed");
    if (!alias) {
      const rts = named(graph, "RTS")[0];
      assert.equal(returnEdge(graph, rts).frame_index, 0);
      assert.equal(returnEdge(graph, rts).target_address, 0x8009);
    }
  }
  return { ok: true, workflows, original_unchanged: true };
}
