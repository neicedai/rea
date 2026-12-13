import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal CPU/APU bus programs and expected returns; no production analysis helpers. */
export async function verifyPackageSnesApuIo(invoke, workspace) {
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
  const port = (address) => [
    ...store(0x2181, address & 255),
    ...store(0x2182, (address >>> 8) & 255),
    ...store(0x2183, address >>> 16),
  ];
  const channel = (control, destination, source, count = 0) =>
    [
      [0, control],
      [1, destination],
      [2, source & 255],
      [3, (source >>> 8) & 255],
      [4, source >>> 16],
      [5, count & 255],
      [6, count >>> 8],
    ].flatMap(([offset, value]) => store(0x4300 + offset, value));
  const root = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: true,
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  });
  const find = (graph, address, mnemonic) =>
    graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === address &&
        state.instruction.mnemonic === mnemonic,
    );
  const returns = (graph) =>
    graph.edges
      .filter((edge) => edge.kind === "return" && edge.admission === "followed")
      .map((edge) => edge.target_address);
  const apuStates = (graph) =>
    graph.states.filter((state) =>
      state.other_writes?.some((write) => write.admission === "apu-register"),
    );
  const preserved = (state, dma = true) => {
    assert.deepEqual(state.ram_invalidations, []);
    for (const field of [
      "ram_version",
      "frame_index",
      "wram_address_low",
      "wram_address_mid",
      "wram_address_high",
      ...(dma ? ["dma_version"] : []),
    ])
      assert.equal(state.facts_after[field], state.facts[field], field);
    assert.notEqual(state.facts.frame_index, null);
  };
  const run = async (
    name,
    { main, pieces = [], handler = [0x40], roots = [root()] },
  ) => {
    const bytes = snesCartridgeFixture("headered");
    const put = (address, code) => bytes.set(code, 512 + (address & 0x7fff));
    put(0x8000, main);
    put(0x9000, handler);
    for (const [address, code] of pieces) put(address, code);
    for (const vector of [0xffea, 0xffee]) put(vector, [0, 0x90]);
    const path = join(workspace, `literal-apu-io-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", { path, roots });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.roots.length, roots.length);
    for (const state of graph.states) {
      const fetches =
        state.status === "decoded" ? state.instruction.source_bytes : [];
      for (const byte of [...fetches, ...(state.data_reads ?? [])]) {
        if (byte.source === "rom")
          assert.equal(bytes[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          const write = graph.ram_writes[byte.write_index];
          assert.equal(write.value, byte.value);
          assert.equal(write.ram_offset, byte.ram_offset);
        }
      }
    }
    assert.deepEqual(await readFile(path), bytes);
    return graph;
  };

  const addresses = [0, 0x3f0000, 0x800000, 0xbf0000].flatMap((bank) =>
    Array.from({ length: 64 }, (_, offset) => bank + 0x2140 + offset),
  );
  const writes = addresses.flatMap((address) => [
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ]);
  const all = await run("mirrors", {
    main: [
      ...store(0x7e4000, 0x6b),
      ...port(0x6000),
      ...store(0x4300, 0x77),
      ...call(0xa000),
      0xdb,
    ],
    pieces: [
      [
        0xa000,
        [
          0xa9,
          0x55,
          ...writes,
          0xad,
          0x40,
          0x21,
          ...writes,
          ...call(0x7e4000),
          0x6b,
        ],
      ],
    ],
  });
  const allWrites = all.states.flatMap((state) => state.other_writes ?? []);
  assert.equal(allWrites.length, 512);
  assert.deepEqual(
    allWrites.map((write) => write.cpu_address),
    [...addresses, ...addresses],
  );
  for (const [index, write] of allWrites.entries()) {
    assert.equal(write.admission, "apu-register");
    assert.equal(write.value, index < 256 ? 0x55 : null);
    assert.equal(write.source.kind, "register");
  }
  for (const state of apuStates(all)) {
    preserved(state);
    assert.equal(state.facts_after.wram_address_mid, 0x60);
    assert.notEqual(state.facts.dma_version, null);
  }
  const readback = find(all, 0xa402, "LDA");
  assert.equal(readback.data_reads[0].value, null);
  assert.equal(readback.facts_after.a_low, null);
  assert(find(all, 0x7e4000, "RTL"));
  assert.deepEqual(returns(all), [0xa809, 0x808022]);

  const ramCode = [
    0xa9,
    0x33,
    0x8f,
    0x40,
    0x21,
    0x80,
    0xaf,
    0x43,
    0x21,
    0,
    0x8f,
    0x7f,
    0x21,
    0xbf,
    ...call(0xa000),
    0x6b,
  ];
  const ram = await run("ram-routine", {
    main: [
      ...ramCode.flatMap((value, offset) => store(0x7e4000 + offset, value)),
      ...call(0x7e4000),
      0xdb,
    ],
    pieces: [[0xa000, [0x6b]]],
  });
  assert.equal(apuStates(ram).length, 2);
  for (const state of apuStates(ram)) {
    preserved(state);
    assert(
      state.instruction.source_bytes.every(
        (byte) => byte.source === "ram" && byte.write_index !== null,
      ),
    );
  }
  assert.deepEqual(returns(ram), [0x7e4012, 0x808076]);

  for (const kind of ["nmi", "irq"]) {
    const interrupted = await run(kind, {
      main: [...store(0x7e4000, 0x6b), ...call(0xa000), 0xdb],
      pieces: [[0xa000, [0x6b]]],
      handler: [
        0xa9,
        0x77,
        0x8f,
        0x40,
        0x21,
        0,
        0xad,
        0x41,
        0x21,
        0x8f,
        0x7f,
        0x21,
        0x80,
        ...call(0x7e4000),
        0x40,
      ],
      roots: [
        root({
          initial_interrupt_disable: false,
          interrupt_events: [{ before_address: 0xa000, kind }],
        }),
      ],
    });
    const entry = interrupted.states.find(
      (state) => state.status === "interrupt-entry",
    );
    assert.equal(entry.interrupt_kind, kind);
    assert.equal(entry.interrupt_outcome, "entered");
    assert.equal(apuStates(interrupted).length, 2);
    for (const state of apuStates(interrupted)) preserved(state);
    assert.deepEqual(returns(interrupted), [0x9011, 0xa000, 0x80800a]);
    assert.deepEqual(
      interrupted.call_frames.map((frame) => frame.kind),
      ["rtl", "rti", "rtl"],
    );
  }

  const dma = await run("dma", {
    main: [
      ...store(0x7e4000, 0x6b),
      ...port(0x6000),
      ...channel(4, 0x40, 0x809000, 4),
      ...call(0xa000),
      0xdb,
    ],
    pieces: [
      [0x9000, [0x11, 0x22, 0x33, 0x44]],
      [0xa000, [...store(0x420b, 1), ...call(0x7e4000), 0x6b]],
    ],
  });
  assert.equal(apuStates(dma).length, 4);
  assert.deepEqual(
    apuStates(dma).map((state) => state.other_writes[0].cpu_address),
    [0x2140, 0x2141, 0x2142, 0x2143],
  );
  assert.deepEqual(
    apuStates(dma).map((state) => state.other_writes[0].value),
    [0x11, 0x22, 0x33, 0x44],
  );
  for (const state of apuStates(dma)) {
    assert.equal(state.status, "dma-transfer");
    assert.deepEqual(state.other_writes[0].source, {
      kind: "data",
      read_index: 0,
    });
    preserved(state, false);
  }
  assert.deepEqual(returns(dma), [0xa00a, 0x808046]);

  const hdma = await run("hdma", {
    main: [
      ...store(0x7e4000, 0x6b),
      ...port(0x6000),
      ...channel(4, 0x40, 0x809800),
      ...store(0x420c, 1),
      ...call(0xa000),
      0xdb,
    ],
    pieces: [
      [0x9800, [0x81, 0x11, 0x22, 0x33, 0x44, 0]],
      [0xa000, [...call(0x7e4000), 0x6b]],
    ],
    roots: [
      root({
        hdma_events: [
          { before_address: 0xa000, kind: "frame-start" },
          { before_address: 0xa000, kind: "scanline" },
        ],
      }),
    ],
  });
  assert.equal(apuStates(hdma).length, 4);
  assert.deepEqual(
    apuStates(hdma).map((state) => state.other_writes[0].cpu_address),
    [0x2140, 0x2141, 0x2142, 0x2143],
  );
  assert.deepEqual(
    apuStates(hdma).map((state) => state.other_writes[0].value),
    [0x11, 0x22, 0x33, 0x44],
  );
  for (const state of apuStates(hdma)) {
    assert.equal(state.status, "hdma-step");
    assert.deepEqual(state.other_writes[0].source, {
      kind: "data",
      read_index: 0,
    });
    preserved(state, false);
  }
  assert.deepEqual(returns(hdma), [0xa004, 0x80804c]);

  for (const destination of [0x7e4000, 0x001fee]) {
    const reverse = await run(`reverse-${destination}`, {
      main: [
        ...store(0x7e4000, 0x6b),
        ...channel(0x80, 0x40, destination, 1),
        ...call(0xa000),
        0xdb,
      ],
      pieces: [[0xa000, [...store(0x420b, 1), ...call(0x7e4000), 0x6b]]],
    });
    const transfer = reverse.states.find(
      (state) =>
        state.status === "dma-transfer" &&
        state.transfer.direction === "b-to-a",
    );
    assert.equal(transfer.data_reads[0].cpu_address, 0x2140);
    assert.equal(transfer.data_reads[0].value, null);
    assert.equal(transfer.ram_writes.length, 1);
    assert.equal(
      reverse.ram_writes[transfer.ram_writes[0]].cpu_address,
      destination === 0x001fee ? 0x001fee : 0x7e4000,
    );
    assert.equal(reverse.ram_writes[transfer.ram_writes[0]].value, null);
    assert.equal(apuStates(reverse).length, 0);
    if (destination === 0x7e4000) {
      assert.equal(find(reverse, 0x7e4000, "RTL"), undefined);
      assert.deepEqual(returns(reverse), []);
    } else {
      assert.equal(transfer.facts_after.frame_index, null);
      assert(find(reverse, 0x7e4000, "RTL"));
      assert.deepEqual(returns(reverse), [0xa00a]);
    }
  }

  for (const unknown of [false, true]) {
    const crossing = await run(`word-${unknown}`, {
      main: [...store(0x7e4000, 0xdb), ...port(0x4000), ...call(0xa000), 0xdb],
      pieces: [
        [
          0xa000,
          [
            0xc2,
            0x20,
            ...(unknown ? [0xad, 0x40, 0x21] : [0xa9, 0x55, 0x6b]),
            0x8d,
            0x7f,
            0x21,
            0xe2,
            0x20,
            ...call(0x7e4000),
            0x6b,
          ],
        ],
      ],
    });
    const written = find(crossing, 0xa005, "STA");
    assert.deepEqual(
      written.other_writes.map((write) => [
        write.cpu_address,
        write.value,
        write.byte_index,
        write.admission,
      ]),
      [[0x217f, unknown ? null : 0x55, 0, "apu-register"]],
    );
    assert.equal(written.io_writes.length, 1);
    assert.equal(written.io_writes[0].cpu_address, 0x2180);
    assert.equal(written.io_writes[0].value, unknown ? null : 0x6b);
    assert.equal(written.io_writes[0].byte_index, 1);
    assert.deepEqual(written.ram_invalidations, []);
    assert.equal(written.facts_after.wram_address_low, 1);
    assert.equal(written.facts_after.wram_address_mid, 0x40);
    assert.equal(written.facts_after.frame_index, written.facts.frame_index);
    assert.equal(Boolean(find(crossing, 0x7e4000, "RTL")), !unknown);
    assert.deepEqual(returns(crossing), unknown ? [] : [0xa00e, 0x80801c]);
  }

  const physical = await run("physical-and-rom", {
    main: [
      ...store(0x7e2140, 0x6b),
      ...store(0x7f217f, 0x6b),
      ...store(0x402140, 0x99),
      ...call(0x7e2140),
      ...call(0x7f217f),
      0xdb,
    ],
  });
  assert.equal(apuStates(physical).length, 0);
  const romWrite = find(physical, 0x80800e, "STA");
  assert.equal(romWrite.other_writes[0].admission, "rom-ignored");
  assert(find(physical, 0x7e2140, "RTL"));
  assert(find(physical, 0x7f217f, "RTL"));
  assert.deepEqual(returns(physical), [0x808016, 0x80801a]);

  for (const address of [0x702140, 0x002184]) {
    const unresolved = await run(`unmodeled-${address}`, {
      main: [...store(0x7e4000, 0x6b), ...call(0xa000), 0xdb],
      pieces: [[0xa000, [...store(address, 0x55), ...call(0x7e4000), 0x6b]]],
    });
    const written = find(unresolved, 0xa002, "STA");
    assert.equal(written.other_writes[0].admission, "unmodeled");
    assert.notEqual(written.ram_invalidations.length, 0);
    assert.equal(written.facts_after.frame_index, null);
    assert.equal(find(unresolved, 0x7e4000, "RTL"), undefined);
    assert.deepEqual(returns(unresolved), []);
  }
  return { ok: true, workflows, original_unchanged: true };
}
