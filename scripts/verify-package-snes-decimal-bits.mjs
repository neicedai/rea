import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal WDC decimal outcomes; no production arithmetic/status interpreter imports. */
export async function verifyPackageSnesDecimalBits(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: false, c: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: true,
    initial_decimal_mode: true,
    initial_condition_flags: { negative: null, zero: null, overflow: null },
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  });
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const unknown = [0xaf, 0, 9, 0x7e];
  const selectedRoot = (width, carry) =>
    root({ initial_cpu: { e: false, m: width === 8, x: false, c: carry } });
  const result = (
    state,
    width,
    mask,
    value,
    [carry, negative, zero, overflow],
  ) => {
    for (let byte = 0; byte < width / 8; byte++) {
      const field = byte === 0 ? "a_low" : "a_high",
        numeric = state.facts_after[field],
        facts = state.facts_after.register_byte_facts?.[field];
      const partMask = (mask >>> (byte * 8)) & 255,
        partValue = (value >>> (byte * 8)) & 255;
      if (partMask === 255) {
        assert.equal(numeric, partValue);
        assert.ok(facts == null);
      } else {
        assert.equal(numeric, null);
        if (partMask === 0) assert.ok(facts == null);
        else {
          assert.equal(facts.known_mask, partMask);
          assert.equal(facts.value, partValue);
          assert.equal(facts.origin_state, state.index);
          assert.equal(facts.origin_byte, byte);
        }
      }
    }
    assert.equal(state.instruction.context_after.c, carry);
    assert.deepEqual(state.facts_after.condition_flags, {
      negative,
      zero,
      overflow,
    });
  };
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-decimal-bits-${name}.smc`);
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
  const matched = (graph, mnemonic) => {
    const state = named(graph, mnemonic)[0];
    assert.ok(state);
    const edge = graph.edges.find(
      (edge) => edge.from_state === state.index && edge.kind === "return",
    );
    assert.equal(edge.admission, "followed");
    assert.notEqual(edge.frame_index, null);
  };
  for (const [
    name,
    width,
    carry,
    prefix,
    opcode,
    operand,
    mask,
    value,
    flags,
  ] of [
    [
      "adc-low",
      8,
      false,
      [...unknown, 0x29, 0xf0],
      0x69,
      1,
      0x0f,
      1,
      [null, null, false, false],
    ],
    [
      "sbc-low",
      8,
      true,
      [...unknown, 0x09, 0x0f],
      0xe9,
      1,
      0x0f,
      0x0e,
      [true, null, false, false],
    ],
    ["adc-unknown-carry", 8, null, [0xa9, 1], 0x69, 0, null, null, null],
    ["sbc-unknown-carry", 8, null, [0xa9, 0], 0xe9, 0, null, null, null],
    [
      "adc-pre-overflow",
      8,
      false,
      [...unknown, 0x29, 0x0f, 0x09, 0x40],
      0x69,
      0x51,
      0x60,
      0,
      [null, null, null, true],
    ],
    [
      "adc-nonzero",
      8,
      false,
      [...unknown, 0x29, 1, 0x09, 0x78],
      0x69,
      1,
      6,
      0,
      [false, null, false, null],
    ],
    [
      "sbc-borrow",
      8,
      true,
      [...unknown, 0x29, 0x0f, 0x09, 0x80],
      0xe9,
      1,
      0,
      0,
      [true, null, false, null],
    ],
    [
      "sbc-invalid",
      8,
      true,
      [...unknown, 0x29, 0x0f],
      0xe9,
      0x1f,
      0xe0,
      0x80,
      [false, true, false, false],
    ],
    [
      "adc-word",
      16,
      false,
      [...unknown, 0x29, 255, 0, 0x09, 0, 0x79],
      0x69,
      1,
      0x0600,
      0,
      [false, null, false, null],
    ],
    [
      "sbc-word-borrow",
      16,
      true,
      [...unknown, 0x29, 0x0f, 0, 0x09, 0, 0x10],
      0xe9,
      1,
      0xe660,
      0,
      [true, false, false, false],
    ],
    [
      "adc-word-pre-overflow",
      16,
      false,
      [...unknown, 0x29, 0x0f, 0, 0x09, 0x90, 0x49],
      0x69,
      0x5001,
      0x6660,
      0,
      [null, null, null, true],
    ],
    [
      "adc-word-carry",
      16,
      false,
      [...unknown, 0x29, 0x0f, 0, 0x09, 0x90, 0x99],
      0x69,
      1,
      0x6660,
      0,
      [null, null, null, false],
    ],
    [
      "adc-word-low",
      16,
      false,
      [...unknown, 0x29, 0xf0, 0],
      0x69,
      1,
      0xfe0f,
      1,
      [false, false, false, false],
    ],
    [
      "sbc-word-low",
      16,
      true,
      [...unknown, 0x09, 0x0f, 0],
      0xe9,
      1,
      0x000f,
      0x000e,
      [true, null, false, false],
    ],
    ["sbc-pre-overflow", 8, null, [0xa9, 0x80], 0xe9, 1, null, null, null],
  ]) {
    const graph = await run(
      name,
      [
        [
          0x808000,
          [
            ...prefix,
            opcode,
            operand & 255,
            ...(width === 16 ? [operand >>> 8] : []),
            0xf0,
            2,
            0xdb,
            0xea,
            0xdb,
          ],
        ],
      ],
      [selectedRoot(width, carry)],
    );
    const operations = named(graph, opcode === 0x69 ? "ADC" : "SBC");
    if (carry === null) {
      assert.deepEqual(
        operations.map((s) => s.context.c),
        [false, true],
      );
      for (const s of operations) {
        if (opcode === 0x69)
          result(s, width, 255, s.context.c ? 2 : 1, [
            false,
            false,
            false,
            false,
          ]);
        else if (name === "sbc-pre-overflow")
          result(s, width, 255, s.context.c ? 0x79 : 0x78, [
            true,
            false,
            false,
            true,
          ]);
        else
          result(s, width, 255, s.context.c ? 0 : 0x99, [
            s.context.c,
            !s.context.c,
            s.context.c,
            false,
          ]);
      }
    } else for (const s of operations) result(s, width, mask, value, flags);
    const arithmetic = operations[0];
    if (flags?.[2] === false)
      assert.ok(
        graph.edges.some(
          (edge) =>
            edge.kind === "branch-taken" && edge.admission === "excluded",
        ),
      );
    if (name === "adc-nonzero" || name === "sbc-borrow")
      assert.equal(arithmetic.facts_after.condition_flags.zero, false);
  }
  const generated = await run("invalid-adc-ram-rtl", [
    [
      0x808000,
      [
        ...unknown,
        0x09,
        0xf0,
        0x69,
        0x0f,
        0x29,
        0xf0,
        0x09,
        0x0b,
        0x8f,
        0,
        6,
        0x7e,
        0x22,
        0,
        6,
        0x7e,
        0xdb,
      ],
    ],
  ]);
  result(named(generated, "ADC")[0], 8, 0xf0, 0x60, [
    true,
    false,
    false,
    false,
  ]);
  matched(generated, "RTL");
  assert.equal(
    generated.ram_writes.find((write) => write.ram_offset === 0x600).value,
    0x6b,
  );
  for (const [name, literal, opcode, mask, value, flags] of [
    ["adc-memory", 1, 0x6d, 0x0f, 1, [null, null, false, false]],
    ["sbc-memory", 0x99, 0xed, 0x0f, 9, [null, null, false, null]],
  ]) {
    const graph = await run(
      name,
      [
        [
          0x808000,
          [
            ...unknown,
            0x29,
            0xf0,
            0x8d,
            0,
            4,
            0xa9,
            literal,
            opcode,
            0,
            4,
            0xdb,
          ],
        ],
      ],
      [selectedRoot(8, opcode === 0xed)],
    );
    const arithmetic = named(graph, opcode === 0x6d ? "ADC" : "SBC")[0];
    result(arithmetic, 8, mask, value, flags);
    assert.equal(arithmetic.data_reads[0].source, "ram");
  }
  const bytePort = await run("byte-port", [
    [
      0x808000,
      [
        ...unknown,
        0x29,
        0xf0,
        0x8d,
        0,
        4,
        ...port(0x400),
        0xa9,
        1,
        0x6d,
        0x80,
        0x21,
        0xdb,
      ],
    ],
  ]);
  const byteAdc = named(bytePort, "ADC")[0];
  result(byteAdc, 8, 0x0f, 1, [null, null, false, false]);
  assert.equal(byteAdc.data_reads.length, 1);
  assert.equal(byteAdc.data_reads[0].source, "wram-port");
  assert.equal(byteAdc.facts_after.wram_address_low, 1);
  const wordPort = await run(
    "word-port",
    [
      [
        0x808000,
        [
          ...unknown,
          0x29,
          0xf0,
          0,
          0x8d,
          0,
          4,
          0xe2,
          0x20,
          ...port(0x400),
          0xc2,
          0x20,
          0xa9,
          1,
          0,
          0x6d,
          0x80,
          0x21,
          0xdb,
        ],
      ],
    ],
    [selectedRoot(16, false)],
  );
  const wordAdc = named(wordPort, "ADC")[0];
  result(wordAdc, 16, 0x000f, 1, [null, null, false, null]);
  assert.deepEqual(
    wordAdc.data_reads.map((byte) => [byte.cpu_address, byte.source]),
    [
      [0x2180, "wram-port"],
      [0x2181, "unavailable"],
    ],
  );
  assert.equal(wordAdc.facts_after.wram_address_low, 1);
  const copied = await run("copied-status", [
    [
      0x808000,
      [
        ...unknown,
        0x09,
        0xf0,
        0x69,
        0x0f,
        0x8d,
        0,
        4,
        0xc2,
        0x30,
        0xa2,
        0,
        4,
        0xa0,
        0,
        5,
        0xa9,
        0,
        0,
        0x54,
        0x7e,
        0x7e,
        0xe2,
        0x20,
        0xaf,
        0,
        5,
        0x7e,
        0x48,
        0x28,
        0xdb,
      ],
    ],
  ]);
  assert.deepEqual(named(copied, "PLP")[0].instruction.context_after, {
    e: false,
    m: true,
    x: false,
    c: null,
  });
  assert.equal(named(copied, "PLP")[0].facts_after.decimal_mode, null);
  assert.equal(
    named(copied, "PLP")[0].facts_after.condition_flags.overflow,
    true,
  );
  for (const [name, prefix, partial] of [
    ["unknown-d-concrete", [0xa9, 9], false],
    ["unknown-d-partial", [...unknown, 0x29, 0xf0], true],
  ]) {
    const graph = await run(
      name,
      [[0x808000, [...prefix, 0x69, 1, 0xdb]]],
      [root({ initial_decimal_mode: null })],
    );
    const ops = named(graph, "ADC");
    assert.deepEqual(
      ops.map((s) => s.facts.decimal_mode),
      [false, true],
    );
    for (const s of ops) {
      const d = s.facts.decimal_mode;
      result(
        s,
        8,
        partial ? 15 : 255,
        partial ? 1 : d ? 0x10 : 0x0a,
        partial
          ? [d ? null : false, null, false, false]
          : [false, false, false, false],
      );
    }
  }
  for (const qualified of [true, false]) {
    const graph = await run(
      `unknown-m-${qualified}`,
      [
        [0x808000, [0xad, 0, 0x90, 0x6d, 2, 0x90, 0xdb]],
        [0x9000, [9, 0, 1, 0]],
      ],
      [
        root({
          initial_cpu: {
            e: false,
            m: null,
            x: false,
            c: qualified ? false : null,
          },
          initial_decimal_mode: qualified ? true : null,
        }),
      ],
    );
    const operations = named(graph, "ADC");
    assert.equal(operations.length, qualified ? 2 : 8);
    for (const arithmetic of operations) {
      const narrow = arithmetic.context.m;
      result(
        arithmetic,
        narrow ? 8 : 16,
        narrow ? 255 : 65535,
        (arithmetic.facts.decimal_mode ? 0x10 : 0x0a) +
          Number(arithmetic.context.c),
        [false, false, false, false],
      );
      assert.equal(arithmetic.instruction.context_after.m, narrow);
      assert.equal(arithmetic.data_reads.length, narrow ? 1 : 2);
    }
  }
  const restoredSet = await run(
    "status-sets-d",
    [
      [
        0x808000,
        [
          ...unknown,
          0x09,
          0x0f,
          0xe9,
          1,
          0x48,
          0x28,
          0xe2,
          0x20,
          0xa9,
          9,
          0x69,
          1,
          0xdb,
        ],
      ],
    ],
    [selectedRoot(8, true)],
  );
  assert.equal(named(restoredSet, "PLP")[0].facts_after.decimal_mode, true);
  result(named(restoredSet, "ADC")[0], 8, 255, 0x10, [
    false,
    false,
    false,
    false,
  ]);
  const restoredClear = await run("status-clears-d", [
    [
      0x808000,
      [
        ...unknown,
        0x29,
        0xf0,
        0x69,
        1,
        0x48,
        0x28,
        0xe2,
        0x20,
        0x18,
        0xa9,
        9,
        0x69,
        1,
        0xdb,
      ],
    ],
  ]);
  assert.equal(named(restoredClear, "PLP")[0].facts_after.decimal_mode, false);
  result(named(restoredClear, "ADC")[1], 8, 255, 0x0a, [
    false,
    false,
    false,
    false,
  ]);
  const interrupted = await run(
    "nmi-binary-then-decimal",
    [
      [0x808000, [...unknown, 0x29, 0xf0, 0x69, 1, 0xdb]],
      [0xffea, [0, 0x81]],
      [0x008100, [0x69, 1, 0x40]],
    ],
    [root({ interrupt_events: [{ before_address: 0x808006, kind: "nmi" }] })],
  );
  const handler = named(interrupted, "ADC").find(
      (state) => state.address === 0x8100,
    ),
    caller = named(interrupted, "ADC").find(
      (state) => state.address === 0x808006,
    );
  assert.equal(handler.facts.decimal_mode, false);
  assert.equal(caller.facts.decimal_mode, true);
  result(handler, 8, 0x0f, 1, [false, null, false, false]);
  result(caller, 8, 0x0f, 2, [null, null, false, false]);
  matched(interrupted, "RTI");
  const nmiCode = await run(
    "nmi-ram-code",
    [
      [0x808000, [0x22, 0, 6, 0x7e, 0xdb]],
      [0xffea, [0, 0x81]],
      [
        0x008100,
        [
          0xf8,
          0x18,
          ...unknown,
          0x09,
          0xf0,
          0x69,
          0x0f,
          0x29,
          0xf0,
          0x09,
          0x0b,
          0x8f,
          0,
          6,
          0x7e,
          0x40,
        ],
      ],
    ],
    [
      root({
        initial_decimal_mode: false,
        interrupt_events: [{ before_address: 0x808000, kind: "nmi" }],
      }),
    ],
  );
  assert.equal(named(nmiCode, "ADC")[0].facts.decimal_mode, true);
  assert.equal(named(nmiCode, "RTI")[0].facts_after.decimal_mode, false);
  matched(nmiCode, "RTI");
  matched(nmiCode, "RTL");
  const tail = await run("indirect-bank", [
    [0x808000, [0x22, 0, 0x81, 0x80, 0xdb]],
    [
      0x808100,
      [
        ...store(0x7e0600, 0x6b),
        ...store(0x400, 0),
        ...store(0x401, 6),
        ...unknown,
        0x09,
        0xf0,
        0x69,
        0x0f,
        0x29,
        0xf0,
        0x09,
        0x1e,
        0x8f,
        2,
        4,
        0,
        0xdc,
        0,
        4,
      ],
    ],
  ]);
  assert.equal(tail.indirect_pointers[0].target_address, 0x7e0600);
  assert.equal(tail.indirect_pointers[0].source_bytes[2].value, 0x7e);
  matched(tail, "RTL");
  const hidden = await run(
    "hidden-high",
    [
      [
        0x808000,
        [
          0xa9,
          0,
          0x6b,
          0xe2,
          0x20,
          ...unknown,
          0x29,
          0xf0,
          0x69,
          1,
          0xeb,
          0x8f,
          0,
          6,
          0x7e,
          0x22,
          0,
          6,
          0x7e,
          0xdb,
        ],
      ],
    ],
    [selectedRoot(16, false)],
  );
  assert.equal(named(hidden, "ADC")[0].facts_after.a_high, 0x6b);
  matched(hidden, "RTL");
  const rom = await run(
    "rom-operand",
    [
      [0x808000, [...unknown, 0x29, 0x0f, 0xed, 0, 0x90, 0xdb]],
      [0x9000, [0x1f]],
    ],
    [selectedRoot(8, true)],
  );
  result(named(rom, "SBC")[0], 8, 0xe0, 0x80, [false, true, false, false]);
  assert.equal(named(rom, "SBC")[0].data_reads[0].source, "rom");
  for (const budget of [4, 5]) {
    const graph = await run(
      `budget-${budget}`,
      [[0x808000, [...unknown, 0x29, 0xf0, 0xf8, 0x18, 0x69, 1, 0xdb]]],
      [root()],
      budget,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(named(graph, "ADC").length, budget === 5 ? 1 : 0);
    assert.ok(
      graph.states.some(
        (state) =>
          state.status === "pending" &&
          state.address === (budget === 4 ? 0x808008 : 0x80800a),
      ),
    );
    if (budget === 5)
      result(named(graph, "ADC")[0], 8, 0x0f, 1, [null, null, false, false]);
  }
  const loop = await run(
    "fixed-point",
    [[0x808000, [...unknown, 0x29, 0xf0, 0xf8, 0x18, 0x69, 0, 0x80, 0xfb]]],
    [root({ initial_cpu: { e: false, m: true, x: false, c: null } })],
  );
  assert.equal(loop.termination, "queue-exhausted");
  assert.equal(loop.coverage.examined_states, 8);
  assert.deepEqual(
    named(loop, "ADC").map((state) => state.facts.condition_flags.overflow),
    [null, false],
  );
  assert.equal(named(loop, "ADC").length, 2);
  const binary = await run("binary-control", [
    [0x808000, [...unknown, 0x09, 0xf0, 0xd8, 0x18, 0x69, 0x0f, 0xdb]],
  ]);
  result(named(binary, "ADC")[0], 8, 0, 0, [null, null, null, false]);
  assert.equal(named(binary, "ADC")[0].facts_after.decimal_mode, false);
  return { ok: true, workflows, original_unchanged: true };
}
