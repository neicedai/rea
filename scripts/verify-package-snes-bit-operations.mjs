import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal 65C816 bit-operation programs and outcomes, independent of production ALU helpers. */
export async function verifyPackageSnesBitOperations(invoke, workspace) {
  let workflows = 0;
  const native = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: false, x: false, c: null },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  });
  const at = (graph, address) => {
    const state = graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
    assert(state, `Missing decoded ${address.toString(16)}`);
    return state;
  };
  const run = async (name, pieces, roots = [native()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(code, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-bits-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
    assert.deepEqual(await readFile(path), bytes);
    assert.equal(evidence.normalized_result.discovery.status, "derived");
    return evidence.normalized_result.discovery;
  };
  const computed = await run("computed-code-pointer", [
    [
      0x8000,
      [
        0xa9, 0xd6, 0, 0x4a, 0x8f, 0, 0x30, 0x7e, 0xa9, 0xff, 0x2f, 0x8f, 0x10,
        0, 0x7e, 0xe6, 0x10, 0xe2, 0x20, 0xa9, 0x7e, 0x85, 0x12, 0x22, 0, 0x81,
        0x80, 0xdb,
      ],
    ],
    [0x8100, [0xdc, 0x10, 0]],
  ]);
  assert.equal(at(computed, 0x808003).facts_after.a_low, 0x6b);
  const modified = at(computed, 0x80800f);
  assert.deepEqual(
    modified.data_reads.map((byte) => byte.value),
    [255, 0x2f],
  );
  assert.deepEqual(
    computed.ram_writes
      .filter((write) => write.state_index === modified.index)
      .map((write) => [
        write.cpu_address,
        write.value,
        write.byte_index,
        write.source,
      ]),
    [
      [0x11, 0x30, 1, { kind: "read-modify-write", read_indices: [0, 1] }],
      [0x10, 0, 0, { kind: "read-modify-write", read_indices: [0, 1] }],
    ],
  );
  assert.equal(at(computed, 0x7e3000).instruction.mnemonic, "RTL");
  assert(
    computed.edges.some(
      (edge) =>
        edge.kind === "return" &&
        edge.admission === "followed" &&
        edge.target_address === 0x80801b,
    ),
  );
  assert.equal(at(computed, 0x80801b).instruction.mnemonic, "STP");
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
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
    ...store(0x2182, offset >>> 8),
    ...store(0x2183, 0),
  ];
  const followed = (graph, kind) =>
    graph.edges.filter(
      (edge) => edge.kind === kind && edge.admission === "followed",
    );
  for (const narrow of [false, true]) {
    const main = [
      0xa9,
      0xcc,
      0x55,
      ...(narrow ? [0xe2, 0x20] : []),
      0x2d,
      0x10,
      0xb0,
      0x0f,
      0x20,
      0xb0,
      0,
      0x52,
      0,
      0x8f,
      0,
      0x34,
      0x7e,
      ...call(0x7e3400),
      0xdb,
    ];
    const graph = await run(
      `logical-${narrow ? 8 : 16}`,
      [
        [0x8000, main],
        [0xb010, [0x0f, 0xf0]],
        [0xb020, [0x30, 0x0f]],
        [0xb030, [0x57, 0x5f]],
        [0xb100, [0x30, 0xb0]],
      ],
      [native({ initial_direct_page: 0xb100 })],
    );
    const operations = graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        ["AND", "ORA", "EOR"].includes(state.instruction.mnemonic),
    );
    assert.deepEqual(
      operations.map((state) => [
        state.facts_after.a_low,
        state.facts_after.a_high,
      ]),
      narrow
        ? [
            [0x0c, 0x55],
            [0x3c, 0x55],
            [0x6b, 0x55],
          ]
        : [
            [0x0c, 0x50],
            [0x3c, 0x5f],
            [0x6b, 0],
          ],
    );
    assert.deepEqual(
      operations.map((state) => state.data_reads.map((byte) => byte.value)),
      narrow
        ? [[0x0f], [0x30], [0x57]]
        : [
            [0x0f, 0xf0],
            [0x30, 0x0f],
            [0x57, 0x5f],
          ],
    );
    assert.equal(operations[2].data_pointer.value, 0xb030);
    assert.equal(at(graph, 0x7e3400).instruction.mnemonic, "RTL");
    assert.equal(followed(graph, "return").length, 1);
  }
  for (const [name, rows] of [
    [
      "8",
      [
        [
          [0xa9, 0x12, 0x80],
          [0x12, 0x80, null],
        ],
        [
          [0xe2, 0x20],
          [0x12, 0x80, null],
        ],
        [[0x0a], [0x24, 0x80, false]],
        [[0x38], [0x24, 0x80, true]],
        [[0x2a], [0x49, 0x80, false]],
        [[0x4a], [0x24, 0x80, true]],
        [[0x6a], [0x92, 0x80, false]],
        [[0x1a], [0x93, 0x80, false]],
        [[0x3a], [0x92, 0x80, false]],
      ],
    ],
    [
      "16",
      [
        [
          [0xa9, 0, 0x80],
          [0, 0x80, null],
        ],
        [[0x0a], [0, 0, true]],
        [[0x2a], [1, 0, false]],
        [[0x4a], [0, 0, true]],
        [[0x6a], [0, 0x80, false]],
        [
          [0xa9, 0xff, 0xff],
          [255, 255, false],
        ],
        [[0x1a], [0, 0, false]],
        [[0x3a], [255, 255, false]],
      ],
    ],
  ]) {
    const graph = await run(`accumulator-${name}`, [
      [0x8000, [...rows.flatMap(([code]) => code), 0xdb]],
    ]);
    let address = 0x808000;
    for (const [code, expected] of rows) {
      const state = at(graph, address);
      assert.deepEqual(
        [
          state.facts_after.a_low,
          state.facts_after.a_high,
          state.instruction.context_after.c,
        ],
        expected,
      );
      address += code.length;
    }
  }
  const partial = await run(
    "partial-rotate",
    [[0x8000, [0xa9, 0x80, 0x2a, 0xb0, 1, 0xdb, 0x6a, 0xdb]]],
    [native({ initial_cpu: { e: false, m: true, x: true, c: null } })],
  );
  assert.deepEqual(
    partial.states
      .filter((s) => s.status === "decoded" && s.address === 0x808002)
      .map((s) => [
        s.context.c,
        s.facts_after.a_low,
        s.instruction.context_after.c,
      ]),
    [
      [false, 0, true],
      [true, 1, true],
    ],
  );
  assert.equal(
    partial.states.filter(
      (state) => state.status === "decoded" && state.address === 0x808005,
    ).length,
    0,
  );
  assert.equal(
    partial.edges.filter((edge) => edge.admission === "excluded").length,
    2,
  );
  assert.deepEqual(
    partial.states
      .filter((s) => s.status === "decoded" && s.address === 0x808006)
      .map((s) => [
        s.context.c,
        s.facts_after.a_low,
        s.instruction.context_after.c,
      ]),
    [
      [true, 0x80, false],
      [true, 0x80, true],
    ],
  );

  for (const narrow of [true, false]) {
    const init = narrow ? [0xa9, 0xd7] : [0xa9, 0xd7, 0x12];
    const main = [
      ...init,
      0x8d,
      0,
      0x30,
      0x4e,
      0,
      0x30,
      0x2e,
      0,
      0x30,
      0x6e,
      0,
      0x30,
      0x0e,
      0,
      0x30,
      0xee,
      0,
      0x30,
      0xce,
      0,
      0x30,
      0x4e,
      0,
      0x30,
      ...(narrow ? [0xa9, 0xd7] : [0xa9, 0xd7, 0xf0]),
      0x0c,
      0,
      0x30,
      ...(narrow ? [0xa9, 0x94] : [0xa9, 0x94, 0xf9]),
      0x1c,
      0,
      0x30,
      ...call(0x7e3000),
      0xdb,
    ];
    const graph = await run(
      `memory-modify-${narrow ? 8 : 16}`,
      [[0x8000, main]],
      [
        native({
          initial_cpu: { e: false, m: narrow, x: true },
          initial_data_bank: 0x7e,
        }),
      ],
    );
    const operations = graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.ram_writes.some(
          (index) =>
            graph.ram_writes[index].source.kind === "read-modify-write",
        ),
    );
    assert.equal(operations.length, 9);
    assert.deepEqual(
      operations.map((state) => state.instruction.context_after.c),
      [true, false, true, false, false, false, false, false, false],
    );
    const values = operations.map((state) =>
      state.ram_writes.map((index) => graph.ram_writes[index].value),
    );
    assert.deepEqual(
      values,
      narrow
        ? [
            [0x6b],
            [0xd7],
            [0x6b],
            [0xd6],
            [0xd7],
            [0xd6],
            [0x6b],
            [255],
            [0x6b],
          ]
        : [
            [0x09, 0x6b],
            [0x12, 0xd7],
            [0x09, 0x6b],
            [0x12, 0xd6],
            [0x12, 0xd7],
            [0x12, 0xd6],
            [0x09, 0x6b],
            [0xf9, 255],
            [0, 0x6b],
          ],
    );
    for (const state of operations) {
      assert.equal(state.data_reads.length, narrow ? 1 : 2);
      assert.deepEqual(
        state.ram_writes.map((index) => graph.ram_writes[index].byte_index),
        narrow ? [0] : [1, 0],
      );
    }
    assert.equal(at(graph, 0x7e3000).instruction.mnemonic, "RTL");
    assert.equal(followed(graph, "return").length, 1);
  }
  for (const wide of [false, true]) {
    const main = [
      ...store(0x7e3500, 0x6a),
      ...port(0x3500),
      ...(wide ? [0xc2, 0x20] : []),
      0xee,
      0x80,
      0x21,
      ...(wide ? [] : call(0x7e3501)),
      0xdb,
    ];
    const graph = await run(
      `port-rmw-${wide ? 16 : 8}`,
      [[0x8000, main]],
      [native({ initial_cpu: { e: false, m: true, x: true } })],
    );
    const state = graph.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "INC",
    );
    assert.deepEqual(
      state.data_reads.map((byte) => [
        byte.cpu_address,
        byte.source,
        byte.value,
      ]),
      wide
        ? [
            [0x2180, "wram-port", 0x6a],
            [0x2181, "unavailable", null],
          ]
        : [[0x2180, "wram-port", 0x6a]],
    );
    assert.deepEqual(
      state.io_writes.map((write) => [write.cpu_address, write.value]),
      wide
        ? [
            [0x2181, null],
            [0x2180, 0x6b],
          ]
        : [[0x2180, 0x6b]],
    );
    if (wide) {
      assert.equal(state.facts_after.wram_address_low, null);
      assert(
        state.ram_invalidations.some(
          (range) => range.start === 0x3500 && range.end === 0x3600,
        ),
      );
      assert.deepEqual(state.facts_after.wram_address_domain, {
        known_mask: 0x1ff00,
        offset: 0x3501,
        span: 0,
      });
    } else {
      assert.equal(state.facts_after.wram_address_low, 2);
      assert.equal(at(graph, 0x7e3501).instruction.mnemonic, "RTL");
      assert.equal(followed(graph, "return").length, 1);
    }
  }

  const compared = await run(
    "compared-carry",
    [
      [0x8000, [0xa9, 3, 0xc9, 4, 0xb0, 1, 0xdb, 0xea]],
      [0x8100, [0xa2, 0, 1, 0xec, 0, 0xb0, 0x90, 1, 0xdb, 0xea]],
      [0x8200, [0xa0, 255, 0xc0, 255, 0xb0, 1, 0xea, 0xdb]],
      [0xb000, [255, 0]],
    ],
    [
      native({ initial_cpu: { e: false, m: true, x: true } }),
      native({ address: 0x808100 }),
      native({
        address: 0x808200,
        initial_cpu: { e: false, m: true, x: true },
      }),
    ],
  );
  assert.deepEqual(
    [
      at(compared, 0x808002),
      at(compared, 0x808103),
      at(compared, 0x808202),
    ].map((state) => state.instruction.context_after.c),
    [false, true, true],
  );
  assert.equal(
    compared.edges.filter((edge) => edge.admission === "excluded").length,
    3,
  );
  assert.equal(at(compared, 0x808103).facts_after.x_value, 256);
  assert.equal(at(compared, 0x808202).facts_after.y_value, 255);

  const handler = [0xee, 0, 0x36, 0xa9, 0x7e, 0x85, 0x12, 0x40];
  const interruptMain = [
    ...store(0x7e3600, 0x6a),
    ...store(0x7e0010, 0),
    ...store(0x7e0011, 0x36),
    ...call(0x808100),
    0xdb,
  ];
  const interrupted = await run(
    "interrupt-modify",
    [
      [0x8000, interruptMain],
      [0x8100, [0xdc, 0x10, 0]],
      [0x9000, handler],
      [0xffea, [0, 0x90]],
    ],
    [
      native({
        initial_cpu: { e: false, m: true, x: true },
        initial_data_bank: 0x7e,
        interrupt_events: [{ before_address: 0x808100, kind: "nmi" }],
      }),
    ],
  );
  assert.equal(at(interrupted, 0x7e3600).instruction.mnemonic, "RTL");
  assert.equal(followed(interrupted, "return").length, 2);
  assert.equal(at(interrupted, 0x9000).data_reads[0].value, 0x6a);
  assert.equal(at(interrupted, 0x808100).instruction.mnemonic, "JML");
  const limited = await run(
    "bounded-modify",
    [
      [
        0x8000,
        [0xa9, 0x6a, 0x8d, 0, 0x30, 0xee, 0, 0x30, ...call(0x7e3000), 0xdb],
      ],
    ],
    [
      native({
        initial_cpu: { e: false, m: true, x: true },
        initial_data_bank: 0x7e,
      }),
    ],
    3,
  );
  assert.equal(limited.termination, "work-limit");
  assert.equal(limited.coverage.examined_states, 3);
  assert.equal(limited.states.at(-1).status, "pending");
  assert.equal(limited.states.at(-1).address, 0x808008);
  assert.equal(limited.ram_writes.at(-1).value, 0x6b);
  assert.equal(limited.call_frames.length, 0);
  const uncertainWidth = await run(
    "unknown-width",
    [[0x8000, [0xa2, 0x6a, 0x86, 0x40, 0xe6, 0x40, ...call(0x7e0040), 0xdb]]],
    [native({ initial_cpu: { e: false, m: null, x: true, c: false } })],
  );
  for (const uncertain of uncertainWidth.states.filter(
    (s) => s.status === "decoded" && s.address === 0x808004,
  )) {
    assert.deepEqual(
      uncertain.data_reads.map((b) => b.value),
      uncertain.context.m ? [0x6a] : [0x6a, null],
    );
    assert.deepEqual(
      uncertain.ram_writes.map((index) => {
        const write = uncertainWidth.ram_writes[index];
        return [
          write.cpu_address,
          write.value,
          write.definite,
          write.byte_index,
        ];
      }),
      uncertain.context.m
        ? [[0x40, 0x6b, true, 0]]
        : [
            [0x41, null, true, 1],
            [0x40, 0x6b, true, 0],
          ],
    );
  }
  assert.equal(at(uncertainWidth, 0x7e0040).instruction.mnemonic, "RTL");
  assert.equal(followed(uncertainWidth, "return").length, 2);
  const forced = await run(
    "forcing-masks",
    [
      [
        0x8000,
        [
          0x2d,
          0,
          0xb0,
          0x0d,
          1,
          0xb0,
          0x4d,
          2,
          0xb0,
          0x8f,
          0,
          0x38,
          0x7e,
          ...call(0x7e3800),
          0xdb,
        ],
      ],
      [0xb000, [0, 255, 0x94]],
    ],
    [native({ initial_cpu: { e: false, m: true, x: true } })],
  );
  assert.equal(at(forced, 0x808000).facts_after.a_low, 0);
  assert.equal(at(forced, 0x808003).facts_after.a_low, 255);
  assert.equal(at(forced, 0x808006).facts_after.a_low, 0x6b);
  assert.equal(at(forced, 0x7e3800).instruction.mnemonic, "RTL");
  const romModified = await run(
    "rom-modify",
    [
      [
        0x8000,
        [0xee, 0, 0xb0, 0x0e, 0, 0xb0, 0xad, 0, 0xb0, 0x90, 1, 0xea, 0xdb],
      ],
      [0xb000, [0x6a]],
    ],
    [native({ initial_cpu: { e: false, m: true, x: true, c: true } })],
  );
  assert.deepEqual(
    [at(romModified, 0x808000), at(romModified, 0x808003)].map((state) =>
      state.other_writes.map((write) => [
        write.admission,
        write.value,
        write.source.kind,
      ]),
    ),
    [
      [["rom-ignored", 0x6b, "read-modify-write"]],
      [["rom-ignored", 0xd4, "read-modify-write"]],
    ],
  );
  assert.equal(at(romModified, 0x808006).facts_after.a_low, 0x6a);
  assert.equal(at(romModified, 0x808003).instruction.context_after.c, false);
  assert.equal(
    romModified.edges.filter((edge) => edge.admission === "excluded").length,
    1,
  );
  const stackModified = await run(
    "protected-call",
    [
      [0x8000, [0xa9, 0, 0x85, 0x40, ...call(0x809000), 0xdb]],
      [0x8100, [0xa9, 0, 0x85, 0x40, ...call(0x809100), 0xdb]],
      [0x8109, [0xdb]],
      [0x9000, [0xe6, 0x40, 0x6b]],
      [0x9100, [0xee, 0xee, 0x1f, 0x6b]],
    ],
    [
      native({ initial_cpu: { e: false, m: true, x: true } }),
      native({
        address: 0x808100,
        initial_cpu: { e: false, m: true, x: true },
      }),
    ],
  );
  assert.equal(at(stackModified, 0x808008).instruction.mnemonic, "STP");
  assert.equal(
    stackModified.states.some((state) => state.address === 0x808108),
    false,
  );
  assert.equal(followed(stackModified, "return").length, 2);
  assert.equal(at(stackModified, 0x808109).instruction.mnemonic, "STP");
  assert(
    stackModified.edges.some(
      (edge) =>
        edge.kind === "call-continuation" && edge.admission === "unresolved",
    ),
  );
  assert.equal(at(stackModified, 0x809100).facts_after.frame_index, null);
  assert.equal(at(stackModified, 0x809000).facts_after.frame_index, 0);
  const indexedPrefix = [
    ...store(0x7e0000, 0x6a),
    ...store(0x7e0100, 0x6a),
    0xa2,
    1,
    0xf6,
    255,
  ];
  const indexed = await run(
    "indexed-page",
    [
      [0x8000, [...indexedPrefix, ...call(0x7e0000), 0xdb]],
      [0x8100, [...indexedPrefix, ...call(0x7e0100), 0xdb]],
    ],
    [
      native({
        initial_cpu: { e: true, m: true, x: true },
        initial_stack_pointer: 0x1f0,
      }),
      native({
        address: 0x808100,
        initial_cpu: { e: false, m: true, x: true },
      }),
    ],
  );
  const indexedOperations = indexed.states.filter(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "INC",
  );
  assert.deepEqual(
    indexedOperations
      .map((state) => state.data_reads[0].cpu_address)
      .sort((a, b) => a - b),
    [0, 0x100],
  );
  assert.equal(at(indexed, 0x7e0000).instruction.mnemonic, "RTL");
  assert.equal(at(indexed, 0x7e0100).instruction.mnemonic, "RTL");
  assert.equal(followed(indexed, "return").length, 2);
  return { ok: true, workflows, original_unchanged: true };
}
