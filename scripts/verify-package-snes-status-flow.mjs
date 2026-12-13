import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal partial-P data paths; no production flag, bus, stack or transfer interpreters. */
export async function verifyPackageSnesStatusFlow(invoke, workspace) {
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
  const tcs = (sp) => [0xc2, 0x20, 0xa9, sp & 255, sp >>> 8, 0x1b, 0xe2, 0x20];
  const scrub = [0xd8, 0x18, 0x58, 0xb8, 0xc2, 0x82];
  const move = (
    source,
    target,
    opcode = 0x54,
    destinationBank = 0x7e,
    sourceBank = 0x7e,
  ) => [
    0xc2,
    0x30,
    0xa2,
    source & 255,
    source >>> 8,
    0xa0,
    target & 255,
    target >>> 8,
    0xa9,
    0,
    0,
    opcode,
    destinationBank,
    sourceBank,
  ];
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-status-flow-${name}.smc`);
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
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const partial = (state, x = false, m = true, frame = null) => {
    assert.deepEqual(state.instruction.context_after, {
      e: false,
      m,
      x,
      c: null,
    });
    assert.equal(state.facts_after.interrupt_disable, true);
    assert.equal(state.facts_after.decimal_mode, true);
    assert.deepEqual(state.facts_after.condition_flags, {
      negative: true,
      zero: null,
      overflow: false,
    });
    assert.equal(state.facts_after.frame_index, frame);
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
  const portPrefix = [0x08, ...port(0x1ff0), ...tcs(0x217f), ...scrub];
  const php = await run("port-plp", [[0x808000, [...portPrefix, 0x28, 0xdb]]]);
  const pull = named(php, "PLP")[0];
  partial(pull);
  assert.equal(pull.data_reads[0].source, "wram-port");
  assert.equal(pull.data_reads[0].value, null);
  assert.equal(pull.data_reads[0].ram_offset, 0x1ff0);
  assert.equal(pull.facts_after.wram_address_low, 0xf1);
  assert.equal(pull.facts_after.wram_address_mid, 0x1f);
  assert.deepEqual(php.ram_writes[pull.data_reads[0].write_index].source, {
    kind: "stack",
    stack_index: 0,
  });

  const rti = await run("port-rti", [[0x808000, [...portPrefix, 0x40]]]);
  const resumed = named(rti, "RTI")[0];
  partial(resumed);
  assert.deepEqual(
    resumed.data_reads.map((byte) => byte.cpu_address),
    [0x2180, 0x2181, 0x2182, 0x2183],
  );
  assert.deepEqual(
    resumed.data_reads.map((byte) => byte.value),
    [null, null, null, null],
  );
  assert.equal(resumed.facts_after.wram_address_low, 0xf1);
  assert.equal(
    rti.edges.find((edge) => edge.kind === "return").admission,
    "unresolved",
  );

  const word = await run(
    "restored-word-code",
    [
      [
        0x808000,
        [
          0x08,
          0xe2,
          0x20,
          ...port(0x1ff0),
          ...tcs(0x217f),
          ...scrub,
          0x28,
          0xa9,
          0x6b,
          0,
          0x8f,
          0,
          0x30,
          0x7e,
          0xa9,
          0xf0,
          0x1f,
          0x1b,
          0x22,
          0,
          0x30,
          0x7e,
          0xdb,
        ],
      ],
    ],
    [root({ initial_cpu: { e: false, m: false, x: false } })],
  );
  partial(named(word, "PLP")[0], false, false);
  const rtl = named(word, "RTL")[0];
  assert.equal(rtl.address, 0x7e3000);
  assert.equal(rtl.instruction.source_bytes[0].source, "ram");
  assert.equal(
    word.edges.find((edge) => edge.kind === "return").frame_index,
    0,
  );

  for (const kind of ["nmi", "cop", "php"]) {
    const interrupt = kind !== "php";
    const handler = [
      ...port(interrupt ? 0x1ee : 0x1f0),
      0x18,
      0xfb,
      ...tcs(0x217f),
      ...scrub,
      0x28,
      0xdb,
    ];
    const graph = await run(
      `emulation-${kind}`,
      interrupt
        ? [
            [0x008000, kind === "nmi" ? [0xdb] : [2, 0xa5, 0xdb]],
            [kind === "nmi" ? 0x00fffa : 0x00fff4, [0, 0x90]],
            [0x009000, handler],
          ]
        : [[0x008000, [0x08, ...handler]]],
      [
        root({
          address: 0x8000,
          initial_cpu: { e: true, m: true, x: true },
          initial_stack_pointer: 0x1f0,
          interrupt_events:
            kind === "nmi" ? [{ before_address: 0x8000, kind: "nmi" }] : [],
        }),
      ],
    );
    const status = graph.stack_bytes.find(
      (byte) => byte.status_context !== null,
    );
    assert.equal(status.value, null);
    assert.equal(status.status_emulation_break, kind !== "nmi");
    partial(named(graph, "PLP")[0], kind !== "nmi", true, interrupt ? 0 : null);
    assert.equal(named(graph, "PLP")[0].data_reads[0].source, "wram-port");
  }

  const unknownPort = await run("unknown-port", [
    [
      0x808000,
      [
        0x08,
        ...store(0x2182, 0x1f),
        ...store(0x2183, 0),
        ...tcs(0x217f),
        ...scrub,
        0x28,
        0xdb,
      ],
    ],
  ]);
  unknown(named(unknownPort, "PLP")[0]);
  assert.equal(named(unknownPort, "PLP")[0].data_reads[0].ram_offset, null);
  assert.equal(named(unknownPort, "PLP")[0].data_reads[0].write_index, null);
  for (const value of [null, 0]) {
    const graph = await run(value === null ? "unknown-writer" : "zero-writer", [
      [
        0x808000,
        [
          0x08,
          ...(value === null
            ? [0xad, 0, 5, 0x8f, 0xf0, 0x1f, 0x7e]
            : store(0x7e1ff0, value)),
          ...port(0x1ff0),
          ...tcs(0x217f),
          ...scrub,
          0x28,
          0xdb,
        ],
      ],
    ]);
    const state = named(graph, "PLP")[0];
    assert.equal(
      graph.ram_writes[state.data_reads[0].write_index].source.kind,
      "register",
    );
    if (value === null) unknown(state);
    else {
      assert.deepEqual(state.instruction.context_after, {
        e: false,
        m: false,
        x: false,
        c: false,
      });
      assert.equal(state.facts_after.decimal_mode, false);
      assert.equal(state.facts_after.interrupt_disable, false);
    }
  }

  const direct = await run("mvn-direct", [
    [
      0x808000,
      [0x08, ...move(0x1ff0, 0x400), ...tcs(0x3ff), ...scrub, 0x28, 0xdb],
    ],
  ]);
  partial(named(direct, "PLP")[0]);
  assert.equal(
    direct.ram_writes[named(direct, "PLP")[0].data_reads[0].write_index].source
      .kind,
    "data",
  );
  const portRead = await run("mvn-port-read", [
    [
      0x808000,
      [
        0x08,
        ...port(0x1ff0),
        ...move(0x2180, 0x400, 0x54, 0x7e, 0),
        ...tcs(0x3ff),
        ...scrub,
        0x28,
        0xdb,
      ],
    ],
  ]);
  partial(named(portRead, "PLP")[0]);
  assert.equal(named(portRead, "MVN")[0].data_reads[0].source, "wram-port");
  assert.equal(named(portRead, "PLP")[0].facts_after.wram_address_low, 0xf1);
  const portWrite = await run("mvn-port-write", [
    [
      0x808000,
      [
        0x08,
        ...port(0x400),
        ...move(0x1ff0, 0x2180, 0x54, 0, 0x7e),
        0xe2,
        0x20,
        ...port(0x400),
        ...tcs(0x217f),
        ...scrub,
        0x28,
        0xdb,
      ],
    ],
  ]);
  partial(named(portWrite, "PLP")[0]);
  const portEvent = named(portWrite, "MVN")[0].io_writes[0];
  assert.equal(
    portEvent.ram_write_index,
    named(portWrite, "PLP")[0].data_reads[0].write_index,
  );
  const chain = await run("mvn-mvp-chain", [
    [
      0x808000,
      [
        0x08,
        ...move(0x1ff0, 0x400),
        ...move(0x400, 0x500, 0x44),
        0xe2,
        0x20,
        ...port(0x500),
        ...tcs(0x217f),
        ...scrub,
        0x28,
        0xdb,
      ],
    ],
  ]);
  partial(named(chain, "PLP")[0]);
  assert.equal(named(chain, "PLP")[0].data_reads[0].ram_offset, 0x500);
  assert.equal(named(chain, "MVP")[0].data_reads[0].value, null);
  const overlap = await run("overlap-copy", [
    [
      0x808000,
      [0x08, ...move(0x1ff0, 0x1ff0), ...tcs(0x1fef), ...scrub, 0x28, 0xdb],
    ],
  ]);
  partial(named(overlap, "PLP")[0]);
  assert.equal(named(overlap, "PLP")[0].facts.stack_index, null);

  const reverse = (hdma) => [
    ...store(0x4300, hdma ? 0xc0 : 0x80),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, hdma ? 0xa0 : 4),
    ...store(0x4304, hdma ? 0 : 0x7e),
    ...store(0x4305, 1),
    ...store(0x4306, 0),
    ...(hdma ? store(0x4307, 0x7e) : []),
  ];
  for (const hdma of [false, true]) {
    const prefix = [
      0x08,
      ...port(0x1ff0),
      ...reverse(hdma),
      ...store(0x420c, hdma ? 1 : 0),
      ...(hdma ? [] : store(0x420b, 1)),
      ...tcs(0x3ff),
      ...scrub,
    ];
    const checkpoint = 0x808000 + prefix.length;
    const graph = await run(
      hdma ? "blocked-hdma" : "blocked-mdma",
      [
        [0x808000, [...prefix, 0x28, 0xdb]],
        [0x00a000, [0x81, 0, 4, 0]],
      ],
      [
        root({
          hdma_events: hdma
            ? ["frame-start", "scanline"].map((kind) => ({
                before_address: checkpoint,
                kind,
              }))
            : [],
        }),
      ],
    );
    const state = named(graph, "PLP")[0];
    assert.equal(state.data_reads[0].value, 0);
    assert.equal(state.facts_after.decimal_mode, false);
    assert.equal(state.facts_after.interrupt_disable, false);
    assert.equal(state.facts_after.wram_address_low, 0xf0);
    assert(
      graph.states.some((state) =>
        state.data_reads?.some(
          (byte) =>
            byte.source === "dma-blocked" &&
            byte.reason === "wram-bus-collision",
        ),
      ),
    );
  }
  const overwrittenCopy = await run("copy-then-overwrite", [
    [
      0x808000,
      [
        0x08,
        ...move(0x1ff0, 0x400),
        0xe2,
        0x20,
        0xad,
        0,
        6,
        0x8f,
        0,
        4,
        0x7e,
        ...port(0x400),
        ...tcs(0x217f),
        ...scrub,
        0x28,
        0xdb,
      ],
    ],
  ]);
  unknown(named(overwrittenCopy, "PLP")[0]);
  assert.equal(
    overwrittenCopy.ram_writes[
      named(overwrittenCopy, "PLP")[0].data_reads[0].write_index
    ].source.kind,
    "register",
  );

  const sibling = await run("sibling-null-values", [
    [0x808000, [0xd0, 0x3e]],
    [0x808002, [0xe2, 0xc4, 0xf8, 0x08, 0x5c, 0x80, 0x80, 0x80]],
    [0x808040, [0xc2, 0xc4, 0xd8, 0x08, 0x5c, 0x80, 0x80, 0x80]],
    [
      0x808080,
      [
        ...move(0x1ff0, 0x400),
        0xe2,
        0x20,
        ...port(0x400),
        ...tcs(0x217f),
        ...scrub,
        0x28,
        0xdb,
      ],
    ],
  ]);
  assert.equal(named(sibling, "PLP").length, 2);
  assert.deepEqual(
    named(sibling, "PLP")
      .map((state) => [
        state.facts_after.condition_flags.negative,
        state.facts_after.condition_flags.zero,
        state.facts_after.condition_flags.overflow,
        state.facts_after.interrupt_disable,
        state.facts_after.decimal_mode,
      ])
      .sort(),
    [
      [false, false, false, false, false],
      [true, true, true, true, true],
    ],
  );
  assert(
    named(sibling, "PLP").every(
      (state) =>
        state.data_reads[0].value === null &&
        state.instruction.context_after.c === null,
    ),
  );
  for (const budget of [16, 17]) {
    const graph = await run(
      `pending-${budget}`,
      [[0x808000, [...portPrefix, 0x28, 0xdb]]],
      [root()],
      budget,
    );
    assert.equal(graph.states.at(-1).status, "pending");
    if (budget === 16) {
      assert.equal(named(graph, "PLP").length, 0);
      assert.equal(graph.states.at(-1).facts.wram_address_low, 0xf0);
    } else {
      partial(named(graph, "PLP")[0]);
      assert.equal(graph.states.at(-1).facts.wram_address_low, 0xf1);
    }
  }
  return { ok: true, workflows, original_unchanged: true };
}
