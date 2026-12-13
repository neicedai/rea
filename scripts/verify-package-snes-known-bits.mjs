import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal bit patterns and CPU programs, independent of production ALU/status interpreters. */
export async function verifyPackageSnesKnownBits(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: true,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: true, zero: null, overflow: false },
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  });
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const p = (state, mask, value) => {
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
    const path = join(workspace, `literal-known-bits-${name}.smc`);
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
  const raw = async (name, code, mask, value, roots) => {
    const graph = await run(name, [[0x808000, code]], roots);
    const pulls = named(graph, "PLP");
    if (name === "rol-unknown-carry") {
      assert.deepEqual(
        named(graph, "ROL").map((s) => s.context.c),
        [false, true],
      );
      assert.equal(pulls.length, 2);
      for (const [i, state] of pulls.entries()) p(state, mask | 1, value | i);
    } else for (const state of pulls) p(state, mask, value);
    return graph;
  };
  const unknown = [0xaf, 0, 9, 0x7e],
    push = [0x48, 0x28, 0xdb];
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
  const word = [root({ initial_cpu: { e: false, m: false, x: false } })];
  const binary = [
    root({ initial_cpu: { e: false, m: true, x: false, c: false } }),
  ];
  const cleared = await raw(
    "saved-m-clear",
    [
      0x08, 0x68, 0x29, 0xdf, 0x48, 0x28, 0xa9, 0x6b, 0, 0x8f, 0, 4, 0x7e, 0x22,
      0, 4, 0x7e, 0xdb,
    ],
    0xfc,
    0x84,
  );
  assert.deepEqual(
    named(cleared, "LDA")[0].instruction.source_bytes.map((byte) => byte.value),
    [0xa9, 0x6b, 0],
  );
  matched(cleared, "RTL");
  const set = await raw(
    "saved-m-set",
    [
      0x08, 0xe2, 0x20, 0x68, 0x09, 0x20, 0x48, 0x28, 0xa9, 0x6b, 0x8f, 0, 4,
      0x7e, 0x22, 0, 4, 0x7e, 0xdb,
    ],
    0xfc,
    0xa4,
    word,
  );
  assert.equal(named(set, "LDA")[0].instruction.source_bytes.length, 2);
  matched(set, "RTL");
  await raw("saved-m-toggle", [0x08, 0x68, 0x49, 0x20, ...push], 0xfc, 0x84);
  await raw("saved-c-clear", [0x08, 0x68, 0x29, 0xfe, ...push], 0xfd, 0xa4);
  await raw("saved-c-set", [0x08, 0x68, 0x09, 1, ...push], 0xfd, 0xa5);
  const complete = await raw(
    "complete-status",
    [0x08, 0x68, 0x29, 0xfc, ...push],
    255,
    0xa4,
  );
  assert.equal(complete.stack_bytes.at(-1).value, 0xa4);
  assert.equal(complete.stack_bytes.at(-1).byte_facts, null);
  const generated = await run(
    "generated-rtl",
    [
      [
        0x808000,
        [
          0x08, 0x68, 0x29, 0xfc, 0x49, 7, 0x8f, 0, 4, 0x7e, 0x22, 0, 4, 0x7e,
          0xdb,
        ],
      ],
    ],
    [
      root({
        initial_decimal_mode: true,
        initial_condition_flags: {
          negative: false,
          zero: null,
          overflow: true,
        },
      }),
    ],
  );
  assert.equal(
    generated.ram_writes.find((write) => write.ram_offset === 0x400).value,
    0x6b,
  );
  matched(generated, "RTL");
  for (const [name, operation, branch] of [
    ["positive-sign", [0x29, 0x7f], 0x30],
    ["negative-sign", [0x09, 0x80], 0x10],
  ]) {
    const graph = await run(name, [
      [0x808000, [...unknown, ...operation, branch, 2, 0xdb, 0xea, 0xdb]],
    ]);
    assert.ok(
      graph.edges.some(
        (edge) => edge.kind === "branch-taken" && edge.admission === "excluded",
      ),
    );
    assert.ok(!graph.states.some((state) => state.address === 0x80800a));
  }
  await raw(
    "logical-chain",
    [...unknown, 0x29, 0x0f, 0x09, 0x80, 0x49, 0x40, ...push],
    0xf0,
    0xc0,
  );
  for (const [name, producer, literal, opcode, mask, value] of [
    ["and-memory", [0x29, 0x7f], 255, 0x2d, 0x80, 0],
    ["ora-memory", [0x09, 0x80], 0, 0x0d, 0x80, 0x80],
    ["eor-memory", [0x29, 0x0f], 0xf0, 0x4d, 0xf0, 0xf0],
  ])
    await raw(
      name,
      [
        ...unknown,
        ...producer,
        0x8d,
        0,
        4,
        0xa9,
        literal,
        opcode,
        0,
        4,
        ...push,
      ],
      mask,
      value,
    );
  const rmw = await raw(
    "asl-memory",
    [...unknown, 0x29, 0x0f, 0x8d, 0, 4, 0x0e, 0, 4, 0xad, 0, 4, ...push],
    0xe1,
    0,
  );
  const modified = rmw.ram_writes.find(
    (write) => write.source.kind === "read-modify-write",
  );
  assert.deepEqual(modified.source.read_indices, [0]);
  assert.equal(modified.byte_facts.origin_state, named(rmw, "ASL")[0].index);
  await raw(
    "ror-memory",
    [...unknown, 0x29, 0x7f, 0x8d, 0, 4, 0x38, 0x6e, 0, 4, 0xad, 0, 4, ...push],
    0xc0,
    0x80,
  );
  await raw(
    "rol-unknown-carry",
    [...unknown, 0x29, 0xf0, 0x2a, ...push],
    0x1e,
    0,
  );
  await raw("lsr-unknown", [...unknown, 0x4a, ...push], 0x80, 0);
  await raw("asl-unknown", [...unknown, 0x0a, ...push], 1, 0);
  const shifted = await raw(
    "asl-word",
    [...unknown, 0x29, 0xff, 0, 0x0a, 0xeb, 0xe2, 0x20, ...push],
    0xfe,
    0,
    word,
  );
  assert.equal(named(shifted, "ASL")[0].instruction.context_after.c, false);
  await raw(
    "lsr-word",
    [...unknown, 0x29, 0xff, 0, 0x09, 0, 1, 0x4a, 0xe2, 0x20, ...push],
    0x80,
    0x80,
    word,
  );
  const rotated = await raw(
    "rol-word",
    [...unknown, 0x29, 0, 0xff, 0x2a, 0xeb, 0xe2, 0x20, ...push],
    1,
    0,
    [root({ initial_cpu: { e: false, m: false, x: false, c: true } })],
  );
  assert.equal(named(rotated, "ROL")[0].facts_after.a_low, 1);
  const added = await raw(
    "adc-binary",
    [...unknown, 0x29, 0xf0, 0x69, 1, ...push],
    0x0f,
    1,
    binary,
  );
  assert.equal(named(added, "ADC")[0].instruction.context_after.c, false);
  const subtracted = await raw(
    "sbc-binary",
    [...unknown, 0x09, 0x0f, 0xe9, 1, ...push],
    0x0f,
    0x0e,
    [root({ initial_cpu: { e: false, m: true, x: false, c: true } })],
  );
  assert.equal(named(subtracted, "SBC")[0].instruction.context_after.c, true);
  await raw(
    "inc-memory",
    [...unknown, 0x29, 0xf0, 0x8d, 0, 4, 0xee, 0, 4, 0xad, 0, 4, ...push],
    0x0f,
    1,
  );
  await raw(
    "dec-memory",
    [...unknown, 0x09, 0x0f, 0x8d, 0, 4, 0xce, 0, 4, 0xad, 0, 4, ...push],
    0x0f,
    0x0e,
  );
  const compared = await run("cmp-branch", [
    [0x808000, [...unknown, 0x29, 0x0f, 0xc9, 0x80, 0xb0, 2, 0xdb, 0xea, 0xdb]],
  ]);
  const comparison = named(compared, "CMP")[0];
  assert.equal(comparison.instruction.context_after.c, false);
  assert.equal(comparison.facts_after.condition_flags.zero, false);
  assert.equal(comparison.facts_after.condition_flags.negative, true);
  assert.ok(
    compared.edges.some(
      (edge) => edge.kind === "branch-taken" && edge.admission === "excluded",
    ),
  );
  const immediate = await run("bit-immediate", [
    [0x808000, [...unknown, 0x29, 0x0f, 0x89, 0xf0, 0xd0, 2, 0xdb, 0xea, 0xdb]],
  ]);
  assert.deepEqual(named(immediate, "BIT")[0].facts_after.condition_flags, {
    negative: false,
    zero: true,
    overflow: false,
  });
  assert.ok(
    immediate.edges.some(
      (edge) => edge.kind === "branch-taken" && edge.admission === "excluded",
    ),
  );
  const bit = await run("bit-memory", [
    [
      0x808000,
      [
        ...unknown,
        0x29,
        0x3f,
        0x09,
        0x40,
        0x8d,
        0,
        4,
        0xa9,
        255,
        0x2c,
        0,
        4,
        0xdb,
      ],
    ],
  ]);
  assert.deepEqual(named(bit, "BIT")[0].facts_after.condition_flags, {
    negative: false,
    zero: false,
    overflow: true,
  });
  for (const [name, producer, opcode, mask, value, zero] of [
    ["tsb-memory", [0x29, 0x7f], 0x0c, 0x80, 0x80, true],
    ["trb-memory", [0x09, 0x80], 0x1c, 0x80, 0, false],
  ]) {
    const graph = await raw(
      name,
      [
        ...unknown,
        ...producer,
        0x8d,
        0,
        4,
        0xa9,
        0x80,
        opcode,
        0,
        4,
        0xad,
        0,
        4,
        ...push,
      ],
      mask,
      value,
    );
    assert.equal(
      named(graph, name.startsWith("tsb") ? "TSB" : "TRB")[0].facts_after
        .condition_flags.zero,
      zero,
    );
  }
  const ported = await raw(
    "port-rmw",
    [
      0x08,
      ...port(0x1ff0),
      0x0e,
      0x80,
      0x21,
      ...port(0x1ff1),
      0xad,
      0x80,
      0x21,
      ...push,
    ],
    0xf9,
    0x48,
  );
  const portStep = named(ported, "ASL")[0];
  assert.equal(portStep.data_reads.length, 1);
  assert.equal(portStep.data_reads[0].source, "wram-port");
  assert.equal(
    ported.ram_writes[portStep.io_writes[0].ram_write_index].ram_offset,
    0x1ff1,
  );
  assert.equal(named(ported, "PLP")[0].facts_after.wram_address_low, 0xf2);
  await raw(
    "block-copy",
    [
      ...unknown,
      0x29,
      0x7f,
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
      ...push,
    ],
    0x80,
    0,
  );
  const nmiRoot = [
    root({ interrupt_events: [{ before_address: 0x808000, kind: "nmi" }] }),
  ];
  const handler = await run(
    "nmi-handler",
    [
      [0x808000, [0x22, 0, 6, 0x7e, 0xdb]],
      [0xffea, [0, 0x81]],
      [
        0x008100,
        [
          0x08, 0x68, 0x29, 0xdf, 0x48, 0x28, 0xa9, 0x6b, 0xea, 0x8f, 0, 6,
          0x7e, 0x40,
        ],
      ],
    ],
    nmiRoot,
  );
  matched(handler, "RTI");
  matched(handler, "RTL");
  const consumed = await run(
    "nmi-modified-frame",
    [
      [0x808000, [0xa9, 0x6b, 0, 0x8f, 0, 6, 0x7e, 0x22, 0, 6, 0x7e, 0xdb]],
      [0xffea, [0, 0x81]],
      [0x008100, [0x68, 0x29, 0xdf, 0x48, 0x40]],
    ],
    nmiRoot,
  );
  const interruptedReturn = consumed.edges.find(
    (edge) =>
      edge.from_state === named(consumed, "RTI")[0].index &&
      edge.kind === "return",
  );
  assert.equal(interruptedReturn.target_address, 0x808000);
  assert.equal(interruptedReturn.frame_index, null);
  assert.ok(
    consumed.edges.some(
      (edge) =>
        edge.kind === "interrupt-continuation" &&
        edge.admission === "unresolved",
    ),
  );
  assert.equal(named(consumed, "LDA")[0].instruction.source_bytes.length, 3);
  matched(consumed, "RTL");
  for (const budget of [2, 3, 4, 5]) {
    const graph = await run(
      `budget-${budget}`,
      [[0x808000, [0x08, 0x68, 0x29, 0xdf, 0x48, 0x28, 0xdb]]],
      [root()],
      budget,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(named(graph, "PLP").length, budget === 5 ? 1 : 0);
    assert.ok(
      graph.states.some(
        (state) =>
          state.status === "pending" &&
          state.address === 0x808000 + { 2: 2, 3: 4, 4: 5, 5: 6 }[budget],
      ),
    );
    if (budget === 5) p(named(graph, "PLP")[0], 0xfc, 0x84);
  }
  const ambiguousDecimal = await raw(
    "unknown-decimal",
    [...unknown, 0x29, 0xf0, 0x69, 1, ...push],
    0x0f,
    1,
    [
      root({
        initial_decimal_mode: null,
        initial_cpu: { e: false, m: true, x: false, c: false },
      }),
    ],
  );
  assert.equal(
    named(ambiguousDecimal, "ADC")[0].facts_after.register_byte_facts.a_low
      .known_mask,
    0x0f,
  );
  assert.equal(
    named(ambiguousDecimal, "ADC")[0].facts_after.register_byte_facts.a_low
      .value,
    1,
  );
  const commonIndex = await run(
    "unknown-x-common-zero",
    [
      [0x808000, [0xa9, 0x34, 0, 0xaa, 0x7c, 0, 0x90]],
      [0x809034, [0, 0x81]],
      [0x808100, [0xdb]],
    ],
    [root({ initial_cpu: { e: false, m: false, x: null } })],
  );
  assert.equal(named(commonIndex, "TAX")[0].facts_after.x_value, 0x34);
  assert.equal(commonIndex.indirect_pointers[0].target_address, 0x808100);
  const lowIndex = await run("unknown-x-low", [
    [
      0x808000,
      [0xa2, 0x34, 0x12, ...unknown, 0x48, 0x28, 0xe2, 0x20, 0x8a, 0xdb],
    ],
  ]);
  assert.equal(named(lowIndex, "TXA")[0].facts_after.a_low, 0x34);
  assert.equal(
    named(lowIndex, "PLP")[0].facts_after.register_byte_facts.x_high.known_mask,
    0xed,
  );
  assert.equal(
    named(lowIndex, "PLP")[0].facts_after.register_byte_facts.x_high.value,
    0,
  );
  const loop = await run("fixed-point", [
    [0x808000, [...unknown, 0x29, 0x7f, 0x80, 0xfc]],
  ]);
  assert.equal(loop.termination, "queue-exhausted");
  assert.equal(loop.coverage.examined_states, 4);
  assert.equal(named(loop, "AND").length, 2);
  for (const state of named(loop, "AND"))
    assert.equal(
      state.facts_after.register_byte_facts.a_low.origin_state,
      state.index,
    );
  return { ok: true, workflows, original_unchanged: true };
}
