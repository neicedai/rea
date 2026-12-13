import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal 65C816 data-indirection programs; expectations do not import production CPU/address helpers. */
export async function verifyPackageSnesData(invoke, workspace) {
  const bytes = snesCartridgeFixture("headered");
  const put = (address, code) =>
    bytes.set(
      code,
      512 + (address >>> 16) * 0x8000 + ((address & 65535) - 0x8000),
    );
  const byteStore = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const seed = [...byteStore(0x7e0020, 0), ...byteStore(0x7e0021, 0x8e)];
  put(
    0x8000,
    [
      0xa9, 0x20, 0, 0x85, 0x10, 0xa9, 0, 0x8c, 0x92, 0x10, 0xb2, 0x10, 0x8f,
      0x22, 0, 0x7e, 0x6c, 0x22, 0,
    ],
  );
  put(
    0x8040,
    [
      0xa2, 2, 0xa9, 0x30, 0, 0x85, 0x12, 0xa9, 0x10, 0x8c, 0x81, 0x10, 0xa1,
      0x10, 0x8f, 0x40, 0, 0x7e, 0x6c, 0x40, 0,
    ],
  );
  put(
    0x8100,
    [
      0xa0, 1, 0xa9, 0xff, 0xff, 0x85, 0x10, 0xa9, 0x20, 0x8c, 0x91, 0x10, 0xb1,
      0x10, 0x8f, 0x50, 0, 0x7e, 0x6c, 0x50, 0,
    ],
  );
  put(
    0x8140,
    [
      0xa9, 0x60, 0, 0x85, 0x10, 0xe2, 0x20, 0xa9, 0x7e, 0x85, 0x12, 0xc2, 0x20,
      0xa9, 0x30, 0x8c, 0x87, 0x10, 0xa7, 0x10, 0x8f, 0x62, 0, 0x7e, 0x6c, 0x62,
      0,
    ],
  );
  for (const [address, bank, target] of [
    [0x8180, 0x7f, 0x40],
    [0x81c0, 0xff, 0x50],
  ])
    put(address, [
      0xa0,
      1,
      0xa9,
      0xff,
      0xff,
      0x85,
      0x10,
      0xe2,
      0x20,
      0xa9,
      bank,
      0x85,
      0x12,
      0xc2,
      0x20,
      0xa9,
      target,
      0x8c,
      0x97,
      0x10,
      0xb7,
      0x10,
      0x6c,
      0,
      0,
    ]);
  put(
    0x8200,
    [
      0xa0, 0, 0xa9, 0x50, 0, 0x83, 5, 0xa9, 0x60, 0x8c, 0x93, 5, 0xb3, 5, 0x8f,
      0x52, 0, 0x7e, 0x6c, 0x52, 0,
    ],
  );
  put(
    0x8240,
    [
      0xa9, 0x70, 0x8c, 0x85, 0x20, 0xd4, 0x20, 0xa9, 0, 0, 0x68, 0x8f, 0x60, 0,
      0x7e, 0x6c, 0x60, 0,
    ],
  );
  put(
    0x8280,
    [
      0xa9, 0x80, 0x8c, 0x8f, 0xf0, 0x1f, 0x7e, 0xd4, 0xf0, 0x68, 0x8f, 0x70, 0,
      0x7e, 0x6c, 0x70, 0,
    ],
  );
  put(0x82c0, [
    ...byteStore(0x7e0010, 0x90),
    0xd4,
    0x10,
    0x68,
    0x8f,
    0x80,
    0,
    0x7e,
    ...byteStore(0x7e0081, 0x8c),
    0x6c,
    0x80,
    0,
  ]);
  put(0x8300, [
    ...byteStore(0x7e00ff, 0xa0),
    ...byteStore(0x7e0000, 0x8c),
    ...byteStore(0x7e0100, 0x8d),
    0xb2,
    0xff,
    0x8f,
    0x90,
    0,
    0x7e,
    ...byteStore(0x7e0091, 0x8c),
    0x6c,
    0x90,
    0,
  ]);
  put(0x8340, [
    ...byteStore(0x7e01ff, 0xd0),
    ...byteStore(0x7e0100, 0x8c),
    ...byteStore(0x7e0200, 0x8d),
    0xa2,
    0xe5,
    0xa1,
    0,
    0x8f,
    0xa0,
    0,
    0x7e,
    ...byteStore(0x7e00a1, 0x8c),
    0x6c,
    0xa0,
    0,
  ]);
  put(0x8380, [
    ...byteStore(0x7e00ff, 0),
    ...byteStore(0x7e0100, 0x90),
    ...byteStore(0x7e0101, 0),
    0xa7,
    0xff,
    0x8f,
    0xb0,
    0,
    0x7e,
    ...byteStore(0x7e00b1, 0x8d),
    0x6c,
    0xb0,
    0,
  ]);
  put(0x83c0, [
    ...byteStore(0x7e0000, 0x8c),
    ...byteStore(0x7e0001, 0),
    0xa7,
    0,
    0x8f,
    0xc0,
    0,
    0x7e,
    ...byteStore(0x7e00c1, 0x8d),
    0x6c,
    0xc0,
    0,
  ]);
  put(0x83e0, [
    ...byteStore(0x7e0000, 0x8c),
    0xa0,
    0,
    0xb3,
    0,
    0x8f,
    0xd0,
    0,
    0x7e,
    ...byteStore(0x7e00d1, 0x8d),
    0x6c,
    0xd0,
    0,
  ]);
  put(
    0x8400,
    [0xa9, 0x20, 0, 0x85, 0x20, 0xa9, 0, 0x8e, 0x92, 0x20, 0x6c, 0x20, 0],
  );
  put(
    0x8440,
    [
      0xa9, 0x20, 0x8e, 0x8f, 0x20, 0, 0x7e, 0x2c, 0x10, 0x42, 0x30, 7, 0xa9,
      0x20, 0, 0x85, 0x10, 0x80, 5, 0xa9, 0x30, 0, 0x85, 0x10, 0xa9, 0x10, 0x8e,
      0x92, 0x10, 0x6c, 0x20, 0,
    ],
  );
  put(0x8480, [0x20, 0, 0x85, 0xdb]);
  put(0x8500, [0xa9, 0xef, 0x1f, 0x85, 0x10, 0xa9, 0, 0, 0x92, 0x10, 0x60]);
  put(0x84c0, [0x20, 0x40, 0x85, 0x6c, 0x20, 0]);
  put(0x8540, [0xa9, 0x20, 0, 0x85, 0x10, 0xa9, 0x30, 0x8e, 0x92, 0x10, 0x60]);
  put(0x8600, [...seed, 0x92, 0x10, 0x6c, 0x20, 0]);
  put(0x8640, [
    ...seed,
    ...byteStore(0x7e0010, 0x20),
    ...byteStore(0x7e0011, 0),
    0x81,
    0x10,
    0x6c,
    0x20,
    0,
  ]);
  for (const [address, opcode] of [
    [0x8680, 0xb1],
    [0x86c0, 0xb2],
  ])
    put(address, [
      ...seed,
      ...byteStore(0x7e0010, 0),
      ...byteStore(0x7e0011, 0x90),
      opcode,
      0x10,
      0x8f,
      0x20,
      0,
      0x7e,
      0x6c,
      0x20,
      0,
    ]);
  put(0x8700, [
    ...seed,
    ...byteStore(0x7e0010, 0x20),
    0x92,
    0x10,
    0x6c,
    0x20,
    0,
  ]);
  put(0x8740, [
    ...seed,
    ...byteStore(0x7e00ff, 0xa0),
    ...byteStore(0x7e0000, 0x8c),
    ...byteStore(0x7e0100, 0x8d),
    0x92,
    0xff,
    0x6c,
    0x20,
    0,
  ]);
  put(0x8780, [...seed, 0xa0, 0, 0x93, 5, 0x6c, 0x20, 0]);
  put(0x87c0, [
    ...seed,
    ...byteStore(0x7e0010, 0x20),
    ...byteStore(0x7e0011, 0),
    0x87,
    0x10,
    0x6c,
    0x20,
    0,
  ]);
  put(0x8800, [
    ...seed,
    ...byteStore(0x7e0010, 0x20),
    ...byteStore(0x7e0011, 0),
    ...byteStore(0x7e0012, 0x7e),
    0x97,
    0x10,
    0x6c,
    0x20,
    0,
  ]);
  put(0x8840, [
    0xe2,
    0x20,
    ...byteStore(0x7e0010, 0x20),
    ...byteStore(0x7e0011, 0),
    ...byteStore(0x7e0012, 0x7e),
    0x28,
    0x87,
    0x10,
    0x6c,
    0x20,
    0,
  ]);
  put(0x88c0, [
    ...byteStore(0x7e00ff, 0xb0),
    ...byteStore(0x7e0100, 0x8c),
    ...byteStore(0x7e0000, 0x8d),
    0xd4,
    0xff,
    0x68,
    0x8f,
    0xe0,
    0,
    0x7e,
    ...byteStore(0x7e00e1, 0x8c),
    0x6c,
    0xe0,
    0,
  ]);
  for (const address of [
    0x8c00, 0x8c10, 0x8c20, 0x8c30, 0x8c40, 0x8c50, 0x8c60, 0x8c70, 0x8c80,
    0x8c90, 0x8cb0, 0x8cc0, 0x8ce0, 0x8cf0, 0x8d00, 0x8ddb, 0x8e00, 0x8e10,
    0x8e20, 0x8e30,
  ])
    put(address, [0xdb]);
  for (const [address, value] of [
    [0x8ca0, 0xb0],
    [0x8da0, 0xc0],
    [0x8cd0, 0xe0],
    [0x8dd0, 0xf0],
    [0x9000, 0],
  ])
    put(address, [value]);
  put(0xffff, [0xf0]);
  const path = join(workspace, "literal-snes-data-indirection.smc"),
    sources = new Map([[path, bytes]]);
  await writeFile(path, bytes);
  let workflows = 0;
  const root = (address, extra = {}) => ({
    address,
    initial_cpu: { e: false, m: false, x: true },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0x7e,
    ...extra,
  });
  const byteRoot = (address, extra = {}) =>
    root(address, { initial_cpu: { e: false, m: true, x: true }, ...extra });
  const at = (graph, address) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
  const pointers = (graph) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.data_pointer !== null,
    );
  const targets = (graph) =>
    graph.indirect_pointers
      .map((pointer) => pointer.target_address)
      .filter((target) => target !== null)
      .sort((a, b) => a - b);
  const run = async (roots, selectedPath = path) => {
    const source = sources.get(selectedPath),
      input = { path: selectedPath, roots: JSON.parse(JSON.stringify(roots)) };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(source).digest("hex"),
    );
    assert.deepEqual(
      evidence.parameters.roots,
      JSON.parse(JSON.stringify(roots)),
    );
    const graph = evidence.normalized_result.discovery;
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
        state.data_pointer?.source_bytes.forEach(check);
      }
    graph.indirect_pointers.forEach((pointer) =>
      pointer.source_bytes.forEach(check),
    );
    for (const edge of graph.edges)
      if (edge.admission === "followed")
        assert.equal(graph.states[edge.to_state].address, edge.target_address);
    return graph;
  };
  const simple = await run([root(0x8000), root(0x8040)]);
  assert.deepEqual(targets(simple), [0x8c00, 0x8c10]);
  for (const state of pointers(simple)) {
    const indexed =
      state.instruction.addressing_mode === "direct-indexed-indirect";
    assert.deepEqual(
      state.data_pointer.source_bytes.map((byte) => [
        byte.cpu_address,
        byte.value,
      ]),
      indexed
        ? [
            [0x12, 0x30],
            [0x13, 0],
          ]
        : [
            [0x10, 0x20],
            [0x11, 0],
          ],
    );
    assert.equal(
      state.data_pointer.data_address,
      indexed ? 0x7e0030 : 0x7e0020,
    );
  }
  const banked = await run([
    root(0x8100, { initial_data_bank: 0x7d }),
    root(0x8140, { initial_data_bank: null }),
    root(0x8180, { initial_data_bank: null }),
    root(0x81c0, { initial_data_bank: null }),
  ]);
  assert.deepEqual(targets(banked), [0x8c20, 0x8c30, 0x8c40, 0x8c50]);
  for (const [address, value, data] of [
    [0x810a, 0xffff, 0x7e0000],
    [0x8150, 0x7e0060, 0x7e0060],
    [0x8192, 0x7fffff, 0x800000],
    [0x81d2, 0xffffff, 0],
  ]) {
    const state = at(banked, address)[0];
    assert.ok(state, address.toString(16));
    assert.equal(state.data_pointer.value, value);
    assert.equal(state.data_pointer.data_address, data);
    assert.equal(state.data_pointer.reason, null);
  }
  const stacks = await run([
    root(0x8200, { initial_direct_page: null }),
    root(0x8240, { initial_direct_page: 0x1234, initial_data_bank: null }),
    root(0x8280, { initial_direct_page: 0x1f00, initial_data_bank: null }),
    byteRoot(0x82c0),
  ]);
  assert.deepEqual(targets(stacks), [0x8c60, 0x8c70, 0x8c80, 0x8c90]);
  assert.deepEqual(
    at(stacks, 0x820a)[0].data_pointer.source_bytes.map((byte) => [
      byte.cpu_address,
      byte.value,
    ]),
    [
      [0x1ff5, 0x50],
      [0x1ff6, 0],
    ],
  );
  const pei = at(stacks, 0x8287)[0];
  assert.deepEqual(
    pei.data_pointer.source_bytes.map((byte) => [byte.cpu_address, byte.value]),
    [
      [0x1ff0, 0x80],
      [0x1ff1, 0x8c],
    ],
  );
  assert.equal(pei.data_pointer.value, 0x8c80);
  assert.equal(pei.data_pointer.data_address, null);
  assert.notEqual(pei.facts.ram_version, pei.facts_after.ram_version);
  assert.deepEqual(
    stacks.stack_bytes
      .filter((byte) => byte.origin_state === pei.index)
      .map((byte) => [byte.physical_address, byte.value]),
    [
      [0x1ff0, 0x8c],
      [0x1fef, 0x80],
    ],
  );
  const partial = at(stacks, 0x82c6)[0];
  assert.deepEqual(
    partial.data_pointer.source_bytes.map((byte) => byte.value),
    [0x90, null],
  );
  assert.equal(partial.data_pointer.value, null);
  assert.equal(at(stacks, 0x82c8)[0].facts_after.a_low, 0x90);
  const wrapping = await run([
    byteRoot(0x8300, {
      initial_cpu: { e: true },
      initial_stack_pointer: 0x1f0,
      initial_data_bank: 0,
    }),
    byteRoot(0x8300, { initial_data_bank: 0 }),
    byteRoot(0x8340, {
      initial_cpu: { e: true },
      initial_stack_pointer: 0x1f0,
      initial_direct_page: 0x11a,
      initial_data_bank: 0,
    }),
    byteRoot(0x8340, { initial_direct_page: 0x11a, initial_data_bank: 0 }),
    byteRoot(0x8380, {
      initial_cpu: { e: true },
      initial_stack_pointer: 0x1f0,
      initial_data_bank: null,
    }),
    byteRoot(0x83c0, { initial_direct_page: 0xffff, initial_data_bank: null }),
    byteRoot(0x83e0, {
      initial_stack_pointer: 0xffff,
      initial_direct_page: null,
      initial_data_bank: 0,
    }),
    byteRoot(0x88c0, {
      initial_cpu: { e: true },
      initial_stack_pointer: 0x1f0,
      initial_data_bank: null,
    }),
  ]);
  assert.deepEqual(
    targets(wrapping),
    [0x8cb0, 0x8cb0, 0x8cc0, 0x8ce0, 0x8cf0, 0x8d00, 0x8ddb, 0x8ddb],
  );
  for (const [address, emu, locations] of [
    [0x8312, true, [0xff, 0]],
    [0x8312, false, [0xff, 0x100]],
    [0x8354, true, [0x1ff, 0x100]],
    [0x8354, false, [0x1ff, 0x200]],
    [0x8392, true, [0xff, 0x100, 0x101]],
    [0x83cc, false, [0xffff, 0, 1]],
    [0x83e8, false, [0xffff, 0]],
    [0x88d2, true, [0xff, 0x100]],
  ]) {
    const state = at(wrapping, address).find(
      (state) => state.context.e === emu,
    );
    assert.ok(state, address.toString(16));
    assert.deepEqual(
      state.data_pointer.source_bytes.map((byte) => byte.cpu_address),
      locations,
    );
  }
  assert.equal(at(wrapping, 0x88d2)[0].data_pointer.value, 0x8cb0);
  assert.equal(at(wrapping, 0x88d2)[0].data_pointer.data_address, null);
  assert.equal(at(wrapping, 0x88d4)[0].facts_after.a_low, 0xb0);
  const unknown = await run([
    byteRoot(0x8600, { initial_direct_page: null }),
    byteRoot(0x8640),
    byteRoot(0x8680, { initial_data_bank: 0 }),
    byteRoot(0x86c0, { initial_data_bank: null }),
    byteRoot(0x8700),
    byteRoot(0x8740, {
      initial_cpu: { m: true, x: true },
      initial_stack_pointer: undefined,
    }),
    byteRoot(0x8780, { initial_stack_pointer: undefined }),
    byteRoot(0x87c0),
    byteRoot(0x8800),
    byteRoot(0x8840),
  ]);
  assert.equal(unknown.indirect_pointers.length, 12);
  assert.deepEqual(targets(unknown), [0x8e00, 0x8e00]);
  const qualifiedStores = at(unknown, 0x875e);
  assert.equal(qualifiedStores.length, 2);
  for (const s of qualifiedStores) {
    assert.notEqual(s.context.e, null);
    assert.deepEqual(s.ram_invalidations, []);
    assert.deepEqual(
      s.data_pointer.source_bytes.map((b) => [b.cpu_address, b.value]),
      [[0xff, 0xa0], s.context.e ? [0, 0x8c] : [0x100, 0x8d]],
    );
    assert.equal(s.data_pointer.value, s.context.e ? 0x8ca0 : 0x8da0);
    assert.equal(
      s.data_pointer.data_address,
      s.context.e ? 0x7e8ca0 : 0x7e8da0,
    );
    assert.deepEqual(
      s.ram_writes.map((i) => [
        unknown.ram_writes[i].ram_offset,
        unknown.ram_writes[i].value,
      ]),
      [[s.context.e ? 0x8ca0 : 0x8da0, 0x8d]],
    );
  }
  const unknownPointers = pointers(unknown);
  assert.equal(unknownPointers.length, 12);
  assert.equal(
    unknownPointers.filter((state) => state.data_pointer.reason === null)
      .length,
    4,
  );
  assert.deepEqual(
    unknownPointers
      .find((state) => state.address === 0x8698)
      .data_pointer.source_bytes.map((byte) => byte.value),
    [0, 0x90],
  );
  assert.deepEqual(
    unknownPointers
      .find((state) => state.address === 0x87d8)
      .data_pointer.source_bytes.map((byte) => byte.value),
    [0x20, 0, null],
  );
  const widthStores = at(unknown, 0x8855);
  assert.equal(widthStores.length, 2);
  for (const s of widthStores)
    assert.deepEqual(
      s.ram_writes.map((i) => [
        unknown.ram_writes[i].ram_offset,
        unknown.ram_writes[i].value,
        unknown.ram_writes[i].definite,
      ]),
      s.context.m
        ? [[0x20, 0x7e, true]]
        : [
            [0x20, 0x7e, true],
            [0x21, null, true],
          ],
    );
  const isolated = await run([
    root(0x8400, { initial_data_bank: 0 }),
    root(0x8440),
    root(0x8480),
    root(0x84c0),
  ]);
  assert.deepEqual(targets(isolated), [0x8e00, 0x8e10, 0x8e20, 0x8e30]);
  const self = at(isolated, 0x8408)[0];
  assert.deepEqual(
    self.data_pointer.source_bytes.map((byte) => byte.value),
    [0x20, 0],
  );
  assert.deepEqual(
    self.ram_writes.map((index) => [
      isolated.ram_writes[index].ram_offset,
      isolated.ram_writes[index].value,
    ]),
    [
      [0x20, 0],
      [0x21, 0x8e],
    ],
  );
  const joined = at(isolated, 0x845b);
  assert.equal(joined.length, 2);
  assert.deepEqual(
    joined
      .map((state) => state.data_pointer.data_address)
      .sort((a, b) => a - b),
    [0x7e0020, 0x7e0030],
  );
  assert.notEqual(joined[0].facts.ram_version, joined[1].facts.ram_version);
  assert.equal(at(isolated, 0x8508)[0].facts_after.frame_index, null);
  assert.equal(at(isolated, 0x8548)[0].facts_after.frame_index === null, false);
  assert.deepEqual(
    isolated.edges
      .filter(
        (edge) =>
          edge.kind === "return" &&
          edge.admission === "followed" &&
          edge.frame_index !== null,
      )
      .map((edge) => edge.target_address),
    [0x84c3],
  );
  const dense = snesCartridgeFixture("hirom"),
    densePath = join(workspace, "literal-snes-data-capacity.sfc");
  for (let index = 0; index < 4096; index++) dense.set([0xa7, 0], index * 2);
  dense.set([0x6c, 0x20, 0], 0x2000);
  dense.set([0, 0x20, 0x7e], 0x9000);
  sources.set(densePath, dense);
  await writeFile(densePath, dense);
  const capacity = await run(
    [root(0xc00000, { initial_direct_page: 0x9000, initial_data_bank: null })],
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
  assert.equal(capacity.ram_writes.length, 0);
  assert.equal(capacity.ram_versions.length, 0);
  assert.equal(capacity.states.at(-1).address, 0xc02000);
  assert.equal(capacity.states.at(-1).status, "pending");
  for (const state of pointers(capacity)) {
    assert.equal(state.data_pointer.value, 0x7e2000);
    assert.equal(state.data_pointer.data_address, 0x7e2000);
    assert.deepEqual(
      state.data_pointer.source_bytes.map((byte) => [
        byte.source,
        byte.cpu_address,
        byte.file_offset,
        byte.value,
      ]),
      [
        ["rom", 0x9000, 0x9000, 0],
        ["rom", 0x9001, 0x9001, 0x20],
        ["rom", 0x9002, 0x9002, 0x7e],
      ],
    );
    assert.deepEqual(
      state.data_reads.map((byte) => [
        byte.source,
        byte.cpu_address,
        byte.ram_offset,
        byte.value,
        byte.write_index,
      ]),
      [
        ["ram", 0x7e2000, 0x2000, null, null],
        ["ram", 0x7e2001, 0x2001, null, null],
      ],
    );
  }
  assert.equal(pointers(capacity).length, 4096);
  for (const [sourcePath, source] of sources)
    assert.deepEqual(await readFile(sourcePath), source);
  assert.equal(workflows, 7);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Authored static data indirection, pointer-byte provenance, pre-write selection, PEI, wrapping, path isolation and capacity; no CPU execution, timing, SRAM or RAM-code claim.",
  };
}
