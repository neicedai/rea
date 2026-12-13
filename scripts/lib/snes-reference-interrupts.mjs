import assert from "node:assert/strict";

// Literal exports and expectations from the pinned author's maps, ASM and .txt.
// No production decoder, stack planner or status helper supplies these oracles.
const slices = {
  basic: [
    ["00b6", 0x00bd88, 0x00be0f, "BRK", false],
    ["00b7", 0x00be0f, 0x00be96, "COP", false],
    ["02f8", 0x02b64a, 0x02b6b9, "RTI", false],
  ],
  full: [
    ["0100", 0x0189e5, 0x018a6c, "BRK", false],
    ["0101", 0x018a6c, 0x018af2, "BRK", true],
    ["0102", 0x018af2, 0x018b79, "COP", false],
    ["0103", 0x018b79, 0x018bff, "COP", true],
    ["0447", 0x03ad6a, 0x03add9, "RTI", false],
    ["0448", 0x03add9, 0x03ae52, "RTI", true],
  ],
};

const decoded = (graph, address) => {
  const state = graph.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  assert.ok(state, `Missing reference instruction $${address.toString(16)}`);
  return state;
};

const ramByte = (graph, byte) => {
  assert.equal(byte.source, "ram");
  const writer = graph.ram_writes[byte.write_index];
  assert.ok(writer, "Missing original RAM writer");
  assert.equal(writer.value, byte.value);
  assert.equal(writer.ram_offset, byte.ram_offset);
  return writer;
};

const ramInstruction = (graph, address, values) => {
  const state = decoded(graph, address);
  assert.deepEqual(
    state.instruction.source_bytes.map((b) => b.value),
    values,
  );
  for (const byte of state.instruction.source_bytes)
    assert.ok(ramByte(graph, byte).state_index < state.index);
  return state;
};

const sliceShape = ([id, base, next, opcode, emulation]) => {
  const software = opcode !== "RTI";
  // All slices execute the author's 21-instruction bank wrapper plus the
  // 25-instruction save_results routine. Source setup/check/cleanup counts:
  // native software: 19 + 2 + 1 + 46 + 13 + 12 + 5 = 98
  // emulation software: 23 + 2 + 1 + 46 + 13 + 9 + 5 = 99
  // native raw RTI: 23 + 1 + 1 + 46 + 13 + 3 = 87
  // emulation raw RTI: 27 + 1 + 1 + 1 + 46 + 13 + 3 = 92
  const budget = software ? (emulation ? 99 : 98) : emulation ? 92 : 87;
  return {
    id,
    base,
    next,
    opcode,
    emulation,
    software,
    budget,
    ok: base + (software ? (emulation ? 0x40 : 0x3a) : emulation ? 0x4d : 0x43),
    profile: `test${id}-${opcode.toLowerCase()}-${emulation ? "emulation" : "native"}`,
  };
};

