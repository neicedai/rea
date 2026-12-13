import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal pointer/control programs and independent positions; no production interpreter. */
export async function verifyPackageSnesStackPointer(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: null, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_condition_flags: {
          negative: null,
          zero: null,
          overflow: false,
        },
        initial_interrupt_disable: true,
        initial_decimal_mode: false,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const run = async (name, main, extra = {}, pieces = [], budget = 4096) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of [[0x808000, main], ...pieces])
      original.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-stack-pointer-${name}.smc`);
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
    assert.equal(
      evidence.normalized_result.cartridge.artifact.sha256,
      evidence.subject.digest.sha256,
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
  const matched = (graph, mnemonic) => {
    const states = named(graph, mnemonic);
    assert.ok(states.length, `Missing ${mnemonic}`);
    for (const state of states) {
      const edge = graph.edges.find(
        (e) => e.from_state === state.index && e.kind === "return",
      );
      assert.equal(edge?.admission, "followed");
      assert.notEqual(edge.frame_index, null);
    }
  };
  const unresolved = (graph, mnemonic) => {
    const state = named(graph, mnemonic)[0];
    assert.ok(
      graph.edges.some(
        (edge) =>
          edge.from_state === state.index &&
          edge.kind === "return" &&
          edge.admission === "unresolved" &&
          edge.frame_index === null,
      ),
    );
  };
  const cpu = (e) => ({ e, m: true, x: true, c: false });
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const call = [0x22, 0, 6, 0x7e, 0xdb];
  const ramBody = [...store(0x7e0600, 0x6b), ...call];
  for (const low of [0xf0]) {
    const emulation = await run(
      `emu-tcs-${low}`,
      [0xa9, low, 0x1b, ...ramBody],
      { initial_cpu: cpu(true) },
    );
    const tcs = named(emulation, "TCS")[0];
    assert.equal(tcs.facts.a_high, null);
    assert.equal(tcs.facts_after.sp_value, 0x100 | low);
    matched(emulation, "RTL");
    const common = await run(`common-tcs-${low}`, [0x7b, 0x1b, ...ramBody], {
      initial_direct_page: 0x100 | low,
    });
    assert.equal(named(common, "TCS")[0].facts_after.sp_value, 0x100 | low);
    assert.deepEqual(
      named(common, "TCS").map((s) => [s.context.e, s.facts_after.sp_value]),
      [
        [false, 0x100 | low],
        [true, 0x100 | low],
      ],
    );
    assert.equal(common.call_frames.length, 2);
    for (const f of common.call_frames)
      assert.ok(
        common.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === f.index &&
            e.target_address === f.return_address,
        ),
      );
    matched(common, "RTL");
  }
  for (const [name, operation, delta] of [
    ["none", [], 0],
    ["pha", [0x48], -1],
    ["pla", [0x68], 1],
    ["pea", [0xf4, 0x34, 0x12], -2],
    ["pld", [0x2b], 2],
    ["phd", [0x0b], -2],
  ]) {
    const graph = await run(`partial-${name}`, [
      0xa9,
      0xf0,
      0x1b,
      ...operation,
      0x38,
      0xfb,
      ...ramBody,
    ]);
    const tcs = named(graph, "TCS")[0];
    assert.equal(tcs.facts_after.sp_value, null);
    assert.deepEqual(tcs.facts_after.sp_bits, {
      known_mask: 255,
      value: 0xf0,
      origin_state: tcs.index,
    });
    const changed = named(graph, "XCE")[0];
    assert.equal(changed.facts.sp_value, null);
    assert.equal(changed.facts.sp_bits.value & 255, (0xf0 + delta) & 255);
    assert.equal(changed.facts_after.sp_value, 0x100 | ((0xf0 + delta) & 255));
    assert.equal(changed.facts_after.sp_bits, null);
    matched(graph, "RTL");
  }
  for (const read of ["TSX", "TSC"]) {
    const graph = await run(`read-${read}`, [
      0xa9,
      0x80,
      0x1b,
      read === "TSX" ? 0xba : 0x3b,
      ...(read === "TSX" ? [0x8a] : []),
      0x49,
      0xeb,
      0x38,
      0xfb,
      0x8f,
      0,
      6,
      0x7e,
      ...call,
    ]);
    const output = named(graph, read)[0].facts_after;
    assert.equal(read === "TSX" ? output.x_value : output.a_low, 0x80);
    assert.ok(
      graph.ram_writes.some(
        (write) => write.ram_offset === 0x600 && write.value === 0x6b,
      ),
    );
    matched(graph, "RTL");
  }
  for (const [kind, main, returns] of [
    ["jsr", [0x20, 0, 0x81, 0xdb], "RTS"],
    ["jsl", [0x22, 0, 0x81, 0x80, 0xdb], "RTL"],
    ["indexed", [0xa2, 0, 0xfc, 0, 0x90, 0xdb], "RTS"],
  ])
    for (const e of [false, true]) {
      const graph = await run(
        `preserve-${kind}-${e}`,
        main,
        { initial_cpu: cpu(e), initial_stack_pointer: 0x1f0 },
        [
          [0x808100, [e ? 0x18 : 0x38, 0xfb, returns === "RTS" ? 0x60 : 0x6b]],
          [0x809000, [0, 0x81]],
        ],
      );
      const change = named(graph, "XCE")[0];
      assert.equal(change.instruction.context_after.e, !e);
      assert.equal(change.facts_after.sp_value, change.facts.sp_value);
      assert.equal(change.facts_after.frame_index, 0);
      matched(graph, returns);
    }
  for (const e of [true, false, null]) {
    const graph = await run(
      `preserve-tcs-${e}`,
      [0x20, 0, 0x81, 0xdb],
      {
        initial_cpu: cpu(e),
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0x1ee,
      },
      [[0x808100, [...(e === true ? [0xa9, 0xee] : [0x7b]), 0x1b, 0x60]]],
    );
    const replacement = named(graph, "TCS")[0];
    assert.equal(replacement.facts_after.sp_value, 0x1ee);
    assert.equal(replacement.facts_after.frame_index, 0);
    matched(graph, "RTS");
  }
  for (const [name, initial_cpu, initial_stack_pointer, handler] of [
    ["changed-page", cpu(false), 0x1ff0, [0x38, 0xfb, 0x60]],
    ["changed-tcs", cpu(false), 0x1f0, [0x7b, 0x1b, 0x60]],
    ["opaque", cpu(true), undefined, [0x18, 0xfb, 0x60]],
  ]) {
    const graph = await run(
      name,
      [0x20, 0, 0x81, 0xdb],
      { initial_cpu, initial_stack_pointer, initial_direct_page: 0x1ec },
      [[0x808100, handler]],
    );
    unresolved(graph, "RTS");
    assert.equal(
      named(graph, name === "changed-tcs" ? "TCS" : "XCE")[0].facts_after
        .frame_index,
      name === "opaque" ? null : 0,
    );
    if (name === "changed-tcs") {
      assert.equal(named(graph, "TCS")[0].facts_after.stack_gap, 2);
      assert.equal(named(graph, "TCS")[0].facts_after.stack_height, 2);
    }
  }
  for (const e of [false, true]) {
    const before = e ? 0x808006 : 0x808000;
    const graph = await run(
      `rti-count-${e}`,
      e ? [...store(0x7e01f1, 0x80), 0xdb] : [0xdb],
      {
        initial_cpu: cpu(e),
        initial_stack_pointer: 0x1f0,
        interrupt_events: [{ before_address: before, kind: "nmi" }],
      },
      [
        [e ? 0xfffa : 0xffea, [0, 0x81]],
        [0x808100, [e ? 0x18 : 0x38, 0xfb, 0x40]],
      ],
    );
    const switched = named(graph, "XCE")[0];
    assert.equal(switched.facts_after.frame_index, 0);
    const returned = named(graph, "RTI")[0];
    const edge = graph.edges.find(
      (edge) => edge.from_state === returned.index && edge.kind === "return",
    );
    assert.equal(edge.admission, "followed");
    assert.equal(edge.frame_index, null);
    assert.equal(edge.target_address, e ? 0x808006 : 0x8000);
    assert.equal(returned.data_reads.length, e ? 4 : 3);
    if (e) assert.equal(edge.stack_reads.length, 3);
    else assert.equal(returned.facts_after.stack_height, 1);
  }
  const restored = await run(
    "position-does-not-restore-frame",
    [0x20, 0, 0x81, 0xdb],
    {
      initial_cpu: cpu(false),
      initial_stack_pointer: 0x1f0,
      initial_direct_page: 0x1f0,
    },
    [[0x808100, [0x7b, 0x1b, 0xc2, 0x20, 0xa9, 0xee, 1, 0x1b, 0x60]]],
  );
  const restoredEdge = restored.edges.find(
    (edge) =>
      edge.from_state === named(restored, "RTS")[0].index &&
      edge.kind === "return",
  );
  assert.equal(restoredEdge.admission, "followed");
  assert.equal(restoredEdge.target_address, 0x808003);
  assert.equal(restoredEdge.frame_index, null);
  const equalBounds = await run(
    "bounds-do-not-prove-position",
    [0x20, 0, 0x81, 0xdb],
    { initial_cpu: cpu(true) },
    [[0x808100, [0xad, 0, 9, 0x1b, 0x60]]],
  );
  assert.equal(named(equalBounds, "TCS")[0].facts_after.sp_value, null);
  unresolved(equalBounds, "RTS");
  for (const value of [0x80, 0x90]) {
    const wrapped = await run(
      `wrapped-alias-${value}`,
      [0x20, 0, 0x81, 0xdb],
      { initial_cpu: cpu(true), initial_stack_pointer: 0x100 },
      [
        [0x808100, [0x18, 0xfb, ...store(0x7e0100, value), 0x38, 0xfb, 0x60]],
        [0x809003, [0xdb]],
      ],
    );
    assert.equal(named(wrapped, "STA")[0].facts_after.frame_index, null);
    const returned = wrapped.edges.find(
      (edge) =>
        edge.from_state === named(wrapped, "RTS")[0].index &&
        edge.kind === "return",
    );
    assert.equal(returned.admission, "followed");
    assert.equal(returned.frame_index, null);
    assert.equal(returned.target_address, value === 0x80 ? 0x808003 : 0x809003);
  }
  const loop = await run(
    "partial-loop",
    [0xad, 0, 9, 0x09, 0xf0, 0x1b, 0xea, 0x80, 0xfc],
    { initial_cpu: cpu(false) },
  );
  assert.equal(loop.termination, "queue-exhausted");
  assert.equal(loop.coverage.examined_states, 6);
  for (const setter of named(loop, "TCS"))
    assert.equal(setter.facts_after.sp_bits.origin_state, setter.index);
  const unknownWidth = await run("unknown-count", [
    0xa9,
    0xf0,
    0x1b,
    0xc2,
    0x20,
    0x48,
    0x38,
    0xfb,
    ...ramBody,
  ]);
  const uncertainPushes = named(unknownWidth, "PHA");
  assert.equal(uncertainPushes.length, 2);
  for (const push of uncertainPushes) {
    if (push.context.e) {
      assert.equal(push.facts_after.sp_bits, null);
      assert.equal(push.facts_after.sp_value, 0x1ef);
      assert.equal(push.facts_after.stack_height, 1);
    } else {
      assert.equal(push.context.m, false);
      assert.deepEqual(push.facts_after.sp_bits, {
        known_mask: 255,
        value: 0xee,
        origin_state: push.index,
      });
      assert.equal(push.facts_after.stack_height, 0);
    }
    assert.equal(push.facts_after.frame_index, null);
  }
  assert.deepEqual(
    named(unknownWidth, "XCE")
      .map((s) => [s.facts_after.sp_value, s.instruction.context_after.c])
      .sort(),
    [
      [0x1ee, false],
      [0x1ef, true],
    ],
  );
  matched(unknownWidth, "RTL");
  assert.equal(unknownWidth.call_frames.length, 2);
  assert.ok(
    unknownWidth.call_frames.every(
      (f) =>
        f.model === "physical-wram" &&
        f.caller_stack_height ===
          Number(unknownWidth.states[f.call_state].context.c),
    ),
  );
  assert.ok(
    unknownWidth.stack_bytes.every((byte) => byte.physical_address !== null),
  );
  const countBits = (graph, mnemonic) => {
    const operations = named(graph, mnemonic);
    assert.equal(operations.length, 2, mnemonic);
    const flag = mnemonic === "PHA" || mnemonic === "PLA" ? "m" : "x";
    const pull = mnemonic.startsWith("PL");
    for (const operation of operations) {
      const count = operation.context[flag] ? 1 : 2;
      assert.equal(
        operation.facts_after.sp_value,
        0x1f0 + (pull ? count : -count),
      );
      assert.equal(operation.facts_after.sp_bits, null);
      assert.equal(operation.facts_after.sp_domain, null);
      assert.equal(
        operation.facts_after.frame_index,
        operation.facts.frame_index,
      );
      assert.equal(
        operation.facts_after.stack_height,
        pull ? 0 : operation.facts.stack_height + count,
      );
      assert.deepEqual(
        operation.data_reads.map((b) => b.cpu_address),
        pull ? (count === 1 ? [0x1f1] : [0x1f1, 0x1f2]) : [],
      );
      assert.ok(operation.data_reads.every((byte) => byte.value === null));
    }
    return operations;
  };
  const derivedBody = [
    0x3b,
    0xeb,
    0xe2,
    0x20,
    0x09,
    0x6a, // TSC/XBA/SEP/ORA: 01 | 6A = RTL.
    0x8f,
    0,
    6,
    0x7e,
    0x7b,
    0x1b, // TDC/TCS establishes a fresh stack for the RAM call.
    ...call,
  ];
  for (const [mnemonic, opcode, e] of [
    ["PHA", 0x48, false],
    ["PHX", 0xda, null],
    ["PHY", 0x5a, false],
    ["PLA", 0x68, false],
    ["PLX", 0xfa, null],
    ["PLY", 0x7a, false],
  ]) {
    const graph = await run(
      `unknown-width-${mnemonic}`,
      [opcode, ...derivedBody],
      {
        initial_cpu: { e, m: null, x: null, c: false },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0x1f0,
      },
    );
    countBits(graph, mnemonic);
    assert.ok(named(graph, "XBA").every((s) => s.facts_after.a_low === 1));
    assert.ok(named(graph, "ORA").every((s) => s.facts_after.a_low === 0x6b));
    assert.ok(graph.call_frames.every((frame) => frame.kind === "rtl"));
    matched(graph, "RTL");
  }
  for (const [mnemonic, opcode, sp] of [
    ["PHA", 0x48, 0x100],
    ["PLA", 0x68, 0x1fe],
  ]) {
    const graph = await run(
      `unknown-width-wrap-${mnemonic}`,
      [opcode, ...derivedBody],
      {
        initial_cpu: { e: null, m: null, x: null, c: false },
        initial_stack_pointer: sp,
        initial_direct_page: 0x1f0,
      },
    );
    const operations = named(graph, mnemonic);
    assert.equal(operations.length, mnemonic === "PHA" ? 3 : 2);
    const byte = operations.find((s) => s.context.m === true),
      word = operations.find((s) => s.context.m === false);
    assert.equal(word.context.e, false);
    if (mnemonic === "PHA") {
      assert.deepEqual(
        operations
          .map((s) => [
            s.context.e,
            s.context.m,
            s.facts_after.sp_value,
            s.facts_after.stack_height,
          ])
          .sort(),
        [
          [false, false, 0xfe, 2],
          [false, true, 0xff, 1],
          [true, true, 0x1ff, 1],
        ],
      );
      assert.ok(operations.every((s) => s.facts_after.sp_bits === null));
      assert.equal(named(graph, "RTL").length, 1);
      assert.equal(named(graph, "RTL")[0].context.e, true);
      assert.deepEqual(
        graph.edges
          .filter((e) => e.kind === "return" && e.admission === "followed")
          .map((e) => [e.frame_index, e.target_address]),
        [[2, graph.call_frames[2].return_address]],
      );
      assert.deepEqual(
        named(graph, "ORA")
          .map((s) => s.facts_after.a_low)
          .sort(),
        [0x6a, 0x6a, 0x6b],
      );
    } else {
      assert.equal(byte.facts_after.sp_value, 0x1ff);
      assert.equal(word.facts_after.sp_value, 0x200);
      assert.deepEqual(
        byte.data_reads.map((b) => b.cpu_address),
        [0x1ff],
      );
      assert.deepEqual(
        word.data_reads.map((b) => b.cpu_address),
        [0x1ff, 0x200],
      );
      assert.deepEqual(
        named(graph, "ORA")
          .map((s) => s.facts_after.a_low)
          .sort(),
        [0x6a, 0x6b],
      );
      assert.equal(named(graph, "RTL").length, 2);
      assert.deepEqual(
        graph.edges
          .filter((e) => e.kind === "return" && e.admission === "followed")
          .map((e) => [
            graph.states[e.from_state].context.e,
            e.frame_index,
            e.target_address,
          ]),
        [
          [false, 1, graph.call_frames[1].return_address],
          [true, 2, graph.call_frames[2].return_address],
        ],
      );
      matched(graph, "RTL");
    }
    assert.ok(graph.states.some((s) => s.status === "frontier"));
  }
  for (const sp of [0x1f0, 0x1ff]) {
    const graph = await run(`unknown-rti-count-${sp}`, [0x40], {
      initial_stack_pointer: sp,
    });
    assert.equal(graph.coverage.mode_states, 1);
    assert.deepEqual(
      named(graph, "RTI").map((state) => state.context.e),
      [false, true],
    );
    for (const rti of named(graph, "RTI")) {
      const reads = rti.context.e
        ? sp === 0x1f0
          ? [0x1f1, 0x1f2, 0x1f3]
          : [0x100, 0x101, 0x102]
        : sp === 0x1f0
          ? [0x1f1, 0x1f2, 0x1f3, 0x1f4]
          : [0x200, 0x201, 0x202, 0x203];
      assert.deepEqual(
        rti.data_reads.map((byte) => byte.cpu_address),
        reads,
      );
      assert.equal(rti.facts_after.sp_value, reads.at(-1));
      const returned = graph.edges.find(
        (edge) => edge.from_state === rti.index && edge.kind === "return",
      );
      assert.equal(returned.admission, "unresolved");
      assert.equal(returned.target_address, null);
      assert.deepEqual(returned.stack_reads, []);
    }
  }
  for (const [kind, vector, mnemonic, opcode] of [
    ["nmi", 0xffea, "PHA", 0x48],
    ["irq", 0xffee, "PHX", 0xda],
  ]) {
    const graph = await run(
      `interrupt-unknown-width-${kind}`,
      [0xdb],
      {
        initial_cpu: { e: false, m: null, x: null, c: false },
        initial_stack_pointer: 0x1f4,
        initial_direct_page: 0x1f0,
        initial_interrupt_disable: false,
        interrupt_events: [{ before_address: 0x808000, kind }],
      },
      [
        [vector, [0, 0x81]],
        [0x808100, [opcode, ...derivedBody]],
      ],
    );
    const operations = countBits(graph, mnemonic);
    assert.ok(
      operations.every((operation) => operation.facts.frame_index === 0),
    );
    assert.equal(graph.call_frames[0].kind, "rti");
    assert.ok(
      !graph.edges.some(
        (edge) => edge.kind === "return" && edge.frame_index === 0,
      ),
    );
    assert.equal(named(graph, "ORA")[0].facts_after.a_low, 0x6b);
    matched(graph, "RTL");
  }
  const missing = await run("unknown-count-no-sp", [0x48, 0x3b, 0xdb], {
    initial_cpu: { e: false, m: null, x: null, c: false },
  });
  assert.equal(named(missing, "PHA")[0].facts_after.sp_bits, null);
  assert.equal(named(missing, "TSC")[0].facts_after.a_low, null);
  assert.equal(named(missing, "TSC")[0].facts_after.a_high, null);
  for (const budget of [1, 2]) {
    const graph = await run(
      `unknown-count-budget-${budget}`,
      [0x48, 0x3b, 0xdb],
      {
        initial_cpu: { e: false, m: null, x: true, c: false },
        initial_stack_pointer: 0x1f0,
      },
      [],
      budget,
    );
    assert.equal(graph.coverage.examined_states, budget);
    const checkpoint = graph.states[0];
    assert.equal(checkpoint.status, "mode-condition");
    assert.equal(checkpoint.cause, "stack-width");
    assert.deepEqual(checkpoint.facts_after, checkpoint.facts);
    assert.equal(graph.states[1].status, budget === 1 ? "pending" : "decoded");
    assert.equal(graph.states[2].status, "pending");
    assert.equal(graph.states[2].address, 0x808000);
    assert.equal(graph.states[2].context.m, false);
    assert.equal(graph.states[2].facts.sp_value, 0x1f0);
    if (budget === 2) {
      assert.equal(graph.states[1].facts_after.sp_value, 0x1ef);
      assert.equal(graph.states[1].facts_after.stack_height, 1);
      assert.equal(graph.states[3].address, 0x808001);
      assert.equal(graph.states[3].facts.sp_value, 0x1ef);
    }
    assert.equal(named(graph, "STP").length, 0);
  }
  const widthLoop = await run(
    "unknown-count-loop",
    [0x48, 0x80, 0xfd],
    {
      initial_cpu: { e: false, m: null, x: true, c: false },
      initial_stack_pointer: 0x1f0,
    },
    [],
    256,
  );
  assert.equal(widthLoop.termination, "work-limit");
  assert.equal(widthLoop.coverage.examined_states, 256);
  const loopPending = widthLoop.states.filter((s) => s.status === "pending");
  assert.deepEqual(
    loopPending
      .map((s) => [
        s.context.m,
        s.address,
        s.facts.sp_value,
        s.facts.stack_height,
      ])
      .sort(),
    [
      [false, 0x808001, 0x170, 128],
      [true, 0x808000, 0x1b0, 64],
    ],
  );
  for (const push of named(widthLoop, "PHA")) {
    const count = push.context.m ? 1 : 2;
    assert.equal(push.facts_after.sp_value, push.facts.sp_value - count);
    assert.equal(
      push.facts_after.stack_height,
      push.facts.stack_height + count,
    );
    assert.equal(push.facts_after.sp_bits, null);
    assert.equal(push.facts_after.sp_domain, null);
  }
  for (const [e, x, load] of [
    [true, true, [0xa2, 0xf0]],
    [false, false, [0xa2, 0xf0, 1]],
    [null, true, [0xa2, 0xf0]],
  ]) {
    const graph = await run(
      `txs-${e}`,
      [...load, 0x9a, ...(e === null ? [0x38, 0xfb] : []), ...ramBody],
      { initial_cpu: { e, m: true, x, c: false } },
    );
    const transfers = named(graph, "TXS");
    if (e === null) {
      assert.deepEqual(
        transfers.map((s) => [
          s.context.e,
          s.facts_after.sp_value,
          s.facts_after.sp_bits,
        ]),
        [
          [false, 0xf0, null],
          [true, 0x1f0, null],
        ],
      );
      assert.deepEqual(
        named(graph, "XCE").map((s) => [
          s.facts_after.sp_value,
          s.instruction.context_after.c,
        ]),
        [
          [0x1f0, false],
          [0x1f0, true],
        ],
      );
    } else assert.equal(transfers[0].facts_after.sp_value, 0x1f0);
    matched(graph, "RTL");
  }
  for (const budget of [1, 2]) {
    const graph = await run(
      `budget-${budget}`,
      [0xa9, 0xf0, 0x1b, 0x38, 0xfb, ...ramBody],
      {},
      [],
      budget,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    const pending = graph.states.filter((s) => s.status === "pending");
    assert.deepEqual(
      pending.map((s) => [s.address, s.context.e]),
      budget === 1
        ? [[0x808002, null]]
        : [
            [0x808002, false],
            [0x808002, true],
          ],
    );
    for (const p of pending) {
      assert.equal(p.facts.sp_value, null);
      assert.equal(p.facts.sp_bits, null);
    }
    assert.equal(named(graph, "TCS").length, 0);
  }

  const interrupted = await run(
    "partial-interrupt-push",
    [0xa9, 0xf0, 0x1b, 0xdb],
    {
      initial_cpu: cpu(false),
      interrupt_events: [{ before_address: 0x808003, kind: "nmi" }],
    },
    [
      [0xffea, [0, 0x81]],
      [0x808100, [0x38, 0xfb, ...ramBody]],
    ],
  );
  const entry = interrupted.states.find(
    (state) => state.status === "interrupt-entry",
  );
  assert.equal(entry.interrupt_frame, null);
  assert.equal(entry.facts_after.sp_bits.value & 255, 0xec);
  assert.equal(entry.facts_after.sp_bits.origin_state, entry.index);
  assert.equal(named(interrupted, "XCE")[0].facts_after.sp_value, 0x1ec);
  assert.ok(interrupted.call_frames.every((frame) => frame.kind === "rtl"));
  matched(interrupted, "RTL");

  const freshCall = [0x7b, 0x1b, ...call];
  const portSetup = [
    ...store(0x7e0600, 0x6b),
    ...store(0x2181, 0),
    ...store(0x2182, 6),
    ...store(0x2183, 0),
  ];
  const cursor = (state) => [
    state.facts_after.wram_address_low,
    state.facts_after.wram_address_mid,
    state.facts_after.wram_address_high,
  ];
  const prefixReads = (graph, mnemonic, addresses) => {
    const state = named(graph, mnemonic)[0];
    assert.deepEqual(
      state.data_reads.map((byte) => byte.cpu_address),
      addresses,
    );
    assert.equal(state.facts_after.frame_index, null);
    assert.equal(state.facts_after.stack_index, null);
    assert.equal(state.facts_after.stack_height, 0);
    return state;
  };
  for (const e of [false, null])
    for (const [mnemonic, opcode, transfer] of [
      ["PLA", 0x68, []],
      ["PLX", 0xfa, [0x8a]],
      ["PLY", 0x7a, [0x98]],
    ]) {
      const graph = await run(
        `common-width-${mnemonic}-${e}`,
        [
          ...store(0x1f1, 0x6b),
          0x28,
          opcode,
          0xe2,
          0x30,
          ...transfer,
          0x8f,
          0,
          6,
          0x7e,
          ...freshCall,
        ],
        {
          initial_cpu: cpu(e),
          initial_stack_pointer: 0x1ef,
          initial_direct_page: 0x1f0,
        },
      );
      const operations = named(graph, mnemonic);
      assert.equal(operations.length, e === null ? 3 : 2);
      const flag = mnemonic === "PLA" ? "m" : "x";
      assert.deepEqual(
        operations.map((s) => [s.context.e, s.context[flag]]).sort(),
        e === null
          ? [
              [false, false],
              [false, true],
              [true, true],
            ]
          : [
              [false, false],
              [false, true],
            ],
      );
      for (const state of operations) {
        const byte = state.context[mnemonic === "PLA" ? "m" : "x"];
        assert.deepEqual(
          state.data_reads.map((b) => b.cpu_address),
          byte ? [0x1f1] : [0x1f1, 0x1f2],
        );
        assert.equal(state.data_reads[0].value, 0x6b);
        assert.equal(state.facts_after.condition_flags.zero, false);
        assert.equal(state.facts_after.sp_value, byte ? 0x1f1 : 0x1f2);
        if (mnemonic === "PLA") assert.equal(state.facts_after.a_low, 0x6b);
        else {
          const value =
            state.facts_after[mnemonic === "PLX" ? "x_value" : "y_value"];
          if (value !== null) assert.equal(value, 0x6b);
          else
            assert.equal(
              state.facts_after.register_byte_facts[
                mnemonic === "PLX" ? "x_low" : "y_low"
              ].value,
              0x6b,
            );
        }
      }
      matched(graph, "RTL");
    }
  for (const [mnemonic, opcode, transfer] of [
    ["PLA", 0x68, []],
    ["PLX", 0xfa, [0x8a]],
  ]) {
    const graph = await run(
      `common-port-${mnemonic}`,
      [
        ...portSetup,
        0x28,
        opcode,
        0xe2,
        0x30,
        ...transfer,
        0x8f,
        0,
        7,
        0x7e,
        0x7b,
        0x1b,
        0x22,
        0,
        7,
        0x7e,
        0xdb,
      ],
      {
        initial_cpu: cpu(false),
        initial_stack_pointer: 0x217e,
        initial_direct_page: 0x1f0,
      },
    );
    const operations = named(graph, mnemonic);
    assert.equal(operations.length, 2);
    for (const state of operations) {
      const byte = state.context[mnemonic === "PLA" ? "m" : "x"];
      assert.deepEqual(
        state.data_reads.map((b) => b.cpu_address),
        byte ? [0x2180] : [0x2180, 0x2181],
      );
      assert.equal(state.data_reads[0].source, "wram-port");
      assert.equal(state.data_reads[0].ram_offset, 0x600);
      assert.equal(state.data_reads[0].value, 0x6b);
      assert.deepEqual(cursor(state), [1, 6, 0]);
    }
    matched(graph, "RTL");
  }
  const optional = await run(
    "common-optional-port",
    [
      ...portSetup,
      0x28,
      0x68,
      0xe2,
      0x30,
      ...store(0x2181, 0),
      0xaf,
      0x80,
      0x21,
      0,
      0x8f,
      0,
      7,
      0x7e,
      0x7b,
      0x1b,
      0x22,
      0,
      7,
      0x7e,
      0xdb,
    ],
    {
      initial_cpu: cpu(false),
      initial_stack_pointer: 0x217d,
      initial_direct_page: 0x1f0,
    },
  );
  const optionalPulls = named(optional, "PLA");
  assert.equal(optionalPulls.length, 2);
  for (const pull of optionalPulls) {
    assert.deepEqual(
      pull.data_reads.map((b) => b.cpu_address),
      pull.context.m ? [0x217f] : [0x217f, 0x2180],
    );
    assert.equal(pull.data_reads[0].value, null);
    assert.deepEqual(cursor(pull), [pull.context.m ? 0 : 1, 6, 0]);
  }
  matched(optional, "RTL");
  const possibleReturn = await run(
    "native-return-late-port",
    [...portSetup, 0x60],
    { initial_stack_pointer: 0x217e },
  );
  assert.deepEqual(
    cursor(prefixReads(possibleReturn, "RTS", [0x217f, 0x2180])),
    [1, 6, 0],
  );
  unresolved(possibleReturn, "RTS");
  for (const sp of [0x1f0, 0x1fe, 0x1ff, 0x217c]) {
    const graph = await run(
      `common-rti-${sp}`,
      [
        ...portSetup,
        ...(sp === 0x217c ? [] : [0x3c, 0, 0x81, 0x80]).flatMap(
          (value, index) => store(sp + index + 1, value),
        ),
        0x40,
      ],
      { initial_stack_pointer: sp },
      [[0x808100, [0xdb]]],
    );
    assert.equal(graph.coverage.mode_states, sp === 0x217c ? 0 : 1);
    for (const state of named(graph, "RTI")) {
      const reads =
        sp === 0x217c
          ? [0x217d, 0x217e, 0x217f, 0x2180]
          : state.context.e
            ? sp === 0x1f0
              ? [0x1f1, 0x1f2, 0x1f3]
              : sp === 0x1fe
                ? [0x1ff, 0x100, 0x101]
                : [0x100, 0x101, 0x102]
            : [sp + 1, sp + 2, sp + 3, sp + 4];
      assert.deepEqual(
        state.data_reads.map((byte) => byte.cpu_address),
        reads,
      );
      const status =
        sp === 0x217c || (state.context.e && sp === 0x1ff) ? null : true;
      assert.equal(state.facts_after.interrupt_disable, status);
      assert.equal(state.facts_after.decimal_mode, status);
      assert.deepEqual(cursor(state), sp === 0x217c ? [1, 6, 0] : [0, 6, 0]);
      const edge = graph.edges.find(
        (edge) => edge.from_state === state.index && edge.kind === "return",
      );
      const followed = sp !== 0x217c && (!state.context.e || sp === 0x1f0);
      assert.equal(edge.admission, followed ? "followed" : "unresolved");
      assert.equal(edge.target_address, followed ? 0x808100 : null);
      assert.equal(edge.frame_index, null);
      assert.deepEqual(edge.stack_reads, []);
    }
  }
  for (const [mnemonic, opcode] of [
    ["RTS", 0x60],
    ["RTL", 0x6b],
  ]) {
    const graph = await run(
      `common-wrap-${mnemonic}`,
      [
        ...store(0x1ff, 0xff),
        ...store(0x200, 0x80),
        ...store(0x201, 0x80),
        opcode,
      ],
      { initial_stack_pointer: 0x1fe },
      [[0x808100, [0xdb]]],
    );
    const states = named(graph, mnemonic);
    assert.deepEqual(
      states.map((s) => s.context.e),
      [false, true],
    );
    for (const state of states) {
      assert.deepEqual(
        state.data_reads.map((b) => b.cpu_address),
        mnemonic === "RTL"
          ? [0x1ff, 0x200, 0x201]
          : [0x1ff, state.context.e ? 0x100 : 0x200],
      );
      const edge = graph.edges.find(
        (e) => e.from_state === state.index && e.kind === "return",
      );
      const followed = mnemonic === "RTL" || !state.context.e;
      assert.deepEqual(edge.stack_reads, []);
      assert.equal(edge.frame_index, null);
      assert.equal(edge.admission, followed ? "followed" : "unresolved");
      assert.equal(edge.target_address, followed ? 0x808100 : null);
      assert.equal(
        state.facts_after.sp_value,
        mnemonic === "RTL"
          ? state.context.e
            ? 0x101
            : 0x201
          : state.context.e
            ? 0x100
            : 0x200,
      );
      assert.equal(state.facts_after.sp_bits, null);
    }
    assert.equal(graph.call_frames.length, 0);
  }
  for (const [kind, vector] of [
    ["nmi", 0xffea],
    ["irq", 0xffee],
  ]) {
    const graph = await run(
      `common-handler-${kind}`,
      [...portSetup, 0xdb],
      {
        initial_cpu: { e: false, m: true, x: false, c: false },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0x1f0,
        initial_interrupt_disable: false,
        interrupt_events: [
          { before_address: 0x808000 + portSetup.length, kind },
        ],
      },
      [
        [vector, [0, 0x81]],
        [
          0x808100,
          [
            0xaf,
            0,
            9,
            0x7e,
            0x48,
            0x28,
            0x68,
            0xe2,
            0x30,
            0x09,
            0x49,
            0x8f,
            0,
            6,
            0x7e,
            ...freshCall,
          ],
        ],
      ],
    );
    const pulls = named(graph, "PLA");
    assert.equal(pulls.length, 2);
    for (const pull of pulls) {
      assert.deepEqual(
        pull.data_reads.map((b) => b.cpu_address),
        pull.context.m ? [0x1ed] : [0x1ed, 0x1ee],
      );
      assert.equal(pull.facts.frame_index, 0);
      assert.equal(pull.data_reads[0].value, 0x22);
      assert.equal(pull.facts_after.frame_index, null);
      assert.equal(pull.facts_after.stack_height, pull.context.m ? 3 : 2);
    }
    assert.equal(graph.call_frames[0].kind, "rti");
    assert.ok(
      !graph.edges.some(
        (edge) => edge.kind === "return" && edge.frame_index === 0,
      ),
    );
    matched(graph, "RTL");
  }

  for (const budget of [3, 4]) {
    const graph = await run(
      `common-budget-${budget}`,
      [
        ...store(0x1f1, 0x6b),
        0x28,
        0x68,
        0xe2,
        0x30,
        0x8f,
        0,
        6,
        0x7e,
        ...freshCall,
      ],
      {
        initial_cpu: cpu(false),
        initial_stack_pointer: 0x1ef,
        initial_direct_page: 0x1f0,
      },
      [],
      budget,
    );
    assert.equal(graph.coverage.examined_states, budget);
    const pending = graph.states.find((state) => state.status === "pending");
    assert.equal(pending.address, 0x808007);
    assert.equal(named(graph, "RTL").length, 0);
    assert.equal(named(graph, "PLA").length, 0);
    if (budget === 4) {
      assert.equal(graph.states[3].status, "mode-condition");
      assert.equal(graph.states[3].cause, "stack-width");
      assert.deepEqual(
        graph.states
          .filter((s) => s.status === "pending")
          .map((s) => s.context.m)
          .sort(),
        [false, true],
      );
    }
  }
  return { ok: true, workflows, original_unchanged: true };
}
