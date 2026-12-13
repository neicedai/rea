import type { SnesRomMetadata } from "./snes.js";
import { snesWramOffset } from "./snesMemory.js";

export type SnesCpuAddressResolution =
  | {
      readonly status: "rom";
      readonly address: number;
      readonly file_offset: number;
      readonly rom_offset: number;
      readonly mirrored: boolean;
    }
  | {
      readonly status: "unmapped";
      readonly address: number;
      readonly region: "wram" | "io" | "sram" | "open-bus";
      readonly reason: string;
    }
  | {
      readonly status: "unmodeled";
      readonly address: number;
      readonly reason: string;
    };

/** Fold disconnected ROM address lines, retaining the actual non-power-of-two tail. */
const mirror = (address: number, size: number): number => {
  let base = 0;
  let mask = 0x800000;
  while (address >= size) {
    while ((address & mask) === 0) mask >>>= 1;
    address -= mask;
    if (size > mask) {
      size -= mask;
      base += mask;
    }
  }
  return base + address;
};

/** Conventional board ROM decode; WRAM, I/O, SRAM and unknown apertures never become ROM. */
export const mapSnesCpuAddress = (
  metadata: SnesRomMetadata,
  address: number,
): SnesCpuAddressResolution => {
  if (!Number.isInteger(address) || address < 0 || address > 0xffffff)
    return {
      status: "unmodeled",
      address,
      reason: "Expected a 24-bit CPU address",
    };
  if (
    !Number.isInteger(metadata.rom.size) ||
    metadata.rom.size < 0x8000 ||
    metadata.rom.size > 0x800000 ||
    metadata.rom.size % 0x8000 !== 0
  )
    return {
      status: "unmodeled",
      address,
      reason:
        "ROM source size is outside the aligned conventional cartridge aperture",
    };
  const bank = address >>> 16;
  const offset = address & 0xffff;
  const lowBank = bank & 0x7f;
  const unmapped = (
    region: "wram" | "io" | "sram" | "open-bus",
    reason: string,
  ): SnesCpuAddressResolution => ({
    status: "unmapped",
    address,
    region,
    reason,
  });
  if (snesWramOffset(address) !== null)
    return unmapped(
      "wram",
      "This address maps work RAM, whose contents are not in the cartridge ROM",
    );
  if (lowBank < 0x40 && offset < 0x6000)
    return unmapped(
      "io",
      "This address is in the CPU/PPU/APU register aperture, not cartridge ROM",
    );
  if (metadata.mapping.status !== "modeled")
    return { status: "unmodeled", address, reason: metadata.mapping.reason };
  const kind = metadata.mapping.kind;
  if (kind === "exhirom" && metadata.rom.size <= 0x400000)
    return {
      status: "unmodeled",
      address,
      reason: "ExHiROM source is missing its upper four MiB partition",
    };
  let source: number;
  let romOffset: number;
  if (kind === "lorom") {
    const header = metadata.headerCandidates[metadata.selectedHeaderIndex!];
    if (
      lowBank >= 0x70 &&
      offset >= 0x8000 &&
      metadata.rom.size <= 0x200000 &&
      (header?.declaredRamBytes ?? 0) > 0
    )
      return {
        status: "unmodeled",
        address,
        reason:
          "Save RAM can overlay this upper LoROM half-bank on small-ROM boards; the internal header does not establish the decoder wiring",
      };
    if (offset < 0x8000) {
      if (lowBank >= 0x70)
        return unmapped(
          "sram",
          "The lower LoROM save-memory aperture is not modeled as source ROM",
        );
      if (lowBank < 0x40)
        return unmapped(
          "open-bus",
          "This address is outside the modeled LoROM ROM window",
        );
    }
    source = lowBank * 0x8000 + (offset & 0x7fff);
    romOffset = mirror(source, metadata.rom.size);
  } else {
    if (offset < 0x8000 && lowBank < 0x40)
      return unmapped(
        lowBank >= 0x20 ? "sram" : "open-bus",
        "This address is outside the modeled HiROM ROM window",
      );
    source = (bank & 0x3f) * 0x10000 + offset;
    if (kind === "exhirom" && bank < 0x80) {
      source += 0x400000;
      romOffset =
        0x400000 + mirror(source - 0x400000, metadata.rom.size - 0x400000);
    } else {
      romOffset = mirror(source, Math.min(metadata.rom.size, 0x400000));
    }
  }
  return {
    status: "rom",
    address,
    rom_offset: romOffset,
    file_offset: metadata.rom.offset + romOffset,
    mirrored: source !== romOffset,
  };
};

export type SnesFileOffsetResolution =
  | {
      readonly status: "rom";
      readonly file_offset: number;
      readonly rom_offset: number;
      readonly cpu_addresses: readonly number[];
    }
  | {
      readonly status: "copier-header" | "outside-file";
      readonly file_offset: number;
      readonly reason: string;
    }
  | {
      readonly status: "unmodeled";
      readonly file_offset: number;
      readonly reason: string;
    };

/** At most 512 half-bank candidates exist in the 24-bit CPU address space. */
export const snesFileOffsetAliases = (
  metadata: SnesRomMetadata,
  fileOffset: number,
): SnesFileOffsetResolution => {
  if (
    !Number.isSafeInteger(fileOffset) ||
    fileOffset < 0 ||
    fileOffset >= metadata.rom.offset + metadata.rom.size
  )
    return {
      status: "outside-file",
      file_offset: fileOffset,
      reason: "Offset is outside the original source file",
    };
  if (fileOffset < metadata.rom.offset)
    return {
      status: "copier-header",
      file_offset: fileOffset,
      reason: "Copier bytes have no cartridge CPU address",
    };
  if (metadata.mapping.status !== "modeled")
    return {
      status: "unmodeled",
      file_offset: fileOffset,
      reason: metadata.mapping.reason,
    };
  const romOffset = fileOffset - metadata.rom.offset;
  const addresses: number[] = [];
  for (let bank = 0; bank < 256; bank++) {
    for (const half of [0, 0x8000]) {
      const address = bank * 0x10000 + half + (romOffset & 0x7fff);
      const mapped = mapSnesCpuAddress(metadata, address);
      if (mapped.status === "rom" && mapped.file_offset === fileOffset)
        addresses.push(address);
    }
  }
  return {
    status: "rom",
    file_offset: fileOffset,
    rom_offset: romOffset,
    cpu_addresses: addresses,
  };
};
