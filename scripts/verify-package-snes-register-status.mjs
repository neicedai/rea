import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored register/stack status transports; no production CPU or dataflow interpreters. */
export async function verifyPackageSnesRegisterStatus(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: true,
    initial_decimal_mode: true,
    initial_condition_flags: { negative: true, zero: null, overflow: false },
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  });
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const port = (offset) => [
    ...store(0x2181, offset & 255),
    ...store(0x2182, (offset >>> 8) & 255),
    ...store(0x2183, offset >>> 16),
  ];
  const pivot = [0xc2, 0x20, 0xa9, 0xff, 3, 0x1b, 0xe2, 0x20];
  const scrub = [0xd8, 0x18, 0x58, 0xb8, 0xc2, 0x82];
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const partial = (state, x = false, m = true, decimal = true) => {
    assert.deepEqual(state.instruction.context_after, {
      e: false,
      m,
      x,
      c: null,
    });
    assert.equal(state.facts_after.interrupt_disable, true);
    assert.equal(state.facts_after.decimal_mode, decimal);
    assert.deepEqual(state.facts_after.condition_flags, {
      negative: true,
      zero: null,
      overflow: false,
    });
  };
  const unknown = (state) => {
    assert.deepEqual(state.instruction.context_after, {
      e: false,
      m: null,
      x: null,
      c: null,
    });
    assert.equal(state.facts_after.interrupt_disable, null);
    assert.equal(state.facts_after.decimal_mode, null);
    assert.deepEqual(state.facts_after.condition_flags, {
      negative: null,
      zero: null,
      overflow: null,
    });
  };
  const encoded = (state, mask, value) => {
    const bit = (at) => ((mask & at) === 0 ? null : (value & at) !== 0);
    assert.deepEqual(state.instruction.context_after, {
      e: false,
      m: bit(32),
      x: bit(16),
      c: bit(1),
    });
    assert.equal(state.facts_after.interrupt_disable, bit(4));
    assert.equal(state.facts_after.decimal_mode, bit(8));
    assert.deepEqual(state.facts_after.condition_flags, {
      negative: bit(128),
      zero: bit(2),
      overflow: bit(64),
    });
  };
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-register-status-${name}.smc`);
    await writeFile(path, bytes);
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
      createHash("sha256").update(bytes).digest("hex"),
    );
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const state of graph.states) {
      const check = (byte) => {
        if (byte.file_offset !== undefined)
          assert.equal(bytes[byte.file_offset], byte.value);
      };
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(check);
      state.data_reads?.forEach(check);
      state.data_pointer?.source_bytes.forEach(check);
    }
    assert.deepEqual(await readFile(path), bytes);
    return graph;
  };
  const ordinary = async (name, code, roots) => {
    const graph = await run(name, [[0x808000, code]], roots);
    partial(named(graph, "PLP")[0]);
    return graph;
  };
  const stored = await ordinary("pla-store", [
    0x08,
    0x68,
    0x8f,
    0,
    4,
    0x7e,
    ...pivot,
    ...scrub,
    0x28,
    0xdb,
  ]);
  const statusValue = named(stored, "PLA")[0].facts_after.register_byte_facts
    .a_low;
  assert.equal(
    stored.states[statusValue.origin_state].instruction.mnemonic,
    "PHP",
  );
  assert.equal(statusValue.known_mask, 0xfc);
  assert.equal(statusValue.value, 0xac);
  assert.deepEqual(
    named(stored, "STA")[0].facts.register_byte_facts,
    named(stored, "PLA")[0].facts_after.register_byte_facts,
  );
  const pushed = await ordinary("pla-push", [
    0x08,
    0x68,
    0x48,
    ...scrub,
    0x28,
    0xdb,
  ]);
  assert.equal(pushed.stack_bytes.at(-1).role, "data");
  assert.equal(pushed.stack_bytes.at(-1).frame_index, null);
  assert.notEqual(pushed.stack_bytes.at(-1).index, pushed.stack_bytes[0].index);
  await ordinary("lda-store", [
    0x08,
    0xaf,
    0xf0,
    0x1f,
    0x7e,
    0x8f,
    0,
    4,
    0x7e,
    ...pivot,
    ...scrub,
    0x28,
    0xdb,
  ]);
  for (const [name, load, store] of [
    ["x", 0xae, 0x8e],
    ["y", 0xac, 0x8c],
  ])
    await ordinary(`load-store-${name}`, [
      0x08,
      load,
      0xf0,
      0x1f,
      store,
      0,
      4,
      ...pivot,
      ...scrub,
      0x28,
      0xdb,
    ]);
  await ordinary("register-chain", [
    0x08,
    0x68,
    0xaa,
    0x9b,
    0xbb,
    0x8a,
    0x48,
    ...scrub,
    0x28,
    0xdb,
  ]);
  await ordinary("byte-index", [
    0x08,
    0x68,
    0xe2,
    0x10,
    0xaa,
    0xda,
    ...scrub,
    0x28,
    0xdb,
  ]);
  const hidden = await ordinary("hidden-high", [
    0x08,
    0x68,
    0xeb,
    0xa9,
    0x66,
    0xeb,
    0x48,
    ...scrub,
    0x28,
    0xdb,
  ]);
  assert.equal(named(hidden, "LDA")[0].facts_after.a_low, 0x66);
  assert.equal(
    named(hidden, "LDA")[0].facts_after.register_byte_facts.a_high.origin_state,
    0,
  );
  await ordinary("index-high", [
    0x08,
    0x68,
    0xeb,
    0xaa,
    0x8e,
    0xff,
    3,
    ...pivot,
    ...scrub,
    0x28,
    0xdb,
  ]);
  for (const [name, operation] of [
    ["eor", [0x49, 1]],
    ["and", [0x29, 0xfe]],
    ["ora", [0x09, 1]],
    ["adc", [0x69, 1]],
    ["sbc", [0xe9, 1]],
    ["inc", [0x1a]],
    ["asl", [0x0a]],
    ["unknown-load", [0xaf, 0, 9, 0x7e]],
  ]) {
    const graph = await run(name, [
      [0x808000, [0x08, 0x68, ...operation, 0x48, 0x28, 0xdb]],
    ]);
    const expected = {
      eor: [0xfc, 0xac],
      and: [0xfd, 0xac],
      ora: [0xfd, 0xad],
      inc: [0xe0, 0xa0],
      asl: [0xf9, 0x58],
      adc: [0xf8, 0x10],
      sbc: [0xf8, 0xa8],
    }[name];
    if (expected === undefined) {
      unknown(named(graph, "PLP")[0]);
      assert.equal(named(graph, "PHA")[0].facts.register_byte_facts, null);
    } else {
      encoded(named(graph, "PLP")[0], ...expected);
      const value = named(graph, "PHA")[0].facts.register_byte_facts.a_low;
      assert.equal(value.known_mask, expected[0]);
      assert.equal(value.value, expected[1]);
      assert.notEqual(value.origin_state, named(graph, "PHP")[0].index);
    }
  }
  const cleared = await run("cleared-index-high", [
    [
      0x808000,
      [
        0x08,
        0x68,
        0xeb,
        0xaa,
        0xe2,
        0x10,
        0xc2,
        0x10,
        0x8e,
        0xff,
        3,
        ...pivot,
        0x28,
        0xdb,
      ],
    ],
  ]);
  encoded(named(cleared, "PLP")[0], 255, 0);
  assert.equal(
    named(cleared, "SEP")[0].facts_after.register_byte_facts.x_high,
    null,
  );
  const pei = await ordinary(
    "pei-partial",
    [0x08, 0xd4, 0xf0, ...scrub, 0x28, 0xdb],
    [root({ initial_direct_page: 0x1f00 })],
  );
  assert.equal(named(pei, "PEI")[0].data_pointer.source_bytes.length, 2);
  assert.equal(pei.stack_bytes.at(-1).role, "data");
  const portRead = await ordinary("port-read", [
    0x08,
    ...port(0x1ff0),
    0xad,
    0x80,
    0x21,
    0x8d,
    0,
    4,
    ...pivot,
    ...scrub,
    0x28,
    0xdb,
  ]);
  assert.equal(named(portRead, "LDA").at(-2).data_reads[0].source, "wram-port");
  assert.equal(named(portRead, "PLP")[0].facts_after.wram_address_low, 0xf1);
  const portWrite = await ordinary("port-write", [
    0x08,
    ...port(0x400),
    0xad,
    0xf0,
    0x1f,
    0x8d,
    0x80,
    0x21,
    ...pivot,
    ...scrub,
    0x28,
    0xdb,
  ]);
  assert.equal(named(portWrite, "PLP")[0].facts_after.wram_address_low, 1);
  const interruptRoot = root({
    initial_cpu: { e: false, m: false, x: false },
    interrupt_events: [{ before_address: 0x808000, kind: "nmi" }],
  });
  const resumed = await run(
    "nmi-ram-code",
    [
      [0x808000, [0x22, 0, 6, 0x7e, 0xdb]],
      [0xffea, [0, 0x81]],
      [
        0x008100,
        [
          0x08, 0xe2, 0x20, 0x68, 0xaa, 0x8a, 0x48, 0x28, 0xa9, 0x6b, 0xea,
          0x8f, 0, 6, 0x7e, 0x40,
        ],
      ],
    ],
    [interruptRoot],
  );
  assert.deepEqual(
    named(resumed, "LDA")[0].instruction.source_bytes.map((byte) => byte.value),
    [0xa9, 0x6b, 0xea],
  );
  for (const mnemonic of ["RTI", "RTL"]) {
    const state = named(resumed, mnemonic)[0];
    assert.ok(state);
    assert.ok(
      resumed.edges.some(
        (edge) =>
          edge.from_state === state.index &&
          edge.kind === "return" &&
          edge.frame_index !== null,
      ),
    );
  }
  const consumed = await run(
    "nmi-consumed-frame",
    [
      [0x808000, [0xdb]],
      [0xffea, [0, 0x81]],
      [0x008100, [0x68, 0x48, 0x40]],
    ],
    [root({ interrupt_events: [{ before_address: 0x808000, kind: "nmi" }] })],
  );
  partial(named(consumed, "RTI")[0]);
  const returned = consumed.edges.find(
    (edge) =>
      edge.from_state === named(consumed, "RTI")[0].index &&
      edge.kind === "return",
  );
  assert.equal(returned.target_address, 0x808000);
  assert.equal(returned.frame_index, null);
  assert.ok(
    consumed.edges.some(
      (edge) =>
        edge.kind === "interrupt-continuation" &&
        edge.admission === "unresolved",
    ),
  );
  const emulationPhp = await run(
    "emulation-php",
    [[0x808000, [0x08, 0x68, 0x18, 0xfb, 0x48, ...scrub, 0x28, 0xdb]]],
    [root({ initial_cpu: { e: true }, initial_stack_pointer: 0x1ff })],
  );
  // PHP saves B=1, interpreted as X after entering native mode.
  partial(named(emulationPhp, "PLP")[0], true);
  const emulationNmi = await run(
    "emulation-nmi",
    [
      [0x808000, [0xdb]],
      [0xfffa, [0, 0x81]],
      [0x008100, [0x68, 0x18, 0xfb, 0x48, ...scrub, 0x28, 0xdb]],
    ],
    [
      root({
        initial_cpu: { e: true },
        initial_stack_pointer: 0x1ff,
        interrupt_events: [{ before_address: 0x808000, kind: "nmi" }],
      }),
    ],
  );
  partial(named(emulationNmi, "PLP")[0]);
  const wordPull = await run(
    "word-accumulator",
    [[0x808000, [0x08, 0x68, 0x48, 0xe2, 0x20, ...scrub, 0x28, 0xdb]]],
    [root({ initial_cpu: { e: false, m: false, x: false } })],
  );
  partial(named(wordPull, "PLP")[0], false, false);
  for (const [name, opcode, storeOpcode] of [
    ["plx-high", 0xfa, 0x8e],
    ["ply-high", 0x7a, 0x8c],
  ])
    await ordinary(name, [
      0x08,
      0x48,
      opcode,
      storeOpcode,
      0xff,
      3,
      ...pivot,
      ...scrub,
      0x28,
      0xdb,
    ]);
  const wordLoad = await run(
    "word-load-high",
    [
      [
        0x808000,
        [0x08, 0xad, 0xef, 0x1f, 0x8d, 0xff, 3, ...pivot, ...scrub, 0x28, 0xdb],
      ],
    ],
    [root({ initial_cpu: { e: false, m: false, x: false } })],
  );
  partial(named(wordLoad, "PLP")[0], false, false);
  for (const [name, code] of [
    ["index-increment", [0x08, 0x68, 0xaa, 0xe8, 0xda, 0x28, 0xdb]],
    [
      "word-overwrite",
      [
        0x08, 0x68, 0xeb, 0xc2, 0x20, 0xaf, 0, 9, 0x7e, 0xe2, 0x20, 0xeb, 0x48,
        0x28, 0xdb,
      ],
    ],
  ]) {
    const graph = await run(name, [[0x808000, code]]);
    if (name === "index-increment") encoded(named(graph, "PLP")[0], 0xe0, 0xa0);
    else unknown(named(graph, "PLP")[0]);
  }
  for (const narrow of [false, true]) {
    const graph = await run(
      `rti-index-high-${narrow}`,
      [
        [
          0x808000,
          [
            ...(narrow ? [0xc2, 0x10] : []),
            0x8e,
            0xff,
            3,
            ...pivot,
            0x28,
            0xdb,
          ],
        ],
        [0xffea, [0, 0x81]],
        [
          0x008100,
          [...(narrow ? [0xc2, 0x10] : []), 0x08, 0x68, 0xeb, 0xaa, 0x40],
        ],
      ],
      [
        root({
          initial_cpu: { e: false, m: true, x: narrow },
          interrupt_events: [{ before_address: 0x808000, kind: "nmi" }],
        }),
      ],
    );
    if (narrow) {
      encoded(named(graph, "PLP")[0], 255, 0);
      assert.equal(
        named(graph, "RTI")[0].facts_after.register_byte_facts.x_high,
        null,
      );
    } else {
      partial(named(graph, "PLP")[0], false, true, false);
      assert.notEqual(
        named(graph, "RTI")[0].facts_after.register_byte_facts.x_high,
        null,
      );
    }
  }
  const siblings = await run(
    "siblings",
    [[0x808000, [0x08, 0x68, 0x48, ...scrub, 0x28, 0xdb]]],
    [
      root(),
      root({
        initial_condition_flags: {
          negative: false,
          zero: null,
          overflow: true,
        },
      }),
    ],
  );
  assert.deepEqual(
    named(siblings, "PLP").map((state) => state.facts_after.condition_flags),
    [
      { negative: true, zero: null, overflow: false },
      { negative: false, zero: null, overflow: true },
    ],
  );
  assert.notEqual(
    named(siblings, "PHA")[0].facts.register_byte_facts.a_low.origin_state,
    named(siblings, "PHA")[1].facts.register_byte_facts.a_low.origin_state,
  );
  for (const budget of [3, 4]) {
    const graph = await run(
      `budget-${budget}`,
      [[0x808000, [0x08, 0x68, 0x48, 0x28, 0xdb]]],
      [root()],
      budget,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(named(graph, "PLP").length, budget === 4 ? 1 : 0);
    assert.ok(
      graph.states.some(
        (state) =>
          state.status === "pending" && state.address === 0x808000 + budget,
      ),
    );
    if (budget === 4) partial(named(graph, "PLP")[0]);
  }
  return { ok: true, workflows, original_unchanged: true };
}
