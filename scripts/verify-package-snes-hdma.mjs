import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored HDMA tables, event assumptions and literal bus/CPU expectations; no production analysis helpers. */
export async function verifyPackageSnesHdma(invoke, workspace) {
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
  const channel = (n, control, b, table, bank = 0, omit = -1) =>
    [
      [0, control],
      [1, b],
      [2, table & 255],
      [3, (table >>> 8) & 255],
      [4, table >>> 16],
      [7, bank],
    ].flatMap(([offset, value]) =>
      offset === omit ? [] : store(0x4300 + 16 * n + offset, value),
    );
  const enable = (mask) => store(0x80420c, mask);
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = (table, destination, control = 0, bank = 0) => [
    ...port(destination),
    ...channel(0, control, 0x80, table, bank),
    ...enable(1),
  ];
  let next = 0x8000;
  const install = (
    before,
    after = [0xdb],
    kinds = ["frame-start", "scanline"],
  ) => {
    const address = next,
      boundary = address + before.length;
    next += 0x180;
    assert(next <= 0xc000 && before.length + after.length < 0x180);
    put(address, [...before, ...after]);
    const root = {
      address,
      initial_cpu: { e: false, m: true, x: true },
      initial_stack_pointer: 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
    };
    if (kinds !== null)
      root.hdma_events = kinds.map((kind) => ({
        before_address: boundary,
        kind,
      }));
    return { root, boundary };
  };
  const lines = (n) => ["frame-start", ...Array(n).fill("scanline")];
  put(0xc000, [0x85, ...call(0xd000), 0x6b, 0]);
  put(0xc020, [0x83, 0, 0xc1, 0, 0x99]);
  put(0xc050, [0x81, 0x6b, 0]);
  put(0xc060, [0x81, 0, 0]);
  put(0xc070, [0x82, 0x10, 0xd0, 0]);
  put(0xc100, [...call(0xd000), 0x6b, 0xea]);
  put(0xc110, [0xea, 0x6b]);
  put(0xd000, [0x6b]);
  put(0xd010, [0x60]);
  put(0xd100, [0x6b]);
  const main = install(
    prefix(0xc000, 0x3000),
    [...call(0x7e3000), 0xdb],
    lines(5),
  );
  const indirect = install(
    prefix(0xc020, 0x3100, 0x42),
    [
      0xad,
      5,
      0x43,
      0xad,
      6,
      0x43,
      0xad,
      8,
      0x43,
      0xad,
      9,
      0x43,
      ...call(0x7e3100),
      0xdb,
    ],
    lines(4),
  );
  const ramTable = install(
    [
      ...Array.from([0x81, 0x10, 0xc1, 0, 0x12], (value, offset) =>
        store(0x7e7000 + offset, value),
      ).flat(),
      ...prefix(0x7e7000, 0x3200, 0x42),
    ],
    [...call(0x7e3200), 0xdb],
  );
  const selfModify = install(
    [
      ...store(0x7e3300, 0xea),
      ...store(0x7e3301, 0xdb),
      ...prefix(0xc050, 0x3301),
    ],
    [...call(0x7e3300), 0xdb],
    ["frame-start"],
  );
  selfModify.root.hdma_events.push({
    before_address: 0x7e3301,
    kind: "scanline",
  });
  const stackAlias = install(
    prefix(0xc060, 0x1fee),
    [...call(0xd100), 0xdb],
    ["frame-start"],
  );
  stackAlias.root.hdma_events.push({
    before_address: 0xd100,
    kind: "scanline",
  });
  const pointer = install(
    prefix(0xc070, 0x20),
    [0xa2, 0, 0xfc, 0x20, 0, 0xdb],
    lines(2),
  );
  const modePatterns = [
    [0],
    [0, 1],
    [0, 0],
    [0, 0, 1, 1],
    [0, 1, 2, 3],
    [0, 1, 0, 1],
    [0, 0],
    [0, 0, 1, 1],
  ];
  const modes = modePatterns.map((pattern, mode) => {
    const table = 0xc200 + mode * 0x20;
    put(table, [0x81, ...[0x11, 0x22, 0x33, 0x44].slice(0, pattern.length), 0]);
    return install([
      ...port(0x4000),
      ...channel(0, mode | 0x18, 0x81, table),
      ...enable(1),
    ]);
  });
  put(0xc300, [0x81, 1, 2, 3, 4, 0]);
  const bWrap = install([
    ...port(0x4000),
    ...channel(0, 4, 0xff, 0xc300),
    ...enable(1),
  ]);
  put(0xc400, [3, 0x6b, 0]);
  put(0xc410, [0x82, 0xea, 0x6b, 0]);
  put(0xc420, [0x80, 0x6b, 0]);
  put(0xc430, [0x81, 0xea, 0x81, 0x6b, 0]);
  const hold = install(
    prefix(0xc400, 0x4000),
    [...call(0x7e4000), 0xdb],
    lines(3),
  );
  const repeat = install(
    prefix(0xc410, 0x4100),
    [...call(0x7e4100), 0xdb],
    lines(2),
  );
  const count128 = install(
    prefix(0xc420, 0x4200),
    [0xad, 0x0a, 0x43, 0xdb],
    lines(3),
  );
  const reload = install(
    prefix(0xc430, 0x4300),
    [...call(0x7e4300), 0xdb],
    lines(2),
  );
  put(0xc500, [0x81, 0x11, 0]);
  put(0xc510, [0x81, 0x22, 0]);
  put(0xc520, [0, 0x34, 0x12]);
  put(0xc530, [0x81, 0, 0]);
  const order = install([
    ...port(0x5000),
    ...channel(2, 0, 0x80, 0xc510),
    ...channel(0, 0, 0x80, 0xc500),
    ...enable(5),
  ]);
  const overlap = install([
    ...Array.from([0x81, 2, 0x81, 0x66, 0], (value, offset) =>
      store(0x7e7000 + offset, value),
    ).flat(),
    ...port(0x7002),
    ...channel(0, 0, 0x81, 0x7e7000),
    ...channel(2, 0, 0x80, 0xc530),
    ...enable(5),
  ]);
  const zeroIndirect = install(
    [
      ...channel(0, 0x40, 0x80, 0xc520),
      ...channel(2, 0, 0x80, 0xc510),
      ...enable(5),
    ],
    [0xad, 5, 0x43, 0xad, 6, 0x43, 0xdb],
    ["frame-start"],
  );
  put(0xc600, [0x81, 0xea, 0]);
  put(0xc620, [0x81, 0, 0x70, 0, 0]);
  put(0xc680, [0x81, 0xea, 0x6b, 0]);
  const reverseRom = install(
    [...store(0x7e5100, 0x6b), ...prefix(0xc600, 0x5100, 0x80)],
    [...call(0x7e5100), 0xdb],
  );
  const reverseRam = install(
    [
      ...Array.from([0x81, 0x6b, 0], (value, offset) =>
        store(0x7e7200 + offset, value),
      ).flat(),
      ...prefix(0x7e7200, 0x5200, 0x80),
    ],
    [0xaf, 1, 0x72, 0x7e, 0xdb],
  );
  const forwardCollision = install([
    ...Array.from([0x81, 0x6b, 0], (value, offset) =>
      store(0x7e7300 + offset, value),
    ).flat(),
    ...prefix(0x7e7300, 0x5200),
  ]);
  const reverseSram = install(
    [...store(0x7e5100, 0x6b), ...prefix(0xc620, 0x5100, 0xc0)],
    [...call(0x7e5100), 0xdb],
  );
  const blocked = install(prefix(0x4300, 0x5200));
  bytes[512 + 0xffff] = 0x81;
  bytes[512 + 0x8001] = 0;
  const bankWrap = install(prefix(0x41ffff, 0x5300, 0x18));
  const portWrap = install(prefix(0xc680, 0x1ffff, 2));
  put(0xc6a0, [0x81, 0x55, 0]);
  const graphics = install(
    [
      ...store(0x7e5500, 0x6b),
      ...store(0x7e2100, 0x6b),
      ...port(0x6000),
      ...channel(0, 0, 0, 0xc6a0),
      ...enable(1),
    ],
    [...call(0xd100), ...call(0x7e5500), ...call(0x7e2100), 0xdb],
    ["frame-start"],
  );
  graphics.root.hdma_events.push({ before_address: 0xd100, kind: "scanline" });
  const unknownMask = install(
    [
      ...store(0x7e5500, 0x6b),
      ...port(0x5500),
      ...channel(0, 0, 0x80, 0xc050),
      0xad,
      0,
      0x21,
      0x8d,
      0x0c,
      0x42,
    ],
    [...call(0x7e5500), 0xdb],
  );
  const missingBank = install(
    [
      ...store(0x7e5500, 0x6b),
      ...port(0x5500),
      ...channel(0, 0, 0x80, 0xc050, 0, 4),
      ...enable(1),
    ],
    [...call(0x7e5500), 0xdb],
  );
  const noFrame = install(
    [...store(0x7e5500, 0x6b), ...prefix(0xc050, 0x5500)],
    [...call(0x7e5500), 0xdb],
    ["scanline"],
  );
  const unknownDescriptor = install(
    [...store(0x7e5500, 0x6b), ...prefix(0x7e7400, 0x5500)],
    [...call(0x7e5500), 0xdb],
  );
  const midFrame = install(
    [
      ...port(0x5500),
      ...channel(0, 0, 0x80, 0xc050),
      ...channel(2, 0, 0x80, 0xc050),
      ...enable(1),
    ],
    [...enable(5), ...call(0x7e5500), 0xdb],
    ["frame-start"],
  );
  midFrame.root.hdma_events.push({
    before_address: midFrame.boundary + 6,
    kind: "scanline",
  });
  const omitted = install(
    [...store(0x7e5500, 0x6b), ...prefix(0xc050, 0x5500)],
    [...call(0x7e5500), 0xdb],
    null,
  );
  const empty = install(
    [...store(0x7e5500, 0x6b), ...prefix(0xc050, 0x5500)],
    [...call(0x7e5500), 0xdb],
    [],
  );
  put(0xc700, [0x81, 1, 0, 0, 0xaa]);
  const shared = install(
    prefix(0xc700, 0x5400, 0x40),
    [0xad, 5, 0x43, 0xa9, 1, 0x8d, 0x0b, 0x42, 0xdb],
    ["frame-start"],
  );
  shared.root.hdma_events.push({
    before_address: shared.boundary + 8,
    kind: "scanline",
  });
  put(0xe000, [0xff, ...Array(127).fill(0xea), 0]);
  const capacity = install(
    prefix(0xe000, 0x6000),
    [0xdb],
    Array.from({ length: 16 }, () => lines(127)).flat(),
  );
  const path = join(workspace, "literal-hdma.smc");
  await writeFile(path, bytes);
  const digest = createHash("sha256").update(bytes).digest("hex");
  let workflows = 0;
  const run = async (cases, limit) => {
    const roots = cases.map((item) => item.root);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      ...(limit === undefined ? {} : { max_work_items: limit }),
    });
    workflows++;
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, limit ?? 4096);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    return graph;
  };
  const statesFor = (graph, item) => {
    const root = graph.roots.find(
      (root) => graph.states[root.state_index].address === item.root.address,
    );
    assert(root);
    const seen = new Set(),
      queue = [root.state_index];
    for (let i = 0; i < queue.length; i++) {
      const index = queue[i];
      if (seen.has(index)) continue;
      seen.add(index);
      queue.push(
        ...graph.edges
          .filter(
            (edge) =>
              edge.from_state === index && edge.admission === "followed",
          )
          .map((edge) => edge.to_state),
      );
    }
    return graph.states.filter((state) => seen.has(state.index));
  };
  const hdma = (states) =>
    states.filter((state) => state.status === "hdma-step");
  const transfers = (states) =>
    hdma(states).filter(
      (state) =>
        state.hdma_step.kind === "transfer" &&
        state.hdma_step.transfer !== null,
    );
  const writes = (graph, states) =>
    transfers(states).flatMap((state) =>
      state.ram_writes.map((index) => graph.ram_writes[index]),
    );
  const decoded = (states, address) =>
    states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
  const readBack = (states) =>
    states
      .filter((state) => state.status === "decoded")
      .flatMap((state) => state.data_reads)
      .filter((byte) => byte.source === "dma-register");

  const copied = await run([
    main,
    indirect,
    ramTable,
    selfModify,
    stackAlias,
    pointer,
  ]);
  const mainStates = statesFor(copied, main),
    mainTransfers = transfers(mainStates);
  assert.deepEqual(
    writes(copied, mainStates).map((write) => [write.ram_offset, write.value]),
    [0x22, 0, 0xd0, 0, 0x6b].map((value, offset) => [0x3000 + offset, value]),
  );
  assert.deepEqual(
    mainTransfers.map((state) => state.data_reads[0].file_offset),
    [512 + 0x4001, 512 + 0x4002, 512 + 0x4003, 512 + 0x4004, 512 + 0x4005],
  );
  for (const address of [0x7e3000, 0x7e3004]) {
    const state = decoded(mainStates, address);
    assert(state);
    assert(
      state.instruction.source_bytes.every(
        (byte) =>
          byte.source === "ram" &&
          mainTransfers.some((state) =>
            state.ram_writes.includes(byte.write_index),
          ),
      ),
    );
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
  const indirectStates = statesFor(copied, indirect);
  assert.deepEqual(
    writes(copied, indirectStates).map((write) => write.value),
    [0x22, 0, 0xd0, 0, 0x6b, 0xea],
  );
  assert.deepEqual(
    readBack(indirectStates).map((byte) => [byte.register_offset, byte.value]),
    [
      [5, null],
      [6, 0x99],
      [8, 0x25],
      [9, 0xc0],
    ],
  );
  assert(
    !hdma(indirectStates).some((state) =>
      state.data_reads.some((byte) => byte.cpu_address === 0xc025),
    ),
  );
  const ramStates = statesFor(copied, ramTable);
  assert(
    hdma(ramStates)
      .filter(
        (state) =>
          state.hdma_step.kind === "descriptor" ||
          state.hdma_step.kind.startsWith("indirect-"),
      )
      .every(
        (state) =>
          state.data_reads[0].source === "ram" &&
          state.data_reads[0].write_index !== null,
      ),
  );
  assert.equal(decoded(ramStates, 0x7e3200).instruction.mnemonic, "NOP");
  assert.equal(decoded(ramStates, 0x7e3201).instruction.mnemonic, "RTL");
  const modified = statesFor(copied, selfModify);
  assert.equal(decoded(modified, 0x7e3301).instruction.mnemonic, "RTL");
  assert.notEqual(
    decoded(modified, 0x7e3300).facts.ram_version,
    decoded(modified, 0x7e3301).facts.ram_version,
  );
  assert.equal(
    decoded(modified, selfModify.boundary + 4).instruction.mnemonic,
    "STP",
  );
  const aliasStates = statesFor(copied, stackAlias),
    alias = transfers(aliasStates)[0];
  assert.equal(alias.facts_after.stack_index, null);
  assert.equal(alias.facts_after.frame_index, null);
  assert.equal(
    copied.edges.filter(
      (edge) =>
        aliasStates.some((state) => state.index === edge.from_state) &&
        edge.kind === "return" &&
        edge.admission === "followed" &&
        edge.frame_index === alias.facts.frame_index,
    ).length,
    0,
  );
  const pointerStates = statesFor(copied, pointer);
  assert.equal(decoded(pointerStates, 0xd010).instruction.mnemonic, "RTS");
  const table = copied.indirect_pointers.find((item) =>
    pointerStates.some((state) => state.index === item.state_index),
  );
  assert.equal(table.target_address, 0xd010);
  assert(
    table.source_bytes.every(
      (byte) => byte.source === "ram" && byte.write_index !== null,
    ),
  );

  const patterned = await run([...modes, bWrap]);
  for (const [mode, item] of modes.entries()) {
    const steps = transfers(statesFor(patterned, item));
    assert.deepEqual(
      steps.map((state) => state.hdma_step.transfer.b_address),
      modePatterns[mode].map((offset) => 0x2181 + offset),
    );
    assert.deepEqual(
      steps.map((state) => state.hdma_step.transfer.a_address),
      modePatterns[mode].map((_offset, index) => 0xc201 + mode * 0x20 + index),
    );
  }
  assert.deepEqual(
    transfers(statesFor(patterned, bWrap)).map(
      (state) => state.hdma_step.transfer.b_address,
    ),
    [0x21ff, 0x2100, 0x2101, 0x2102],
  );

  const counters = await run([hold, repeat, count128, reload]);
  assert.deepEqual(
    writes(counters, statesFor(counters, hold)).map((write) => write.value),
    [0x6b],
  );
  assert.equal(
    hdma(statesFor(counters, hold)).filter(
      (state) => state.hdma_step.kind === "dummy",
    ).length,
    2,
  );
  assert.deepEqual(
    writes(counters, statesFor(counters, repeat)).map((write) => write.value),
    [0xea, 0x6b],
  );
  const dummy = hdma(statesFor(counters, repeat)).find(
    (state) => state.hdma_step.kind === "dummy",
  );
  assert.equal(dummy.hdma_step.table_address, 0xc412);
  assert.equal(dummy.data_reads[0].value, 0x6b);
  assert.equal(
    transfers(statesFor(counters, repeat))[1].data_reads[0].cpu_address,
    0xc412,
  );
  assert.deepEqual(
    writes(counters, statesFor(counters, count128)).map((write) => write.value),
    [0x6b],
  );
  assert.equal(readBack(statesFor(counters, count128))[0].value, 0x7d);
  assert.deepEqual(
    hdma(statesFor(counters, reload))
      .filter((state) => state.hdma_step.kind === "descriptor")
      .map((state) => state.hdma_step.table_address),
    [0xc430, 0xc432, 0xc434],
  );

  const ordered = await run([order, overlap, zeroIndirect]);
  const orderStates = statesFor(ordered, order),
    orderTransfers = transfers(orderStates);
  assert.deepEqual(
    orderTransfers.map((state) => state.hdma_step.channel),
    [0, 2],
  );
  assert.deepEqual(
    writes(ordered, orderStates).map((write) => write.value),
    [0x11, 0x22],
  );
  assert(
    orderTransfers.at(-1).index <
      hdma(orderStates).find((state) => state.hdma_step.kind === "advance")
        .index,
  );
  const overlapping = statesFor(ordered, overlap),
    overwritten = hdma(overlapping).find(
      (state) =>
        state.hdma_step.kind === "descriptor" &&
        state.hdma_step.table_address === 0x7e7002,
    );
  assert.equal(overwritten.data_reads[0].value, 0);
  assert.equal(overwritten.data_reads[0].source, "ram");
  assert(
    transfers(overlapping).some(
      (state) =>
        state.hdma_step.channel === 2 &&
        state.ram_writes.includes(overwritten.data_reads[0].write_index),
    ),
  );
  assert.deepEqual(
    readBack(statesFor(ordered, zeroIndirect)).map((byte) => byte.value),
    [0x34, 0x12],
  );
  assert.deepEqual(
    hdma(statesFor(ordered, zeroIndirect))
      .filter((state) => state.hdma_step.kind.startsWith("indirect-"))
      .map((state) => state.hdma_step.table_address),
    [0xc521, 0xc522],
  );

  const buses = await run([
    reverseRom,
    reverseRam,
    forwardCollision,
    reverseSram,
    blocked,
    bankWrap,
    portWrap,
    graphics,
  ]);
  const ignored = transfers(statesFor(buses, reverseRom))[0];
  assert.equal(ignored.data_reads[0].source, "wram-port");
  assert.equal(ignored.data_reads[0].value, 0x6b);
  assert.equal(ignored.other_writes[0].admission, "rom-ignored");
  assert.equal(ignored.facts_after.wram_address_low, 1);
  assert.equal(
    decoded(statesFor(buses, reverseRom), 0x7e5100).instruction.mnemonic,
    "RTL",
  );
  const zeroed = transfers(statesFor(buses, reverseRam))[0];
  assert.deepEqual(zeroed.data_reads, [
    {
      source: "dma-blocked",
      cpu_address: 0x2180,
      value: 0,
      reason: "wram-bus-collision",
    },
  ]);
  assert.equal(buses.ram_writes[zeroed.ram_writes[0]].value, 0);
  assert.equal(zeroed.facts_after.wram_address_low, 0);
  const suppressed = transfers(statesFor(buses, forwardCollision))[0];
  assert.equal(suppressed.data_reads[0].source, "ram");
  assert.deepEqual(suppressed.ram_writes, []);
  assert.deepEqual(suppressed.io_writes, []);
  const unmodeled = transfers(statesFor(buses, reverseSram))[0];
  assert.equal(unmodeled.other_writes[0].admission, "unmodeled");
  assert.equal(unmodeled.facts_after.wram_address_low, null);
  assert.equal(decoded(statesFor(buses, reverseSram), 0x7e5100), undefined);
  const invalid = hdma(statesFor(buses, blocked)).find(
    (state) => state.hdma_step.kind === "descriptor",
  );
  assert.equal(invalid.data_reads[0].source, "dma-blocked");
  assert.equal(invalid.data_reads[0].reason, "a-bus-register");
  assert.deepEqual(
    hdma(statesFor(buses, bankWrap)).flatMap((state) =>
      state.data_reads.map((byte) => byte.cpu_address),
    ),
    [0x41ffff, 0x410000, 0x410001],
  );
  assert.deepEqual(
    writes(buses, statesFor(buses, portWrap)).map((write) => [
      write.ram_offset,
      write.value,
    ]),
    [
      [0x1ffff, 0xea],
      [0, 0x6b],
    ],
  );

  const graphicStates = statesFor(buses, graphics),
    graphicTransfer = transfers(graphicStates)[0];
  assert.equal(graphicTransfer.other_writes[0].admission, "ppu-register");
  assert.equal(graphicTransfer.other_writes[0].cpu_address, 0x2100);
  assert.deepEqual(graphicTransfer.ram_invalidations, []);
  assert.notEqual(graphicTransfer.facts_after.frame_index, null);
  assert.equal(graphicTransfer.facts_after.wram_address_mid, 0x60);
  assert.equal(decoded(graphicStates, 0x7e5500).instruction.mnemonic, "RTL");
  assert.equal(decoded(graphicStates, 0x7e2100).instruction.mnemonic, "RTL");
  assert.equal(
    buses.edges.filter(
      (edge) =>
        graphicStates.some((state) => state.index === edge.from_state) &&
        edge.kind === "return" &&
        edge.admission === "followed",
    ).length,
    3,
  );

  const uncertain = await run([
    unknownMask,
    missingBank,
    noFrame,
    unknownDescriptor,
    midFrame,
    omitted,
    empty,
  ]);
  for (const item of [
    unknownMask,
    missingBank,
    noFrame,
    unknownDescriptor,
    midFrame,
  ]) {
    const states = statesFor(uncertain, item),
      failure = hdma(states).find(
        (state) => state.hdma_outcome === "unresolved",
      );
    assert(failure);
    assert.equal(failure.facts_after.hdma_version, null);
    assert.equal(failure.facts_after.hdma_cursor, null);
    assert.equal(failure.facts_after.wram_address_low, null);
    assert.equal(failure.ram_invalidations[0].end, 0x20000);
    assert.equal(decoded(states, 0x7e5500), undefined);
  }
  assert.deepEqual(
    hdma(statesFor(uncertain, missingBank)).find(
      (state) => state.hdma_outcome === "unresolved",
    ).missing_registers,
    [4],
  );
  const partial = hdma(statesFor(uncertain, unknownDescriptor)).find(
    (state) => state.hdma_step.kind === "descriptor",
  );
  assert.equal(partial.data_reads[0].source, "ram");
  assert.equal(partial.data_reads[0].value, null);
  assert.equal(transfers(statesFor(uncertain, midFrame)).length, 1);
  assert.equal(hdma(statesFor(uncertain, omitted)).length, 0);
  assert.equal(decoded(statesFor(uncertain, omitted), 0x7e5500), undefined);
  assert.equal(hdma(statesFor(uncertain, empty)).length, 0);
  assert.equal(
    decoded(statesFor(uncertain, empty), 0x7e5500).instruction.mnemonic,
    "RTL",
  );

  const interacting = await run([shared]);
  const mdma = interacting.states.find(
    (state) => state.status === "dma-transfer",
  );
  assert(mdma);
  assert.equal(mdma.transfer.count_before, 1);
  assert.equal(mdma.transfer.a_address, 0xc700);
  assert.equal(interacting.ram_writes[mdma.ram_writes[0]].value, 0x81);
  assert.equal(
    transfers(interacting.states)[0].hdma_step.transfer.a_address,
    0,
  );
  assert.equal(
    transfers(interacting.states)[0].hdma_step.transfer.b_valid,
    false,
  );

  const before = await run([capacity], 20);
  assert.equal(before.coverage.hdma_states, 0);
  assert.equal(before.ram_writes.length, 0);
  assert.equal(before.states.at(-1).status, "pending");
  assert.equal(before.states.at(-1).facts.hdma_event_index, 0);
  const pendingByte = await run([capacity], 24);
  assert.equal(pendingByte.coverage.hdma_states, 4);
  assert.equal(pendingByte.ram_writes.length, 0);
  assert.equal(
    hdma(pendingByte.states).flatMap((state) => state.data_reads).length,
    1,
  );
  assert.equal(
    pendingByte.hdma_cursors[pendingByte.states.at(-1).facts.hdma_cursor].stage,
    "transfer",
  );
  const bounded = await run([capacity]);
  assert.equal(bounded.termination, "work-limit");
  assert.deepEqual(bounded.coverage, {
    examined_states: 4096,
    decoded_states: 20,
    dma_states: 0,
    hdma_states: 4076,
    interrupt_states: 0,
    mode_states: 0,
    stack_states: 0,
    prefetch_states: 0,
    pending_states: 1,
    frontier_states: 0,
    unresolved_edges: 0,
    excluded_edges: 0,
  });
  assert.equal(bounded.ram_writes.length, 1013);
  assert.equal(bounded.states.at(-1).status, "pending");
  assert.equal(bounded.states.at(-1).facts.hdma_event_index, 1021);
  assert.equal(bounded.states.at(-1).facts.hdma_cursor, null);
  assert.equal(
    bounded.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "STP",
    ).length,
    0,
  );
  assert.deepEqual(await readFile(path), bytes);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Conditional static HDMA tables and caller-qualified frame/scanline effects on WRAM code, pointers and return proofs; no measured timing, interrupts or hardware execution claim.",
  };
}
