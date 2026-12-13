import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored WRAM-port programs and literal CPU/physical expectations, independent of production helpers. */
export async function verifyPackageSnesWramPort(invoke, workspace) {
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
  const port = (offset) => [
    ...store(0x2181, offset & 255),
    ...store(0x2182, (offset >>> 8) & 255),
    ...store(0x2183, offset >>> 16),
  ];
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const setX = (register, value) => [
    0xa2,
    value,
    0x8e,
    register & 255,
    register >>> 8,
  ];
  put(0x8c00, [0x22, 0, 0x90, 0, 0x6b]);
  put(0x8a00, [
    0xa9,
    0x6b,
    0,
    0x8f,
    0,
    0x31,
    0x7e,
    ...setX(0x2181, 0),
    ...setX(0x2182, 0x31),
    ...setX(0x2183, 0),
    0xec,
    0x80,
    0x21,
    ...setX(0x2180, 0x6b),
    ...call(0x7e3101),
    0xdb,
  ]);
  const copy = Array.from({ length: 5 }, (_, index) => [
    0xaf,
    index,
    0x8c,
    0,
    0x8f,
    0x80,
    0x21,
    0x80,
  ]).flat();
  put(0x8000, [...port(0x3000), ...copy, ...call(0x7e3000), 0xdb]);
  put(0x9000, [0x6b]);
  put(0x8100, [
    ...store(0x7e3100, 0x6b),
    ...port(0x3100),
    0xad,
    0x80,
    0x21,
    0x8f,
    0x80,
    0x21,
    0x80,
    ...call(0x7e3101),
    0xdb,
  ]);
  put(0x8200, [
    ...port(0x3ffff),
    ...store(0x2180, 0xea),
    ...store(0x2180, 0x6b),
    ...call(0x7e0000),
    0xdb,
  ]);
  put(0x8240, [
    ...store(0x2181, 0xff),
    0xad,
    0x80,
    0x21,
    ...store(0x2182, 0x35),
    ...store(0x2183, 0),
    ...store(0x2180, 0x6b),
    ...call(0x7e3500),
    0xdb,
  ]);
  put(0x8300, [
    ...setX(0x2181, 0),
    ...setX(0x2182, 0x31),
    ...setX(0x2183, 0),
    0xad,
    0x7f,
    0x21,
    ...setX(0x2181, 0),
    ...setX(0x2180, 0x6b),
    ...call(0x7e3100),
    0xdb,
  ]);
  put(0x8340, [
    ...setX(0x2181, 0),
    ...setX(0x2182, 0x31),
    ...setX(0x2183, 0),
    0xa2,
    0x6b,
    0x8a,
    0x8d,
    0x80,
    0x21,
    ...call(0x7e3100),
    0xdb,
  ]);
  put(0x8380, [0xa9, 0x34, 0x12, 0x8d, 0x80, 0x21, 0xdb]);
  put(0x8400, [
    ...store(0x2181, 0),
    ...store(0x2183, 0),
    0x2c,
    0x10,
    0x42,
    0x30,
    4,
    0xa9,
    0x31,
    0x80,
    2,
    0xa9,
    0x32,
    0x8d,
    0x82,
    0x21,
    ...store(0x2180, 0x6b),
    ...call(0x7e3100),
    0xdb,
  ]);
  put(0x8500, [...call(0x9100), ...call(0x7e3300), 0xdb]);
  put(0x8540, [...call(0x9140), 0xdb]);
  put(0x9100, [...port(0x3300), ...store(0x2180, 0x6b), 0x6b]);
  put(0x9140, [...port(0x1fee), ...store(0x2180, 0), 0x6b]);
  put(0x8600, [...store(0x7e3100, 0), ...port(0x3100), 0x6c, 0x80, 0x21]);
  put(0x8640, [...port(0x3100), 0x6c, 0x7f, 0x21]);
  put(0x8680, [...port(0x3100), 0x7c, 0, 0]);
  put(0x8700, [
    ...store(0x7e3500, 0x6b),
    ...port(0x3500),
    0xee,
    0x80,
    0x21,
    ...call(0x7e3500),
    0xdb,
  ]);
  put(0x8740, [
    ...store(0x7e3500, 0x6b),
    ...store(0x2180, 0),
    ...call(0x7e3500),
    0xdb,
  ]);
  put(0x8780, [...store(0x7e2180, 0x6b), ...call(0x7e2180), 0xdb]);
  put(0x87c0, [
    ...store(0x7e3500, 0x6b),
    ...port(0x3500),
    0x1b,
    0x68,
    0x8d,
    0x80,
    0x21,
    ...call(0x7e3500),
    0xdb,
  ]);
  put(0x9200, [
    ...port(0x4000),
    0xa9,
    0xea,
    ...Array.from({ length: 4096 }, () => [0x8d, 0x80, 0x21]).flat(),
  ]);
  const path = join(workspace, "literal-wram-port.smc");
  await writeFile(path, bytes);
  const digest = createHash("sha256").update(bytes).digest("hex");
  let workflows = 0;
  const root = (address, cpu = { e: false, m: true, x: true }) => ({
    address,
    initial_cpu: cpu,
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
  });
  const run = async (roots) => {
    const evidence = await invoke("discover-snes-code", { path, roots });
    workflows++;
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.deepEqual(evidence.parameters.roots, roots);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    const check = (byte) => {
      if (byte.source === "ram" || byte.source === "wram-port") {
        if (byte.write_index === null) assert.equal(byte.value, null);
        else {
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
        }
      } else if (byte.source === "unavailable") assert.equal(byte.value, null);
      else assert.equal(bytes[byte.file_offset], byte.value);
    };
    for (const state of graph.states) {
      if (state.status === "decoded") {
        state.instruction.source_bytes.forEach(check);
        state.data_reads.forEach(check);
        state.data_pointer?.source_bytes.forEach(check);
      } else if (state.status === "frontier") state.source_bytes.forEach(check);
    }
    graph.indirect_pointers.forEach((pointer) =>
      pointer.source_bytes.forEach(check),
    );
    return graph;
  };
  const at = (graph, address) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
  const portFacts = (facts) => [
    facts.wram_address_low,
    facts.wram_address_mid,
    facts.wram_address_high,
  ];

  const copied = await run([root(0x8000)]);
  assert.equal(copied.termination, "queue-exhausted");
  assert.deepEqual(
    copied.edges
      .filter((edge) => edge.kind === "call")
      .map((edge) => edge.target_address),
    [0x7e3000, 0x9000],
  );
  assert.equal(copied.edges.filter((edge) => edge.kind === "return").length, 2);
  const writes = copied.states
    .filter((state) => state.status === "decoded")
    .flatMap((state) => state.io_writes);
  assert.equal(writes.length, 8);
  assert.deepEqual(
    writes
      .slice(3)
      .map((event) => [
        event.cpu_address,
        copied.ram_writes[event.ram_write_index].ram_offset,
      ]),
    Array.from({ length: 5 }, (_, index) => [0x802180, 0x3000 + index]),
  );
  assert.deepEqual(portFacts(at(copied, 0x7e3000)[0].facts), [5, 0x30, 0]);

  const read = await run([
    root(0x8100),
    root(0x8a00, { e: false, m: false, x: true }),
  ]);
  const loaded = at(read, 0x8118)[0];
  assert.deepEqual(loaded.data_reads[0], {
    source: "wram-port",
    cpu_address: 0x2180,
    ram_offset: 0x3100,
    write_index: 0,
    value: 0x6b,
    reason: null,
  });
  assert.deepEqual(portFacts(loaded.facts_after), [1, 0x31, 0]);
  assert.equal(at(read, 0x7e3101)[0].instruction.mnemonic, "RTL");
  const compared = at(read, 0x8a16)[0];
  assert.equal(compared.data_reads.length, 1);
  assert.equal(compared.data_reads[0].source, "wram-port");
  assert.equal(compared.data_reads[0].value, 0x6b);
  assert.deepEqual(portFacts(compared.facts_after), [1, 0x31, 0]);
  assert.equal(at(read, 0x8a1b)[0].io_writes.length, 1);
  assert.equal(at(read, 0x7e3101).length, 2);

  const wrap = await run([root(0x8200), root(0x8240)]);
  assert.deepEqual(
    wrap.ram_writes
      .map((byte) => [byte.ram_offset, byte.value])
      .sort((a, b) => a[0] - b[0]),
    [
      [0, 0x6b],
      [0x3500, 0x6b],
      [0x1ffff, 0xea],
      ...wrap.ram_writes
        .filter((byte) => byte.source.kind === "stack")
        .map((byte) => [byte.ram_offset, byte.value]),
    ].sort((a, b) => a[0] - b[0]),
  );
  assert.equal(at(wrap, 0x7e0000)[0].instruction.mnemonic, "RTL");
  assert.equal(at(wrap, 0x7e3500)[0].instruction.mnemonic, "RTL");
  const partial = wrap.states.find(
    (state) => state.status === "decoded" && state.address === 0x8246,
  );
  assert.deepEqual(portFacts(partial.facts_after), [0, null, null]);

  const widths = await run([
    root(0x8300, { e: false, m: null, x: true }),
    root(0x8340, { e: false, m: null, x: true }),
    root(0x8380, { e: false, m: false, x: true }),
  ]);
  for (const state of at(widths, 0x830f)) {
    assert.deepEqual(portFacts(state.facts_after), [
      state.context.m ? 0 : 1,
      0x31,
      0,
    ]);
    assert.equal(state.data_reads.length, state.context.m ? 1 : 2);
  }
  const word = at(widths, 0x8383)[0];
  assert.deepEqual(portFacts(word.facts_after), [0x12, null, null]);
  assert.deepEqual(
    word.io_writes.map((event) => [event.cpu_address, event.ram_write_index]),
    [
      [0x2180, null],
      [0x2181, null],
    ],
  );
  for (const possible of at(widths, 0x8352))
    assert.deepEqual(
      possible.io_writes.map((event) => [event.definite, event.value]),
      possible.context.m
        ? [[true, 0x6b]]
        : [
            [true, 0x6b],
            [true, 0],
          ],
    );
  const transferWidth = widths.states.find(
    (s) => s.status === "mode-condition" && s.address === 0x8351,
  );
  assert.equal(transferWidth.cause, "register-width");
  assert.equal(transferWidth.flag, "m");
  assert.deepEqual(
    transferWidth.source_bytes.map((b) => b.value),
    [0x8a],
  );
  assert.equal(at(widths, 0x8352).length, 2);
  assert.equal(at(widths, 0x7e3100).length, 4);

  const paths = await run([root(0x8400)]);
  const stores = paths.states.filter(
    (state) =>
      state.status === "decoded" &&
      state.io_writes.some((event) => event.cpu_address === 0x2180),
  );
  assert.equal(stores.length, 2);
  assert.deepEqual(
    stores.map((state) => state.facts.wram_address_mid).sort(),
    [0x31, 0x32],
  );
  assert.equal(at(paths, 0x7e3100).length, 1);
  assert.equal(
    paths.states.filter(
      (state) => state.status === "frontier" && state.address === 0x7e3100,
    ).length,
    1,
  );

  const calls = await run([root(0x8500), root(0x8540)]);
  assert.equal(at(calls, 0x8508)[0].instruction.mnemonic, "STP");
  assert.equal(at(calls, 0x8544).length, 0);
  assert.ok(
    calls.edges.some(
      (edge) =>
        edge.kind === "call-continuation" && edge.admission === "unresolved",
    ),
  );
  assert.equal(at(calls, 0x7e3300)[0].instruction.mnemonic, "RTL");

  const pointers = await run([root(0x8600), root(0x8640), root(0x8680)]);
  // The byte-sized unknown X now selects each real RAM table pair separately.
  const indexedPointers = pointers.indirect_pointers.filter(
    (pointer) => pointers.states[pointer.state_index].address === 0x8692,
  );
  assert.equal(pointers.indirect_pointers.length, 258);
  assert.equal(indexedPointers.length, 256);
  assert.deepEqual(
    indexedPointers
      .map((pointer) => pointers.states[pointer.state_index].facts.x_value)
      .sort((a, b) => a - b),
    Array.from({ length: 256 }, (_, index) => index),
  );
  for (const pointer of indexedPointers) {
    const state = pointers.states[pointer.state_index];
    assert.deepEqual(
      pointer.source_bytes.map((byte) => [byte.cpu_address, byte.source]),
      [
        [state.facts.x_value, "ram"],
        [state.facts.x_value + 1, "ram"],
      ],
    );
    assert.deepEqual(portFacts(state.facts_after), [0, 0x31, 0]);
  }
  assert.ok(
    pointers.indirect_pointers.every(
      (pointer) => pointer.target_address === null,
    ),
  );
  assert.deepEqual(
    portFacts(at(pointers, 0x8618)[0].facts_after),
    [1, 0x31, 0],
  );
  assert.deepEqual(
    portFacts(at(pointers, 0x8652)[0].facts_after),
    [1, 0x31, 0],
  );
  const completePointer = pointers.indirect_pointers.find(
    (pointer) => pointers.states[pointer.state_index].address === 0x8652,
  );
  assert.deepEqual(
    completePointer.source_bytes.map((byte) => byte.cpu_address),
    [0x217f, 0x2180],
  );
  assert.equal(completePointer.source_bytes[1].source, "wram-port");
  assert.equal(completePointer.source_bytes[1].ram_offset, 0x3100);
  assert.equal(completePointer.source_bytes[1].value, null);
  assert.deepEqual(
    portFacts(at(pointers, 0x8692)[0].facts_after),
    [0, 0x31, 0],
  );

  const unknown = await run([
    root(0x8700),
    root(0x8740),
    root(0x8780),
    root(0x87c0),
  ]);
  assert.equal(
    unknown.states.filter((state) => state.status === "frontier").length,
    2,
  );
  const incrementedPort = unknown.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "INC",
  );
  assert.deepEqual(
    incrementedPort.data_reads.map((byte) => [
      byte.source,
      byte.ram_offset,
      byte.value,
    ]),
    [["wram-port", 0x3500, 0x6b]],
  );
  assert.equal(
    unknown.ram_writes[incrementedPort.io_writes[0].ram_write_index].ram_offset,
    0x3501,
  );
  assert.equal(
    unknown.ram_writes[incrementedPort.io_writes[0].ram_write_index].value,
    0x6c,
  );
  assert.equal(at(unknown, 0x7e3500)[0].instruction.mnemonic, "RTL");
  assert.equal(at(unknown, 0x7e2180)[0].instruction.mnemonic, "RTL");
  const unselectedPortWrite = at(unknown, 0x8748)[0];
  assert.deepEqual(
    unselectedPortWrite.ram_invalidations.map(({ start, end }) => [start, end]),
    [[0, 0x20000]],
  );
  assert.equal(unselectedPortWrite.io_writes[0].ram_write_index, null);
  assert.equal(unselectedPortWrite.facts.frame_index, null);
  assert.equal(unselectedPortWrite.facts_after.frame_index, null);

  const budget = await run([root(0x9200)]);
  assert.equal(budget.termination, "work-limit");
  assert.equal(budget.coverage.examined_states, 4096);
  assert.equal(budget.ram_writes.length, 4089);
  assert.equal(budget.states.at(-1).status, "pending");
  assert.deepEqual(portFacts(budget.states.at(-1).facts), [0xf9, 0x4f, 0]);
  assert.deepEqual(await readFile(path), bytes);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Synthetic WRAM-port copies, read/write side effects, partial addresses, aliases and calls through the public source workflow; DMA and hardware execution remain unverified.",
  };
}
