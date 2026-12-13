import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal RAM programs and expectations; no production decoder, mapper or RAM helpers. */
export async function verifyPackageSnesRamCode(invoke, workspace) {
  const bytes = snesCartridgeFixture("headered");
  const put = (address, code) => bytes.set(code, 512 + address - 0x8000);
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const seed = (address, code) =>
    code.flatMap((value, index) => store(address + index, value));
  const copy = (source, destination, count) =>
    Array.from({ length: count }, (_, index) => [
      0xaf,
      (source + index) & 255,
      ((source + index) >>> 8) & 255,
      (source + index) >>> 16,
      0x8f,
      (destination + index) & 255,
      ((destination + index) >>> 8) & 255,
      (destination + index) >>> 16,
    ]).flat();
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const jump = (address) => [
    0x5c,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];

  // Flat ROM loads copy two routines. RAM calls ROM and RAM, and returns a changed M flag.
  put(0x8c00, [0x22, 0, 0x90, 0, 0x20, 0x10, 0x20, 0x6b]);
  put(0x8c10, [0xc2, 0x20, 0xa9, 0x34, 0x12, 0x60]);
  put(0x8c20, [0x22, 0, 0x90, 0, 0x6b]);
  const copied = [...copy(0x8c00, 0x7e2000, 8), ...copy(0x8c10, 0x7e2010, 6)];
  put(0x8000, [...copied, ...call(0x7e2000), 0xdb]);
  put(0x9000, [0x6b]);
  put(0x9010, [0x6b]);

  // The program bank selects both low WRAM mirrors and indexed indirect call tables.
  put(0x8100, [
    ...seed(0x7e0400, [0xfc, 0, 5, 0x6b]),
    ...store(0x7e0420, 0x60),
    ...seed(0x7e0502, [0x20, 4]),
    0xa2,
    2,
    ...call(0x800400),
    0xdb,
  ]);
  put(0x8200, [
    0xa9,
    4,
    0,
    0xa2,
    0x20,
    0x8c,
    0xa0,
    0,
    0x22,
    0x54,
    0x7e,
    0,
    ...call(0x7e2200),
    0xdb,
  ]);
  put(0x8240, [
    0xa9,
    4,
    0,
    0xa2,
    0x24,
    0x8c,
    0xa0,
    4,
    0x23,
    0x44,
    0x7f,
    0,
    ...call(0x7f2300),
    0xdb,
  ]);

  // Eight-bit X/Y wrap at FF, while the hidden A high byte remains part of the counter.
  put(0x8280, [
    ...store(0x7e00ff, 0xea),
    ...store(0x7e0000, 0x6b),
    0xc2,
    0x20,
    0xa9,
    1,
    0,
    0xe2,
    0x20,
    0xa2,
    0xff,
    0xa0,
    0x10,
    0x54,
    0x7e,
    0x7e,
    ...call(0x7e0010),
    0xdb,
  ]);

  // An unavailable BIT operand leaves N unknown; the join must retain both RAM programs.
  put(0x8300, [
    ...seed(0x7e0400, [0x22, 0, 0x90, 0, 0x6b]),
    0x2c,
    0x10,
    0x42,
    0x30,
    4,
    0xa9,
    0,
    0x80,
    2,
    0xa9,
    0x10,
    0x8f,
    1,
    4,
    0x7e,
    0xa9,
    0,
    ...call(0x7e0400),
    0xdb,
  ]);
  put(0x8400, [
    ...seed(0x7e2400, [0x22, 0x20, 0x90, 0, 0x4c, 0, 0x24]),
    ...jump(0x7e2400),
  ]);
  put(0x9020, [...store(0x7e2400, 0xdb), 0x6b]);

  put(0x8500, jump(0x7e2600));
  put(0x8540, [...store(0x7e2600, 0xea), ...jump(0x7e2600)]);
  put(0x8580, [...seed(0x7e2600, [0x22, 0]), ...jump(0x7e2600)]);
  put(0x85c0, [
    ...store(0x7e2600, 0xdb),
    0xaf,
    0,
    0x27,
    0x7e,
    0x8f,
    0,
    0x26,
    0x7e,
    ...jump(0x7e2600),
  ]);
  put(0x8600, [
    ...store(0x7e2600, 0xdb),
    0x8f,
    0x0b,
    0x42,
    0,
    ...jump(0x7e2600),
  ]);
  put(0x8640, [
    ...store(0x7e2600, 0xdb),
    0xa9,
    0x7e,
    0x48,
    0xab,
    0xee,
    0,
    0x26,
    ...jump(0x7e2600),
  ]);

  put(0x8700, [...seed(0x7e0000, [0x42, 0xdb]), ...jump(0x00ffff)]);
  put(0xffff, [0xa9]);
  put(0x8740, [
    ...store(0x7e1fff, 0xa9),
    ...store(0x7e2000, 0x42),
    ...jump(0x001fff),
  ]);
  put(0x8780, [
    ...store(0x7effff, 0xa9),
    ...seed(0x7e0000, [0x42, 0xdb]),
    ...store(0x7f0000, 0x99),
    ...jump(0x7effff),
  ]);

  // The second overlapping transfer reads the first transfer's write, not a snapshotted source.
  put(0x8800, [
    0xe2,
    0x20,
    ...store(0x7e0300, 0xdb),
    0xc2,
    0x20,
    0xa9,
    1,
    0,
    0xa2,
    0,
    3,
    0xa0,
    1,
    3,
    0x54,
    0x7e,
    0x7e,
    ...jump(0x7e0302),
  ]);
  // A transfer executing from RAM overwrites its next source-bank operand between iterations.
  put(0x8840, [
    ...seed(0x7e0500, [0x54, 0x7e, 0, 0xdb]),
    0xc2,
    0x30,
    0xa9,
    1,
    0,
    0xa2,
    0,
    0x8d,
    0xa0,
    2,
    5,
    ...jump(0x7e0500),
  ]);
  put(0x8d00, [0x7e]);
  put(
    0x8900,
    [0xa9, 0xff, 0xff, 0xa2, 0, 0x8c, 0xa0, 0, 0x40, 0x54, 0x7e, 0, 0xdb],
  );

  put(0x8940, [0xa9, 0, 0, 0xa0, 0, 0x28, 0x54, 0x7e, 0, ...jump(0x7e2800)]);
  put(0x8980, [
    ...store(0x7e2800, 0xdb),
    0xc2,
    0x30,
    0xa9,
    0,
    0,
    0xa2,
    0x20,
    0x8c,
    0x54,
    0x7e,
    0,
    ...jump(0x7e2800),
  ]);
  put(0x89c0, [
    0xa2,
    0x20,
    0x8c,
    0xa0,
    0,
    0x28,
    0x54,
    0x7e,
    0,
    ...jump(0x7e2800),
  ]);
  put(0x8a00, [...seed(0x7e1fed, [0x22, 0, 0x90, 0]), ...jump(0x7e1fed)]);
  put(0x8a40, [...seed(0x7e1fee, [0xfc, 0, 0x90]), 0xa2, 0, ...jump(0x7e1fee)]);

  const path = join(workspace, "literal-ram-code.smc");
  await writeFile(path, bytes);
  const digest = createHash("sha256").update(bytes).digest("hex");
  let workflows = 0;
  const root = (address, initial_cpu = { e: false, m: true, x: true }) => ({
    address,
    initial_cpu,
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
  });
  const graphAt = async (roots, extra = {}) => {
    const input = { path, roots, ...extra };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    const report = evidence.normalized_result;
    assert.equal(report.cartridge.artifact.sha256, digest);
    assert.equal(report.discovery.status, "derived");
    const graph = report.discovery;
    const check = (byte) => {
      if (byte.source === "unavailable") assert.equal(byte.value, null);
      else if (byte.source === "ram") {
        if (byte.write_index === null) assert.equal(byte.value, null);
        else {
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
        }
      } else assert.equal(bytes[byte.file_offset], byte.value);
    };
    for (const state of graph.states) {
      if (state.status === "decoded") {
        state.instruction.source_bytes.forEach(check);
        state.data_reads.forEach(check);
      } else if (state.status === "frontier") state.source_bytes.forEach(check);
    }
    return report.discovery;
  };
  const decodedAt = (graph, address) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
  const decoded = (graph, address) => {
    const states = decodedAt(graph, address);
    assert.equal(
      states.length,
      1,
      `one decoded state at ${address.toString(16)}`,
    );
    return states[0];
  };
  const ramBytes = (graph, state) => {
    for (const byte of state.instruction.source_bytes) {
      assert.equal(byte.source, "ram");
      assert.equal("file_offset" in byte, false);
      const writer = graph.ram_writes[byte.write_index];
      assert.equal(writer.ram_offset, byte.ram_offset);
      assert.equal(writer.value, byte.value);
      assert.equal(graph.states[writer.state_index].status, "decoded");
    }
  };

  const flat = await graphAt([root(0x8000)]);
  assert.equal(flat.termination, "queue-exhausted");
  assert.deepEqual(
    flat.edges
      .filter((edge) => edge.kind === "call")
      .map((edge) => edge.target_address),
    [0x7e2000, 0x9000, 0x7e2010],
  );
  assert.deepEqual(
    flat.edges
      .filter((edge) => edge.kind === "return")
      .map((edge) => edge.target_address),
    [0x7e2004, 0x7e2007, 0x8074],
  );
  assert.equal(decoded(flat, 0x8074).context.m, false);
  for (const address of [
    0x7e2000, 0x7e2004, 0x7e2007, 0x7e2010, 0x7e2012, 0x7e2015,
  ])
    ramBytes(flat, decoded(flat, address));
  assert.deepEqual(
    flat.states
      .filter((state) => state.status === "decoded")
      .flatMap((state) => state.data_reads)
      .filter((byte) => byte.source === "rom")
      .map((byte) => byte.file_offset),
    [
      ...Array.from({ length: 8 }, (_, index) => 512 + 0xc00 + index),
      ...Array.from({ length: 6 }, (_, index) => 512 + 0xc10 + index),
    ],
  );

  const mirror = await graphAt([root(0x8100)]);
  assert.equal(mirror.indirect_pointers[0].target_address, 0x800420);
  assert.deepEqual(
    mirror.indirect_pointers[0].source_bytes.map((byte) => [
      byte.cpu_address,
      byte.ram_offset,
      byte.value,
    ]),
    [
      [0x800502, 0x502, 0x20],
      [0x800503, 0x503, 4],
    ],
  );
  assert.equal(mirror.edges.filter((edge) => edge.kind === "return").length, 2);
  for (const address of [0x800400, 0x800403, 0x800420])
    ramBytes(mirror, decoded(mirror, address));

  for (const [start, opcode, destination, sourceOffsets] of [
    [0x8200, "MVN", 0x7e2200, [0xc20, 0xc21, 0xc22, 0xc23, 0xc24]],
    [0x8240, "MVP", 0x7f2300, [0xc24, 0xc23, 0xc22, 0xc21, 0xc20]],
  ]) {
    const graph = await graphAt([
      root(start, { e: false, m: false, x: false }),
    ]);
    const moves = graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === opcode,
    );
    assert.equal(moves.length, 5);
    assert.deepEqual(
      moves.map((state) => state.data_reads[0].file_offset),
      sourceOffsets.map((offset) => 512 + offset),
    );
    assert.equal(
      graph.edges.filter((edge) => edge.kind === "block-repeat").length,
      4,
    );
    assert.deepEqual(moves.at(-1).facts_after.a_low, 255);
    assert.deepEqual(moves.at(-1).facts_after.a_high, 255);
    for (const state of moves)
      assert.deepEqual(graph.ram_writes[state.ram_writes[0]].source, {
        kind: "data",
        read_index: 0,
      });
    ramBytes(graph, decoded(graph, destination));
    assert.equal(decoded(graph, start + 16).instruction.mnemonic, "STP");
  }

  const wrap = await graphAt([root(0x8280)]);
  const wrapMoves = wrap.states.filter(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "MVN",
  );
  assert.deepEqual(
    wrapMoves.map((state) => state.data_reads[0].ram_offset),
    [255, 0],
  );
  assert.equal(wrapMoves.at(-1).facts_after.a_high, 255);
  assert.equal(wrapMoves.at(-1).facts_after.x_value, 1);
  assert.equal(decoded(wrap, 0x7e0010).instruction.mnemonic, "NOP");
  assert.equal(decoded(wrap, 0x7e0011).instruction.mnemonic, "RTL");

  const paths = await graphAt([root(0x8300)]);
  const versions = decodedAt(paths, 0x7e0400);
  assert.equal(versions.length, 2);
  assert.equal(
    new Set(versions.map((state) => state.facts.ram_version)).size,
    2,
  );
  assert.deepEqual(
    versions
      .map((state) => state.instruction.flow.targets[0])
      .sort((a, b) => a - b),
    [0x9000, 0x9010],
  );
  assert.equal(paths.edges.filter((edge) => edge.kind === "return").length, 4);
  for (const state of versions) ramBytes(paths, state);

  const modified = await graphAt([root(0x8400)]);
  const revisions = decodedAt(modified, 0x7e2400);
  assert.deepEqual(
    revisions.map((state) => state.instruction.mnemonic),
    ["JSL", "STP"],
  );
  assert.notEqual(
    revisions[0].instruction.source_bytes[0].write_index,
    revisions[1].instruction.source_bytes[0].write_index,
  );
  assert.equal(
    modified.edges.find((edge) => edge.kind === "return").target_address,
    0x7e2404,
  );

  const blocked = await graphAt(
    [0x8500, 0x8540, 0x8580, 0x85c0, 0x8600, 0x8640].map((address) =>
      root(address),
    ),
  );
  assert.equal(blocked.call_frames.length, 0);
  const failed = blocked.states.filter((state) => state.status === "frontier");
  assert.equal(failed.length, 6);
  assert.ok(failed.every((state) => state.reason === "unmapped-source"));
  assert.deepEqual(
    failed.map((state) => state.source_bytes.length).sort(),
    [0, 0, 0, 0, 1, 2],
  );
  const incremented = failed.find((state) => state.source_bytes.length === 1);
  assert.equal(incremented.source_bytes[0].value, 0xdc);
  assert.equal(
    blocked.ram_writes[incremented.source_bytes[0].write_index].source.kind,
    "read-modify-write",
  );
  assert.equal(decoded(blocked, 0x7e2600).instruction.mnemonic, "NOP");
  const unknown = failed.find((state) => state.message.includes("after write"));
  assert.ok(unknown, "unknown overwrite retains a writer reason");

  const boundaries = await graphAt(
    [0x8700, 0x8740, 0x8780].map((address) => root(address)),
  );
  assert.deepEqual(
    decoded(boundaries, 0x00ffff).instruction.source_bytes.map((byte) =>
      "source" in byte
        ? [byte.cpu_address, byte.source, byte.ram_offset, byte.value]
        : [byte.cpu_address, "rom", byte.file_offset, byte.value],
    ),
    [
      [0xffff, "rom", 512 + 0x7fff, 0xa9],
      [0, "ram", 0, 0x42],
    ],
  );
  assert.deepEqual(
    decoded(boundaries, 0x7effff).instruction.source_bytes.map((byte) => [
      byte.cpu_address,
      byte.ram_offset,
    ]),
    [
      [0x7effff, 65535],
      [0x7e0000, 0],
    ],
  );
  const io = boundaries.states.find((state) => state.status === "frontier");
  assert.equal(io.address, 0x1fff);
  assert.equal(io.source_bytes.length, 1);
  assert.equal(io.source_bytes[0].ram_offset, 0x1fff);

  const overlap = await graphAt([
    root(0x8800, { e: false, m: false, x: false }),
  ]);
  const overlapMoves = overlap.states.filter(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "MVN",
  );
  assert.equal(overlapMoves.length, 2);
  assert.equal(
    overlapMoves[1].data_reads[0].write_index,
    overlapMoves[0].ram_writes[0],
  );
  assert.equal(decoded(overlap, 0x7e0302).instruction.mnemonic, "STP");

  const changingMove = await graphAt([root(0x8840)]);
  const refetched = decodedAt(changingMove, 0x7e0500);
  assert.equal(refetched.length, 2);
  assert.deepEqual(
    refetched.map((state) => state.instruction.source_bytes[2].value),
    [0, 0x7e],
  );
  assert.equal(refetched[0].data_reads[0].source, "rom");
  assert.equal(refetched[1].data_reads[0].source, "ram");
  assert.equal(refetched[1].data_reads[0].value, null);
  assert.ok(
    changingMove.states.some(
      (state) => state.status === "frontier" && state.address === 0x7e0503,
    ),
  );

  const budget = await graphAt([
    root(0x8900, { e: false, m: false, x: false }),
  ]);
  assert.equal(budget.termination, "work-limit");
  assert.deepEqual(budget.coverage, {
    examined_states: 4096,
    decoded_states: 4096,
    dma_states: 0,
    hdma_states: 0,
    interrupt_states: 0,
    mode_states: 0,
    stack_states: 0,
    prefetch_states: 0,
    pending_states: 1,
    frontier_states: 0,
    unresolved_edges: 0,
    excluded_edges: 0,
  });
  assert.equal(budget.ram_writes.length, 4093);
  assert.equal(budget.ram_versions.length, 4093);
  const pending = budget.states.at(-1);
  assert.equal(pending.status, "pending");
  assert.equal(pending.address, 0x8909);
  assert.equal("instruction" in pending, false);
  assert.equal(pending.facts.a_low + pending.facts.a_high * 256, 65535 - 4093);
  assert.equal(
    budget.states.some((state) => state.address === 0x890c),
    false,
  );

  const unknownMove = await graphAt([
    root(0x8940, { e: false, m: false, x: false }),
    root(0x8980),
  ]);
  const unknownSteps = unknownMove.states.filter(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "MVN",
  );
  assert.equal(unknownSteps.length, 2);
  assert.equal(unknownSteps[0].data_reads.length, 0);
  assert.equal(
    unknownMove.ram_writes[unknownSteps[0].ram_writes[0]].value,
    null,
  );
  assert.deepEqual(
    unknownSteps[1].ram_invalidations.map(({ start, end }) => [start, end]),
    [[0, 0x100]],
  );
  // Widening X does not undo the Y-high zero established by its byte mode.
  const survived = decodedAt(unknownMove, 0x7e2800);
  assert.equal(survived.length, 1);
  assert.equal(survived[0].instruction.mnemonic, "STP");
  assert.equal(survived[0].instruction.source_bytes[0].source, "ram");
  assert.equal(survived[0].instruction.source_bytes[0].value, 0xdb);
  assert.equal(
    unknownMove.states.filter((state) => state.status === "frontier").length,
    1,
  );
  const unknownCount = await graphAt(
    [root(0x89c0, { e: false, m: false, x: false })],
    { max_work_items: 4 },
  );
  assert.deepEqual(
    unknownCount.edges
      .filter((edge) => edge.from_state === 2)
      .map((edge) => [edge.kind, edge.target_address]),
    [
      ["block-repeat", 0x89c6],
      ["fallthrough", 0x89c9],
    ],
  );
  assert.equal(unknownCount.states[2].facts_after.a_low, null);
  assert.equal(unknownCount.states[2].facts_after.a_high, null);

  const alias = await graphAt([root(0x8a00), root(0x8a40)]);
  assert.equal(alias.call_frames.length, 2);
  const aliasCalls = alias.states.filter(
    (state) =>
      state.status === "stack-step" && state.stack_result?.kind === "call",
  );
  assert.deepEqual(
    aliasCalls
      .map((state) => {
        const edge = alias.edges.find(
          (edge) => edge.from_state === state.index && edge.kind === "call",
        );
        assert.notEqual(edge.frame_index, null);
        return [
          state.address,
          edge.target_address,
          edge.admission,
          state.stack_instruction.source_bytes.at(-1).value,
        ];
      })
      .sort((a, b) => a[0] - b[0]),
    [
      [0x7e1fed, 0x7e9000, "followed", 0x7e],
      [0x7e1fee, null, "unresolved", 0x1f],
    ],
  );

  assert.deepEqual(await readFile(path), bytes);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Synthetic authenticated ROM-to-WRAM code, calls/returns, mirrors, path versions, self-modification and bounded byte-step MVN/MVP through the public workflow; no observed hardware execution or whole-game compatibility claim.",
  };
}
