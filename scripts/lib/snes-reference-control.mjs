import assert from "node:assert/strict";

// Original v1.4 full-suite maps, ASM and expected-result text. The full suite
// includes every distinct basic-suite transfer plus emulation variants; do not
// duplicate its native programs. No production decoder/planner owns this oracle.
// id, post-init entry, @ok, next test, instruction count, expected X, expected P+E
const slices = [
  ["026a", 0x02881d, 0x028865, 0x028886, 83, 0x3456, 0x0000],
  ["026b", 0x02888d, 0x0288bf, 0x0288e0, 76, 0x0056, 0x01ff],
  ["026c", 0x0288e7, 0x028933, 0x028954, 86, 0x3456, 0x0000],
  ["026d", 0x02895b, 0x02898e, 0x0289af, 77, 0x3456, 0x0000],
  ["026e", 0x0289b6, 0x028a0e, 0x028a2f, 90, 0x6000, 0x0000],
  ["026f", 0x028a36, 0x028a8e, 0x028aaf, 90, 0x0081, 0x0010],
  ["0270", 0x028ab6, 0x028b10, 0x028b31, 92, 0x0081, 0x0130],
  ["0271", 0x028b38, 0x028b7b, 0x028bb5, 94, 0x3456, 0x0000],
  ["0272", 0x028bbc, 0x028c05, 0x028c3f, 98, 0x0056, 0x01ff],
  ["0273", 0x028c46, 0x028c8f, 0x028cd0, 99, 0x3456, 0x0000],
  ["0274", 0x028cd7, 0x028d26, 0x028d65, 103, 0x0056, 0x01ff],
  ["0275", 0x028d6c, 0x028dbf, 0x028df9, 101, 0x6000, 0x0000],
  ["0276", 0x028e00, 0x028e53, 0x028e8d, 101, 0x0081, 0x0010],
  ["0277", 0x028e94, 0x028eed, 0x028f26, 105, 0x0081, 0x0130],
];

const decoded = (graph, address) => {
  const state = graph.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  assert.ok(state, `Missing original instruction $${address.toString(16)}`);
  return state;
};

function cpuWrittenByte(graph, byte, reader) {
  assert.equal(byte.source, "ram");
  const writer = graph.ram_writes[byte.write_index];
  assert.ok(writer, "Missing CPU RAM writer");
  assert.equal(writer.value, byte.value);
  assert.equal(writer.ram_offset, byte.ram_offset);
  assert.equal(writer.cpu_address, byte.cpu_address);
  assert.equal(writer.definite, true);
  assert.ok(writer.state_index < reader);
  const producer = graph.states[writer.state_index];
  assert.equal(producer.status, "decoded");
  assert.equal(producer.instruction.mnemonic, "STA");
  assert.deepEqual(writer.source, {
    kind: "register",
    register: "a",
    part: "low",
  });
}

function ramInstruction(graph, address, bytes) {
  const state = decoded(graph, address);
  assert.deepEqual(
    state.instruction.source_bytes.map((b) => b.value),
    bytes,
  );
  for (const byte of state.instruction.source_bytes)
    cpuWrittenByte(graph, byte, state.index);
  return state;
}

function shape([id, entry, ok, next, budget, x, p]) {
  const call = Number.parseInt(id, 16) >= 0x271;
  const long = id === "0273" || id === "0274";
  const indexed = ["026e", "026f", "0270", "0275", "0276", "0277"].includes(id);
  const pointer =
    id === "026c"
      ? 0xffa2
      : id === "026d"
        ? 0xffa4
        : indexed
          ? x === 0x6000
            ? 0x7e5000
            : 0x7e0080
          : null;
  const emulation = p > 255;
  return {
    id,
    entry,
    ok,
    next,
    budget,
    x,
    p,
    call,
    long,
    indexed,
    pointer,
    emulation,
    profile: `test${id}-ram-control-transfer`,
    sp: call
      ? emulation
        ? long
          ? 0x1fd
          : 0x1fe
        : long
          ? 0x1ec
          : 0x1ed
      : 0x1ef,
  };
}

