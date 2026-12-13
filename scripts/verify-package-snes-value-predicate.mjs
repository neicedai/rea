import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal branch programs and byte expectations; no production decoder/value interpreter. */
export async function verifyPackageSnesValuePredicate(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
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
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      original.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-value-predicate-${name}.smc`);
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
  const matched = (graph, mnemonic) => {
    const states = named(graph, mnemonic);
    assert.ok(states.length, `Missing ${mnemonic}`);
    for (const state of states) {
      const edge = graph.edges.find(
        (edge) => edge.from_state === state.index && edge.kind === "return",
      );
      assert.equal(edge.admission, "followed");
      assert.notEqual(edge.frame_index, null);
    }
  };
  const unknown = [0xad, 0, 9],
    other = [0xad, 1, 9],
    tail = [0x8f, 0, 6, 0x7e, 0x22, 0, 6, 0x7e, 0xdb],
    sign = [0x29, 0x80, 0x49, 0xeb];
  const conditional = (prefix, opcode, body) => [
    ...prefix,
    opcode,
    1,
    0xdb,
    ...body,
  ];
  const generated = (graph) => {
    assert.ok(
      graph.ram_writes.some(
        (write) => write.ram_offset === 0x600 && write.value === 0x6b,
      ),
    );
    matched(graph, "RTL");
  };
  const unproven = (graph) => {
    assert.ok(
      graph.ram_writes.some(
        (write) => write.ram_offset === 0x600 && write.value === null,
      ),
    );
    assert.equal(named(graph, "RTL").length, 0);
  };
  for (const width of [8, 16])
    for (const [register, load, transfer] of [
      ["x", [0xae, 0, 9], []],
      ["y", [0xac, 0, 9], [0xbb]],
      ["a", unknown, [0xaa]],
    ]) {
      const graph = await run(
        `zero-${register}-${width}`,
        [
          [
            0x808000,
            conditional(
              register === "x" && width === 8 ? [...load, 0xc2, 0x10] : load,
              0xf0,
              [...transfer, 0xfc, 0, 0x90, 0xdb],
            ),
          ],
          [0x809000, [0, 0x81]],
          [0x808100, [0x60]],
        ],
        [
          root({
            initial_cpu: { e: false, m: width === 8, x: width === 8, c: false },
          }),
        ],
      );
      assert.equal(graph.indirect_pointers[0].x_value, 0);
      assert.equal(graph.indirect_pointers[0].target_address, 0x808100);
      const branch = named(graph, "BEQ")[0];
      const stop = graph.states.find(
        (state) =>
          state.status === "decoded" && state.address === branch.address + 2,
      );
      assert.equal(
        stop.facts[register === "a" ? "a_low" : `${register}_value`],
        null,
      );
      matched(graph, "RTS");
    }
  for (const width of [8, 16])
    for (const negative of [false, true]) {
      const prepare =
        width === 8 ? [0xc2, 0x20, 0xa9, 0, 0xea, 0xe2, 0x20] : [];
      const operation =
        width === 8
          ? [0x29, 0x80, negative ? 0x49 : 0x09, negative ? 0xeb : 0x6b]
          : [0x29, 0, 0x80, negative ? 0x49 : 0x09, 0x6b, negative ? 0x80 : 0];
      const graph = await run(
        `sign-a-${width}-${negative}`,
        [
          [
            0x808000,
            conditional([...prepare, ...unknown], negative ? 0x30 : 0x10, [
              ...operation,
              ...tail,
            ]),
          ],
        ],
        [
          root({
            initial_cpu: { e: false, m: width === 8, x: true, c: false },
          }),
        ],
      );
      generated(graph);
      if (width === 8)
        assert.equal(
          named(graph, negative ? "EOR" : "ORA")[0].facts_after.a_high,
          0xea,
        );
    }
  for (const width of [8, 16])
    for (const [register, load, transfer] of [
      ["x", [0xae, 0, 9], 0x8a],
      ["y", [0xac, 0, 9], 0x98],
    ]) {
      const operation = width === 8 ? sign : [0x29, 0, 0x80, 0x49, 0x6b, 0x80];
      const graph = await run(
        `sign-${register}-${width}`,
        [
          [
            0x808000,
            conditional(load, 0x30, [transfer, ...operation, ...tail]),
          ],
        ],
        [
          root({
            initial_cpu: { e: false, m: width === 8, x: width === 8, c: false },
          }),
        ],
      );
      generated(graph);
    }
  for (const width of [8, 16]) {
    const graph = await run(
      `equal-a-${width}`,
      [
        [
          0x808000,
          conditional(
            [...unknown, 0xc9, 0x6b, ...(width === 16 ? [0] : [])],
            0xf0,
            tail,
          ),
        ],
      ],
      [root({ initial_cpu: { e: false, m: width === 8, x: true, c: false } })],
    );
    generated(graph);
  }
  for (const [register, load, compare, transfer] of [
    ["x", [0xae, 0, 9], 0xe0, []],
    ["y", [0xac, 0, 9], 0xc0, [0xbb]],
  ]) {
    const graph = await run(
      `equal-${register}-word`,
      [
        [
          0x808000,
          conditional([...load, compare, 0, 0], 0xf0, [
            ...transfer,
            0xfc,
            0,
            0x90,
            0xdb,
          ]),
        ],
        [0x809000, [0, 0x81]],
        [0x808100, [0x60]],
      ],
      [root({ initial_cpu: { e: false, m: true, x: false, c: false } })],
    );
    assert.equal(graph.indirect_pointers[0].x_value, 0);
    matched(graph, "RTS");
  }
  const inverse = await run("inverse-one-bit", [
    [
      0x808000,
      conditional([...unknown, 0x29, 1, 0x09, 0x6a, 0xc9, 0x6a], 0xd0, tail),
    ],
  ]);
  generated(inverse);
  const partial = await run("equal-partial-ram-operand", [
    [
      0x808000,
      conditional(
        [
          ...unknown,
          0x29,
          0xf0,
          0x09,
          0x0b,
          0x8d,
          0,
          5,
          ...other,
          0x29,
          0x0f,
          0x09,
          0x60,
          0xcd,
          0,
          5,
        ],
        0xf0,
        tail,
      ),
    ],
  ]);
  assert.equal(named(partial, "CMP")[0].data_reads[0].source, "ram");
  generated(partial);
  const partialInverse = await run("inverse-partial-operand", [
    [
      0x808000,
      conditional(
        [
          ...unknown,
          0x29,
          1,
          0x09,
          0x6a,
          0x8d,
          0,
          5,
          ...other,
          0x29,
          1,
          0x09,
          0x6a,
          0xcd,
          0,
          5,
        ],
        0xd0,
        tail,
      ),
    ],
  ]);
  unproven(partialInverse);
  for (const [name, transport] of [
    ["ordinary-stack", [0x48, 0x68]],
    ["ram-reload", [0x8d, 0, 5, 0xad, 0, 5]],
  ]) {
    const graph = await run(name, [
      [0x808000, conditional(unknown, 0x30, [...transport, ...sign, ...tail])],
    ]);
    generated(graph);
    if (name === "ordinary-stack") {
      const push = named(graph, "PHA")[0],
        byte = graph.stack_bytes.find(
          (byte) => byte.origin_state === push.index,
        );
      assert.equal(byte.byte_facts.known_mask, 128);
      assert.equal(byte.byte_facts.value, 128);
      assert.equal(byte.byte_facts.origin_state, push.index);
      assert.equal(byte.role, "data");
    }
  }
  const store = (address, value) => [
    0xa9,
    value,
    0x8d,
    address & 255,
    address >>> 8,
  ];
  const port = [...store(0x2181, 0), ...store(0x2182, 5), ...store(0x2183, 0)];
  const ported = await run("ported-value", [
    [
      0x808000,
      conditional([...port, ...unknown], 0x30, [
        0x8d,
        0x80,
        0x21,
        ...port,
        0xad,
        0x80,
        0x21,
        ...sign,
        ...tail,
      ]),
    ],
  ]);
  assert.ok(
    named(ported, "LDA").some(
      (state) => state.data_reads[0]?.source === "wram-port",
    ),
  );
  generated(ported);
  const changedN = await run("rep-replaces-n", [
    [0x808000, conditional(unknown, 0x30, [0xc2, 0x80, ...sign, ...tail])],
  ]);
  assert.equal(
    named(changedN, "REP")[0].facts_after.condition_flags.negative,
    false,
  );
  generated(changedN);
  const restored = await run(
    "plp-does-not-rebind-value",
    [
      [
        0x808000,
        conditional([0x08, ...unknown, 0x28], 0x30, [...sign, ...tail]),
      ],
    ],
    [
      root({
        initial_condition_flags: {
          negative: true,
          zero: null,
          overflow: false,
        },
      }),
    ],
  );
  assert.equal(named(restored, "BMI")[0].facts.condition_value, null);
  unproven(restored);
  const caller = await run(
    "caller-flags-do-not-bind-a",
    [[0x808000, conditional([], 0x30, [...sign, ...tail])]],
    [
      root({
        initial_condition_flags: {
          negative: true,
          zero: null,
          overflow: false,
        },
      }),
    ],
  );
  unproven(caller);
  for (const kind of ["nmi", "irq"]) {
    const graph = await run(
      `${kind}-rti-does-not-rebind-a`,
      [
        [0x808000, conditional(unknown, 0x30, [...sign, ...tail])],
        [kind === "nmi" ? 0xffea : 0xffee, [0, 0x81]],
        [0x008100, [...other, 0x40]],
      ],
      [
        root({
          initial_interrupt_disable: kind !== "irq",
          interrupt_events: [{ before_address: 0x808003, kind }],
        }),
      ],
    );
    matched(graph, "RTI");
    assert.equal(named(graph, "BMI")[0].facts.condition_value, null);
    unproven(graph);
  }
  const handler = await run(
    "handler-value-survives-rti",
    [
      [0x808000, [...sign, ...tail]],
      [0xffea, [0, 0x81]],
      [0x008100, [...unknown, 0x30, 1, 0x40, 0xc2, 0x80, 0x40]],
    ],
    [
      root({
        initial_condition_flags: {
          negative: false,
          zero: null,
          overflow: false,
        },
        interrupt_events: [{ before_address: 0x808000, kind: "nmi" }],
      }),
    ],
  );
  matched(handler, "RTI");
  generated(handler);
  assert.ok(
    handler.ram_writes.some(
      (write) => write.ram_offset === 0x600 && write.value === 0xeb,
    ),
  );
  const bit = await run("bit-memory-n-is-not-a-sign", [
    [
      0x808000,
      conditional([...unknown, 0x2c, 0, 0x90], 0x30, [...sign, ...tail]),
    ],
    [0x009000, [128]],
  ]);
  unproven(bit);
  const immediateBit = await run("bit-immediate-preserves-n-only", [
    [0x808000, conditional([...unknown, 0x89, 0], 0x30, [...sign, ...tail])],
  ]);
  assert.equal(named(immediateBit, "BMI")[0].facts.condition_flags.zero, true);
  generated(immediateBit);
  const truncated = await run(
    "word-index-predicate-is-retired",
    [
      [
        0x808000,
        conditional([0xae, 0, 9, 0xe2, 0x10], 0x30, [0x8a, ...sign, ...tail]),
      ],
    ],
    [root({ initial_cpu: { e: false, m: true, x: false, c: false } })],
  );
  assert.deepEqual(named(truncated, "SEP")[0].facts_after.condition_value, {
    register: null,
    width: false,
    byte_sources: { low: "x_low", high: null },
    origin_state: named(truncated, "LDX")[0].index,
    negative: true,
    zero: { known_mask: 65535, value: 0 },
  });
  assert.equal(
    named(truncated, "SEP")[0].facts_after.condition_flags.negative,
    null,
  );
  unproven(truncated);
  const unknownMode = await run(
    "unknown-width-n-z-share-mode",
    [
      [
        0x808000,
        conditional(
          [0x7b, 0x2f, 0, 0x90, 0x80],
          0x30,
          [0xf0, 2, 0xdb, 0xea, 0xdb],
        ),
      ],
      [0x809000, [255, 255]],
    ],
    [
      root({
        initial_cpu: { e: false, m: null, x: true, c: false },
        initial_direct_page: 0x8000,
      }),
    ],
  );
  const excluded = named(unknownMode, "BEQ")[0];
  assert.equal(excluded.context.m, false);
  assert.equal(excluded.facts.a_low, 0);
  assert.equal(excluded.facts.a_high, 128);
  assert.ok(
    unknownMode.edges.some(
      (edge) =>
        edge.from_state === excluded.index &&
        edge.kind === "branch-taken" &&
        edge.admission === "excluded",
    ),
  );
  for (const budget of [1, 2]) {
    const graph = await run(
      `budget-${budget}`,
      [[0x808000, conditional(unknown, 0xf0, tail)]],
      [root()],
      budget,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(named(graph, "BEQ").length, budget === 2 ? 1 : 0);
    assert.equal(named(graph, "STA").length, 0);
    assert.ok(
      graph.states.some(
        (state) =>
          state.status === "pending" &&
          state.address === (budget === 1 ? 0x808003 : 0x808006),
      ),
    );
  }
  return { ok: true, workflows, original_unchanged: true };
}
