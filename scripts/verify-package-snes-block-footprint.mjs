import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored bank/index footprints and return PCs; no production address or mask helpers. */
export async function verifyPackageSnesBlockFootprint(invoke, workspace) {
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
  const prefix = [
    ...store(0x7e00e0, 0x6b),
    ...store(0x7e40e0, 0x6b),
    ...store(0x7e50e0, 0x6b),
    ...store(0x7f40e0, 0x6b),
    ...store(0x2181, 0xe0),
    ...store(0x2182, 0x50),
    ...store(0x2183, 0),
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0x82),
    ...store(0x4304, 0x80),
    ...store(0x4305, 1),
    ...store(0x4306, 0),
  ];
  const tail = [
    0xe2,
    0x20,
    0xaf,
    0,
    0x43,
    0,
    0xaf,
    0x80,
    0x21,
    0,
    0x8f,
    0xe0,
    0x60,
    0x7e,
    ...call(0x7e60e0),
    ...call(0x7e40e0),
    0x6b,
  ];
  const unknownIndex = (register, mask = 0, value = 0, byte = false) => [
    0xc2,
    0x20,
    ...(byte ? [0xe2, 0x10] : []),
    0xaf,
    0x40,
    0x21,
    0,
    ...(mask === 0 ? [] : [0x29, ~mask & 255, (~mask >>> 8) & 255]),
    ...(value === 0 ? [] : [0x09, value & 255, value >>> 8]),
    register === "x" ? 0xaa : 0xa8,
  ];
  const move = (item, opcode = 0x54) => [
    ...unknownIndex("y", item.mask, item.value, item.byte),
    0xa2,
    ...(item.byte ? [0xe0] : [0xe0, 0x50]),
    0xa9,
    0,
    0,
    opcode,
    item.bank,
    0x7e,
  ];
  const run = async (
    name,
    subroutine,
    extra = {},
    handler,
    budget = 512,
    shortCall = false,
  ) => {
    const original = snesCartridgeFixture("headered");
    const put = (address, bytes) =>
      original.set(bytes, 512 + (address & 0x7fff));
    put(0x8000, [
      ...prefix,
      ...(shortCall ? [0x20, 0, 0xa0] : call(0xa000)),
      0xdb,
    ]);
    put(0xa000, subroutine);
    put(0x8200, [0x6b]);
    put(0x8300, [0x81, 0x6b, 0]);
    if (handler) {
      put(0x9000, handler);
      for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
        put(vector, [0, 0x90]);
    }
    const path = join(workspace, `literal-block-footprint-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      Object.fromEntries(
        Object.entries({
          address: 0x808000,
          initial_cpu: { e: false, m: true, x: false, c: true },
          initial_stack_pointer: 0x1ff0,
          initial_direct_page: 0,
          initial_data_bank: 0,
          initial_decimal_mode: false,
          initial_interrupt_disable: false,
          hdma_events: [],
          interrupt_events: [],
          ...extra,
        }).filter(([, value]) => value !== undefined),
      ),
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.path, path);
    assert.equal(evidence.parameters.max_work_items, budget);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(original).digest("hex"),
    );
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const state of graph.states) {
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...(state.data_reads ?? []),
      ]) {
        if (byte.file_offset !== undefined)
          assert.equal(original[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          const write = graph.ram_writes[byte.write_index];
          assert.equal(write.value, byte.value);
          assert.equal(write.ram_offset, byte.ram_offset);
        }
      }
    }
    assert.deepEqual(await readFile(path), original);
    return graph;
  };
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const moved = (graph) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        ["MVN", "MVP"].includes(state.instruction.mnemonic),
    );
  const returns = (graph, mnemonic, matched = true) => {
    const states = named(graph, mnemonic);
    assert.ok(states.length, `Missing ${mnemonic}`);
    for (const state of states) {
      const edge = graph.edges.find(
        (item) => item.from_state === state.index && item.kind === "return",
      );
      assert.equal(
        edge?.admission === "followed" && edge.frame_index !== null,
        matched,
      );
    }
  };
  const expectedEffects = (state, footprint, intact) => {
    assert.equal(state.ram_invalidations.length, 1);
    const { reason, write_position, ...actual } = state.ram_invalidations[0];
    assert.equal(write_position, 0);
    assert.ok(reason.length);
    assert.deepEqual(actual, footprint);
    assert.deepEqual(state.ram_writes, []);
    assert.deepEqual(state.io_writes, []);
    assert.deepEqual(state.other_writes, []);
    assert.equal(state.dma_invalidation, null);
    assert.equal(state.facts_after.dma_version, state.facts.dma_version);
    assert.deepEqual(
      [
        state.facts_after.wram_address_low,
        state.facts_after.wram_address_mid,
        state.facts_after.wram_address_high,
      ],
      [0xe0, 0x50, 0],
    );
    assert.equal(
      state.facts_after.frame_index === state.facts.frame_index,
      intact,
    );
  };
  const destinations = [
    {
      name: "7f-word",
      bank: 0x7f,
      footprint: { start: 0x10000, end: 0x20000 },
    },
    {
      name: "7f-byte",
      bank: 0x7f,
      byte: true,
      footprint: { start: 0x10000, end: 0x10100 },
    },
    ...[0x7e, 0, 0x3f, 0x80, 0xbf].map((bank) => ({
      name: `page-zero-${bank}`,
      bank,
      byte: true,
      footprint: { start: 0, end: 0x100 },
    })),
    {
      name: "sparse-y",
      bank: 0x7e,
      mask: 0xf0,
      footprint: { known_mask: 0x100f0, value: 0 },
    },
    {
      name: "sparse-y-other-bank",
      bank: 0x7f,
      mask: 0xf0,
      footprint: { known_mask: 0x100f0, value: 0x10000 },
    },
    {
      name: "sparse-code-excluded",
      bank: 0x7e,
      mask: 0xff0f,
      value: 0x400f,
      footprint: { known_mask: 0x1ff0f, value: 0x400f },
    },
    {
      name: "code-alias",
      bank: 0x7e,
      mask: 0xff00,
      value: 0x4000,
      footprint: { start: 0x4000, end: 0x4100 },
      code: false,
    },
    {
      name: "port-source-alias",
      bank: 0x7e,
      mask: 0xff00,
      value: 0x5000,
      footprint: { start: 0x5000, end: 0x5100 },
      source: false,
    },
    {
      name: "stack-alias",
      bank: 0x7e,
      mask: 0xff00,
      value: 0x1f00,
      footprint: { start: 0x1f00, end: 0x2000 },
      frame: false,
    },
    {
      name: "sparse-stack-alias",
      bank: 0x7e,
      mask: 0xff,
      value: 0xee,
      footprint: { known_mask: 0x100ff, value: 0xee },
      frame: false,
    },
  ];
  for (const item of destinations) {
    const graph = await run(item.name, [...move(item), ...tail]);
    assert.equal(graph.termination, "queue-exhausted");
    assert.equal(moved(graph).length, 1);
    const state = moved(graph)[0];
    assert.equal(state.facts.y_value, null);
    expectedEffects(state, item.footprint, item.frame !== false);
    assert.equal(state.data_reads.length, 1);
    const loads = named(graph, "LDA").filter(
      (load) =>
        load.instruction.source_bytes[1]?.value === 0x80 &&
        load.instruction.source_bytes[2]?.value === 0x21,
    );
    assert.equal(loads.length, 1);
    assert.equal(
      loads[0].data_reads[0].value,
      item.source === false ? null : 0x6b,
    );
    const fresh = named(graph, "RTL").filter((rti) =>
      [0x7e60e0, 0x7e40e0].includes(rti.address),
    );
    assert.equal(
      fresh.length,
      item.source === false ? 0 : item.code === false ? 1 : 2,
    );
    for (const rti of fresh) {
      const edge = graph.edges.find(
        (edge) => edge.from_state === rti.index && edge.kind === "return",
      );
      assert.equal(edge.admission, "followed");
      assert.notEqual(edge.frame_index, null);
    }
    if (item.source !== false && item.code !== false) {
      const outer = named(graph, "RTL").find((rti) => rti.address < 0x10000);
      assert.ok(outer);
      const edge = graph.edges.find(
        (edge) => edge.from_state === outer.index && edge.kind === "return",
      );
      assert.equal(
        edge.admission === "followed" && edge.frame_index !== null,
        item.frame !== false,
      );
    }
  }
  for (const item of [
    { name: "source-7e", bank: 0x7e, possible: false },
    { name: "source-7f", bank: 0x7f, possible: false },
    { name: "source-high-bank", bank: 0x40, possible: false },
    { name: "source-byte", bank: 0, byte: true, possible: false },
    { name: "source-masked", bank: 0xbf, mask: 0x80, possible: false },
    { name: "source-word-port", bank: 0, possible: true },
    {
      name: "source-masked-port",
      bank: 0xbf,
      mask: 0xff00,
      value: 0x2100,
      possible: true,
    },
  ]) {
    const program = [
      ...unknownIndex("x", item.mask, item.value, item.byte),
      0xa0,
      ...(item.byte ? [0] : [0, 0]),
      0xa9,
      0,
      0,
      0x44,
      0x7f,
      item.bank,
      ...tail,
    ];
    const graph = await run(item.name, program);
    const state = moved(graph)[0];
    assert.equal(state.facts.x_value, null);
    assert.deepEqual(state.data_reads, []);
    assert.deepEqual(state.ram_invalidations, []);
    assert.equal(
      state.facts_after.wram_address_low,
      item.possible ? null : 0xe0,
    );
    assert.equal(state.facts_after.wram_address_mid, 0x50);
    assert.equal(state.facts_after.frame_index, state.facts.frame_index);
    assert.equal(named(graph, "RTL").length, item.possible ? 0 : 3);
    if (!item.possible) returns(graph, "RTL");
  }
  for (const kind of ["nmi", "irq"])
    for (const item of [
      destinations[0],
      destinations[7],
      destinations[10],
      destinations[12],
    ]) {
      const graph = await run(
        `${kind}-${item.name}`,
        [0xea, ...tail],
        {
          interrupt_events: [{ before_address: 0xa000, kind }],
        },
        [...move(item, 0x44), 0x40],
      );
      assert.equal(
        graph.states.filter((state) => state.status === "interrupt-entry")
          .length,
        1,
      );
      expectedEffects(moved(graph)[0], item.footprint, item.frame !== false);
      returns(graph, "RTI", item.frame !== false);
      if (item.frame !== false) {
        returns(graph, "RTL");
        assert.equal(named(graph, "RTL").length, item.code === false ? 1 : 3);
        assert.equal(named(graph, "STP").length, item.code === false ? 0 : 1);
      } else assert.equal(named(graph, "RTL").length, 0);
    }
  for (const opcode of [0x54, 0x44]) {
    const item = destinations[7];
    const graph = await run(`direction-${opcode}`, [
      ...move(item, opcode),
      ...tail,
    ]);
    expectedEffects(moved(graph)[0], item.footprint, true);
    returns(graph, "RTL");
    const completed = graph.states.find(
      (state) => state.address === moved(graph)[0].instruction.next_address,
    );
    assert.deepEqual(
      [completed.facts.a_low, completed.facts.a_high],
      [255, 255],
    );
  }
  const bankOnly = await run("whole-bank-7e", [
    ...move({ bank: 0x7e }),
    0xe2,
    0x20,
    ...call(0x7f40e0),
    0x6b,
  ]);
  expectedEffects(moved(bankOnly)[0], { start: 0, end: 0x10000 }, false);
  assert.equal(moved(bankOnly)[0].data_reads[0].value, 0x6b);
  assert.equal(
    named(bankOnly, "RTL").find((state) => state.address === 0x7f40e0)
      ?.instruction.source_bytes[0].value,
    0x6b,
  );
  const bankReturn = bankOnly.edges.find(
    (edge) =>
      edge.from_state === named(bankOnly, "RTL")[0].index &&
      edge.kind === "return",
  );
  assert.equal(bankReturn.admission, "followed");
  assert.notEqual(bankReturn.frame_index, null);

  // Incrementing an unknown Y changes its possible address pattern before the next byte.
  const twoByteMove = [
    ...unknownIndex("y", 0xf0),
    0xa2,
    0xe0,
    0x50,
    0xa9,
    1,
    0,
    0x54,
    0x7e,
    0x7e,
    0xe2,
    0x20,
    ...call(0x7e4010),
    0x6b,
  ];
  const stepPrefix = [...store(0x7e4010, 0x6b), ...twoByteMove];
  const repeated = await run("updated-y-footprint", stepPrefix);
  assert.equal(moved(repeated).length, 2);
  for (const [index, pattern] of [
    { known_mask: 0x100f0, value: 0 },
    { known_mask: 0x100e0, value: 0 },
  ].entries())
    expectedEffects(moved(repeated)[index], pattern, true);
  assert.equal(named(repeated, "RTL").length, 0);
  const firstMove = moved(repeated)[0];
  const budget = firstMove.index + 1;
  const pending = await run(
    "budget-before-second-byte",
    stepPrefix,
    {},
    undefined,
    budget,
  );
  assert.equal(pending.coverage.examined_states, budget);
  assert.equal(moved(pending).length, 1);
  const next = pending.states.find((state) => state.status === "pending");
  assert.equal(next.address, firstMove.address);
  assert.equal(next.facts.a_low, 0);
  assert.equal(next.facts.a_high, 0);
  assert.equal(next.facts.frame_index, moved(pending)[0].facts.frame_index);

  const selfWritten = await run("unlocated-self-write-refetch", [
    ...store(0x7e40e0, 0x54),
    ...store(0x7e40e1, 0x7e),
    ...store(0x7e40e2, 0x7e),
    ...store(0x7e40e3, 0xdb),
    ...unknownIndex("y", 0xfff0, 0x40e0),
    0xa2,
    0xe0,
    0x50,
    0xa9,
    1,
    0,
    ...call(0x7e40e0),
    0xdb,
  ]);
  assert.equal(moved(selfWritten).length, 1);
  const selfMove = moved(selfWritten)[0];
  expectedEffects(selfMove, { start: 0x40e0, end: 0x40f0 }, true);
  const repeatedEdge = selfWritten.edges.find(
    (edge) =>
      edge.from_state === selfMove.index && edge.kind === "block-repeat",
  );
  const refetch = selfWritten.states[repeatedEdge.to_state];
  assert.equal(refetch.address, 0x7e40e0);
  assert.equal(refetch.status, "frontier");
  assert.equal(refetch.facts.frame_index, selfMove.facts.frame_index);
  assert.equal(named(selfWritten, "STP").length, 0);

  // A non-WRAM-qualified unknown destination keeps the existing conservative boundary.
  for (const bank of [0, 0x40]) {
    const graph = await run(`unqualified-bank-${bank}`, [
      ...move({ bank }),
      ...tail,
    ]);
    const state = moved(graph)[0];
    assert.deepEqual(
      state.ram_invalidations.map(({ start, end }) => [start, end]),
      [[0, 0x20000]],
    );
    assert.equal(state.facts_after.frame_index, null);
    assert.equal(state.facts_after.wram_address_low, null);
    assert.equal(named(graph, "RTL").length, 0);
  }
  const destructive = move({ bank: 0x7e });
  const siblings = await run("isolated-sibling-roots", [
    0xaf,
    0x40,
    0x21,
    0,
    0xf0,
    destructive.length,
    ...destructive,
    ...tail,
  ]);
  const portReads = named(siblings, "LDA").filter(
    (state) => state.data_reads[0]?.source === "wram-port",
  );
  assert.deepEqual(
    portReads.map((state) => state.data_reads[0].value).sort(),
    [0x6b, null].sort(),
  );
  assert.equal(named(siblings, "RTL").length, 3);
  returns(siblings, "RTL");

  for (const transfer of ["mdma", "hdma"]) {
    const beforeTransfer = [
      ...store(0x2182, 0x60),
      ...store(0x420c, transfer === "mdma" ? 0 : 1),
      ...(transfer === "hdma"
        ? [...store(0x4302, 0), ...store(0x4303, 0x83)]
        : []),
      ...move({ bank: 0x7f }),
    ];
    const address = 0xa000 + beforeTransfer.length;
    const graph = await run(
      `${transfer}-after-bank-write`,
      [
        ...beforeTransfer,
        0xe2,
        0x20,
        ...(transfer === "mdma" ? [...store(0x420b, 1)] : []),
        ...call(0x7e60e0),
        0x6b,
      ],
      transfer === "hdma"
        ? {
            hdma_events: ["frame-start", "scanline"].map((kind) => ({
              before_address: address,
              kind,
            })),
          }
        : {},
    );
    assert.equal(moved(graph)[0].facts_after.wram_address_mid, 0x60);
    assert.equal(moved(graph)[0].dma_invalidation, null);
    assert.equal(
      moved(graph)[0].facts_after.dma_version,
      moved(graph)[0].facts.dma_version,
    );
    assert.ok(
      graph.states.some(
        (state) =>
          state.status === (transfer === "mdma" ? "dma-transfer" : "hdma-step"),
      ),
    );
    assert.equal(named(graph, "RTL").length, 2);
    returns(graph, "RTL");
    const ramCode = named(graph, "RTL").find(
      (state) => state.address === 0x7e60e0,
    );
    const writer =
      graph.ram_writes[ramCode.instruction.source_bytes[0].write_index];
    assert.equal(writer.source.kind, "data");
    const producer = graph.states[writer.state_index];
    assert.equal(
      producer.status,
      transfer === "mdma" ? "dma-transfer" : "hdma-step",
    );
    assert.equal(producer.data_reads[writer.source.read_index].value, 0x6b);
  }
  const opaque = await run(
    "opaque-emulation-page-zero",
    [0xaf, 0x40, 0x21, 0, 0xa8, 0xa2, 0xe0, 0x7b, 0x54, 0, 0x7e, 0x60],
    {
      initial_cpu: { e: true, m: true, x: true, c: true },
      initial_stack_pointer: undefined,
    },
    undefined,
    512,
    true,
  );
  expectedEffects(moved(opaque)[0], { start: 0, end: 0x100 }, true);
  assert.equal(moved(opaque)[0].facts.sp_value, null);
  returns(opaque, "RTS");
  assert.equal(named(opaque, "RTS").length, 1);
  return { ok: true, workflows, original_unchanged: true };
}
