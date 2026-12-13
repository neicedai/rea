import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal bus windows, pointer reads and port results; no production CPU or mapper. */
export async function verifyPackageSnesPointerReads(invoke, workspace) {
  let workflows = 0;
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
  const seed = (address, code) =>
    code.flatMap((value, offset) => store(address + offset, value));
  const prefix = [
    ...store(0x7e0600, 0x82),
    ...store(0x2181, 0),
    ...store(0x2182, 6),
    ...store(0x2183, 0),
  ];
  const run = async (name, code, extra = {}, pieces = []) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of [
      [0x808000, [...prefix, ...code]],
      ...pieces,
    ])
      original.set(
        bytes,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-pointer-reads-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_decimal_mode: false,
        initial_interrupt_disable: true,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      },
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 96,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 96);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(
      graph.termination,
      name.startsWith("unknown-x-") ? "work-limit" : "queue-exhausted",
    );
    const check = (byte) => {
      if (byte.file_offset !== undefined)
        assert.equal(original[byte.file_offset], byte.value);
    };
    for (const state of graph.states) {
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(check);
      state.data_reads?.forEach(check);
    }
    for (const pointer of graph.indirect_pointers)
      pointer.source_bytes.forEach(check);
    assert.deepEqual(await readFile(path), original);
    return graph;
  };
  const pointerOf = (graph, addresses, values, cursor) => {
    assert.equal(graph.indirect_pointers.length, 1);
    const pointer = graph.indirect_pointers[0];
    assert.deepEqual(
      pointer.source_bytes.map((byte) => byte.cpu_address),
      addresses,
    );
    assert.deepEqual(
      pointer.source_bytes.map((byte) => byte.value),
      values,
    );
    assert.equal(pointer.target_address, null);
    assert.notEqual(pointer.reason, null);
    const state = graph.states[pointer.state_index];
    assert.equal(state.status, "decoded");
    assert.equal(state.facts_after.ram_version, pointer.ram_version);
    assert.deepEqual(
      [
        state.facts_after.wram_address_low,
        state.facts_after.wram_address_mid,
        state.facts_after.wram_address_high,
      ],
      Array.isArray(cursor)
        ? cursor
        : cursor === null
          ? [null, null, null]
          : [cursor & 255, (cursor >>> 8) & 255, cursor >>> 16],
    );
    const edge = graph.edges.find(
      (item) =>
        item.from_state === state.index && item.pointer_index === pointer.index,
    );
    assert.equal(edge.admission, "unresolved");
    assert.equal(edge.target_address, null);
    assert.ok(
      !graph.edges.some(
        (item) => item.kind === "return" && item.admission === "followed",
      ),
    );
    return { pointer, state, edge };
  };
  for (const [name, code, addresses, values, portIndex] of [
    ["jmp-port", [0x6c, 0x7f, 0x21], [0x217f, 0x2180], [null, 0x82], 1],
    [
      "jml-third-port",
      [0xdc, 0x7e, 0x21],
      [0x217e, 0x217f, 0x2180],
      [null, null, 0x82],
      2,
    ],
    [
      "jml-middle-port",
      [0xdc, 0x7f, 0x21],
      [0x217f, 0x2180, 0x2181],
      [null, 0x82, null],
      1,
    ],
    [
      "indexed-jmp-port",
      [0xa2, 1, 0x7c, 0x7e, 0x21],
      [0x80217f, 0x802180],
      [null, 0x82],
      1,
    ],
    [
      "indexed-jsr-port",
      [0xa2, 1, 0xfc, 0x7e, 0x21],
      [0x80217f, 0x802180],
      [null, 0x82],
      1,
    ],
  ]) {
    const graph = await run(name, code);
    const { pointer, state, edge } = pointerOf(graph, addresses, values, 0x601);
    const byte = pointer.source_bytes[portIndex];
    assert.equal(byte.source, "wram-port");
    assert.equal(byte.ram_offset, 0x600);
    assert.notEqual(byte.write_index, null);
    assert.equal(graph.ram_writes[byte.write_index].value, 0x82);
    assert.ok(pointer.reason.includes(addresses[0].toString(16)));
    if (name.includes("jsr")) {
      assert.equal(graph.call_frames.length, 1);
      assert.equal(graph.call_frames[0].kind, "rts");
      assert.equal(edge.frame_index, 0);
      assert.equal(state.facts_after.frame_index, 0);
    }
  }
  const ramAbsolute = await run("ram-absolute-bank-zero", [
    ...seed(0x7e0400, [0x6c, 0x7f, 0x21]),
    ...call(0x7e0400),
  ]);
  const absolute = pointerOf(
    ramAbsolute,
    [0x217f, 0x2180],
    [null, 0x82],
    0x601,
  );
  assert.equal(absolute.state.address, 0x7e0400);
  assert.equal(absolute.state.facts_after.frame_index, 0);
  for (const opcode of [0x7c, 0xfc]) {
    const graph = await run(`ram-indexed-${opcode}`, [
      ...store(0x7e2180, 0x82),
      ...seed(0x7e0400, [opcode, 0x7e, 0x21]),
      0xa2,
      1,
      ...call(0x7e0400),
    ]);
    const { pointer, state } = pointerOf(
      graph,
      [0x7e217f, 0x7e2180],
      [null, 0x82],
      0x600,
    );
    assert.ok(pointer.source_bytes.every((byte) => byte.source === "ram"));
    assert.equal(state.facts_after.frame_index, opcode === 0x7c ? 0 : 1);
    if (opcode === 0xfc) assert.equal(graph.call_frames[1].parent_frame, 0);
  }
  const wrapped = await run("ram-table-bank-wrap", [
    ...store(0x7e0000, 0x82),
    ...seed(0x7e0400, [0x7c, 0xfe, 0xff]),
    0xa2,
    1,
    ...call(0x7e0400),
  ]);
  pointerOf(wrapped, [0x7effff, 0x7e0000], [null, 0x82], 0x600);
  const longWrap = await run(
    "long-table-bank-zero-wrap",
    [...store(0x7e0001, 0x7e), 0xdc, 0xff, 0xff],
    {},
    [[0xffff, [0x12]]],
  );
  const wrappedPointer = pointerOf(
    longWrap,
    [0xffff, 0, 1],
    [0x12, null, 0x7e],
    0x600,
  ).pointer;
  assert.equal(wrappedPointer.source_bytes[0].source, "rom");
  assert.equal(wrappedPointer.source_bytes[2].ram_offset, 1);
  const middle = await run("long-middle-unknown", [
    ...store(0x7e0700, 0),
    ...store(0x7e0702, 0x7e),
    0xdc,
    0,
    7,
  ]);
  pointerOf(middle, [0x700, 0x701, 0x702], [0, null, 0x7e], 0x600);
  for (const opcode of [0x6c, 0xdc]) {
    const graph = await run(`all-unknown-${opcode}`, [opcode, 0, 7]);
    const count = opcode === 0xdc ? 3 : 2;
    const { pointer } = pointerOf(
      graph,
      Array.from({ length: count }, (_, offset) => 0x700 + offset),
      Array(count).fill(null),
      0x600,
    );
    for (const byte of pointer.source_bytes) {
      assert.equal(byte.source, "ram");
      assert.equal(byte.write_index, null);
    }
  }
  const budgetedIndex = (graph, frame) => {
    assert.equal(graph.coverage.examined_states, 96);
    assert.ok(graph.coverage.pending_states > 0);
    assert.ok(graph.coverage.index_states > 0);
    assert.deepEqual(graph.indirect_pointers, []);
    const states = graph.states.filter(
      (s) => s.status === "index-value-condition",
    );
    assert.ok(states.length > 0);
    for (const state of states) {
      assert.deepEqual(
        state.source_bytes.map((b) => b.value),
        [0x7c],
      );
      assert.deepEqual(state.facts_after, state.facts);
      assert.deepEqual(state.data_reads, []);
      assert.equal(state.facts.frame_index, frame);
      assert.deepEqual(
        [
          state.facts.wram_address_low,
          state.facts.wram_address_mid,
          state.facts.wram_address_high,
        ],
        [0, 6, 0],
      );
    }
    assert.ok(
      graph.states
        .filter((s) => s.status === "pending")
        .every((s) => s.address === states[0].address),
    );
  };
  const unknown = await run("unknown-x-io-window", [0x7c, 0x7f, 0x21]);
  budgetedIndex(unknown, null);
  const unknownRam = await run("unknown-x-ram-bank", [
    ...seed(0x7e0400, [0x7c, 0, 7]),
    ...call(0x7e0400),
  ]);
  budgetedIndex(unknownRam, 0);
  const interrupted = await run(
    "nmi-handler-indirect-call",
    [0xdb],
    {
      interrupt_events: [
        { before_address: 0x808000 + prefix.length, kind: "nmi" },
      ],
    },
    [
      [0xffea, [0, 0x81]],
      [0x808100, [0xa2, 1, 0xfc, 0x7e, 0x21]],
    ],
  );
  const handler = pointerOf(interrupted, [0x217f, 0x2180], [null, 0x82], 0x601);
  assert.equal(interrupted.call_frames.length, 2);
  assert.equal(interrupted.call_frames[0].kind, "rti");
  assert.equal(interrupted.call_frames[1].kind, "rts");
  assert.equal(interrupted.call_frames[1].parent_frame, 0);
  assert.equal(handler.edge.frame_index, 1);
  assert.equal(handler.state.facts_after.frame_index, 1);
  assert.equal(handler.pointer.source_bytes[1].source, "wram-port");
  return { ok: true, workflows, original_unchanged: true };
}