function checkTransfer(graph, spec) {
  const landing = ramInstruction(graph, 0x7e8000, [
    0x5c,
    spec.ok & 255,
    (spec.ok >>> 8) & 255,
    spec.ok >>> 16,
  ]);
  const landingEdge = graph.edges.find((e) => e.from_state === landing.index);
  assert.equal(landingEdge.kind, "jump");
  assert.equal(landingEdge.admission, "followed");
  assert.equal(landingEdge.target_address, spec.ok);
  assert.equal(graph.states[landingEdge.to_state].address, spec.ok);
  let op = landing;
  if (spec.id !== "026b" && spec.id !== "026d") {
    const bytes = spec.long
      ? [0x22, 0, 0x80, 0x7e] // author's .txt says FE; original ASM/bytes say 7E
      : spec.indexed
        ? [
            spec.call ? 0xfc : 0x7c,
            spec.x === 0x6000 ? 0 : 0xff,
            spec.x === 0x6000 ? 0xf0 : 0xff,
          ]
        : spec.id === "026c"
          ? [0x6c, 0xa2, 0xff]
          : [spec.call ? 0x20 : 0x4c, 0, 0x80];
    op = ramInstruction(graph, spec.long ? 0x7f7000 : 0x7e7000, bytes);
    const target = graph.edges.find((e) => e.from_state === op.index);
    assert.equal(target.kind, spec.call ? "call" : "jump");
    assert.equal(target.admission, "followed");
    assert.equal(target.target_address, 0x7e8000);
    assert.equal(target.to_state, landing.index);
  }
  assert.equal(graph.indirect_pointers.length, spec.pointer === null ? 0 : 1);
  if (spec.pointer !== null) {
    const pointer = graph.indirect_pointers[0];
    const source = graph.states[pointer.state_index];
    assert.equal(source.status, "decoded");
    if (spec.id === "026d") {
      assert.deepEqual(
        source.instruction.source_bytes.map((b) => b.value),
        [0xdc, 0xa4, 0xff],
      );
      const target = graph.edges.find((e) => e.from_state === source.index);
      assert.equal(target.kind, "jump");
      assert.equal(target.admission, "followed");
      assert.equal(target.to_state, landing.index);
    } else assert.equal(source.index, op.index);
    assert.equal(source.facts.dbr_value, 0x7f);
    assert.equal(pointer.base_address, spec.pointer);
    assert.equal(
      pointer.mode,
      spec.indexed
        ? "absolute-indexed-indirect"
        : spec.id === "026d"
          ? "absolute-indirect-long"
          : "absolute-indirect",
    );
    assert.equal(pointer.x_value, spec.indexed ? spec.x : null);
    assert.equal(pointer.target_address, 0x7e8000);
    assert.equal(pointer.reason, null);
    assert.deepEqual(
      pointer.source_bytes.map((b) => [b.cpu_address, b.value]),
      [
        [spec.pointer, 0],
        [spec.pointer + 1, 0x80],
        ...(spec.id === "026d" ? [[spec.pointer + 2, 0x7e]] : []),
      ],
    );
    for (const byte of pointer.source_bytes) {
      if (spec.indexed) cpuWrittenByte(graph, byte, source.index);
      else {
        assert.equal(byte.source, "rom");
        assert.equal(byte.file_offset, byte.cpu_address - 0x8000);
      }
    }
  }
  return op;
}

