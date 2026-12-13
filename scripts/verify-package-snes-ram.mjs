import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal RAM-pointer programs and physical expectations, independent of production address/data helpers. */
export async function verifyPackageSnesRam(invoke, workspace) {
  const bytes = snesCartridgeFixture("headered");
  const put = (address, code) =>
    bytes.set(
      code,
      512 + (address >>> 16) * 0x8000 + ((address & 65535) - 0x8000),
    );
  put(0x8000, [0xa9, 0, 0x85, 0x20, 0xa9, 0x81, 0x85, 0x21, 0x6c, 0x20, 0]);
  put(0x8020, [0xa9, 0x20, 0x81, 0x8d, 0x20, 0, 0x6c, 0x20, 0]);
  put(
    0x8040,
    [
      0xa9, 0x30, 0x8f, 0x30, 0, 0x7e, 0xa9, 0x81, 0x8f, 0x31, 0, 0x80, 0xa9, 1,
      0x8f, 0x32, 0, 0x7e, 0xdc, 0x30, 0,
    ],
  );
  put(
    0x8060,
    [0x4b, 0xab, 0xa2, 2, 0xbd, 0, 0x90, 0x8f, 0x40, 0, 0x7e, 0x6c, 0x40, 0],
  );
  put(0x9002, [0x40, 0x81]);
  put(
    0x8080,
    [
      0xa9, 0x50, 0x81, 0x8f, 0x50, 0, 0x7e, 0xe2, 0x20, 0xa9, 0x60, 0xc2, 0x20,
      0x8f, 0x60, 0, 0x7e, 0xaf, 0x50, 0, 0x7e, 0x8f, 0x70, 0, 0x7e, 0x6c, 0x70,
      0,
    ],
  );
  put(
    0x80c0,
    [
      0xa9, 0x81, 0x85, 0x21, 0x24, 0xfc, 0xd0, 8, 0xa9, 0x80, 0x85, 0x20, 0xa9,
      0, 0x80, 6, 0xa9, 0xa0, 0x85, 0x20, 0xa9, 0, 0x6c, 0x20, 0,
    ],
  );
  for (const address of [
    0x8100, 0x8120, 0x8140, 0x8150, 0x8170, 0x8180, 0x81a0, 0x018130,
  ])
    put(address, [0xdb]);
  put(0x8300, [0x20, 0, 0x84, 0xa2, 2, 0xfc, 0x80, 0, 0xa9, 0x55, 0xdb]);
  put(0x8400, [0xa9, 0x40, 0x84, 0x8f, 0x82, 0, 0x7e, 0xe2, 0x20, 0x60]);
  put(0x8440, [0xda, 0xa2, 4, 0xfa, 0x60]);
  const seed = [0xa9, 0, 0x8f, 0x20, 0, 0x7e, 0xa9, 0x85, 0x8f, 0x21, 0, 0x7e];
  put(0x8500, [0xdb]);
  put(0x8320, [...seed, 0xad, 0, 0x21, 0x8f, 0x20, 0, 0x7e, 0x6c, 0x20, 0]);
  put(0x8340, [...seed, 0x8d, 0x34, 0x12, 0x6c, 0x20, 0]);
  put(0x8360, [...seed, 0xa9, 1, 0x8f, 0x0b, 0x42, 0, 0x6c, 0x20, 0]);
  put(0x8380, [...seed, 0xdc, 0x20, 0]);
  put(0x83a0, [0x6c, 0x20, 0]);
  put(0x83c0, [...seed, 0x28, 0x8f, 0x20, 0, 0x7e, 0x6c, 0x20, 0]);
  for (const [address, table] of [
    [0x8600, 0x1200],
    [0x8620, 0x1300],
    [0x8640, 0x1300],
  ])
    put(address, [
      0xa2,
      2,
      0xa9,
      0x70,
      0x95,
      0xfe,
      0xa9,
      0x86,
      0x95,
      0xff,
      0x6c,
      table & 255,
      table >>> 8,
    ]);
  put(0x8670, [0xdb]);
  put(
    0x8680,
    [
      0xa9, 0, 0x12, 0x5b, 0xe2, 0x20, 0xa9, 0x70, 0x85, 0x20, 0xa9, 0x86, 0x85,
      0x21, 0x6c, 0x20, 0x12,
    ],
  );
  put(
    0x86c0,
    [
      0xa9, 0x7e, 0x48, 0xab, 0xa9, 0x70, 0x8d, 0x20, 0, 0xa9, 0x86, 0x8d, 0x21,
      0, 0x6c, 0x20, 0,
    ],
  );
  put(
    0x0186e0,
    [
      0xa9, 0x70, 0x8f, 0x20, 0, 0x7e, 0xa9, 0x86, 0x8f, 0x21, 0, 0x7e, 0x6c,
      0x20, 0,
    ],
  );
  put(0x018670, [0xdb]);
  put(
    0x8700,
    [
      0xa9, 0x70, 0x81, 0x8f, 0xff, 0xff, 0x7f, 0xaf, 0xff, 0xff, 0x7f, 0x8f,
      0x20, 0, 0x7e, 0x6c, 0x20, 0,
    ],
  );
  put(
    0x8720,
    [
      0xa9, 0x70, 0x81, 0x8d, 0xff, 0xff, 0xad, 0xff, 0xff, 0x8f, 0x20, 0, 0x7e,
      0x6c, 0x20, 0,
    ],
  );
  put(
    0x8740,
    [
      0xa2, 1, 0xa9, 0x70, 0x81, 0x9d, 0xff, 0xff, 0xbd, 0xff, 0xff, 0x8f, 0x20,
      0, 0x7e, 0x6c, 0x20, 0,
    ],
  );
  put(0x8780, [0xa9, 0, 0x8f, 0x20, 0, 0x7e, 0x80, 0xfa]);
  put(
    0x8790,
    [
      0xa9, 0x70, 0x8f, 0x20, 0, 0x7e, 0xa9, 0x81, 0x8f, 0x21, 0, 0x7e, 0x20,
      0xd0, 0x87, 0x6c, 0x20, 0,
    ],
  );
  put(0x87d0, [0x08, 0x18, 0x28, 0x60]);
  put(
    0x8800,
    [0xa2, 0x80, 0x86, 0x20, 0xa0, 0x88, 0x84, 0x21, 0x64, 0x22, 0xdc, 0x20, 0],
  );
  put(0x8880, [0xdb]);
  put(
    0x018800,
    [0xa2, 2, 0xa9, 0x40, 0x88, 0x8f, 0x82, 0, 0x7e, 0xfc, 0x80, 0, 0xdb],
  );
  put(0x018840, [0x60]);
  put(0x88a0, [0xa2, 0, 0xfc, 0xef, 1, 0xdb, 0xdb]);
  put(
    0x8a00,
    [
      0xa9, 0x34, 0x12, 0x5b, 0x0b, 0xa9, 0x78, 0x56, 0x5b, 0x2b, 0xe2, 0x20,
      0xa9, 0x80, 0x85, 0x20, 0xa9, 0x8b, 0x85, 0x21, 0x6c, 0x54, 0x12,
    ],
  );
  put(
    0x8a40,
    [
      0xa9, 0x90, 0x8b, 0x48, 0xe2, 0x20, 0xa9, 0x11, 0x68, 0x8f, 0x20, 0, 0x7e,
      0xc2, 0x20, 0x8f, 0x30, 0, 0x7e, 0x6c, 0x30, 0,
    ],
  );
  put(
    0x8a80,
    [
      0xa0, 0xa0, 0x8b, 0x5a, 0xa0, 0x34, 0x12, 0x7a, 0x8c, 0x40, 0, 0x6c, 0x40,
      0,
    ],
  );
  put(
    0x8ac0,
    [
      0x8b, 0xa9, 0, 0x48, 0xab, 0xab, 0xa9, 0xb0, 0x8d, 0x50, 0, 0xa9, 0x8b,
      0x8d, 0x51, 0, 0x6c, 0x50, 0,
    ],
  );
  put(
    0x8b00,
    [
      0xa9, 0xc0, 0x8b, 0xe2, 0x20, 0x68, 0xc2, 0x20, 0x8f, 0x60, 0, 0x7e, 0x6c,
      0x60, 0,
    ],
  );
  put(
    0x8b20,
    [
      0xa2, 0x44, 0xda, 0xa9, 0x77, 0x8f, 0xf0, 0x1f, 0x7e, 0xfa, 0x8e, 0x70, 0,
      0xa9, 0x8b, 0x8d, 0x71, 0, 0x6c, 0x70, 0,
    ],
  );
  put(
    0x8b40,
    [
      0xa9, 0xc0, 0x48, 0x68, 0x8f, 0x80, 0, 0x7e, 0xa9, 0x8b, 0x8f, 0x81, 0,
      0x7e, 0x6c, 0x80, 0,
    ],
  );
  put(0x8b60, [0xf4, 0xc0, 0x8b, 0x2b, 0xa9, 0x80, 0x85, 0x20, 0x6c, 0x20, 0]);
  for (const address of [0x8b80, 0x8b90, 0x8ba0, 0x8bb0, 0x8bc0])
    put(address, [0xdb]);
  const path = join(workspace, "literal-snes-ram-pointers.smc"),
    sources = new Map([[path, bytes]]);
  await writeFile(path, bytes);
  let workflows = 0;
  const run = async (query, selectedPath = path) => {
    const source = sources.get(selectedPath),
      evidence = await invoke("discover-snes-code", {
        path: selectedPath,
        ...query,
      });
    workflows++;
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(source).digest("hex"),
    );
    if (query.roots !== undefined)
      assert.deepEqual(evidence.parameters.roots, query.roots);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    const check = (byte) => {
      if (byte.source === "rom" || byte.source === undefined)
        assert.equal(source[byte.file_offset], byte.value);
      else if (byte.source === "ram") {
        if (byte.write_index === null) assert.equal(byte.value, null);
        else {
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
        }
      } else assert.equal(byte.value, null);
    };
    for (const state of graph.states)
      if (state.status === "decoded") {
        state.instruction.source_bytes.forEach(check);
        state.data_reads.forEach(check);
      }
    for (const pointer of graph.indirect_pointers)
      pointer.source_bytes.forEach(check);
    for (const edge of graph.edges)
      if (edge.admission === "followed")
        assert.equal(graph.states[edge.to_state].address, edge.target_address);
    return graph;
  };
  const root = (address, extra = {}) => ({
    address,
    initial_cpu: { e: false, m: true, x: true },
    initial_stack_pointer: 0x1ff0,
    ...extra,
  });
  const at = (graph, address) => {
    const state = graph.states.find(
      (state) => state.address === address && state.status === "decoded",
    );
    assert.ok(state, `Missing CPU ${address.toString(16)}`);
    return state;
  };
  const targets = (graph) =>
    graph.indirect_pointers.map((pointer) => pointer.target_address);
  const reset = await run({});
  assert.deepEqual(targets(reset), [0x8100]);
  assert.equal(reset.states[0].facts.d_value, 0);
  assert.equal(reset.states[0].facts.dbr_value, 0);
  assert.deepEqual(
    reset.indirect_pointers[0].source_bytes.map((byte) => [
      byte.source,
      byte.cpu_address,
      byte.ram_offset,
      byte.value,
    ]),
    [
      ["ram", 0x20, 0x20, 0],
      ["ram", 0x21, 0x21, 0x81],
    ],
  );
  assert.deepEqual(
    reset.ram_writes.map((write) => graphAddress(reset, write.state_index)),
    [0x8002, 0x8006],
  );
  const unknownReset = await run({
    roots: [
      { address: "reset", initial_direct_page: null, initial_data_bank: null },
    ],
  });
  assert.deepEqual(targets(unknownReset), [null]);
  assert.equal(unknownReset.states[0].facts.d_value, null);
  assert.equal(unknownReset.states[0].facts.dbr_value, null);
  const word = await run({
    roots: [
      root(0x8020, {
        initial_cpu: { e: false, m: false, x: true },
        initial_data_bank: 0,
      }),
    ],
  });
  assert.deepEqual(targets(word), [0x8120]);
  assert.deepEqual(
    word.ram_writes.map((write) => [
      write.byte_index,
      write.value,
      write.definite,
    ]),
    [
      [0, 0x20, true],
      [1, 0x81, true],
    ],
  );
  const long = await run({ roots: [root(0x8040)] });
  assert.deepEqual(targets(long), [0x018130]);
  assert.deepEqual(
    long.ram_writes.map((write) => [write.cpu_address, write.ram_offset]),
    [
      [0x7e0030, 0x30],
      [0x800031, 0x31],
      [0x7e0032, 0x32],
    ],
  );
  const copy = await run({
    roots: [root(0x8060, { initial_cpu: { e: false, m: false, x: true } })],
  });
  assert.deepEqual(targets(copy), [0x8140]);
  assert.equal(at(copy, 0x8064).facts.dbr_value, 0);
  assert.deepEqual(
    at(copy, 0x8064).data_reads.map((byte) => [
      byte.source,
      byte.cpu_address,
      byte.file_offset,
      byte.value,
    ]),
    [
      ["rom", 0x9002, 0x1202, 0x40],
      ["rom", 0x9003, 0x1203, 0x81],
    ],
  );
  const hidden = await run({
    roots: [root(0x8080, { initial_cpu: { e: false, m: false, x: true } })],
  });
  assert.deepEqual(targets(hidden), [0x8150]);
  assert.deepEqual(
    hidden.ram_writes
      .filter((write) => write.ram_offset === 0x60 || write.ram_offset === 0x61)
      .map((write) => write.value),
    [0x60, 0x81],
  );
  assert.deepEqual(
    at(hidden, 0x8091).data_reads.map((byte) => [
      byte.source,
      byte.ram_offset,
      byte.value,
    ]),
    [
      ["ram", 0x50, 0x50],
      ["ram", 0x51, 0x81],
    ],
  );
  const branches = await run({
    roots: [root(0x80c0, { initial_direct_page: 0 })],
  });
  assert.deepEqual(
    targets(branches).sort((a, b) => a - b),
    [0x8180, 0x81a0],
  );
  const joined = branches.states.filter((state) => state.address === 0x80d6);
  assert.equal(joined.length, 2);
  assert.deepEqual(
    joined.map((state) => state.facts.a_low),
    [0, 0],
  );
  assert.notEqual(joined[0].facts.ram_version, joined[1].facts.ram_version);
  const calls = await run({
    roots: [root(0x8300, { initial_cpu: { e: false, m: false, x: true } })],
  });
  assert.deepEqual(targets(calls), [0x8440]);
  assert.deepEqual(
    calls.edges
      .filter((edge) => edge.kind === "return" && edge.admission === "followed")
      .map((edge) => edge.target_address),
    [0x8303, 0x8308],
  );
  assert.equal(at(calls, 0x8308).instruction.length, 2);
  assert.equal(at(calls, 0x8308).facts.x_value, 2);
  assert.equal(
    calls.indirect_pointers[0].ram_version,
    at(calls, 0x8305).facts_after.ram_version,
  );
  const registers = await run({
    roots: [
      root(0x8800, { initial_direct_page: 0 }),
      root(0x018800, { initial_cpu: { e: false, m: false, x: true } }),
      root(0x88a0, { initial_stack_pointer: 0x1f0 }),
    ],
  });
  assert.deepEqual(
    targets(registers).sort((a, b) => a - b),
    [0x8880, 0x88a4, 0x018840],
  );
  assert.deepEqual(
    registers.ram_writes
      .filter((write) =>
        [0x8802, 0x8806, 0x8808].includes(
          graphAddress(registers, write.state_index),
        ),
      )
      .map((write) => [
        write.value,
        write.source.kind,
        write.source.register ?? null,
      ]),
    [
      [0x80, "register", "x"],
      [0x88, "register", "y"],
      [0, "zero", null],
    ],
  );
  const indexedBank = registers.indirect_pointers.find(
    (pointer) => registers.states[pointer.state_index].address === 0x018809,
  );
  assert.equal(indexedBank.base_address, 0x010082);
  const selfAliased = registers.indirect_pointers.find(
    (pointer) => registers.states[pointer.state_index].address === 0x88a2,
  );
  assert.deepEqual(
    selfAliased.source_bytes.map((byte) => byte.value),
    [0xa4, 0x88],
  );
  assert.equal(
    selfAliased.source_bytes.every(
      (byte) =>
        byte.source === "ram" &&
        registers.ram_writes[byte.write_index].source.kind === "stack",
    ),
    true,
  );
  assert.notEqual(
    selfAliased.ram_version,
    at(registers, 0x88a2).facts.ram_version,
  );
  const clobbers = await run({
    roots: [0x8320, 0x8340, 0x8360, 0x8380, 0x83a0, 0x83c0].map((address) =>
      root(address, address === 0x8340 ? {} : { initial_data_bank: 0 }),
    ),
  });
  assert.equal(clobbers.indirect_pointers.length, 9);
  const recovered = clobbers.indirect_pointers.filter(
    (p) => p.target_address !== null,
  );
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].target_address, 0x8585);
  assert.equal(clobbers.states[recovered[0].state_index].context.m, true);
  const pointerAt = (address) =>
    clobbers.indirect_pointers.find(
      (pointer) => clobbers.states[pointer.state_index].address === address,
    );
  const overwritten = pointerAt(0x8333).source_bytes[0];
  assert.equal(overwritten.source, "ram");
  assert.equal(overwritten.value, null);
  assert.notEqual(overwritten.write_index, null);
  assert.equal(pointerAt(0x834f).source_bytes[0].write_index, null);
  assert.equal(pointerAt(0x8372).source_bytes[0].write_index, null);
  assert.deepEqual(
    pointerAt(0x838c).source_bytes.map((byte) => byte.value),
    [0, 0x85, null],
  );
  for (const s of clobbers.states.filter(
    (s) => s.status === "decoded" && s.address === 0x83cd,
  ))
    assert.deepEqual(
      s.ram_writes.map((i) => [
        clobbers.ram_writes[i].value,
        clobbers.ram_writes[i].definite,
      ]),
      s.context.m
        ? [[0x85, true]]
        : [
            [0x85, true],
            [null, true],
          ],
    );
  const pages = await run({
    roots: [
      root(0x8600, {
        initial_cpu: { e: true },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0x1200,
      }),
      root(0x8620, { initial_direct_page: 0x1200 }),
      root(0x8640, {
        initial_cpu: { e: null, m: true, x: true },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0x1200,
      }),
      root(0x8680, { initial_cpu: { e: false, m: false, x: true } }),
      root(0x86c0, { initial_cpu: { e: true }, initial_stack_pointer: 0x1ff }),
      root(0x0186e0),
    ],
  });
  assert.deepEqual(
    targets(pages)
      .filter((target) => target !== null)
      .sort((a, b) => a - b),
    [0x8670, 0x8670, 0x8670, 0x8670, 0x8670, 0x018670],
  );
  for (const address of [0x8644, 0x8648]) {
    const stores = pages.states.filter(
      (s) => s.status === "decoded" && s.address === address,
    );
    assert.equal(stores.length, 2);
    for (const s of stores) {
      assert.notEqual(s.context.e, null);
      assert.deepEqual(s.ram_invalidations, []);
      assert.deepEqual(
        s.ram_writes.map((i) => [
          pages.ram_writes[i].ram_offset,
          pages.ram_writes[i].value,
        ]),
        [
          [
            (s.context.e ? 0x1200 : 0x1300) + Number(address === 0x8648),
            address === 0x8644 ? 0x70 : 0x86,
          ],
        ],
      );
    }
  }
  const qualified = pages.indirect_pointers.filter(
    (p) => pages.states[p.state_index].address === 0x864a,
  );
  assert.equal(qualified.length, 2);
  for (const p of qualified) {
    const emulation = pages.states[p.state_index].context.e;
    assert.deepEqual(
      p.source_bytes.map((b) => b.cpu_address),
      [0x1300, 0x1301],
    );
    assert.deepEqual(
      p.source_bytes.map((b) => b.value),
      emulation ? [null, null] : [0x70, 0x86],
    );
    assert.equal(p.target_address, emulation ? null : 0x8670);
  }
  assert.deepEqual(
    pages.ram_writes
      .filter(
        (write) =>
          graphAddress(pages, write.state_index) === 0x8604 ||
          graphAddress(pages, write.state_index) === 0x8608,
      )
      .map((write) => write.ram_offset),
    [0x1200, 0x1201],
  );
  assert.deepEqual(
    pages.ram_writes
      .filter(
        (write) =>
          graphAddress(pages, write.state_index) === 0x8624 ||
          graphAddress(pages, write.state_index) === 0x8628,
      )
      .map((write) => write.ram_offset),
    [0x1300, 0x1301],
  );
  assert.equal(at(pages, 0x8686).facts.d_value, 0x1200);
  assert.equal(at(pages, 0x86c4).facts.dbr_value, 0x7e);
  const wrapping = await run({
    roots: [
      root(0x8700, { initial_cpu: { e: false, m: false, x: true } }),
      ...[0x8720, 0x8740].map((address) =>
        root(address, {
          initial_cpu: { e: false, m: false, x: true },
          initial_data_bank: 0x7e,
        }),
      ),
    ],
  });
  assert.deepEqual(targets(wrapping), [0x8170, 0x8170, 0x8170]);
  assert.deepEqual(
    at(wrapping, 0x8703).ram_writes.map((index) => [
      wrapping.ram_writes[index].cpu_address,
      wrapping.ram_writes[index].ram_offset,
    ]),
    [
      [0x7fffff, 0x1ffff],
      [0x800000, 0],
    ],
  );
  assert.deepEqual(
    at(wrapping, 0x8723).ram_writes.map((index) => [
      wrapping.ram_writes[index].cpu_address,
      wrapping.ram_writes[index].ram_offset,
    ]),
    [
      [0x7effff, 0xffff],
      [0x7f0000, 0x10000],
    ],
  );
  assert.deepEqual(
    at(wrapping, 0x8745).ram_writes.map(
      (index) => wrapping.ram_writes[index].cpu_address,
    ),
    [0x7f0000, 0x7f0001],
  );
  const loops = await run({
    roots: [
      root(0x8780),
      { address: 0x8790, initial_cpu: { e: true, c: true } },
    ],
  });
  assert.equal(loops.termination, "queue-exhausted");
  assert.equal(
    loops.states.filter((state) =>
      [0x8780, 0x8782, 0x8786].includes(state.address),
    ).length,
    4,
  );
  assert.equal(
    loops.ram_versions.filter(
      (version) => graphAddress(loops, version.origin_state) === 0x8782,
    ).length,
    1,
  );
  assert.equal(
    loops.ram_writes.filter(
      (write) => graphAddress(loops, write.state_index) === 0x8782,
    ).length,
    2,
  );
  assert.deepEqual(targets(loops), [0x8170]);
  const pulls = await run({
    roots: [
      root(0x8a00, { initial_cpu: { e: false, m: false, x: true } }),
      root(0x8a40, { initial_cpu: { e: false, m: false, x: true } }),
      root(0x8a80, {
        initial_cpu: { e: false, m: true, x: false },
        initial_data_bank: 0x7e,
      }),
      root(0x8ac0, { initial_data_bank: 0x7e }),
      root(0x8b00, { initial_cpu: { e: false, m: false, x: true } }),
      root(0x8b20, { initial_data_bank: 0x7e }),
      root(0x8b40, { initial_cpu: { e: true }, initial_stack_pointer: 0x100 }),
      root(0x8b60, { initial_cpu: { e: true }, initial_stack_pointer: 0x100 }),
    ],
  });
  assert.deepEqual(
    targets(pulls)
      .filter((target) => target !== null)
      .sort((a, b) => a - b),
    [0x8b77, 0x8b80, 0x8b90, 0x8ba0, 0x8bb0, 0x8bc0],
  );
  assert.equal(targets(pulls).filter((target) => target === null).length, 2);
  for (const [address, field, value, sp, height] of [
    [0x8a09, "d_value", 0x1234, 0x1ff0, 0],
    [0x8a48, "a_low", 0x90, 0x1fef, 1],
    [0x8a87, "y_value", 0x8ba0, 0x1ff0, 0],
    [0x8ac4, "dbr_value", 0, 0x1fef, 1],
    [0x8ac5, "dbr_value", 0x7e, 0x1ff0, 0],
    [0x8b05, "a_low", null, 0x1ff1, 0],
    [0x8b29, "x_value", 0x77, 0x1ff0, 0],
    [0x8b43, "a_low", 0xc0, 0x100, 0],
    [0x8b63, "d_value", null, 0x100, 2],
  ]) {
    const after = at(pulls, address).facts_after;
    assert.equal(after[field], value);
    assert.equal(after.sp_value, sp);
    assert.equal(after.stack_height, height);
  }
  assert.equal(at(pulls, 0x8a48).facts_after.a_high, 0x8b);
  assert.equal(at(pulls, 0x8b05).facts_after.a_high, 0x8b);
  assert.equal(
    at(pulls, 0x8b63).facts_after.stack_index,
    at(pulls, 0x8b60).facts_after.stack_index,
  );
  assert.equal(at(pulls, 0x8b63).facts_after.frame_index, null);
  assert.deepEqual(
    at(pulls, 0x8b63).data_reads.map((byte) => [byte.cpu_address, byte.value]),
    [
      [0x1ff, null],
      [0x200, null],
    ],
  );
  for (const [address, expected] of [
    [0x8b0c, [null, 0x8b]],
    [0x8b32, [0x77, 0x8b]],
    [0x8b68, [null, null]],
  ]) {
    const pointer = pulls.indirect_pointers.find(
      (pointer) => graphAddress(pulls, pointer.state_index) === address,
    );
    assert.ok(pointer);
    assert.deepEqual(
      pointer.source_bytes.map((byte) => byte.value),
      expected,
    );
  }
  assert.deepEqual(
    pulls.ram_writes
      .filter((write) => graphAddress(pulls, write.state_index) === 0x8b08)
      .map((write) => [write.ram_offset, write.value]),
    [
      [0x60, null],
      [0x61, 0x8b],
    ],
  );
  assert.equal(
    pulls.ram_writes.find(
      (write) => graphAddress(pulls, write.state_index) === 0x8b2f,
    ).value,
    0x8b,
  );
  assert.deepEqual(
    pulls.stack_bytes
      .filter((byte) => graphAddress(pulls, byte.origin_state) === 0x8b60)
      .map((byte) => [byte.physical_address, byte.value]),
    [
      [0x100, 0x8b],
      [0xff, 0xc0],
    ],
  );
  const dense = snesCartridgeFixture("hirom"),
    densePath = join(workspace, "literal-snes-ram-capacity.sfc");
  for (let index = 0; index < 4096; index++)
    dense.set([0x9c, index & 255, index >>> 8], index * 3);
  dense.set([0x6c, 0x20, 0], 0x3000);
  sources.set(densePath, dense);
  await writeFile(densePath, dense);
  const capacity = await run(
    { roots: [root(0xc00000, { initial_data_bank: 0x7e })] },
    densePath,
  );
  assert.deepEqual(capacity.coverage, {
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
  assert.equal(capacity.ram_writes.length, 4096);
  assert.equal(capacity.ram_versions.length, 4096);
  assert.equal(capacity.indirect_pointers.length, 0);
  assert.equal(capacity.states.at(-1).address, 0xc03000);
  for (let index = 0; index < 4096; index++) {
    assert.deepEqual(capacity.ram_writes[index], {
      index,
      byte_facts: null,
      state_index: index,
      cpu_address: 0x7e0000 + index,
      ram_offset: index,
      value: 0,
      definite: true,
      byte_index: 0,
      source: { kind: "zero" },
    });
    assert.deepEqual(capacity.ram_versions[index], {
      index,
      parent_index: index === 0 ? null : index - 1,
      origin_state: index,
    });
  }
  for (const [sourcePath, source] of sources)
    assert.deepEqual(await readFile(sourcePath), source);
  assert.equal(workflows, 15);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Authored path-local WRAM pointer dataflow, aliases, provenance and conservative invalidation; no observed CPU execution, device timing, SRAM, RAM code execution or external-provider claim.",
  };
}

const graphAddress = (graph, state) => graph.states[state].address;
