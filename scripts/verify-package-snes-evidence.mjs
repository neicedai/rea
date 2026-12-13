import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal ROM/CPU/file coordinates across layouts; no production mapping or decoding helpers. */
export async function verifyPackageSnesEvidence(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const port = (high) => [
    ...store(0x2181, 0),
    ...store(0x2182, high),
    ...store(0x2183, 0),
  ];
  for (const kind of ["lorom", "headered", "hirom", "exhirom"]) {
    const bytes = snesCartridgeFixture(kind);
    const prefix = kind === "headered" ? 512 : 0;
    const low = kind === "lorom" || kind === "headered";
    const rootOffset = low ? prefix : 0x8000;
    const systemOffset = (address) =>
      low
        ? prefix + address - 0x8000
        : (kind === "exhirom" ? 0x400000 : 0) + address;
    const program = [
      0xb2, 0, 0x8f, 0, 0x30, 0x7e, 0x22, 0, 0x30, 0x7e, 2, 0xaa, 0xdb,
    ];
    bytes.set(program, rootOffset);
    bytes.set([0, 0xc0], systemOffset(0xb100));
    bytes[systemOffset(0xc000)] = 0x6b;
    bytes.set([0, 0x90], systemOffset(0xffe4));
    bytes.set([0x6c, 0, 0xb0], systemOffset(0x9000));
    bytes.set([0, 0xa0], systemOffset(0xb000));
    bytes[systemOffset(0xa000)] = 0x40;
    const dma = [
      ...port(0x35),
      ...store(0x4300, 0),
      ...store(0x4301, 0x80),
      ...store(0x4302, 0),
      ...store(0x4303, 0xc1),
      ...store(0x4304, 0),
      ...store(0x4305, 1),
      ...store(0x4306, 0),
      ...store(0x420c, 0),
      ...store(0x420b, 1),
      0x22,
      0,
      0x35,
      0x7e,
      0xdb,
    ];
    const hdma = [
      ...port(0x36),
      ...store(0x4300, 0),
      ...store(0x4301, 0x80),
      ...store(0x4302, 0),
      ...store(0x4303, 0xc2),
      ...store(0x4304, 0),
      ...store(0x420c, 1),
    ];
    bytes.set(dma, rootOffset + 0x100);
    bytes.set([...hdma, 0x22, 0, 0x36, 0x7e, 0xdb], rootOffset + 0x200);
    bytes[systemOffset(0xc100)] = 0x6b;
    bytes.set([0x81, 0x6b, 0], systemOffset(0xc200));
    const path = join(workspace, `literal-evidence-${kind}.sfc`);
    await writeFile(path, bytes);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const run = async (command, input) => {
      const evidence = await invoke(command, { path, ...input });
      workflows++;
      assert.equal(evidence.parameters.path, path);
      assert.equal(evidence.subject.digest.sha256, digest);
      return evidence.normalized_result;
    };
    const disassembled = await run("disassemble-snes-code", {
      start_address: 0x808000,
      initial_cpu: { e: false, m: true, x: true },
      instruction_count: 1,
    });
    assert.equal(disassembled.disassembly.status, "derived");
    assert.deepEqual(
      disassembled.disassembly.instructions[0].source_bytes.map((byte) => [
        byte.cpu_address,
        byte.file_offset,
        byte.value,
      ]),
      [
        [0x808000, rootOffset, 0xb2],
        [0x808001, rootOffset + 1, 0],
      ],
    );
    const vectorCode = await run("disassemble-snes-code", {
      start_address: 0xffe4,
      initial_cpu: { e: false, m: true, x: true },
      instruction_count: 1,
    });
    assert.equal(vectorCode.disassembly.status, "derived");
    assert.deepEqual(
      vectorCode.disassembly.instructions[0].source_bytes.map((byte) => [
        byte.file_offset,
        byte.value,
      ]),
      [
        [systemOffset(0xffe4), 0],
        [systemOffset(0xffe5), 0x90],
      ],
    );
    const cartridge = await run("inspect-snes-cartridge", {
      cpu_address: 0x808000,
      file_offset: rootOffset,
    });
    assert.equal(cartridge.artifact.bytes, bytes.length);
    assert.equal(cartridge.address_lookup.file_offset, rootOffset);
    assert(cartridge.offset_lookup.cpu_addresses.includes(0x808000));
    const aliases = [
      0x808000,
      kind === "exhirom" ? 0xc08000 : 0x8000,
      0x808100,
      0x808200,
    ];
    const roots = aliases.map((address) => ({
      address,
      initial_cpu: { e: false, m: true, x: true },
      initial_stack_pointer: 0x1ff0,
      initial_direct_page: 0xb100,
      initial_data_bank: 0,
      initial_interrupt_disable: true,
      interrupt_events: [],
      hdma_events:
        address === 0x808200
          ? [
              { before_address: 0x808200 + hdma.length, kind: "frame-start" },
              { before_address: 0x808200 + hdma.length, kind: "scanline" },
            ]
          : [],
    }));
    const report = await run("discover-snes-code", { roots });
    const graph = report.discovery;
    assert.equal(graph.status, "derived");
    assert.deepEqual(
      graph.roots.map((root) => graph.states[root.state_index].address),
      aliases,
    );
    const observed = new Map();
    const checkByte = (byte) => {
      if (byte.file_offset === undefined) return;
      assert.equal(bytes[byte.file_offset], byte.value);
      if (observed.has(byte.file_offset))
        assert.equal(observed.get(byte.file_offset), byte.value);
      observed.set(byte.file_offset, byte.value);
    };
    for (const state of graph.states) {
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(checkByte);
      state.data_reads?.forEach(checkByte);
      state.data_pointer?.source_bytes.forEach(checkByte);
    }
    graph.indirect_pointers.forEach((pointer) =>
      pointer.source_bytes.forEach(checkByte),
    );
    const loads = graph.states.filter(
      (state) => state.status === "decoded" && state.data_pointer !== null,
    );
    assert.equal(loads.length, 2);
    for (const state of loads) {
      assert.deepEqual(
        state.data_pointer.source_bytes.map((byte) => [
          byte.cpu_address,
          byte.file_offset,
        ]),
        [
          [0xb100, systemOffset(0xb100)],
          [0xb101, systemOffset(0xb101)],
        ],
      );
      assert.deepEqual(
        state.data_reads.map((byte) => [
          byte.cpu_address,
          byte.file_offset,
          byte.value,
        ]),
        [[0xc000, systemOffset(0xc000), 0x6b]],
      );
    }
    for (const state of graph.states.filter(
      (state) =>
        state.status === "decoded" && state.software_interrupt !== null,
    ))
      assert.deepEqual(
        state.data_reads.map((byte) => [
          byte.cpu_address,
          byte.file_offset,
          byte.value,
        ]),
        [
          [0xffe4, systemOffset(0xffe4), 0],
          [0xffe5, systemOffset(0xffe5), 0x90],
        ],
      );
    for (const pointer of graph.indirect_pointers)
      assert.deepEqual(
        pointer.source_bytes.map((byte) => [
          byte.cpu_address,
          byte.file_offset,
        ]),
        [
          [0xb000, systemOffset(0xb000)],
          [0xb001, systemOffset(0xb001)],
        ],
      );
    assert.equal(
      graph.edges.filter(
        (edge) => edge.kind === "return" && edge.admission === "followed",
      ).length,
      6,
    );
    assert.equal(graph.coverage.dma_states, 1);
    assert(graph.coverage.hdma_states > 0);
    assert.deepEqual(await readFile(path), bytes);
  }
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Authenticated native reports and literal cartridge-bound ROM coordinates; no hardware or whole-game claim.",
  };
}