function checkCall(graph, spec, op) {
  if (!spec.call) return null;
  const frame = graph.call_frames.find((f) => f.call_state === op.index);
  assert.ok(frame);
  const continuation = spec.long ? 0x7f7004 : 0x7e7003;
  assert.equal(frame.parent_frame, null);
  assert.equal(frame.kind, spec.long ? "rtl" : "rts");
  assert.equal(frame.model, "physical-wram");
  assert.equal(frame.return_address, continuation);
  assert.equal(frame.sp_before, spec.emulation ? 0x100 : 0x1ef);
  assert.equal(frame.sp_after, spec.sp);
  // Emulation JSR absolute wraps each write; JSL and JSR (abs,X) defer
  // restoration of page 01 until all writes, as the original test requires.
  const expected = spec.long
    ? spec.emulation
      ? [
          [0x100, 0x7f],
          [0xff, 0x70],
          [0xfe, 3],
        ]
      : [
          [0x1ef, 0x7f],
          [0x1ee, 0x70],
          [0x1ed, 3],
        ]
    : spec.emulation
      ? [
          [0x100, 0x70],
          [spec.indexed ? 0xff : 0x1ff, 2],
        ]
      : [
          [0x1ef, 0x70],
          [0x1ee, 2],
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
  assert.deepEqual(
    frame.stack_indices.map((i) => [
      graph.stack_bytes[i].physical_address,
      graph.stack_bytes[i].value,
    ]),
    expected,
  );
  assert.equal(decoded(graph, spec.ok).facts.frame_index, frame.index);
  assert.equal(
    graph.states.some((s) => s.address === continuation),
    false,
  );
  const pending = graph.edges.find(
    (e) => e.from_state === op.index && e.kind === "call-continuation",
  );
  assert.equal(pending.admission, "unresolved");
  assert.equal(pending.to_state, null);
  assert.equal(pending.target_address, continuation);
  assert.equal(pending.frame_index, frame.index);
  assert.equal(
    graph.edges.some(
      (e) => e.kind === "return" && e.frame_index === frame.index,
    ),
    false,
  );
  const reset = decoded(graph, spec.next - 7);
  assert.equal(reset.instruction.mnemonic, "TXS");
  assert.equal(reset.facts.frame_index, frame.index);
  assert.equal(
    reset.facts_after.frame_index,
    spec.emulation ? frame.index : null,
  );
  assert.equal(
    reset.facts_after.stack_height,
    spec.emulation ? expected.length : 0,
  );
  assert.equal(
    reset.facts_after.stack_gap ?? 0,
    spec.emulation ? (spec.long ? 65294 : spec.indexed ? 65295 : 15) : 0,
  );
  return { continuation, stack: expected, frame_index: frame.index };
}

/** Reject setup-only matches, invented RAM returns, stale frame credit and wrong bus banks. */
export function assertSnesReferenceControlSlice(graph, id) {
  const row = slices.find((r) => r[0] === id);
  assert.ok(row, `Unknown original control-transfer slice ${id}`);
  const spec = shape(row);
  assert.equal(graph.termination, "work-limit");
  assert.equal(graph.coverage.examined_states, spec.budget);
  assert.equal(graph.coverage.decoded_states, spec.budget);
  assert.equal(graph.coverage.pending_states, 1);
  assert.equal(graph.states.length, spec.budget + 1);
  const pending = graph.states.at(-1);
  assert.equal(pending.status, "pending");
  assert.equal(pending.address, spec.next);
  assert.equal(pending.facts.sp_value, 0x1ef);
  const retained = spec.call && spec.emulation;
  assert.equal(pending.facts.frame_index, retained ? 0 : null);
  assert.equal(
    pending.facts.stack_index,
    retained ? (spec.long || spec.indexed ? 2 : 1) : null,
  );
  assert.equal(pending.facts.stack_height, retained ? (spec.long ? 3 : 2) : 0);
  assert.equal(
    pending.facts.stack_gap ?? 0,
    retained ? (spec.long ? 65294 : spec.indexed ? 65295 : 15) : 0,
  );
  assert.equal(
    graph.states.some((s) => s.address === spec.next - 4),
    false,
  );
  const excluded = graph.edges.filter(
    (e) => e.kind === "branch-taken" && e.admission === "excluded",
  );
  assert.equal(excluded.length, spec.call ? (spec.long ? 8 : 7) : 4);
  assert.ok(excluded.every((e) => e.target_address === spec.next - 4));
  const op = checkTransfer(graph, spec),
    call = checkCall(graph, spec, op);
  assert.deepEqual(
    graph.frontiers.map((f) => [f.address, f.reason]).sort(),
    [
      [spec.ok + 3, "call-return-context"],
      ...(call ? [[call.continuation, "call-return-context"]] : []),
    ].sort(),
  );
  const ok = decoded(graph, spec.ok);
  assert.equal(ok.instruction.mnemonic, "JSR");
  assert.equal(ok.facts.sp_value, spec.sp);
  assert.equal(ok.facts.x_value, spec.x);
  assert.equal(ok.facts.y_value, spec.p & 0x10 ? 0x78 : 0x5678);
  assert.deepEqual(ok.context, {
    e: spec.emulation,
    m: (spec.p & 0x20) !== 0,
    x: (spec.p & 0x10) !== 0,
    c: (spec.p & 1) !== 0,
  });
  assert.equal(decoded(graph, spec.ok + 13).facts_after.x_value, spec.p);
  assert.equal(decoded(graph, spec.ok + 20).facts_after.x_value, 0x1234);
  if (call)
    assert.equal(decoded(graph, spec.ok + 27).facts_after.x_value, spec.sp);
  const returns = graph.edges.filter(
    (e) => e.kind === "return" && e.admission === "followed",
  );
  assert.equal(returns.length, 2);
  const raw = returns.find((e) => e.target_address === spec.ok + 3);
  assert.ok(raw);
  assert.equal(raw.frame_index, null); // wrapper popped and recreated its caller
  assert.equal(raw.stack_reads.length, 2);
  const nested = returns.find((e) => e.target_address === 0x028028);
  assert.ok(nested);
  assert.notEqual(nested.frame_index, null);
  assert.equal(nested.stack_reads.length, 3);
  const nestedFrame = graph.call_frames[nested.frame_index];
  assert.equal(nestedFrame.kind, "rtl");
  assert.equal(nestedFrame.parent_frame, call?.frame_index ?? null);
  return {
    selected_test: id,
    profile: spec.profile,
    next_test_address: spec.next,
    examined_states: spec.budget,
    ram_target: 0x7e8000,
    pointer_address: spec.pointer,
    saved_stack: call?.stack ?? [],
    unproven_call_continuation: call?.continuation ?? null,
    reconstructed_wrapper_return: spec.ok + 3,
    matched_ram_call_return: false,
  };
}

export async function verifySnesReferenceControl(run) {
  const checks = [];
  for (const row of slices) {
    const spec = shape(row);
    const graph = await run(
      spec.profile,
      {
        address: spec.entry,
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
    checks.push(assertSnesReferenceControlSlice(graph, spec.id));
  }
  return checks;
}
