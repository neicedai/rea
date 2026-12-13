import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal RAM stacks and CPU paths; no production CPU/stack/DMA/mapping interpreters. */
export async function verifyPackageSnesRamStack(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const fill = (address, bytes) =>
    bytes.flatMap((byte, index) => store(address + index, byte));
  const txs = (sp) => [0xc2, 0x10, 0xa2, sp & 255, sp >>> 8, 0x9a];
  const tcs = (sp) => [0xc2, 0x20, 0xa9, sp & 255, sp >>> 8, 0x1b, 0xe2, 0x20];
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-ram-stack-${name}.smc`);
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
  const at = (graph, address) => {
    const state = graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
    assert(state, `Missing decoded ${address.toString(16)}`);
    return state;
  };
  const returned = (graph) =>
    graph.edges.filter((edge) => edge.kind === "return");
  const raw = (graph, target, values, stackReads = []) => {
    const edge = returned(graph)[0];
    assert.equal(edge.admission, target === null ? "unresolved" : "followed");
    assert.equal(edge.target_address, target);
    assert.equal(edge.frame_index, null);
    assert.deepEqual(edge.stack_reads, stackReads);
    const state = graph.states[edge.from_state];
    assert.deepEqual(
      state.data_reads.map((byte) => byte.value),
      values,
    );
    for (const byte of state.data_reads) {
      assert.equal(byte.source, "ram");
      if (byte.write_index !== null) {
        const write = graph.ram_writes[byte.write_index];
        assert.equal(write.ram_offset, byte.ram_offset);
        assert.equal(write.value, byte.value);
      }
    }
    return state;
  };

  const rtl = await run("txs-rtl", [
    [0x808000, [...fill(0x7e0400, [255, 0x80, 0x81]), ...txs(0x3ff), 0x6b]],
    [0x818100, [0xdb]],
  ]);
  raw(rtl, 0x818100, [255, 0x80, 0x81]);
  assert.equal(rtl.call_frames.length, 0);
  const rts = await run("txs-rts", [
    [0x808000, [...fill(0x000400, [255, 0x80]), ...txs(0x3ff), 0x60]],
    [0x808100, [0xdb]],
  ]);
  raw(rts, 0x808100, [255, 0x80]);
  const rti = await run("tcs-rti", [
    [
      0x808000,
      [...fill(0x7e0400, [0x31, 0xa0, 0x81, 0x81]), ...tcs(0x3ff), 0x40],
    ],
    [0x8181a0, [0xdb]],
  ]);
  raw(rti, 0x8181a0, [0x31, 0xa0, 0x81, 0x81]);
  assert.deepEqual(at(rti, 0x8181a0).context, {
    e: false,
    m: true,
    x: true,
    c: true,
  });

  const registerCases = [
    ["PLA", [0x68], "a_low", 0x6b],
    ["PLX", [0xfa], "x_value", 0x6b],
    ["PLY", [0x7a], "y_value", 0x6b],
    ["PLB", [0xab], "dbr_value", 0x6b],
    ["PLD", [0x2b], "d_value", 0x316b],
    ["PLP", [0x28], "decimal_mode", true],
  ];
  const registers = await run(
    "register-pulls",
    registerCases.map(([name, code], index) => [
      0x808000 + index * 0x100,
      [...fill(0x7e0400, [0x6b, 0x31]), ...tcs(0x3ff), ...code, 0xdb],
    ]),
    registerCases.map((_, index) =>
      root({ address: 0x808000 + index * 0x100 }),
    ),
  );
  for (const [name, , field, value] of registerCases) {
    const state = named(registers, name)[0];
    assert.equal(state.facts_after[field], value);
    assert.equal(state.data_reads[0].value, 0x6b);
    assert.equal(state.data_reads[0].cpu_address, 0x400);
  }
  const code = await run("pla-code", [
    [
      0x808000,
      [
        ...store(0x7e0400, 0x6b),
        ...tcs(0x3ff),
        0x68,
        0x8f,
        0,
        0x30,
        0x7e,
        ...call(0x7e3000),
        0xdb,
      ],
    ],
  ]);
  assert.equal(named(code, "PLA")[0].facts_after.a_low, 0x6b);
  assert.equal(at(code, 0x7e3000).instruction.mnemonic, "RTL");
  assert.equal(returned(code)[0].frame_index, 0);
  assert.equal(named(code, "RTL")[0].data_reads.length, 3);

  for (const kind of ["nmi", "cop"]) {
    const hardware = kind === "nmi";
    const graph = await run(
      `partial-${kind}`,
      [
        [0x008000, hardware ? [0xdb] : [2, 0xa5, 0xdb]],
        [hardware ? 0x00fffa : 0x00fff4, [0, 0x90]],
        [0x009000, [0x18, 0xfb, 0x28, 0xdb]],
      ],
      [
        root({
          address: 0x8000,
          initial_cpu: { e: true, m: true, x: true },
          initial_stack_pointer: 0x1f0,
          initial_interrupt_disable: false,
          initial_decimal_mode: true,
          initial_condition_flags: {
            negative: true,
            zero: null,
            overflow: false,
          },
          interrupt_events: hardware
            ? [{ before_address: 0x8000, kind: "nmi" }]
            : [],
        }),
      ],
    );
    const saved = graph.stack_bytes.find(
      (byte) => byte.role === "interrupt-status",
    );
    assert.equal(saved.value, null);
    assert.equal(saved.status_emulation_break, !hardware);
    const pull = named(graph, "PLP")[0];
    assert.deepEqual(pull.instruction.context_after, {
      e: false,
      m: true,
      x: !hardware,
      c: null,
    });
    assert.equal(pull.facts_after.decimal_mode, true);
    assert.equal(pull.facts_after.interrupt_disable, false);
    assert.deepEqual(pull.facts_after.condition_flags, {
      negative: true,
      zero: null,
      overflow: false,
    });
    assert.equal(pull.facts_after.frame_index, null);
    assert.deepEqual(graph.ram_writes[pull.data_reads[0].write_index].source, {
      kind: "stack",
      stack_index: saved.index,
    });
  }

  const aliases = await run("same-value-return", [
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [...store(0x7e1fef, 2), 0x60]],
  ]);
  raw(aliases, 0x808003, [2, 0x80]);
  assert(
    aliases.edges.some(
      (edge) =>
        edge.kind === "call-continuation" &&
        edge.frame_index === 0 &&
        edge.admission === "unresolved",
    ),
  );
  const redirected = await run("edited-return", [
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [...store(0x7e1fef, 0x1f), 0x60]],
    [0x808020, [0xdb]],
  ]);
  raw(redirected, 0x808020, [0x1f, 0x80]);
  assert(
    redirected.edges.some(
      (edge) =>
        edge.kind === "call-continuation" && edge.admission === "unresolved",
    ),
  );
  const interrupt = await run(
    "edited-nmi",
    [
      [0x808000, [0xea, 0xdb]],
      [0x808010, [...call(0x7e3000), 0xdb]],
      [0x00ffea, [0, 0x90]],
      [0x009000, [...store(0x7e3000, 0x6b), ...store(0x7e1fee, 0x10), 0x40]],
    ],
    [root({ interrupt_events: [{ before_address: 0x808000, kind: "nmi" }] })],
  );
  const interruptState = raw(
    interrupt,
    0x808010,
    [null, 0x10, 0x80, 0x80],
    [3],
  );
  assert.equal(interruptState.instruction.context_after.m, true);
  assert(at(interrupt, 0x7e3000));
  assert(
    interrupt.edges.some(
      (edge) =>
        edge.kind === "interrupt-continuation" && edge.frame_index === 0,
    ),
  );

  const port = [...store(0x2181, 0), ...store(0x2182, 4), ...store(0x2183, 0)];
  const channel = (control, count) => [
    ...store(0x4300, control),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0xa0),
    ...store(0x4304, 0),
    ...store(0x4305, count),
    ...store(0x4306, 0),
  ];
  const dma = await run("dma-stack", [
    [
      0x808000,
      [...port, ...channel(0, 3), ...store(0x420b, 1), ...txs(0x3ff), 0x6b],
    ],
    [0x00a000, [255, 0x80, 0x80]],
    [0x808100, [0xdb]],
  ]);
  const dmaReturn = raw(dma, 0x808100, [255, 0x80, 0x80]);
  assert(
    dmaReturn.data_reads.every(
      (byte) =>
        dma.states[dma.ram_writes[byte.write_index].state_index].status ===
        "dma-transfer",
    ),
  );
  const hdmaProgram = [
    ...port,
    ...channel(0, 0),
    ...store(0x420c, 1),
    ...txs(0x3ff),
  ];
  const checkpoint = 0x808000 + hdmaProgram.length;
  const hdma = await run(
    "hdma-stack",
    [
      [0x808000, [...hdmaProgram, 0x40]],
      [0x00a000, [0x84, 0x31, 0xa0, 0x81, 0x80, 0]],
      [0x8081a0, [0xdb]],
    ],
    [
      root({
        hdma_events: [
          "frame-start",
          "scanline",
          "scanline",
          "scanline",
          "scanline",
        ].map((kind) => ({ before_address: checkpoint, kind })),
      }),
    ],
  );
  const hdmaReturn = raw(hdma, 0x8081a0, [0x31, 0xa0, 0x81, 0x80]);
  assert(
    hdmaReturn.data_reads.every(
      (byte) =>
        hdma.states[hdma.ram_writes[byte.write_index].state_index].status ===
        "hdma-step",
    ),
  );
  const block = await run("block-stack", [
    [
      0x808000,
      [
        0xc2, 0x30, 0xa2, 0, 0xa0, 0xa0, 0, 4, 0xa9, 2, 0, 0x54, 0x7e, 0, 0xa2,
        0xff, 3, 0x9a, 0x6b,
      ],
    ],
    [0x00a000, [255, 0x80, 0x80]],
    [0x808100, [0xdb]],
  ]);
  raw(block, 0x808100, [255, 0x80, 0x80]);
  assert.equal(named(block, "RTL")[0].facts.dbr_value, 0x7e);

  const unknown = await run("unwritten-stack", [
    [0x808000, [...store(0x7e0400, 0x31), ...tcs(0x3ff), 0x40]],
  ]);
  const unknownReturn = raw(unknown, null, [0x31, null, null, null]);
  assert.equal(unknownReturn.facts_after.sp_value, 0x403);
  assert.equal(unknownReturn.instruction.context_after.c, true);
  assert(
    unknownReturn.data_reads
      .slice(1)
      .every((byte) => byte.write_index === null),
  );
  const overwritten = await run("unknown-overwrite", [
    [
      0x808000,
      [
        ...fill(0x7e0400, [255, 0x80]),
        0xad,
        0,
        5,
        0x8f,
        0,
        4,
        0x7e,
        ...txs(0x3ff),
        0x60,
      ],
    ],
  ]);
  const overwrittenReturn = raw(overwritten, null, [null, 0x80]);
  assert.notEqual(overwrittenReturn.data_reads[0].write_index, null);

  const sibling = await run("sibling-stacks", [
    [0x808000, [0xd0, 0x3e]],
    [0x808002, [...fill(0x7e0400, [255, 0x81, 0x80]), 0x5c, 0x80, 0x80, 0x80]],
    [0x808040, [...fill(0x7e0400, [0x0f, 0x82, 0x80]), 0x5c, 0x80, 0x80, 0x80]],
    [0x808080, [...txs(0x3ff), 0x6b]],
    [0x808200, [0xdb]],
    [0x808210, [0xdb]],
  ]);
  assert.deepEqual(
    returned(sibling)
      .map((edge) => edge.target_address)
      .sort(),
    [0x808200, 0x808210],
  );
  assert.equal(named(sibling, "RTL").length, 2);
  assert.notEqual(
    named(sibling, "RTL")[0].facts.ram_version,
    named(sibling, "RTL")[1].facts.ram_version,
  );

  const emulation = await run(
    "emulation-wrap",
    [
      [
        0x808000,
        [
          ...store(0x7e0100, 255),
          ...store(0x7e0101, 0x80),
          0xa2,
          255,
          0x9a,
          0x60,
        ],
      ],
      [0x808100, [0xdb]],
    ],
    [
      root({
        initial_cpu: { e: true, m: true, x: true },
        initial_stack_pointer: 0x1f0,
      }),
    ],
  );
  raw(emulation, 0x808100, [255, 0x80]);
  assert.deepEqual(
    named(emulation, "RTS")[0].data_reads.map((byte) => byte.cpu_address),
    [0x100, 0x101],
  );
  const wrapping = await run("native-sp-wrap", [
    [0x808000, [...fill(0x7e0000, [255, 0x80]), ...txs(65535), 0x60]],
    [0x808100, [0xdb]],
  ]);
  raw(wrapping, 0x808100, [255, 0x80]);
  assert.equal(named(wrapping, "RTS")[0].facts_after.sp_value, 1);
  const width = await run("partial-word-pull", [
    [
      0x808000,
      [...store(0x7e0401, 0x80), ...tcs(0x3ff), 0xc2, 0x20, 0x68, 0xdb],
    ],
  ]);
  assert.equal(named(width, "PLA")[0].facts_after.a_low, null);
  assert.equal(named(width, "PLA")[0].facts_after.a_high, 0x80);
  assert.deepEqual(named(width, "PLA")[0].facts_after.condition_flags, {
    negative: true,
    zero: false,
    overflow: null,
  });

  const pendingProgram = [...fill(0x7e0400, [255, 0x80]), ...txs(0x3ff), 0x60];
  const pending = await run(
    "pending-target",
    [
      [0x808000, pendingProgram],
      [0x808100, [0xdb]],
    ],
    [root()],
    8,
  );
  raw(pending, 0x808100, [255, 0x80]);
  assert.equal(pending.states.at(-1).status, "pending");
  assert.equal(pending.states.at(-1).address, 0x808100);
  const romStack = await run("rom-stack", [
    [0x808000, [...txs(0x8fff), 0x60]],
    [0x009000, [255, 0x80]],
    [0x808100, [0xdb]],
  ]);
  assert.equal(returned(romStack)[0].target_address, 0x808100);
  assert.equal(returned(romStack)[0].frame_index, null);
  assert(
    named(romStack, "RTS")[0].data_reads.every((byte) => byte.source === "rom"),
  );
  const deviceStack = await run(
    "device-stacks",
    [
      [
        0x808000,
        [
          ...store(0x7e0500, 0x6b),
          ...store(0x2181, 0),
          ...store(0x2182, 5),
          ...store(0x2183, 0),
          ...tcs(0x217f),
          0x68,
          0xdb,
        ],
      ],
      [
        0x808100,
        [
          ...store(0x4302, 255),
          ...store(0x4303, 0x81),
          ...store(0x4304, 0x80),
          ...tcs(0x4301),
          0x6b,
        ],
      ],
      [0x808200, [0xdb]],
    ],
    [root(), root({ address: 0x808100 })],
  );
  const portPull = named(deviceStack, "PLA")[0];
  assert.equal(portPull.facts_after.a_low, 0x6b);
  assert.equal(portPull.data_reads[0].source, "wram-port");
  assert.equal(portPull.facts_after.wram_address_low, 1);
  assert.equal(portPull.facts_after.wram_address_mid, 5);
  assert.equal(returned(deviceStack)[0].target_address, 0x808200);
  assert(
    named(deviceStack, "RTL")[0].data_reads.every(
      (byte) => byte.source === "dma-register",
    ),
  );
  return { ok: true, workflows, original_unchanged: true };
}
