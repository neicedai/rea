import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored arithmetic outcomes, never importing the production ALU/status helpers. */
export async function verifyPackageSnesArithmetic(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: false, m: false, x: false, c: null },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(code, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-arithmetic-${name}.smc`);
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
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const computed = await run("computed-code-pointer", [
    [
      0x8000,
      [
        0xd8, 0x18, 0xa9, 0x6a, 0, 0x69, 1, 0, 0x38, 0xe9, 0, 0, 0x8f, 0, 0x30,
        0x7e, 0x18, 0xa9, 255, 0x2f, 0x69, 1, 0, 0x8f, 0x10, 0, 0x7e, 0xe2,
        0x20, 0xa9, 0x7e, 0x85, 0x12, 0x22, 0, 0x81, 0x80, 0xdb,
      ],
    ],
    [0x8100, [0xdc, 0x10, 0]],
  ]);
  assert.equal(named(computed, "ADC")[0].facts_after.a_low, 0x6b);
  assert.equal(named(computed, "ADC")[1].facts_after.a_high, 0x30);
  assert.equal(named(computed, "CLD")[0].facts_after.decimal_mode, false);
  assert.equal(named(computed, "RTL").length, 1);
  assert.equal(
    computed.edges.filter(
      (edge) => edge.kind === "return" && edge.admission === "followed",
    ).length,
    1,
  );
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
  const port = (address) => [
    ...store(0x2181, address & 255),
    ...store(0x2182, address >>> 8),
    ...store(0x2183, 0),
  ];
  const at = (graph, address) => {
    const state = graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
    assert(state, `Missing decoded ${address.toString(16)}`);
    return state;
  };
  const outcome = (state) => [
    state.facts_after.a_low,
    state.facts_after.a_high,
    state.instruction.context_after.c,
    state.facts_after.decimal_mode,
  ];
  const trace = async (name, narrow, rows) => {
    const prefix = narrow ? [0xa9, 0, 0x55, 0xe2, 0x20] : [];
    const graph = await run(name, [
      [0x8000, [...prefix, ...rows.flatMap(([code]) => code), 0xdb]],
    ]);
    let address = 0x808000 + prefix.length;
    for (const [code, expected] of rows) {
      if (expected) assert.deepEqual(outcome(at(graph, address)), expected);
      address += code.length;
    }
  };
  await trace("binary-8", true, [
    [[0xd8]],
    [[0x18]],
    [[0xa9, 255]],
    [
      [0x69, 1],
      [0, 0x55, true, false],
    ],
    [[0x38]],
    [
      [0xe9, 1],
      [255, 0x55, false, false],
    ],
    [[0x38]],
    [
      [0xe9, 255],
      [0, 0x55, true, false],
    ],
    [[0xa9, 0x7f]],
    [[0x18]],
    [
      [0x69, 1],
      [0x80, 0x55, false, false],
    ],
    [[0xa9, 0]],
    [[0x18]],
    [
      [0xe9, 0],
      [255, 0x55, false, false],
    ],
    [
      [0x69, 1],
      [0, 0x55, true, false],
    ],
  ]);
  await trace("binary-16", false, [
    [[0xd8]],
    [[0x18]],
    [[0xa9, 255, 255]],
    [
      [0x69, 1, 0],
      [0, 0, true, false],
    ],
    [[0x38]],
    [
      [0xe9, 1, 0],
      [255, 255, false, false],
    ],
    [[0xa9, 255, 0x7f]],
    [[0x18]],
    [
      [0x69, 1, 0],
      [0, 0x80, false, false],
    ],
    [[0xa9, 255, 255]],
    [[0x38]],
    [
      [0x69, 0, 0],
      [0, 0, true, false],
    ],
    [[0xa9, 0, 0]],
    [[0x38]],
    [
      [0xe9, 0, 0],
      [0, 0, true, false],
    ],
    [[0x18]],
    [
      [0xe9, 0, 0],
      [255, 255, false, false],
    ],
  ]);
  await trace("decimal-8", true, [
    [[0xf8]],
    [[0x18]],
    [[0xa9, 0x99]],
    [
      [0x69, 1],
      [0, 0x55, true, true],
    ],
    [[0x38]],
    [
      [0xe9, 1],
      [0x99, 0x55, false, true],
    ],
    [[0xa9, 0x49]],
    [[0x38]],
    [
      [0x69, 0x50],
      [0, 0x55, true, true],
    ],
    [[0xa9, 0x45]],
    [[0x18]],
    [
      [0x69, 0x55],
      [0, 0x55, true, true],
    ],
    [[0xa9, 0]],
    [[0x18]],
    [
      [0xe9, 0],
      [0x99, 0x55, false, true],
    ],
  ]);
  await trace("decimal-16", false, [
    [[0xf8]],
    [[0x18]],
    [[0xa9, 0x99, 0x99]],
    [
      [0x69, 1, 0],
      [0, 0, true, true],
    ],
    [[0x38]],
    [
      [0xe9, 1, 0],
      [0x99, 0x99, false, true],
    ],
    [[0xa9, 0x34, 0x12]],
    [[0x18]],
    [
      [0x69, 0x78, 0x56],
      [0x12, 0x69, false, true],
    ],
    [[0xa9, 0, 0x10]],
    [[0x38]],
    [
      [0xe9, 1, 0],
      [0x99, 9, true, true],
    ],
    [[0xa9, 255, 255]],
    [[0x18]],
    [
      [0x69, 1, 0],
      [0x66, 0x66, true, true],
    ],
    [[0xa9, 0, 0]],
    [[0x38]],
    [
      [0xe9, 15, 0],
      [0x9b, 0x99, false, true],
    ],
  ]);
  await trace("invalid-bcd", true, [
    [[0xf8]],
    [[0xa9, 15]],
    [[0x18]],
    [
      [0x69, 15],
      [0x14, 0x55, false, true],
    ],
    [[0xa9, 255]],
    [[0x38]],
    [
      [0x69, 255],
      [0x55, 0x55, true, true],
    ],
    [[0xa9, 0]],
    [[0x38]],
    [
      [0xe9, 15],
      [0x9b, 0x55, false, true],
    ],
    [[0xa9, 0xf0]],
    [[0x38]],
    [
      [0xe9, 1],
      [0xe9, 0x55, true, true],
    ],
  ]);
  const indirect = await run(
    "operand-sources",
    [
      [
        0x8000,
        [
          0xd8,
          0x18,
          0xa9,
          0x68,
          0,
          0x6f,
          0,
          0xb0,
          0,
          0x38,
          0xf2,
          0,
          0x8f,
          0,
          0x34,
          0x7e,
          ...call(0x7e3400),
          0xdb,
        ],
      ],
      [0xb000, [3, 0]],
      [0xb010, [0, 0]],
      [0xb100, [0x10, 0xb0]],
    ],
    [root({ initial_direct_page: 0xb100 })],
  );
  assert.deepEqual(
    named(indirect, "ADC")[0].data_reads.map((byte) => [
      byte.cpu_address,
      byte.value,
    ]),
    [
      [0xb000, 3],
      [0xb001, 0],
    ],
  );
  assert.deepEqual(
    named(indirect, "SBC")[0].data_reads.map((byte) => byte.value),
    [0, 0],
  );
  assert.equal(named(indirect, "SBC")[0].data_pointer.value, 0xb010);
  assert.equal(at(indirect, 0x7e3400).instruction.mnemonic, "RTL");
  const unknownMode = await run("unknown-decimal", [
    [
      0x8000,
      [0x18, 0xa9, 1, 0, 0x69, 2, 0, 0x18, 0xa9, 9, 0, 0x69, 1, 0, 0xdb],
    ],
  ]);
  assert.deepEqual(named(unknownMode, "ADC").map(outcome), [
    [3, 0, false, false],
    [3, 0, false, true],
    [10, 0, false, false],
    [16, 0, false, true],
  ]);
  const unknownCarry = await run("unknown-carry", [
    [0x8000, [0xa9, 7, 0, 0x69, 1, 0, 0x90, 1, 0xea, 0xdb]],
  ]);
  assert.deepEqual(named(unknownCarry, "ADC").map(outcome), [
    [8, 0, false, false],
    [9, 0, false, false],
    [8, 0, false, true],
    [9, 0, false, true],
  ]);
  assert.deepEqual(
    named(unknownCarry, "ADC").map((s) => s.context.c),
    [false, true, false, true],
  );
  assert.equal(
    unknownCarry.edges.filter((edge) => edge.admission === "excluded").length,
    4,
  );
  const partial = await run(
    "partial-bytes",
    [
      [
        0x8000,
        [
          0xa9, 0, 0x80, 0xe2, 0x20, 0xa5, 0x40, 0xc2, 0x20, 0xd8, 0x18, 0x69,
          0, 0, 0xdb,
        ],
      ],
      [
        0x8100,
        [
          0xa9, 0, 0x80, 0xe2, 0x20, 0xa5, 0x40, 0xc2, 0x20, 0x18, 0x69, 0, 0,
          0xdb,
        ],
      ],
    ],
    [root(), root({ address: 0x808100 })],
  );
  assert.deepEqual(
    [
      outcome(at(partial, 0x80800b)),
      ...partial.states
        .filter((s) => s.status === "decoded" && s.address === 0x80810a)
        .map(outcome),
    ],
    [
      [null, 0x80, false, false],
      [null, 0x80, false, false],
      [null, null, false, true],
    ],
  );
  const php = await run(
    "saved-status",
    [
      [
        0x8000,
        [
          0xf8, 0x38, 8, 0xd8, 0x18, 0xa9, 9, 0x69, 1, 0x28, 0xa9, 9, 0x69, 0,
          0xc2, 8, 0xa9, 9, 0x18, 0x69, 1, 0xe2, 8, 0xa9, 9, 0x18, 0x69, 1,
          0xdb,
        ],
      ],
    ],
    [root({ initial_cpu: { e: false, m: true, x: true } })],
  );
  assert.deepEqual(
    named(php, "ADC").map((state) => [
      state.facts_after.a_low,
      state.facts_after.decimal_mode,
    ]),
    [
      [10, false],
      [0x10, true],
      [10, false],
      [0x10, true],
    ],
  );
  assert.equal(
    php.stack_bytes.find((byte) => byte.role === "status").status_decimal_mode,
    true,
  );
  assert.equal(named(php, "PLP")[0].instruction.context_after.c, true);
  const raw = await run(
    "raw-status",
    [[0x8000, [0xa9, 0x29, 0x48, 0x28, 0xa9, 9, 0x69, 0, 0xdb]]],
    [root({ initial_cpu: { e: false, m: true, x: true } })],
  );
  assert.equal(named(raw, "PLP")[0].facts_after.decimal_mode, true);
  assert.equal(named(raw, "ADC")[0].facts_after.a_low, 0x10);
  assert.equal(raw.stack_bytes[0].status_decimal_mode, null);
  for (const kind of ["nmi", "irq", "brk", "cop", "emulation-nmi"]) {
    const software = kind === "brk" || kind === "cop",
      emulation = kind === "emulation-nmi";
    const main = [
      0xf8,
      0x38,
      ...(software ? [kind === "brk" ? 0 : 2, 0xaa] : [0xa9, 9]),
      0x69,
      0,
      ...call(0x7e3d00),
      0xdb,
    ];
    const handler = [0x18, 0xa9, 0x60, 0x69, 0x0b, 0x8f, 0, 0x3d, 0x7e, 0x40];
    const vector =
      kind === "cop"
        ? 0xffe4
        : kind === "brk"
          ? 0xffe6
          : kind === "irq"
            ? 0xffee
            : emulation
              ? 0xfffa
              : 0xffea;
    const graph = await run(
      `interrupt-${kind}`,
      [
        [0x8000, main],
        [0x9000, handler],
        [vector, [0, 0x90]],
      ],
      [
        root({
          initial_cpu: { e: emulation, m: true, x: true },
          initial_stack_pointer: emulation ? 0x1f0 : 0x1ff0,
          initial_interrupt_disable: software,
          interrupt_events: software
            ? []
            : [
                {
                  before_address: 0x808004,
                  kind: kind === "irq" ? "irq" : "nmi",
                },
              ],
        }),
      ],
    );
    const entry = software
      ? named(graph, kind.toUpperCase())[0]
      : graph.states.find((state) => state.status === "interrupt-entry");
    assert.equal(entry.facts.decimal_mode, true);
    assert.equal(entry.facts_after.decimal_mode, false);
    assert.equal(
      graph.stack_bytes.find((byte) => byte.role === "interrupt-status")
        .status_decimal_mode,
      true,
    );
    assert.deepEqual(outcome(at(graph, 0x9003)), [0x6b, null, false, false]);
    assert.equal(named(graph, "RTI")[0].facts_after.decimal_mode, true);
    assert.equal(named(graph, "RTI")[0].instruction.context_after.c, true);
    assert.equal(
      at(graph, emulation ? 0x8004 : 0x808004).facts_after.a_low,
      0x72,
    );
    assert.equal(at(graph, 0x7e3d00).instruction.mnemonic, "RTL");
    assert.equal(
      graph.edges.filter(
        (edge) => edge.kind === "return" && edge.admission === "followed",
      ).length,
      2,
    );
  }
  const masked = await run(
    "masked-irq",
    [[0x8000, [0xf8, 0xa9, 9, 0x69, 1, 0xdb]]],
    [
      root({
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_interrupt_disable: true,
        interrupt_events: [{ before_address: 0x808003, kind: "irq" }],
      }),
    ],
  );
  const maskedEntry = masked.states.find(
    (state) => state.status === "interrupt-entry",
  );
  assert.equal(maskedEntry.interrupt_outcome, "masked");
  assert.equal(maskedEntry.facts_after.decimal_mode, true);
  assert.equal(named(masked, "ADC")[0].facts_after.a_low, 0x10);
  assert.equal(masked.call_frames.length, 0);
  const brokenRti = await run(
    "overwritten-status",
    [
      [0x8000, [0xf8, 0x38, 0xea, 0xdb]],
      [0x9000, [0xa9, 0, 0x8f, 0xed, 0x1f, 0x7e, 0x40]],
      [0xffea, [0, 0x90]],
    ],
    [
      root({
        initial_cpu: { e: false, m: true, x: true },
        interrupt_events: [{ before_address: 0x808002, kind: "nmi" }],
      }),
    ],
  );
  assert.equal(named(brokenRti, "RTI")[0].facts_after.decimal_mode, false);
  assert.equal(
    brokenRti.states.some(
      (state) => state.address === 0x808002 && state.status === "decoded",
    ),
    true,
  );
  assert(
    brokenRti.frontiers.some((frontier) => frontier.reason === "return-target"),
  );
  const unknownPull = await run(
    "unknown-pull",
    [[0x8000, [0xf8, 8, 0xa9, 0, 0x8f, 0xf0, 0x1f, 0x7e, 0x28, 0xea, 0xdb]]],
    [root({ initial_cpu: { e: false, m: true, x: true } })],
  );
  assert.equal(named(unknownPull, "PLP")[0].facts_after.decimal_mode, false);
  const limited = await run(
    "work-limit",
    [
      [
        0x8000,
        [0xd8, 0x18, 0xa9, 0x6a, 0, 0x69, 1, 0, 0x8f, 0, 0x30, 0x7e, 0xdb],
      ],
    ],
    [root()],
    4,
  );
  assert.equal(limited.coverage.examined_states, 4);
  assert.equal(limited.states.at(-1).status, "pending");
  assert.equal(limited.states.at(-1).address, 0x808008);
  assert.equal(limited.ram_writes.length, 0);
  const defaults = await run(
    "root-assumptions",
    [[0x8000, [0x18, 0xa9, 9, 0x69, 1, 0xdb]]],
    [
      { address: "reset" },
      { address: "reset", initial_decimal_mode: null },
      { address: "reset", initial_decimal_mode: true },
      { address: "reset", initial_cpu: { e: true, m: true, x: true } },
      {
        address: 0x8000,
        initial_cpu: { e: true, m: true, x: true },
        initial_decimal_mode: false,
      },
    ],
  );
  assert.deepEqual(
    defaults.roots.map(
      (entry) => defaults.states[entry.state_index].facts.decimal_mode,
    ),
    [false, null, true, null, false],
  );
  assert.deepEqual(
    [
      ...new Set(
        named(defaults, "ADC").map((state) => state.facts_after.a_low),
      ),
    ].sort((a, b) => (a ?? -1) - (b ?? -1)),
    [10, 0x10],
  );
  for (const wide of [false, true]) {
    const program = [
      ...store(0x7e3e00, 0x0b),
      ...port(0x3e00),
      0xd8,
      0x18,
      ...(wide ? [0xc2, 0x20, 0xa9, 0x60, 0] : [0xa9, 0x60]),
      0x6d,
      0x80,
      0x21,
      ...(wide
        ? [0x8f, 0, 0x3f, 0x7e, ...call(0x7e3f00)]
        : [0x8d, 0x80, 0x21, ...call(0x7e3e01)]),
      0xdb,
    ];
    const graph = await run(
      `port-${wide ? 16 : 8}`,
      [[0x8000, program]],
      [root({ initial_cpu: { e: false, m: true, x: true } })],
    );
    const adc = named(graph, "ADC")[0];
    assert.deepEqual(
      adc.data_reads.map((byte) => [byte.cpu_address, byte.source, byte.value]),
      wide
        ? [
            [0x2180, "wram-port", 0x0b],
            [0x2181, "unavailable", null],
          ]
        : [[0x2180, "wram-port", 0x0b]],
    );
    assert.equal(adc.facts_after.a_low, 0x6b);
    assert.equal(adc.facts_after.a_high, null);
    assert.equal(adc.instruction.context_after.c, false);
    assert.equal(adc.facts_after.wram_address_low, 1);
    assert.equal(
      at(graph, wide ? 0x7e3f00 : 0x7e3e01).instruction.mnemonic,
      "RTL",
    );
  }
  const wrapped = await run(
    "bank-carry",
    [
      [
        0x8000,
        [
          ...store(0x7effff, 255),
          ...store(0x7f0000, 15),
          ...store(0x7e3000, 0x6b),
          0xc2,
          0x20,
          0xd8,
          0x18,
          0xa9,
          1,
          0x20,
          0x6d,
          255,
          255,
          0x8f,
          0x10,
          0,
          0x7e,
          0xe2,
          0x20,
          0xa9,
          0x7e,
          0x85,
          0x12,
          ...call(0x808100),
          0xdb,
        ],
      ],
      [0x8100, [0xdc, 0x10, 0]],
    ],
    [
      root({
        initial_cpu: { e: false, m: true, x: true },
        initial_data_bank: 0x7e,
      }),
    ],
  );
  assert.deepEqual(
    named(wrapped, "ADC")[0].data_reads.map((byte) => [
      byte.cpu_address,
      byte.value,
    ]),
    [
      [0x7effff, 255],
      [0x7f0000, 15],
    ],
  );
  assert.deepEqual(outcome(named(wrapped, "ADC")[0]), [0, 0x30, false, false]);
  assert.equal(at(wrapped, 0x7e3000).instruction.mnemonic, "RTL");
  const unknownWidth = await run(
    "unknown-width",
    [
      [
        0x8000,
        [
          0x7b,
          0xd8,
          0x18,
          0x6d,
          0,
          0xb0,
          0x8f,
          0,
          0x3c,
          0x7e,
          ...call(0x7e3c00),
          0xdb,
        ],
      ],
      [0xb000, [1, 0]],
    ],
    [
      root({
        initial_cpu: { e: false, m: null, x: true },
        initial_direct_page: 0x6a,
      }),
    ],
  );
  for (const state of named(unknownWidth, "ADC")) {
    assert.deepEqual(outcome(state), [0x6b, 0, false, false]);
    assert.equal(state.data_reads.length, state.context.m ? 1 : 2);
  }
  assert.equal(at(unknownWidth, 0x7e3c00).instruction.mnemonic, "RTL");
  const unknownEntry = await run(
    "unknown-entry",
    [
      [0x8000, [0xf8, 0, 0xaa, 0xdb]],
      [0xffe6, [0, 0x90]],
      [0xfffe, [0, 0x91]],
      [0x9000, [0xdb]],
      [0x9100, [0xdb]],
    ],
    [
      root({
        initial_cpu: { e: null, m: true, x: true },
        initial_stack_pointer: undefined,
      }),
    ],
  );
  const checkpoint = unknownEntry.states.find(
    (state) => state.status === "mode-condition",
  );
  assert.equal(checkpoint.cause, "brk");
  assert.equal(checkpoint.facts_after.decimal_mode, true);
  assert.deepEqual(
    named(unknownEntry, "BRK").map((state) => [
      state.context.e,
      state.facts_after.decimal_mode,
      state.software_interrupt.vector_address,
      state.software_interrupt.handler_address,
    ]),
    [
      [false, false, 0xffe6, 0x9000],
      [true, false, 0xfffe, 0x9100],
    ],
  );
  return { ok: true, workflows, original_unchanged: true };
}
