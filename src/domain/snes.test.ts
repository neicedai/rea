import { expect, it } from "vitest";
import { snesCartridgeFixture } from "./snes.fixture.js";
import { parseSnesRom } from "./snes.js";
import { snesRomMetadataSchema, snesCartridgeSchema } from "./snesCartridge.js";
import { mapSnesCpuAddress, snesFileOffsetAliases } from "./snesMapper.js";

const metadata = (bytes: Uint8Array) => {
  const result = parseSnesRom(bytes);
  if (!result.ok) throw new Error(result.error);
  expect(snesRomMetadataSchema.safeParse(result.value).success).toBe(true);
  return result.value;
};

it.each([false, true])(
  "retains copier prefix=%s and coherent LoROM observations",
  (copierHeader) => {
    const source = snesCartridgeFixture({ copierHeader });
    const parsed = metadata(source);
    const prefix = copierHeader ? 512 : 0;
    expect(parsed).toMatchObject({
      copierHeader: copierHeader ? { offset: 0, size: 512 } : null,
      rom: { offset: prefix, size: 65536 },
      selectedHeaderIndex: 0,
      mapping: { status: "modeled", kind: "lorom" },
    });
    expect(parsed.headerCandidates[0]).toMatchObject({
      fileOffset: prefix + 0x7fc0,
      checksumPairValid: true,
      checksumMatches: true,
      resetAddress: 0x8000,
      plausible: true,
    });
    expect(mapSnesCpuAddress(parsed, 0x808001)).toMatchObject({
      status: "rom",
      file_offset: prefix + 1,
    });
    expect(mapSnesCpuAddress(parsed, 0x018001)).toMatchObject({
      status: "rom",
      file_offset: prefix + 0x8001,
    });
    expect(mapSnesCpuAddress(parsed, 0x408001)).toMatchObject({
      status: "rom",
      file_offset: prefix + 1,
      mirrored: true,
    });
    expect(mapSnesCpuAddress(parsed, 0x400001)).toMatchObject({
      status: "rom",
      file_offset: prefix + 1,
    });
    const alias = snesFileOffsetAliases(parsed, prefix + 1);
    if (alias.status !== "rom") throw new Error(alias.status);
    expect(alias.cpu_addresses).toContain(0x808001);
    expect(alias.cpu_addresses).toContain(0x400001);
    expect(alias.cpu_addresses).not.toContain(0x7e0001);
    if (copierHeader)
      expect(snesFileOffsetAliases(parsed, 1).status).toBe("copier-header");
  },
);

it("maps HiROM full banks and ExHiROM upper source tail without flattening aliases", () => {
  const hirom = metadata(
    snesCartridgeFixture({ mapping: "hirom", size: 0x20000 }),
  );
  expect(mapSnesCpuAddress(hirom, 0xc00001)).toMatchObject({
    status: "rom",
    file_offset: 1,
  });
  expect(mapSnesCpuAddress(hirom, 0x008001)).toMatchObject({
    status: "rom",
    file_offset: 0x8001,
  });
  expect(mapSnesCpuAddress(hirom, 0xc10001)).toMatchObject({
    status: "rom",
    file_offset: 0x10001,
  });
  const exhirom = metadata(snesCartridgeFixture({ mapping: "exhirom" }));
  expect(exhirom.headerCandidates[3]).toMatchObject({
    checksumMatches: true,
    checksumPairValid: true,
  });
  expect(mapSnesCpuAddress(exhirom, 0xc00001)).toMatchObject({
    status: "rom",
    file_offset: 1,
  });
  expect(mapSnesCpuAddress(exhirom, 0x008001)).toMatchObject({
    status: "rom",
    file_offset: 0x408001,
  });
  expect(mapSnesCpuAddress(exhirom, 0x508001)).toMatchObject({
    status: "rom",
    file_offset: 0x408001,
    mirrored: true,
  });
  expect(mapSnesCpuAddress(exhirom, 0x808001)).toMatchObject({
    status: "rom",
    file_offset: 0x8001,
  });
  const alias = snesFileOffsetAliases(exhirom, 0x408001);
  if (alias.status !== "rom") throw new Error(alias.status);
  expect(alias.cpu_addresses).toContain(0x008001);
  expect(alias.cpu_addresses).not.toContain(0x808001);
});

it("keeps all plausible headers ambiguous rather than selecting a scoring winner", () => {
  const bytes = snesCartridgeFixture();
  const hi = snesCartridgeFixture({ mapping: "hirom" });
  bytes.set(hi.subarray(0xffc0, 0x10000), 0xffc0);
  const parsed = metadata(bytes);
  expect(parsed.selectedHeaderIndex).toBeNull();
  expect(parsed.mapping.status).toBe("ambiguous");
  expect(mapSnesCpuAddress(parsed, 0x808000).status).toBe("unmodeled");
});

it("preserves bad checksums and non-ASCII titles without inventing text or hardware coverage", () => {
  const bytes = snesCartridgeFixture();
  bytes[0x7fdc] = bytes[0x7fdc]! ^ 1;
  const bad = metadata(bytes);
  expect(bad.headerCandidates[0]).toMatchObject({
    checksumPairValid: false,
    checksumMatches: false,
    plausible: true,
  });
  const japanese = snesCartridgeFixture();
  japanese[0x7fc0] = 0xa6;
  const parsed = metadata(japanese);
  expect(parsed.headerCandidates[0]).toMatchObject({
    title: null,
    plausible: true,
  });
  expect(parsed.headerCandidates[0]!.bytes[0]).toBe(0xa6);
  const special = metadata(snesCartridgeFixture({ cartridgeType: 0x34 }));
  expect(special.mapping).toMatchObject({ status: "unmodeled" });
  expect(mapSnesCpuAddress(special, 0x808000).status).toBe("unmodeled");
});

