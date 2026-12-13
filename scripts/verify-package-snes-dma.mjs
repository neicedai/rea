import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal DMA programs and bus expectations; no production decoder, DMA planner or mapper imports. */
export async function verifyPackageSnesDma(invoke, workspace) {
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
  const channel = (number, control, b, source, count, omit = -1) =>
    [
      control,
      b,
      source & 255,
      (source >>> 8) & 255,
      source >>> 16,
      count & 255,
      count >>> 8,
    ].flatMap((value, offset) =>
      offset === omit ? [] : store(0x4300 + number * 16 + offset, value),
    );
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const enable = (mask = 1) => store(0x80420b, mask);
  const off = store(0x420c, 0);
  let next = 0x8000;
  const program = (code) => {
    assert(code.length < 0x180);
    const address = next;
    next += 0x180;
    assert(next <= 0xc000);
    put(address, code);
    return address;
  };
  put(0xc000, [...call(0xd000), 0x6b]);
  put(0xc020, [0xa9, 1, 0x8d, 0x0b, 0x42, 0xdb]);
  put(0xc040, [...call(0xd000), 0x6b]);
  put(0xc050, [0x11, 0x22, 0x33, 0x44]);
  put(0xc060, [0x11, 0x22, 0x33]);
  put(0xc100, [0x6b, 0x60, 0xea]);
  put(0xd000, [0x6b]);
  bytes[512 + 0xffff] = 0x44;
  const main = program([
    ...off,
    ...port(0x3000),
    ...channel(0, 0, 0x80, 0x00c000, 5),
    ...enable(),
    ...call(0x7e3000),
    0xad,
    2,
    0x43,
    0xad,
    3,
    0x43,
    0xad,
    5,
    0x43,
    0xad,
    6,
    0x43,
    0xdb,
  ]);
  const selfModify = program([
    ...off,
    ...port(0x3200),
    ...channel(0, 0, 0x80, 0xc020, 6),
    ...enable(),
    ...port(0x3205),
    ...channel(0, 0, 0x80, 0xc040, 5),
    ...call(0x7e3200),
    0xdb,
  ]);
  const branched = program([
    ...off,
    ...port(0x6100),
    ...channel(0, 0, 0x80, 0xc000, 1),
    0x2c,
    0x10,
    0x42,
    0x30,
    4,
    0xa9,
    0xc0,
    0x80,
    2,
    0xa9,
    0xc1,
    0x8d,
    3,
    0x43,
    ...enable(),
    ...call(0x7e6100),
    0xdb,
  ]);
  put(0xd100, [
    ...port(0x1fee),
    ...channel(0, 0, 0x80, 0xc100, 1),
    ...enable(),
    0x6b,
  ]);
  const stackAlias = program([...off, ...call(0xd100), 0xdb]);
  put(0x846c, [0xdb]); // The DMA-modified low return byte is 6B: RTL reaches 846C.
  const patterns = Array.from({ length: 8 }, (_, mode) =>
    program([
      ...off,
      ...port(0x4000),
      ...channel(0, mode, 0x81, 0xc050, 4),
      ...enable(),
      0xdb,
    ]),
  );
  const fixed = program([
    ...off,
    ...port(0x4100),
    ...channel(0, 8, 0x80, 0xc050, 3),
    ...enable(),
    0xdb,
  ]);
  const decrement = program([
    ...off,
    ...port(0x4200),
    ...channel(0, 0x10, 0x80, 0xc052, 3),
    ...enable(),
    0xdb,
  ]);
  const wrap = program([
    ...off,
    ...port(0x4300),
    ...channel(0, 0, 0x80, 0x41ffff, 2),
    ...enable(),
    0xdb,
  ]);
  const ordered = program([
    ...off,
    ...port(0x4400),
    ...channel(7, 0, 0x80, 0xc062, 1),
    ...channel(2, 0, 0x80, 0xc061, 1),
    ...channel(0, 0, 0x80, 0xc060, 1),
    ...enable(0x85),
    0xdb,
  ]);
  const bWrap = program([
    ...off,
    ...port(0x4000),
    ...channel(0, 4, 0xff, 0xc050, 4),
    ...enable(),
    0xdb,
  ]);
  const portWrap = program([
    ...off,
    ...port(0x1ffff),
    ...channel(0, 0, 0x80, 0xc100, 2),
    ...enable(),
    0xdb,
  ]);
  const fixedDecrement = program([
    ...off,
    ...port(0x4500),
    ...channel(0, 0x18, 0x80, 0xc050, 2),
    ...enable(),
    0xdb,
  ]);
  const reverseRom = program([
    ...off,
    ...store(0x7e5000, 0x6b),
    ...store(0x7e5001, 0x60),
    ...port(0x5000),
    ...channel(0, 0x80, 0x80, 0xc100, 2),
    ...enable(),
    ...call(0x7e5000),
    0xdb,
  ]);
  const reverseSram = program([
    ...off,
    ...store(0x7e5000, 0x6b),
    ...port(0x5000),
    ...channel(0, 0x80, 0x80, 0x007000, 1),
    ...enable(),
    ...call(0x7e5000),
    0xdb,
  ]);
  const unknownSource = program([
    ...off,
    ...store(0x7e5000, 0x6b),
    ...port(0x5000),
    ...channel(0, 0, 0x80, 0x7000, 1),
    ...enable(),
    ...call(0x7e5000),
    0xdb,
  ]);
  const blocked = [0x2180, 0x4000, 0x4200, 0x4300].map((source) =>
    program([
      ...off,
      ...port(0x5100),
      ...channel(0, 0, 0x80, source, 1),
      ...enable(),
      0xdb,
    ]),
  );
  const collisionForward = program([
    ...off,
    ...store(0x7e5200, 0x6b),
    ...port(0x5300),
    ...channel(0, 0, 0x80, 0x7e5200, 1),
    ...enable(),
    ...call(0x7e5200),
    0xdb,
  ]);
  const collisionReverse = program([
    ...off,
    ...store(0x100, 0x6b),
    ...port(0x5300),
    ...channel(0, 0x80, 0x80, 0x100, 1),
    ...enable(),
    0xaf,
    0,
    1,
    0,
    0xdb,
  ]);
  const invalidReverse = program([
    ...off,
    ...store(0x7e5400, 0x6b),
    ...port(0x5400),
    ...channel(0, 0x80, 0x80, 0x4300, 1),
    ...enable(),
    0xad,
    0,
    0x43,
    0xdb,
  ]);
  const unresolvedProgram = (hdma, omit = -1, unknownMask = false) =>
    program([
      ...(hdma === null ? [] : store(0x420c, hdma)),
      ...store(0x7e5500, 0x6b),
      ...port(0x5500),
      ...channel(0, 0, 0x80, 0xc100, 1, omit),
      ...store(0x430a, 0x77),
      ...(unknownMask ? [0xad, 0xff, 0x21, 0x8d, 0x0b, 0x42] : enable()),
      0xad,
      0x0a,
      0x43,
      ...call(0x7e5500),
      0xdb,
    ]);
  const unknownHdma = unresolvedProgram(null),
    enabledHdma = unresolvedProgram(1),
    missingBank = unresolvedProgram(0, 4),
    unknownMask = unresolvedProgram(0, -1, true);
  const interleaved = program([
    ...off,
    ...port(0x5600),
    ...channel(0, 0, 0x80, 0xc100, 1),
    0xc2,
    0x20,
    0xa9,
    1,
    1,
    0x8d,
    0x0b,
    0x42,
    0xdb,
  ]);
  const aliases = program([
    ...store(0x80430f, 0x55),
    0xad,
    0x0b,
    0x43,
    ...store(0x430c, 0x66),
    0xad,
    0x0f,
    0x43,
    0xad,
    0x0c,
    0x43,
    ...store(0x7e4300, 0x6b),
    ...enable(0),
    ...call(0x7e4300),
    0xdb,
  ]);
  const capacity = program([
    ...off,
    ...port(0x6000),
    ...channel(0, 8, 0x80, 0xc100, 0),
    ...enable(),
    0xdb,
  ]);
  const path = join(workspace, "literal-dma.smc");
  await writeFile(path, bytes);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const root = (address) => ({
    address,
    initial_cpu: { e: false, m: true, x: true },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
  });
  let workflows = 0;
  const run = async (addresses, limit, assumptions = {}) => {
    const roots = addresses.map((address) => ({
      ...root(address),
      ...assumptions,
    }));
    const input = {
      path,
      roots,
      ...(limit === undefined ? {} : { max_work_items: limit }),
    };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, limit ?? 4096);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    return graph;
  };
  const reachable = (graph, address) => {
    const root = graph.roots.find(
      (root) => graph.states[root.state_index].address === address,
    );
    assert(root);
    const visited = new Set(),
      queue = [root.state_index];
    for (let position = 0; position < queue.length; position++) {
      const index = queue[position];
      if (visited.has(index)) continue;
      visited.add(index);
      queue.push(
        ...graph.edges
          .filter(
            (edge) =>
              edge.from_state === index && edge.admission === "followed",
          )
          .map((edge) => edge.to_state),
      );
    }
    return graph.states.filter((state) => visited.has(state.index));
  };
  const transfers = (states) =>
    states.filter((state) => state.status === "dma-transfer");
  const decoded = (states, address) =>
    states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
  const writes = (graph, states) =>
    transfers(states).flatMap((state) =>
      state.ram_writes.map((index) => graph.ram_writes[index]),
    );
  const last = (states) => states.at(-1);

  const copied = await run([main, selfModify, branched, stackAlias]);
  const mainStates = reachable(copied, main),
    mainDma = transfers(mainStates);
  assert.equal(mainDma.length, 5);
  assert.deepEqual(
    mainDma.map((state) => state.data_reads[0]),
    [0x22, 0, 0xd0, 0, 0x6b].map((value, offset) => ({
      source: "rom",
      cpu_address: 0xc000 + offset,
      file_offset: 512 + 0x4000 + offset,
      value,
    })),
  );
  assert.deepEqual(
    writes(copied, mainStates).map((write) => [
      write.ram_offset,
      write.value,
      write.source,
    ]),
    [0x22, 0, 0xd0, 0, 0x6b].map((value, offset) => [
      0x3000 + offset,
      value,
      { kind: "data", read_index: 0 },
    ]),
  );
  for (const address of [0x7e3000, 0x7e3004]) {
    const state = decoded(mainStates, address);
    assert(state);
    for (const byte of state.instruction.source_bytes) {
      assert.equal(byte.source, "ram");
      assert(
        mainDma.some((state) => state.ram_writes.includes(byte.write_index)),
      );
    }
  }
  assert.equal(
    copied.edges.filter(
      (edge) =>
        mainStates.some((state) => state.index === edge.from_state) &&
        edge.kind === "return" &&
        edge.admission === "followed",
    ).length,
    2,
  );
  const readBack = mainStates
    .filter((state) => state.status === "decoded")
    .flatMap((state) => state.data_reads)
    .filter((byte) => byte.source === "dma-register");
  assert.deepEqual(
    readBack.map((byte) => [byte.register_offset, byte.value]),
    [
      [2, 5],
      [3, 0xc0],
      [5, 0],
      [6, 0],
    ],
  );
  const modified = reachable(copied, selfModify);
  assert.equal(transfers(modified).length, 11);
  const stopped = decoded(modified, 0x7e3205);
  assert.equal(stopped.instruction.mnemonic, "STP");
  assert.equal(stopped.instruction.source_bytes[0].value, 0xdb);
  assert.equal(
    copied.prefetches[stopped.facts.prefetch_index].byte.value,
    0xdb,
  );
  assert.equal(decoded(modified, 0x7e3209), undefined);
  assert.ok(
    modified.some(
      (state) =>
        state.status === "dma-transfer" &&
        state.ram_writes.some(
          (index) =>
            copied.ram_writes[index].ram_offset === 0x3205 &&
            copied.ram_writes[index].value === 0x22,
        ),
    ),
  );
  assert.notEqual(
    decoded(modified, 0x7e3200).facts.ram_version,
    decoded(modified, 0x7e3205).facts.ram_version,
  );
  assert.equal(
    modified.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "STP",
    ).length,
    1,
  );
  const branches = reachable(copied, branched);
  assert.deepEqual(
    transfers(branches)
      .map((state) => state.data_reads[0].value)
      .sort((a, b) => a - b),
    [0x22, 0x6b],
  );
  assert.equal(
    branches.filter(
      (state) =>
        state.address === 0x7e6100 &&
        state.status === "decoded" &&
        state.instruction.mnemonic === "RTL",
    ).length,
    1,
  );
  assert.equal(
    branches.filter(
      (state) =>
        state.address === 0x7e6100 &&
        state.status === "frontier" &&
        state.source_bytes[0].value === 0x22,
    ).length,
    1,
  );
  const aliased = reachable(copied, stackAlias),
    aliasDma = transfers(aliased)[0];
  assert.equal(aliasDma.facts_after.frame_index, null);
  assert.equal(aliasDma.facts_after.stack_index, null);
  assert.equal(aliasDma.effects.length, 1);
  assert.equal(
    copied.edges.filter(
      (edge) =>
        aliased.some((state) => state.index === edge.from_state) &&
        edge.kind === "return" &&
        edge.admission === "followed" &&
        edge.frame_index === aliasDma.facts.frame_index,
    ).length,
    0,
  );

  const patterned = await run(patterns);
  const expectedPatterns = [
    [0, 0, 0, 0],
    [0, 1, 0, 1],
    [0, 0, 0, 0],
    [0, 0, 1, 1],
    [0, 1, 2, 3],
    [0, 1, 0, 1],
    [0, 0, 0, 0],
    [0, 0, 1, 1],
  ];
  for (const [mode, address] of patterns.entries()) {
    const dma = transfers(reachable(patterned, address));
    assert.deepEqual(
      dma.map((state) => state.transfer.b_address),
      expectedPatterns[mode].map((offset) => 0x2181 + offset),
    );
    assert.deepEqual(
      dma.map((state) => state.transfer.mode),
      Array(4).fill(mode),
    );
    assert.deepEqual(
      dma.map((state) => state.data_reads[0].value),
      [0x11, 0x22, 0x33, 0x44],
    );
  }
  const moved = await run([
    fixed,
    decrement,
    wrap,
    ordered,
    bWrap,
    portWrap,
    fixedDecrement,
  ]);
  assert.deepEqual(
    writes(moved, reachable(moved, fixed)).map((write) => write.value),
    [0x11, 0x11, 0x11],
  );
  assert.deepEqual(
    transfers(reachable(moved, fixed)).map(
      (state) => state.transfer.source_after,
    ),
    [0xc050, 0xc050, 0xc050],
  );
  assert.deepEqual(
    writes(moved, reachable(moved, decrement)).map((write) => write.value),
    [0x33, 0x22, 0x11],
  );
  const wrapped = transfers(reachable(moved, wrap));
  assert.deepEqual(
    wrapped.map((state) => state.transfer.a_address),
    [0x41ffff, 0x410000],
  );
  assert.deepEqual(
    wrapped.map((state) => state.data_reads[0].value),
    [0x44, 0x69],
  );
  const order = transfers(reachable(moved, ordered));
  assert.deepEqual(
    order.map(
      (state) => moved.dma_cursors[state.transfer.cursor_index].channel,
    ),
    [0, 2, 7],
  );
  assert.deepEqual(
    order.map((state) => state.data_reads[0].value),
    [0x11, 0x22, 0x33],
  );
  assert.deepEqual(
    writes(moved, reachable(moved, ordered)).map((write) => write.ram_offset),
    [0x4400, 0x4401, 0x4402],
  );

  assert.deepEqual(
    transfers(reachable(moved, bWrap)).map((state) => state.transfer.b_address),
    [0x21ff, 0x2100, 0x2101, 0x2102],
  );
  assert.deepEqual(
    writes(moved, reachable(moved, portWrap)).map((write) => [
      write.ram_offset,
      write.value,
    ]),
    [
      [0x1ffff, 0x6b],
      [0, 0x60],
    ],
  );
  assert.deepEqual(
    transfers(reachable(moved, fixedDecrement)).map((state) => [
      state.transfer.source_after,
      state.transfer.fixed,
      state.transfer.decrement,
    ]),
    [
      [0xc050, true, true],
      [0xc050, true, true],
    ],
  );
  const reverse = await run([reverseRom, reverseSram, unknownSource]);
  const ignored = transfers(reachable(reverse, reverseRom));
  assert.deepEqual(
    ignored.map((state) => state.data_reads[0].source),
    ["wram-port", "wram-port"],
  );
  assert.deepEqual(
    ignored.map((state) => state.data_reads[0].value),
    [0x6b, 0x60],
  );
  assert.deepEqual(
    ignored.map((state) => state.other_writes[0].admission),
    ["rom-ignored", "rom-ignored"],
  );
  assert.equal(last(ignored).facts_after.wram_address_low, 2);
  assert.equal(
    decoded(reachable(reverse, reverseRom), 0x7e5000).instruction.mnemonic,
    "RTL",
  );
  const unknown = transfers(reachable(reverse, reverseSram))[0];
  assert.equal(unknown.other_writes[0].admission, "unmodeled");
  assert.equal(unknown.facts_after.wram_address_low, null);
  assert.equal(unknown.ram_invalidations[0].end, 0x20000);
  assert.equal(decoded(reachable(reverse, reverseSram), 0x7e5000), undefined);
  const unavailable = transfers(reachable(reverse, unknownSource))[0];
  assert.equal(unavailable.data_reads[0].source, "unavailable");
  assert.equal(reverse.ram_writes[unavailable.ram_writes[0]].value, null);
  assert.equal(decoded(reachable(reverse, unknownSource), 0x7e5000), undefined);

  const restrictions = await run([
    ...blocked,
    collisionForward,
    collisionReverse,
    invalidReverse,
  ]);
  for (const address of blocked) {
    const dma = transfers(reachable(restrictions, address));
    assert.equal(dma.length, 1);
    assert.equal(dma[0].transfer.a_valid, false);
    assert.equal(dma[0].data_reads[0].source, "dma-blocked");
    assert.equal(dma[0].data_reads[0].reason, "a-bus-register");
    assert.equal(
      writes(restrictions, reachable(restrictions, address))[0].value,
      0,
    );
    assert.equal(dma[0].facts_after.wram_address_low, 1);
  }
  const suppressed = transfers(reachable(restrictions, collisionForward))[0];
  assert.equal(suppressed.transfer.b_valid, false);
  assert.equal(suppressed.data_reads[0].source, "ram");
  assert.deepEqual(suppressed.io_writes, []);
  assert.deepEqual(suppressed.ram_writes, []);
  assert.equal(suppressed.facts_after.wram_address_low, 0);
  assert.equal(
    decoded(reachable(restrictions, collisionForward), 0x7e5200).instruction
      .mnemonic,
    "RTL",
  );
  const zeroed = transfers(reachable(restrictions, collisionReverse))[0];
  assert.deepEqual(zeroed.data_reads, [
    {
      source: "dma-blocked",
      cpu_address: 0x2180,
      value: 0,
      reason: "wram-bus-collision",
    },
  ]);
  assert.equal(restrictions.ram_writes[zeroed.ram_writes[0]].ram_offset, 0x100);
  assert.equal(restrictions.ram_writes[zeroed.ram_writes[0]].value, 0);
  assert.equal(zeroed.facts_after.wram_address_low, 0);
  const invalid = transfers(reachable(restrictions, invalidReverse))[0];
  assert.equal(invalid.transfer.a_valid, false);
  assert.equal(invalid.data_reads[0].value, 0x6b);
  assert.equal(invalid.facts_after.wram_address_low, 1);
  assert.deepEqual(invalid.other_writes, []);
  assert.equal(last(reachable(restrictions, invalidReverse)).facts.a_low, 0x80);

  const uncertain = await run([
    unknownHdma,
    enabledHdma,
    missingBank,
    unknownMask,
  ]);
  for (const address of [unknownHdma, enabledHdma, missingBank, unknownMask]) {
    const states = reachable(uncertain, address),
      span = states.find((state) => state.status === "dma-unresolved");
    assert(span);
    assert.equal(transfers(states).length, 0);
    assert.equal(span.facts_after.dma_cursor, null);
    assert.equal(span.facts_after.wram_address_mid, null);
    assert.equal(span.ram_invalidations[0].end, 0x20000);
    assert.equal(decoded(states, 0x7e5500), undefined);
    assert.equal(
      uncertain.edges.filter(
        (edge) =>
          edge.from_state === span.index &&
          edge.kind === "dma-resume" &&
          edge.admission === "followed",
      ).length,
      1,
    );
    assert.equal(
      span.dma_register_writes.length,
      address === unknownMask ? 32 : 4,
    );
    const progress = states
      .filter((state) => state.status === "decoded")
      .flatMap((state) => state.data_reads)
      .find(
        (byte) => byte.source === "dma-register" && byte.register_offset === 10,
      );
    assert(progress);
    assert.equal(
      progress.value,
      address === unknownHdma || address === enabledHdma ? null : 0x77,
    );
  }
  assert.deepEqual(
    reachable(uncertain, missingBank).find(
      (state) => state.status === "dma-unresolved",
    ).missing_registers,
    [4],
  );
  const boundary = await run([interleaved, aliases]);
  const grace = boundary.dma_triggers.find(
    (trigger) => trigger.grace_write !== null,
  );
  assert(grace);
  assert.equal(grace.write.cpu_address, 0x420b);
  assert.equal(grace.grace_write.cpu_address, 0x420c);
  assert.equal(grace.grace_write.value, 1);
  const enabling = boundary.states[grace.state_index];
  assert.equal(enabling.hdma_writes[0].value, 1);
  assert.equal(enabling.facts_after.hdma_enable, 1);
  assert.notEqual(enabling.facts_after.dma_cursor, null);
  assert.equal(transfers(reachable(boundary, interleaved)).length, 0);
  assert.equal(
    boundary.frontiers.filter((frontier) => frontier.reason === "dma-context")
      .length,
    1,
  );
  assert.equal(
    reachable(boundary, interleaved).filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "STP",
    ).length,
    1,
  );
  const aliasStates = reachable(boundary, aliases),
    aliasReads = aliasStates
      .filter((state) => state.status === "decoded")
      .flatMap((state) => state.data_reads);
  assert.deepEqual(
    aliasReads
      .filter((byte) => byte.source === "dma-register")
      .map((byte) => [byte.register_offset, byte.value, byte.write_index]),
    [
      [
        11,
        0x55,
        boundary.dma_register_writes.find(
          (write) =>
            write.source.kind === "cpu" &&
            write.source.write.cpu_address === 0x80430f,
        ).index,
      ],
      [
        11,
        0x55,
        boundary.dma_register_writes.find(
          (write) =>
            write.source.kind === "cpu" &&
            write.source.write.cpu_address === 0x80430f,
        ).index,
      ],
    ],
  );
  assert(
    aliasReads.some(
      (byte) => byte.cpu_address === 0x430c && byte.source === "unavailable",
    ),
  );
  assert.equal(decoded(aliasStates, 0x7e4300).instruction.mnemonic, "RTL");
  assert.equal(transfers(aliasStates).length, 0);

  const before = await run([capacity], 24);
  assert.equal(before.coverage.decoded_states, 24);
  assert.equal(before.coverage.dma_states, 0);
  assert.equal(before.coverage.pending_states, 1);
  assert.equal(last(before.states).facts.dma_cursor, null);
  assert.notEqual(last(before.states).facts.dma_pending_trigger, null);
  assert.equal(before.ram_writes.length, 0);
  const bounded = await run([capacity]);
  assert.equal(bounded.termination, "work-limit");
  assert.deepEqual(bounded.coverage, {
    examined_states: 4096,
    decoded_states: 24,
    dma_states: 4071,
    hdma_states: 0,
    interrupt_states: 0,
    mode_states: 0,
    stack_states: 0,
    prefetch_states: 1,
    pending_states: 1,
    frontier_states: 0,
    unresolved_edges: 0,
    excluded_edges: 0,
  });
  const dma = transfers(bounded.states);
  assert.equal(dma[0].transfer.count_before, 0);
  assert.equal(last(dma).transfer.count_after, 61465);
  assert.equal(last(bounded.states).status, "pending");
  assert.notEqual(last(bounded.states).facts.dma_cursor, null);
  assert.equal(
    bounded.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "STP",
    ).length,
    0,
  );
  assert.equal(bounded.ram_writes.length, 4071);

  for (const [address, assumptions, enabled] of [
    [unknownHdma, { initial_hdma_enable: 0 }, false],
    [unknownHdma, { initial_hdma_enable: null }, true],
    [unknownHdma, { initial_hdma_enable: 1 }, true],
    [unknownHdma, { initial_hdma_enable: 255, hdma_events: [] }, false],
    [main, { initial_hdma_enable: 255 }, false],
    [enabledHdma, { initial_hdma_enable: 0 }, true],
  ]) {
    const graph = await run([address], 128, assumptions);
    assert.equal(
      graph.states[graph.roots[0].state_index].facts.hdma_enable,
      assumptions.initial_hdma_enable,
    );
    assert.equal(
      graph.frontiers.some((frontier) => frontier.reason === "dma-context"),
      enabled,
    );
    assert.equal(
      graph.states.some((state) => state.status === "dma-transfer"),
      !enabled,
    );
    if (!enabled) {
      const ramEntry = address === main ? 0x7e3000 : 0x7e5500;
      assert.ok(decoded(graph.states, ramEntry));
      assert.ok(
        graph.edges.some(
          (edge) => edge.kind === "return" && edge.admission === "followed",
        ),
      );
    }
  }
  assert.deepEqual(await readFile(path), bytes);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Literal static MDMA code copies, channel/bus rules, uncertainty and bounded pending work through the caller's public workflow; no hardware timing or HDMA execution claim.",
  };
}
