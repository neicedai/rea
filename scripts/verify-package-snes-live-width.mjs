import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored width-discriminating programs; no production CPU/value/status interpreter. */
export async function verifyPackageSnesLiveWidth(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: null, x: true, c: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: true,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: null, zero: null, overflow: false },
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  });
  const run = async (name, main, extra = {}, pieces = [], budget = 4096) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of [[0x808000, main], ...pieces])
      original.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-live-width-${name}.smc`);
    await writeFile(path, original);
    const roots = [root(extra)];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(original).digest("hex"),
    );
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
    assert.deepEqual(await readFile(path), original);
    return graph;
  };
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const at = (graph, address) => {
    const state = graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
    assert.ok(state, `Missing decoded $${address.toString(16)}`);
    return state;
  };
  const matched = (graph, mnemonic) => {
    const states = named(graph, mnemonic);
    assert.ok(states.length, `Missing ${mnemonic}`);
    for (const state of states) {
      const edge = graph.edges.find(
        (edge) => edge.from_state === state.index && edge.kind === "return",
      );
      assert.equal(edge?.admission, "followed");
      assert.notEqual(edge.frame_index, null);
    }
  };
  const conditional = (prefix, opcode, body) => [
    ...prefix,
    opcode,
    1,
    0xdb,
    ...body,
  ];
  const ramBody = (narrow) => [
    0xa9,
    0x6b,
    ...(narrow ? [] : [0]),
    0x8f,
    0,
    6,
    0x7e,
    0x22,
    0,
    6,
    0x7e,
    0xdb,
  ];
  const ramCall = (graph, narrow) => {
    const load = named(graph, "LDA").find((state) => state.address >= 0x808000);
    assert.ok(load);
    assert.equal(load.context.m, narrow);
    assert.equal(load.instruction.source_bytes.length, narrow ? 2 : 3);
    assert.ok(
      graph.ram_writes.some(
        (write) => write.ram_offset === 0x600 && write.value === 0x6b,
      ),
    );
    matched(graph, "RTL");
  };
  const indexRoot = (direct = 0x80) => ({
    initial_cpu: { e: false, m: false, x: null, c: false },
    initial_direct_page: direct,
  });
  const table = [
    [0x809000, [0, 0x81]],
    [0x808100, [0x60]],
  ];
  const indexBody = (register, narrow, tableHigh = 0x90) => [
    register === "x" ? 0xa2 : 0xa0,
    0,
    ...(narrow ? [] : [0]),
    ...(register === "y" ? [0xbb] : []),
    0xfc,
    0,
    tableHigh,
    0xdb,
  ];
  const indexedCall = (graph, narrow, register = "x") => {
    const load = named(graph, register === "x" ? "LDX" : "LDY")[0];
    assert.ok(load);
    assert.equal(load.context.x, narrow);
    assert.equal(load.instruction.source_bytes.length, narrow ? 2 : 3);
    assert.equal(graph.indirect_pointers[0].x_value, 0);
    assert.equal(graph.indirect_pointers[0].target_address, 0x808100);
    matched(graph, "RTS");
  };
  const widthChoices = (graph, flag = "m") => {
    const checkpoint = graph.states.find(
      (state) =>
        state.status === "mode-condition" &&
        state.flag === flag &&
        state.cause === "instruction-width",
    );
    assert.ok(checkpoint);
    assert.equal(checkpoint.cause, "instruction-width");
    assert.equal(checkpoint.context[flag], null);
    const edges = graph.edges.filter(
      (edge) => edge.from_state === checkpoint.index,
    );
    assert.deepEqual(
      edges.map((edge) => [edge.kind, edge.admission]),
      [
        ["width-byte", "followed"],
        ["width-word", "followed"],
      ],
    );
    assert.deepEqual(
      graph.states
        .filter(
          (state) =>
            state.status === "decoded" && state.address === checkpoint.address,
        )
        .map((state) => state.instruction.source_bytes.length)
        .sort(),
      [2, 3],
    );
  };
  const ambiguousRamBody = [
    0xa9, 0x6b, 0xea, 0xe2, 0x20, 0x8f, 0, 6, 0x7e, 0x22, 0, 6, 0x7e, 0xdb,
  ];
  // TSC yields $1FF0. Concrete byte and word AND access different spans:
  // $F0 has N=1, whereas $05F0 has N=0.
  const signSource = [0x3b, 0x2f, 0, 0x90, 0x80];
  const operand = [[0x809000, [255, 0xa5]]];
  for (const narrow of [true, false]) {
    const sign = await run(
      `m-sign-${narrow}`,
      conditional(signSource, narrow ? 0x30 : 0x10, ramBody(narrow)),
      {},
      operand,
    );
    ramCall(sign, narrow);
    for (const byte of [true, false]) {
      const and = named(sign, "AND").find((s) => s.context.m === byte);
      assert.deepEqual(
        and.data_reads.map((b) => b.value),
        byte ? [255] : [255, 0xa5],
      );
      assert.equal(and.facts_after.condition_flags.negative, byte);
    }
    const zero = await run(
      `m-zero-${narrow}`,
      conditional(
        [0x7b, 0x0f, 0, 0x90, 0x80],
        narrow ? 0xf0 : 0xd0,
        ramBody(narrow),
      ),
      { initial_direct_page: 0x100 },
      [[0x809000, [0, 0xa5]]],
    );
    ramCall(zero, narrow);
  }
  for (const register of ["x", "y"])
    for (const narrow of [true, false]) {
      const graph = await run(
        `${register}-sign-${narrow}`,
        conditional(
          [0x7b, register === "x" ? 0xaa : 0xa8],
          narrow ? 0x30 : 0x10,
          indexBody(register, narrow),
        ),
        indexRoot(),
        table,
      );
      indexedCall(graph, narrow, register);
    }
  for (const register of ["a", "x", "y"]) {
    const graph = await run(
      `partial-compare-${register}`,
      conditional(
        register === "a"
          ? [0x7b, 0xcf, 0, 0x90, 0x80]
          : [
              0x7b,
              register === "x" ? 0xaa : 0xa8,
              register === "x" ? 0xec : 0xcc,
              0,
              0x90,
            ],
        0xd0,
        register === "a" ? ramBody(false) : indexBody(register, false, 0x91),
      ),
      register === "a" ? { initial_direct_page: 0x8000 } : indexRoot(),
      [
        [0x809000, register === "a" ? [0, 1] : [0x80, 1]],
        [0x808100, [0x60]],
        [0x809100, [0, 0x81]],
      ],
    );
    if (register === "a") ramCall(graph, false);
    else indexedCall(graph, false, register);
    const compare = named(
      graph,
      register === "a" ? "CMP" : register === "x" ? "CPX" : "CPY",
    )[0];
    assert.equal(compare.data_reads.length, 1);
  }
  for (const [name, code] of [
    ["nop", 0xea],
    ["clc", 0x18],
    ["clv", 0xb8],
    ["cli", 0x58],
  ]) {
    const graph = await run(
      `preserve-${name}`,
      conditional([...signSource, code], 0x10, ramBody(false)),
      {},
      operand,
    );
    ramCall(graph, false);
  }
  for (const modeWrite of [0xc2, 0xe2]) {
    const m = await run(
      `unrelated-x-write-${modeWrite}`,
      conditional([...signSource, modeWrite, 0x10], 0x10, ramBody(false)),
      {},
      operand,
    );
    ramCall(m, false);
    const x = await run(
      `unrelated-m-write-${modeWrite}`,
      conditional([0x7b, 0xaa, modeWrite, 0x20], 0x30, indexBody("x", true)),
      indexRoot(),
      table,
    );
    indexedCall(x, true);
  }
  for (const [modeWrite, branch, narrow] of [
    [0xe2, 0x10, true],
    [0xc2, 0x30, false],
  ]) {
    const graph = await run(
      `replace-m-${modeWrite}`,
      conditional([...signSource, modeWrite, 0x20], branch, ramBody(narrow)),
      {},
      operand,
    );
    ramCall(graph, narrow);
  }
  for (const [modeWrite, narrow] of [
    [0xc2, false],
    [0xe2, true],
  ]) {
    const graph = await run(
      `replace-x-${modeWrite}`,
      conditional([0x7b, 0xaa, modeWrite, 0x10], 0x30, indexBody("x", narrow)),
      indexRoot(),
      table,
    );
    indexedCall(graph, narrow);
  }
  for (const c of [false, true, null]) {
    const graph = await run(
      `xce-${c}`,
      conditional(
        [...signSource, 0xfb],
        0x10,
        c === null ? ambiguousRamBody : ramBody(c === true),
      ),
      { initial_cpu: { e: false, m: null, x: true, c } },
      operand,
    );
    if (c === null) {
      const loads = named(graph, "LDA");
      assert.deepEqual(loads.map((s) => [s.context.e, s.context.m]).sort(), [
        [false, false],
        [true, true],
      ]);
      for (const s of loads)
        assert.equal(s.instruction.source_bytes.length, s.context.m ? 2 : 3);
      assert.equal(
        graph.states.filter(
          (s) =>
            s.status === "mode-condition" &&
            s.cause === "xce" &&
            s.flag === "c",
        ).length,
        2,
      );
    } else ramCall(graph, c);
  }
  for (const [name, prefix, branch, direct] of [
    ["tdc", [0x7b], 0x30, 0x8000],
    ["tsc", [0x3b], 0x10, 0],
    ["xba", [0x7b, 0xeb], 0x30, 0x8000],
  ]) {
    widthChoices(
      await run(
        `fixed-${name}`,
        conditional(prefix, branch, ambiguousRamBody),
        {
          initial_direct_page: direct,
        },
      ),
    );
  }
  const bothIndices = await run(
    "both-index-high-bytes",
    conditional([0x7b, 0xa8, 0xa9, 0x80, 0, 0xaa], 0x30, indexBody("x", true)),
    indexRoot(0x8006),
    table,
  );
  indexedCall(bothIndices, true);
  assert.equal(named(bothIndices, "LDX")[0].facts.y_value, 6);
  for (const kind of ["nmi", "irq"]) {
    const body = 0x808008;
    const graph = await run(
      `native-${kind}-ram-return`,
      conditional(signSource, 0x10, [0xa9, 0x6b, 0, 0x22, 0, 6, 0x7e, 0xdb]),
      {
        initial_cpu: { e: null, m: null, x: true, c: false },
        initial_stack_pointer: 0x1f0,
        initial_interrupt_disable: kind === "nmi",
        interrupt_events: [{ before_address: body, kind }],
      },
      [
        ...operand,
        [kind === "nmi" ? 0xffea : 0xffee, [0, 0x81]],
        [0x808100, [0xe2, 0x20, 0xa9, 0x6b, 0x8f, 0, 6, 0x7e, 0x40]],
      ],
    );
    const entry = graph.states.find(
      (state) => state.status === "interrupt-entry",
    );
    assert.ok(entry);
    assert.equal(entry.context.e, false);
    assert.equal(entry.context.m, false);
    assert.equal(
      graph.call_frames[entry.interrupt_frame].stack_indices.length,
      4,
    );
    const resumed = at(graph, body);
    assert.equal(resumed.context.m, false);
    assert.equal(resumed.context.e, false);
    assert.equal(resumed.instruction.source_bytes.length, 3);
    assert.equal(resumed.facts.condition_value, null);
    matched(graph, "RTI");
    matched(graph, "RTL");
    // Pre-access width selection is a current status fact saved by entry;
    // RTI restores it while retiring the register-to-flag relation.
    const retired = await run(
      `restored-${kind}-memory-mode`,
      conditional(signSource, 0x10, ambiguousRamBody),
      {
        initial_interrupt_disable: kind === "nmi",
        interrupt_events: [{ before_address: 0x808005, kind }],
      },
      [
        ...operand,
        [kind === "nmi" ? 0xffea : 0xffee, [0, 0x81]],
        [0x808100, [0xea, 0x40]],
      ],
    );
    matched(retired, "RTI");
    ramCall(retired, false);
    assert.equal(
      retired.states.filter(
        (s) => s.status === "mode-condition" && s.cause === "instruction-width",
      ).length,
      0,
    );
    assert.deepEqual(
      named(retired, "RTI")
        .map((s) => s.instruction.context_after.m)
        .sort(),
      [false, true],
    );
    for (const s of named(retired, "BPL"))
      assert.equal(s.facts.condition_value, null);
  }
  for (const budget of [2, 3]) {
    const graph = await run(
      `budget-${budget}`,
      conditional(signSource, 0x10, ramBody(false)),
      {},
      operand,
      budget,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(named(graph, "LDA").length, 0);
    const pending = graph.states.find(
      (state) =>
        state.status === "pending" &&
        state.address === 0x808001 &&
        state.context.m === false,
    );
    assert.ok(pending);
    assert.equal(pending.context.m, false);
    const check = graph.states.find(
      (s) => s.status === "mode-condition" && s.address === 0x808001,
    );
    assert.equal(check.cause, "operand-width");
    assert.deepEqual(check.data_reads, []);
    const examined = named(graph, "AND");
    assert.equal(examined.length, budget === 2 ? 0 : 1);
    if (budget === 3) {
      assert.equal(examined[0].context.m, true);
      assert.deepEqual(
        examined[0].data_reads.map((b) => b.value),
        [255],
      );
    }
  }
  return { ok: true, workflows, original_unchanged: true };
}