it("never resolves work RAM, register or save apertures as source ROM", () => {
  const lo = metadata(snesCartridgeFixture());
  for (const address of [0x7e8000, 0x7f0000, 0x000001, 0x800001])
    expect(mapSnesCpuAddress(lo, address)).toMatchObject({
      status: "unmapped",
      region: "wram",
    });
  for (const address of [0x002100, 0x804200])
    expect(mapSnesCpuAddress(lo, address)).toMatchObject({
      status: "unmapped",
      region: "io",
    });
  expect(mapSnesCpuAddress(lo, 0x700001)).toMatchObject({
    status: "unmapped",
    region: "sram",
  });
  const hi = metadata(snesCartridgeFixture({ mapping: "hirom" }));
  expect(mapSnesCpuAddress(hi, 0x206000)).toMatchObject({
    status: "unmapped",
    region: "sram",
  });
  expect(snesFileOffsetAliases(lo, 65536).status).toBe("outside-file");
});

it("retains inconsistent size declarations while refusing to fabricate truncated-ROM mirrors", () => {
  for (const code of [5, 12]) {
    const source = snesCartridgeFixture();
    source[0x7fd7] = code;
    const parsed = metadata(source);
    expect(parsed.headerCandidates[0]!.declaredRomBytes).toBe(1024 * 2 ** code);
    expect(parsed.mapping.status).toBe("unmodeled");
    expect(mapSnesCpuAddress(parsed, 0x808000).status).toBe("unmodeled");
  }
  const threeMiB = metadata(snesCartridgeFixture({ size: 0x300000 }));
  expect(threeMiB.mapping).toEqual({ status: "modeled", kind: "lorom" });
  expect(threeMiB.headerCandidates[0]!.declaredRomBytes).toBe(0x400000);
});

it("preserves uncertainty where a small LoROM save board can overlay upper ROM aliases", () => {
  const source = snesCartridgeFixture({ cartridgeType: 2 });
  source[0x7fd8] = 5;
  const parsed = metadata(source);
  expect(mapSnesCpuAddress(parsed, 0x708000)).toMatchObject({
    status: "unmodeled",
  });
  expect(mapSnesCpuAddress(parsed, 0xf08000)).toMatchObject({
    status: "unmodeled",
  });
  expect(mapSnesCpuAddress(parsed, 0x700000)).toMatchObject({
    status: "unmapped",
    region: "sram",
  });
  expect(mapSnesCpuAddress(parsed, 0x808000)).toMatchObject({
    status: "rom",
    file_offset: 0,
  });
  const alias = snesFileOffsetAliases(parsed, 0);
  if (alias.status !== "rom") throw new Error(alias.status);
  expect(alias.cpu_addresses).not.toContain(0x708000);
  expect(alias.cpu_addresses).not.toContain(0xf08000);
  expect(alias.cpu_addresses).toContain(0x808000);
});

it("rejects arbitrary blobs, partial blocks and sizes outside the cartridge aperture", () => {
  for (const bytes of [
    Buffer.alloc(65536),
    Buffer.alloc(64, 255),
    Buffer.alloc(65535),
    Buffer.alloc(0x808000),
  ])
    expect(parseSnesRom(bytes).ok).toBe(false);
  const bytes = snesCartridgeFixture();
  bytes.writeUInt16LE(0x7fff, 0x7ffc);
  expect(parseSnesRom(bytes).ok).toBe(false);
});

it("rejects malformed report geometry and header facts before any source mapping", () => {
  const valid = snesRomMetadataSchema.parse(metadata(snesCartridgeFixture()));
  const candidate = valid.headerCandidates[0]!;
  const replaceCandidate = (replacement: typeof candidate) => ({
    ...valid,
    headerCandidates: [replacement, ...valid.headerCandidates.slice(1)],
  });
  for (const invalid of [
    { ...valid, rom: { ...valid.rom, size: 0 } },
    { ...valid, rom: { ...valid.rom, offset: 1 } },
    { ...valid, copierHeader: { offset: 0, size: 512 } },
    { ...valid, selectedHeaderIndex: 3 },
    { ...valid, selectedHeaderIndex: null },
    { ...valid, headerCandidates: valid.headerCandidates.slice(0, 1) },
    { ...valid, computedChecksum: valid.computedChecksum ^ 1 },
    { ...valid, mapping: { status: "modeled", kind: "hirom" } },
    replaceCandidate({ ...candidate, fileOffset: candidate.fileOffset + 1 }),
    replaceCandidate({ ...candidate, mapMode: 0x21 }),
    replaceCandidate({
      ...candidate,
      bytes: [candidate.bytes[0]! ^ 1, ...candidate.bytes.slice(1)],
    }),
  ])
    expect(snesRomMetadataSchema.safeParse(invalid).success).toBe(false);
  expect(
    mapSnesCpuAddress({ ...valid, rom: { ...valid.rom, size: 0 } }, 0x808000)
      .status,
  ).toBe("unmodeled");
  expect(
    mapSnesCpuAddress(
      { ...valid, mapping: { status: "modeled", kind: "exhirom" } },
      0x008000,
    ).status,
  ).toBe("unmodeled");
  expect(
    snesCartridgeSchema.safeParse({
      artifact: { path: "/fake.sfc", bytes: 0, sha256: "0".repeat(64) },
      header: valid,
      address_lookup: null,
      offset_lookup: null,
      limitations: [],
    }).success,
  ).toBe(false);
});