function checkCompletion(graph, spec) {
  assert.equal(graph.termination, "work-limit");
  assert.equal(graph.coverage.examined_states, spec.budget);
  assert.equal(graph.coverage.decoded_states, spec.budget);
  assert.equal(graph.states.length, spec.budget + 1);
  assert.equal(graph.coverage.pending_states, 1);
  const pending = graph.states.at(-1);
  assert.equal(pending.status, "pending");
  assert.equal(
    pending.address,
    spec.next,
    "The complete selected test must reach its next test",
  );
  assert.equal(pending.facts.sp_value, 0x1ef);
  assert.equal(pending.facts.frame_index, null);
  assert.equal(pending.facts.stack_height, 0);
  assert.equal(
    graph.states.some((s) => s.address === spec.next - 4),
    false,
  ); // @to_fail
  const excluded = graph.edges.filter(
    (e) => e.kind === "branch-taken" && e.admission === "excluded",
  );
  assert.equal(excluded.length, spec.software ? (spec.emulation ? 8 : 9) : 5);
  assert.ok(excluded.every((e) => e.target_address === spec.next - 4));
  assert.deepEqual(
    graph.frontiers.map((f) => [f.address, f.reason]).sort(),
    [
      [spec.ok + 3, "call-return-context"],
      ...(spec.software ? [[0x7e8002, "return-target"]] : []),
    ].sort(),
  );
  const caller = decoded(graph, spec.ok);
  assert.equal(caller.instruction.mnemonic, "JSR");
  const raw = graph.edges.find(
    (e) => e.kind === "return" && e.target_address === spec.ok + 3,
  );
  assert.ok(raw, "The recreated return must reach the original caller address");
  assert.equal(raw.admission, "followed");
  assert.equal(raw.frame_index, null);
  assert.equal(raw.stack_reads.length, 2);
  const nested = graph.edges.find(
    (e) =>
      e.kind === "return" &&
      e.admission === "followed" &&
      e.frame_index !== null,
  );
  assert.ok(nested, "The nested save_results call must retain its own frame");
  const nestedFrame = graph.call_frames[nested.frame_index];
  assert.equal(nestedFrame.kind, "rtl");
  assert.equal(nestedFrame.return_address, nested.target_address);
  assert.equal(nested.stack_reads.length, 3);
  // Author's output fields: result_p (including E), result_a, result_s.
  const returned = decoded(graph, spec.ok + 3);
  assert.equal(returned.facts.x_value, spec.emulation ? 0x56 : 0x3456);
  assert.equal(returned.facts.y_value, spec.emulation ? 0x78 : 0x5678);
  const result = (address) => decoded(graph, address).facts_after.x_value;
  assert.equal(
    result(spec.ok + 13),
    spec.software
      ? spec.emulation
        ? 0x137
        : 7
      : spec.emulation
        ? 0x1b8
        : 0x88,
  );
  assert.equal(result(spec.ok + 20), 0x1234);
  assert.equal(
    result(spec.ok + 27),
    spec.software
      ? spec.emulation
        ? 0x1fd
        : 0x1eb
      : spec.emulation
        ? 0x102
        : 0x1f3,
  );
}

function checkSoftware(graph, spec) {
  const op = ramInstruction(graph, 0x7e8000, [
    spec.opcode === "BRK" ? 0 : 2,
    0xdb,
  ]);
  assert.equal(op.instruction.mnemonic, spec.opcode);
  assert.equal(op.instruction.next_address, 0x7e8002);
  const handler = spec.emulation
    ? spec.opcode === "BRK"
      ? 0x1008
      : 0x100c
    : spec.opcode === "BRK"
      ? 0x1000
      : 0x1004;
  const vector = spec.emulation
    ? spec.opcode === "BRK"
      ? 0xfffe
      : 0xfff4
    : spec.opcode === "BRK"
      ? 0xffe6
      : 0xffe4;
  assert.equal(op.software_interrupt.vector_address, vector);
  assert.equal(op.software_interrupt.handler_address, handler);
  assert.equal(op.software_interrupt.message, null);
  assert.deepEqual(
    op.data_reads.map((b) => [b.source, b.cpu_address, b.file_offset, b.value]),
    [
      ["rom", vector, vector - 0x8000, handler & 255],
      ["rom", vector + 1, vector + 1 - 0x8000, 0x10],
    ],
  );
  const frame = graph.call_frames[op.software_interrupt.interrupt_frame];
  assert.equal(frame.kind, "rti");
  assert.equal(frame.call_state, op.index);
  assert.equal(frame.return_address, 0x7e8002);
  assert.equal(frame.sp_before, spec.emulation ? 0x100 : 0x1ef);
  assert.equal(frame.sp_after, spec.emulation ? 0x1fd : 0x1eb);
  const expected = spec.emulation
    ? [
        [0x100, 0x80],
        [0x1ff, 2],
        [0x1fe, 0x3b],
      ]
    : [
        [0x1ef, 0x7e],
        [0x1ee, 0x80],
        [0x1ed, 2],
        [0x1ec, 0x0b],
      ];
  assert.deepEqual(
    op.ram_writes.map((i) => [
      graph.ram_writes[i].cpu_address,
      graph.ram_writes[i].value,
    ]),
    expected,
  );
  assert.deepEqual(
    op.ram_writes.map((i) => graph.ram_writes[i].source.stack_index),
    frame.stack_indices,
  );
  const saved = graph.stack_bytes[frame.stack_indices.at(-1)];
  assert.equal(saved.status_interrupt_disable, false);
  assert.equal(saved.status_decimal_mode, true);
  assert.equal(op.facts_after.interrupt_disable, true);
  assert.equal(op.facts_after.decimal_mode, false);
  ramInstruction(graph, handler, [
    0x5c,
    spec.ok & 255,
    (spec.ok >>> 8) & 255,
    spec.ok >>> 16,
  ]);
  const continuation = graph.edges.find(
    (e) => e.from_state === op.index && e.kind === "interrupt-continuation",
  );
  assert.equal(continuation.admission, "unresolved");
  assert.equal(continuation.to_state, null);
  assert.equal(continuation.target_address, 0x7e8002);
  assert.equal(
    graph.states.some((s) => s.address === 0x7e8002),
    false,
  );
  assert.equal(
    graph.states.some(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
    ),
    false,
  );
  const resetStack = decoded(graph, spec.next - 12);
  assert.equal(resetStack.instruction.mnemonic, "TXS");
  assert.equal(resetStack.facts.frame_index, frame.index);
  assert.equal(resetStack.facts_after.frame_index, null);
  return {
    kind: "software-entry",
    opcode_address: op.address,
    vector_address: vector,
    handler_address: handler,
    saved_return_address: frame.return_address,
    saved_stack: expected,
    matched_interrupt_return: false,
  };
}

