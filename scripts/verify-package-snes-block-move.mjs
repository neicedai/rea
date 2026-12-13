import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal counter/control expectations, independent of the production interpreter. */
export async function verifyPackageSnesBlockMove(invoke, workspace) {
  let workflows = 0;
  const cpu = { e: false, m: false, x: false, c: true };
  const run = async (name, main, extra = {}, pieces = [], budget = 256) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of [
      [0x808000, main],
      [0x808200, [0xea, 0xea]],
      ...pieces,
    ])
      original.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-block-count-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: cpu,
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_decimal_mode: false,
        initial_interrupt_disable: false,
        initial_condition_flags: { negative: null, zero: null, overflow: true },
        hdma_events: [],
        interrupt_events: [],
        ...extra,
      },
    ];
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
  const moves = (graph) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        ["MVN", "MVP"].includes(state.instruction.mnemonic),
    );
  const matched = (graph, mnemonic = "RTL") => {
    const states = named(graph, mnemonic);
    assert.ok(states.length, `Missing ${mnemonic}`);
    for (const state of states) {
      const edge = graph.edges.find(
        (item) => item.from_state === state.index && item.kind === "return",
      );
      assert.equal(edge.admission, "followed");
      assert.notEqual(edge.frame_index, null);
    }
  };
  const counters = (graph) => {
    assert.ok(moves(graph).length);
    for (const state of moves(graph)) {
      assert.deepEqual(
        state.facts_after.condition_flags,
        state.facts.condition_flags,
      );
      assert.equal(state.instruction.context_after.c, state.context.c);
      for (const edge of graph.edges.filter(
        (item) => item.from_state === state.index,
      )) {
        assert.equal(edge.admission, "followed");
        const target = graph.states[edge.to_state];
        if (edge.target_address === state.instruction.next_address)
          assert.deepEqual(
            [target.facts.a_low, target.facts.a_high],
            [255, 255],
          );
        else
          assert.ok(target.facts.a_low !== 255 || target.facts.a_high !== 255);
        for (const flag of ["negative", "zero", "overflow"])
          if (state.facts.condition_flags[flag] !== null)
            assert.equal(
              target.facts.condition_flags[flag],
              state.facts.condition_flags[flag],
            );
      }
    }
  };
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const indices = (source = 0x8200, destination = 0x600) => [
    0xa2,
    source & 255,
    source >>> 8,
    0xa0,
    destination & 255,
    destination >>> 8,
  ];
  const unknown = (mask = 1) => [
    0xaf,
    0,
    9,
    0x7e,
    0x29,
    mask & 255,
    mask >>> 8,
  ];
  const tail = [
    0xeb,
    0xe2,
    0x20,
    0x49,
    0x94,
    0x8f,
    0,
    6,
    0x7e,
    ...call(0x7e0600),
    0xdb,
  ];

  for (const [opcode, source, destination] of [
    [0x54, 0x8200, 0x600],
    [0x44, 0x8201, 0x601],
  ]) {
    const graph = await run(`two-counters-${opcode}`, [
      ...indices(source, destination),
      ...unknown(),
      opcode,
      0x7e,
      0x80,
      ...tail,
    ]);
    counters(graph);
    assert.equal(graph.termination, "queue-exhausted");
    assert.equal(moves(graph).length, 2);
    const first = moves(graph)[0];
    const repeated = graph.edges.find(
      (edge) => edge.from_state === first.index && edge.kind === "block-repeat",
    );
    const finished = graph.edges.find(
      (edge) => edge.from_state === first.index && edge.kind === "fallthrough",
    );
    assert.deepEqual(
      [
        graph.states[repeated.to_state].facts.a_low,
        graph.states[repeated.to_state].facts.a_high,
      ],
      [0, 0],
    );
    assert.equal(
      graph.states[repeated.to_state].facts.condition_flags.zero,
      false,
    );
    assert.equal(
      graph.states[finished.to_state].facts.condition_flags.zero,
      true,
    );
    assert.ok(
      named(graph, "EOR").every((state) => state.facts_after.a_low === 0x6b),
    );
    matched(graph);
  }
  for (const [e, opcode, index, next] of [
    [false, 0x54, 255, 0],
    [true, 0x44, 0, 255],
  ]) {
    const graph = await run(
      `byte-index-${e}`,
      [
        0x7b,
        0xa2,
        index,
        0xa0,
        index,
        0xaf,
        0,
        9,
        0x7e,
        0x29,
        1,
        opcode,
        0x7f,
        0x7e,
        ...tail,
      ],
      {
        initial_cpu: { e, m: true, x: true, c: true },
        initial_stack_pointer: e ? 0x1f0 : 0x1ff0,
      },
    );
    counters(graph);
    assert.equal(graph.termination, "queue-exhausted");
    assert.equal(moves(graph).length, 2);
    assert.equal(moves(graph)[0].facts_after.x_value, next);
    assert.equal(moves(graph)[0].facts_after.y_value, next);
    matched(graph);
  }
  const width = await run(
    "counter-selects-byte-m",
    [...indices(), 0xaf, 0, 9, 0x7e, 0xf0, 1, 0xdb, 0x54, 0x7e, 0x80, 0xdb],
    { initial_cpu: { ...cpu, m: null } },
    [],
    80,
  );
  counters(width);
  const repetition = width.edges.find(
    (edge) =>
      edge.from_state === moves(width)[0].index && edge.kind === "block-repeat",
  );
  assert.equal(width.states[repetition.to_state].context.m, true);
  assert.equal(width.states[repetition.to_state].facts.a_low, 255);
  assert.equal(width.termination, "work-limit");

  const nonzero = await run(
    "branch-excludes-zero",
    [...indices(), ...unknown(3), 0xd0, 1, 0xdb, 0x54, 0x7e, 0x80, 0xdb],
    {},
    [],
    24,
  );
  counters(nonzero);
  assert.deepEqual(
    nonzero.edges
      .filter((edge) => edge.from_state === moves(nonzero)[0].index)
      .map((edge) => edge.kind),
    ["block-repeat"],
  );
  const hidden = await run(
    "hidden-high-counter",
    [0x7b, 0xa2, 0xff, 0xa0, 0xff, 0xa9, 0, 0x44, 0x7f, 0x7e, 0xdb],
    {
      initial_cpu: { e: false, m: true, x: true, c: true },
      initial_direct_page: 0x100,
    },
    [],
    8,
  );
  counters(hidden);
  assert.deepEqual(
    [moves(hidden)[0].facts.a_low, moves(hidden)[0].facts.a_high],
    [0, 1],
  );
  assert.deepEqual(
    hidden.edges
      .filter((edge) => edge.from_state === moves(hidden)[0].index)
      .map((edge) => edge.kind),
    ["block-repeat"],
  );
  const unrelated = await run("unrelated-zero-flag", [
    ...indices(),
    ...unknown(),
    0xc2,
    2,
    0x54,
    0x7e,
    0x80,
    ...tail,
  ]);
  counters(unrelated);
  assert.equal(moves(unrelated)[0].facts.condition_flags.zero, false);
  assert.ok(
    unrelated.edges.some(
      (edge) =>
        edge.from_state === moves(unrelated)[0].index &&
        edge.kind === "fallthrough",
    ),
  );
  matched(unrelated);
  const unbounded = await run(
    "unknown-full-counter",
    [...indices(), 0xaf, 0, 9, 0x7e, 0x54, 0x7e, 0x80, ...tail],
    {},
    [],
    48,
  );
  counters(unbounded);
  assert.equal(unbounded.termination, "work-limit");
  matched(unbounded);
  for (const [mask, extra, opcode] of [
    [2, [0x09, 1, 0], 0x54],
    [2, [], 0x44],
  ]) {
    const graph = await run(`counter-bit-${extra.length}`, [
      ...indices(),
      ...unknown(mask),
      ...extra,
      opcode,
      0x7e,
      0x80,
      ...tail,
    ]);
    counters(graph);
    assert.equal(graph.termination, "queue-exhausted");
    matched(graph);
  }
  for (const [name, destination, replacement] of [
    ["opcode", 0x400, 0xdb],
    ["bank", 0x401, 0x7f],
  ]) {
    const graph = await run(
      `refetch-${name}`,
      [
        ...[0x54, 0x7e, 0x80, 0x6b].flatMap((value, offset) =>
          store(0x7e0400 + offset, value),
        ),
        0xc2,
        0x20,
        ...indices(0x8200, destination),
        ...unknown(),
        ...call(0x7e0400),
        0xdb,
      ],
      { initial_cpu: { ...cpu, m: true } },
      [[0x808200, [replacement, 0xea]]],
    );
    counters(graph);
    assert.equal(graph.termination, "queue-exhausted");
    const first = moves(graph)[0];
    const edge = graph.edges.find(
      (item) => item.from_state === first.index && item.kind === "block-repeat",
    );
    const refetched = graph.states[edge.to_state];
    assert.equal(refetched.status, "decoded");
    assert.equal(
      refetched.instruction.mnemonic,
      name === "opcode" ? "STP" : "MVN",
    );
    if (name === "bank")
      assert.equal(refetched.instruction.source_bytes[1].value, 0x7f);
    matched(graph);
  }

  for (const [kind, vector] of [
    ["nmi", 0xffea],
    ["irq", 0xffee],
  ]) {
    const graph = await run(
      `finished-interrupt-${kind}`,
      [...indices(), ...unknown(), 0x54, 0x7e, 0x80, ...tail],
      { interrupt_events: [{ before_address: 0x808010, kind }] },
      [
        [vector, [0, 0x81]],
        [
          0x808100,
          [
            0x48,
            0xeb,
            0xe2,
            0x20,
            0x49,
            0x94,
            0x8f,
            0,
            7,
            0x7e,
            ...call(0x7e0700),
            0xc2,
            0x20,
            0x68,
            0x40,
          ],
        ],
      ],
    );
    counters(graph);
    assert.equal(graph.termination, "queue-exhausted");
    const entries = graph.states.filter(
      (state) => state.status === "interrupt-entry",
    );
    assert.equal(entries.length, 2);
    for (const entry of entries)
      assert.deepEqual([entry.facts.a_low, entry.facts.a_high], [255, 255]);
    for (const rti of named(graph, "RTI"))
      assert.deepEqual(
        [rti.facts_after.a_low, rti.facts_after.a_high],
        [255, 255],
      );
    matched(graph, "RTI");
    matched(graph);
  }
  const port = [...store(0x2181, 0), ...store(0x2182, 7), ...store(0x2183, 0)];
  const dma = [
    ...port,
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 8),
    ...store(0x4303, 0x82),
    ...store(0x4304, 0x80),
    ...store(0x4305, 1),
    ...store(0x4306, 0),
    ...store(0x420c, 0),
  ];
  const afterDma = await run(
    "counter-supplies-mdma-mask",
    [
      ...dma,
      0xc2,
      0x20,
      ...indices(0x8200, 0x600),
      ...unknown(),
      0x54,
      0x7f,
      0x80,
      0xe2,
      0x20,
      0x29,
      1,
      0x8f,
      0x0b,
      0x42,
      0,
      ...call(0x7e0700),
      0xdb,
    ],
    { initial_cpu: { ...cpu, m: true } },
    [[0x808208, [0x6b]]],
  );
  counters(afterDma);
  assert.equal(afterDma.termination, "queue-exhausted");
  assert.ok(
    afterDma.dma_triggers.every((trigger) => trigger.write.value === 1),
  );
  assert.equal(
    afterDma.states.filter((state) => state.status === "dma-transfer").length,
    2,
  );
  matched(afterDma);
  const duringDma = await run(
    "move-triggers-mdma-before-outcome",
    [
      ...dma,
      0xc2,
      0x20,
      ...indices(0x8200, 0x420b),
      ...unknown(),
      0x54,
      0,
      0x80,
      ...call(0x7e0700),
      0xdb,
    ],
    { initial_cpu: { ...cpu, m: true } },
    [
      [0x808200, [1, 0]],
      [0x808208, [0x6b]],
    ],
  );
  counters(duringDma);
  assert.equal(duringDma.termination, "queue-exhausted");
  const firstDmaMove = moves(duringDma)[0];
  const dmaEdges = duringDma.edges.filter(
    (edge) => edge.from_state === firstDmaMove.index,
  );
  assert.deepEqual(
    dmaEdges.map((edge) => edge.kind),
    ["dma-start", "dma-start"],
  );
  assert.deepEqual(
    dmaEdges.map((edge) => [
      duringDma.states[edge.to_state].facts.a_low,
      duringDma.states[edge.to_state].facts.a_high,
    ]),
    [
      [0, 0],
      [255, 255],
    ],
  );
  assert.equal(
    duringDma.states.filter((state) => state.status === "dma-transfer").length,
    2,
  );
  matched(duringDma);
  for (const budget of [1, 2]) {
    const graph = await run(
      `completion-budget-${budget}`,
      [0x7b, 0x54, 0x7e, 0x80, 0xdb],
      {
        initial_cpu: { e: false, m: true, x: true, c: true },
      },
      [],
      budget,
    );
    assert.equal(graph.coverage.examined_states, budget);
    const pending = graph.states.find((state) => state.status === "pending");
    assert.equal(pending.address, budget === 1 ? 0x808001 : 0x808004);
    assert.deepEqual(
      [pending.facts.a_low, pending.facts.a_high],
      budget === 1 ? [0, 0] : [255, 255],
    );
    assert.equal(named(graph, "STP").length, 0);
    if (budget === 1) assert.equal(moves(graph).length, 0);
    else counters(graph);
  }
  const hdma = [
    ...port,
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0x83),
    ...store(0x4304, 0x80),
    ...store(0x420c, 1),
  ];
  const beforeHdma = [
    ...hdma,
    0xc2,
    0x20,
    ...indices(),
    ...unknown(),
    0x54,
    0x7f,
    0x80,
  ];
  const hdmaAddress = 0x808000 + beforeHdma.length;
  const afterHdma = await run(
    "counter-through-hdma",
    [...beforeHdma, ...call(0x7e0700), ...tail],
    {
      initial_cpu: { ...cpu, m: true },
      hdma_events: ["frame-start", "scanline"].map((kind) => ({
        before_address: hdmaAddress,
        kind,
      })),
    },
    [[0x808300, [0x81, 0x6b, 0]]],
  );
  counters(afterHdma);
  assert.equal(afterHdma.termination, "queue-exhausted");
  const hdmaStates = afterHdma.states.filter(
    (state) => state.status === "hdma-step",
  );
  assert.ok(hdmaStates.length);
  for (const step of hdmaStates)
    assert.deepEqual([step.facts.a_low, step.facts.a_high], [255, 255]);
  matched(afterHdma);
  return { ok: true, workflows, original_unchanged: true };
}
