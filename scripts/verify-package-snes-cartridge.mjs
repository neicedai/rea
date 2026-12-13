import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const vectorFields = [
  ["native", "cop", 0x24],
  ["native", "brk", 0x26],
  ["native", "abort", 0x28],
  ["native", "nmi", 0x2a],
  ["native", "irq", 0x2e],
  ["emulation", "cop", 0x34],
  ["emulation", "abort", 0x38],
  ["emulation", "nmi", 0x3a],
  ["emulation", "reset", 0x3c],
  ["emulation", "irq-brk", 0x3e],
];
const loZeroAliases = () =>
  [
    ...Array.from({ length: 56 }, (_, index) => index * 0x20000 + 0x8000),
    ...Array.from({ length: 56 }, (_, index) => 0x808000 + index * 0x20000),
    ...Array.from({ length: 24 }, (_, index) => 0x400000 + index * 0x20000),
    ...Array.from({ length: 24 }, (_, index) => 0xc00000 + index * 0x20000),
  ].sort((left, right) => left - right);

/** Independent public-boundary expectations; no production parser/mapper imports. */
export async function verifyPackageSnesCartridge(invoke, workspace) {
  let workflows = 0;
  const sources = new Map();
  const run = async (kind, query = {}) => {
    let source = sources.get(kind);
    if (source === undefined) {
      const bytes = snesCartridgeFixture(kind);
      const path = join(workspace, `literal-${kind}.sfc`);
      await writeFile(path, bytes);
      source = {
        bytes,
        path,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
      sources.set(kind, source);
    }
    const evidence = await invoke("inspect-snes-cartridge", {
      path: source.path,
      ...query,
    });
    workflows++;
    assert.equal(evidence.subject.digest.sha256, source.sha256);
    const result = evidence.normalized_result;
    assert.deepEqual(result.artifact, {
      path: source.path,
      bytes: source.bytes.length,
      sha256: source.sha256,
    });
    assert.equal(
      result.header.checksumAlgorithm,
      "snes-address-line-mirror-sum16",
    );
    for (const candidate of result.header.headerCandidates) {
      assert.deepEqual(candidate.bytes, [
        ...source.bytes.subarray(
          candidate.fileOffset,
          candidate.fileOffset + 64,
        ),
      ]);
      assert.deepEqual(
        candidate.vectors,
        vectorFields.map(([mode, name, relative]) => ({
          mode,
          name,
          fileOffset: candidate.fileOffset + relative,
          address: source.bytes.readUInt16LE(candidate.fileOffset + relative),
        })),
      );
    }
    return result;
  };
  const selected = (result, offset, mapping, checksum) => {
    const header = result.header;
    assert.deepEqual(header.mapping, { status: "modeled", kind: mapping });
    assert.notEqual(header.selectedHeaderIndex, null);
    const candidate = header.headerCandidates[header.selectedHeaderIndex];
    assert.equal(candidate.fileOffset, offset);
    assert.equal(candidate.resetAddress, 0x8000);
    assert.equal(candidate.declaredRamBytes, 8192);
    assert.equal(candidate.plausible, true);
    assert.equal(header.computedChecksum, checksum);
    return candidate;
  };
  const rom = (result, address, fileOffset, romOffset, mirrored) =>
    assert.deepEqual(result.address_lookup, {
      status: "rom",
      address,
      file_offset: fileOffset,
      rom_offset: romOffset,
      mirrored,
    });
  const unmapped = (result, address, region) => {
    assert.equal(result.address_lookup.status, "unmapped");
    assert.equal(result.address_lookup.address, address);
    assert.equal(result.address_lookup.region, region);
    assert.ok(result.address_lookup.reason);
  };

  const lo = await run("lorom", { cpu_address: 0x008000, file_offset: 0 });
  const loHeader = selected(lo, 0x7fc0, "lorom", 53679);
  assert.equal(loHeader.title, "REA LOROM ORACLE");
  assert.equal(loHeader.mapMode, 0x20);
  assert.equal(loHeader.declaredRomBytes, 65536);
  assert.equal(loHeader.checksumPairValid, true);
  assert.equal(loHeader.checksumMatches, true);
  assert.deepEqual(lo.header.rom, { offset: 0, size: 65536 });
  assert.equal(lo.header.copierHeader, null);
  rom(lo, 0x008000, 0, 0, false);
  assert.deepEqual(lo.offset_lookup, {
    status: "rom",
    file_offset: 0,
    rom_offset: 0,
    cpu_addresses: loZeroAliases(),
  });
  rom(
    await run("lorom", { cpu_address: 0x018000 }),
    0x018000,
    0x8000,
    0x8000,
    false,
  );
  rom(await run("lorom", { cpu_address: 0x028000 }), 0x028000, 0, 0, true);
  rom(await run("lorom", { cpu_address: 0x808000 }), 0x808000, 0, 0, false);
  unmapped(await run("lorom", { cpu_address: 0x7e1234 }), 0x7e1234, "wram");
  unmapped(await run("lorom", { cpu_address: 0x002100 }), 0x002100, "io");
  unmapped(await run("lorom", { cpu_address: 0x700000 }), 0x700000, "sram");
  unmapped(await run("lorom", { cpu_address: 0x006000 }), 0x006000, "open-bus");
  const saveOverlay = await run("lorom", { cpu_address: 0x708000 });
  assert.equal(saveOverlay.address_lookup.status, "unmodeled");
  assert.equal(saveOverlay.address_lookup.address, 0x708000);
  assert.ok(saveOverlay.address_lookup.reason);

  const copier = await run("headered", {
    cpu_address: 0x008000,
    file_offset: 512,
  });
  selected(copier, 0x81c0, "lorom", 53679);
  assert.deepEqual(copier.header.copierHeader, { offset: 0, size: 512 });
  assert.deepEqual(copier.header.rom, { offset: 512, size: 65536 });
  rom(copier, 0x008000, 512, 0, false);
  assert.deepEqual(copier.offset_lookup, {
    status: "rom",
    file_offset: 512,
    rom_offset: 0,
    cpu_addresses: loZeroAliases(),
  });
  assert.equal(
    (await run("headered", { file_offset: 0 })).offset_lookup.status,
    "copier-header",
  );
  assert.equal(
    (await run("headered", { file_offset: 66048 })).offset_lookup.status,
    "outside-file",
  );

  const hi = await run("hirom", {
    cpu_address: 0xc12345,
    file_offset: 0x12345,
  });
  const hiHeader = selected(hi, 0xffc0, "hirom", 53639);
  assert.equal(hiHeader.mapMode, 0x31);
  assert.equal(hiHeader.declaredRomBytes, 131072);
  assert.equal(hiHeader.checksumMatches, true);
  rom(hi, 0xc12345, 0x12345, 0x12345, false);
  assert.deepEqual(hi.offset_lookup, {
    status: "rom",
    file_offset: 0x12345,
    rom_offset: 0x12345,
    cpu_addresses: [
      ...Array.from({ length: 31 }, (_, index) => 0x412345 + index * 0x20000),
      ...Array.from({ length: 32 }, (_, index) => 0xc12345 + index * 0x20000),
    ],
  });
  rom(
    await run("hirom", { cpu_address: 0x008000 }),
    0x008000,
    0x8000,
    0x8000,
    false,
  );
  unmapped(await run("hirom", { cpu_address: 0x206000 }), 0x206000, "sram");

  const ex = await run("exhirom", {
    cpu_address: 0x008000,
    file_offset: 0x408000,
  });
  const exHeader = selected(ex, 0x40ffc0, "exhirom", 56307);
  assert.equal(exHeader.declaredRomBytes, 8388608);
  assert.equal(ex.header.rom.size, 5242880);
  assert.equal(exHeader.checksumPairValid, true);
  assert.equal(exHeader.checksumMatches, true);
  rom(ex, 0x008000, 0x408000, 0x408000, false);
  assert.deepEqual(ex.offset_lookup, {
    status: "rom",
    file_offset: 0x408000,
    rom_offset: 0x408000,
    cpu_addresses: Array.from(
      { length: 8 },
      (_, index) => index * 0x100000 + 0x8000,
    ),
  });
  rom(
    await run("exhirom", { cpu_address: 0x808000 }),
    0x808000,
    0x8000,
    0x8000,
    false,
  );
  const tail = await run("exhirom", {
    cpu_address: 0x600000,
    file_offset: 0x400000,
  });
  rom(tail, 0x600000, 0x400000, 0x400000, true);
  assert.deepEqual(
    tail.offset_lookup.cpu_addresses,
    [0x400000, 0x500000, 0x600000, 0x700000],
  );

  const ambiguous = await run("ambiguous", {
    cpu_address: 0x008000,
    file_offset: 0,
  });
  assert.equal(ambiguous.header.selectedHeaderIndex, null);
  assert.equal(ambiguous.header.mapping.status, "ambiguous");
  assert.deepEqual(
    ambiguous.header.headerCandidates
      .filter((header) => header.plausible)
      .map((header) => [
        header.location,
        header.fileOffset,
        header.checksumMatches,
      ]),
    [
      ["lorom", 0x7fc0, true],
      ["hirom", 0xffc0, true],
    ],
  );
  assert.equal(ambiguous.address_lookup.status, "unmodeled");
  assert.equal(ambiguous.offset_lookup.status, "unmodeled");
  const damaged = await run("bad-checksum");
  const damagedHeader = selected(damaged, 0x7fc0, "lorom", 53682);
  assert.equal(damagedHeader.checksum, 53678);
  assert.equal(damagedHeader.checksumPairValid, false);
  assert.equal(damagedHeader.checksumMatches, false);
  const special = await run("special", {
    cpu_address: 0x008000,
    file_offset: 0,
  });
  assert.equal(special.header.mapping.status, "unmodeled");
  const specialHeader =
    special.header.headerCandidates[special.header.selectedHeaderIndex];
  assert.equal(specialHeader.mapMode, 0x23);
  assert.equal(specialHeader.cartridgeType, 0x35);
  assert.equal(specialHeader.checksumMatches, true);
  assert.equal(special.address_lookup.status, "unmodeled");
  assert.equal(special.offset_lookup.status, "unmodeled");
  const mismatch = await run("size-mismatch", {
    cpu_address: 0x008000,
    file_offset: 0,
  });
  const mismatchHeader =
    mismatch.header.headerCandidates[mismatch.header.selectedHeaderIndex];
  assert.equal(mismatchHeader.fileOffset, 0x7fc0);
  assert.equal(mismatchHeader.plausible, true);
  assert.equal(mismatchHeader.declaredRomBytes, 131072);
  assert.equal(mismatch.header.rom.size, 65536);
  assert.equal(mismatchHeader.checksumMatches, true);
  assert.equal(mismatch.header.mapping.status, "unmodeled");
  assert.equal(mismatch.address_lookup.status, "unmodeled");
  assert.equal(mismatch.offset_lookup.status, "unmodeled");
  for (const source of sources.values())
    assert.deepEqual(await readFile(source.path), source.bytes);
  assert.equal(workflows, 22);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Literal LoROM/HiROM/5 MiB ExHiROM headers, complete admitted ROM aliases, address-line tail checksum/mirrors, copier identity, RAM/I/O and uncertain save-overlay exclusion, damaged/ambiguous/size-mismatched headers and unmodeled SA-1. Static source interpretation only; no provider, execution or whole-game claim.",
  };
}