function checkRawRti(graph, spec) {
  const op = decoded(graph, spec.emulation ? 0x7e8000 : spec.ok - 1);
  assert.equal(op.instruction.mnemonic, "RTI");
  if (spec.emulation) ramInstruction(graph, op.address, [0x40]);
  const expected = spec.emulation
    ? [
        [0x100, 0x88],
        [0x101, 0],
        [0x102, 0],
      ]
    : [
        [0x1f0, 0x88],
        [0x1f1, 0],
        [0x1f2, 0],
        [0x1f3, 0x7e],
      ];
  assert.deepEqual(
    op.data_reads.map((b) => [b.cpu_address, b.value]),
    expected,
  );
  for (const byte of op.data_reads)
    assert.ok(ramByte(graph, byte).state_index < op.index);
  assert.deepEqual(op.instruction.context_after, {
    e: spec.emulation,
    m: spec.emulation,
    x: spec.emulation,
    c: false,
  });
  assert.equal(op.facts_after.interrupt_disable, false);
  assert.equal(op.facts_after.decimal_mode, true);
  assert.deepEqual(op.facts_after.condition_flags, {
    negative: true,
    zero: false,
    overflow: false,
  });
  assert.equal(op.facts_after.sp_value, spec.emulation ? 0x102 : 0x1f3);
  const returned = graph.edges.find(
    (e) => e.from_state === op.index && e.kind === "return",
  );
  assert.equal(returned.admission, "followed");
  assert.equal(returned.target_address, 0x7e0000); // exact PC; no RTS/RTL increment
  assert.equal(returned.frame_index, null);
  assert.deepEqual(returned.stack_reads, []); // physical writes, no saved-frame byte identity
  ramInstruction(graph, 0x7e0000, [
    0x5c,
    spec.ok & 255,
    (spec.ok >>> 8) & 255,
    spec.ok >>> 16,
  ]);
  return {
    kind: "raw-rti",
    opcode_address: op.address,
    return_address: returned.target_address,
    pulled_stack: expected,
    matched_interrupt_return: false,
  };
}

/** Require the whole declared slice; a matching setup/prefix or invented frame cannot pass. */
export function assertSnesReferenceInterruptSlice(graph, rom, id) {
  const row = slices[rom]?.find((row) => row[0] === id);
  assert.ok(row, `Unknown interrupt reference slice ${rom}/${id}`);
  const spec = sliceShape(row);
  checkCompletion(graph, spec);
  return {
    rom,
    profile: spec.profile,
    selected_test: id,
    next_test_address: spec.next,
    examined_states: spec.budget,
    ...(spec.software ? checkSoftware(graph, spec) : checkRawRti(graph, spec)),
  };
}

/** Use the public discover operation with source-qualified conditions after init_test. */
export async function verifySnesReferenceInterrupts(run, rom) {
  const checks = [];
  for (const row of slices[rom]) {
    const spec = sliceShape(row);
    const graph = await run(
      spec.profile,
      {
        address: spec.base + 7,
        initial_cpu: { e: false, m: true, x: false, c: false },
        initial_stack_pointer: 0x1ef,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: true,
        initial_decimal_mode: false,
        interrupt_events: [],
        hdma_events: [],
      },
      spec.budget,
    );
    checks.push(assertSnesReferenceInterruptSlice(graph, rom, spec.id));
  }
  return checks;
}
