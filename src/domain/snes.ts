import { isDeepStrictEqual } from "node:util";
import { err, ok, type Result } from "./result.js";

/** Original-file ranges; copier bytes are never silently removed from identity. */
export interface SnesRomRegion {
  readonly offset: number;
  readonly size: number;
}

export type SnesMapping = "lorom" | "hirom" | "exhirom";
export type SnesHeaderLocation = SnesMapping | "exlorom";

export interface SnesInterruptVector {
  readonly mode: "native" | "emulation";
  readonly name: "cop" | "brk" | "abort" | "nmi" | "irq" | "reset" | "irq-brk";
  readonly fileOffset: number;
  readonly address: number;
}

/** Header declarations and their admission checks, without hardware execution. */
export interface SnesHeaderCandidate {
  readonly location: SnesHeaderLocation;
  readonly fileOffset: number;
  readonly bytes: readonly number[];
  readonly title: string | null;
  readonly mapMode: number;
  readonly cartridgeType: number;
  readonly romSizeCode: number;
  readonly ramSizeCode: number;
  readonly declaredRomBytes: number | null;
  readonly declaredRamBytes: number | null;
  readonly destinationCode: number;
  readonly developerCode: number;
  readonly revision: number;
  readonly checksum: number;
  readonly checksumComplement: number;
  readonly checksumPairValid: boolean;
  readonly checksumMatches: boolean;
  readonly resetAddress: number;
  readonly vectors: readonly SnesInterruptVector[];
  readonly plausible: boolean;
  readonly admissionIssues: readonly string[];
}

export type SnesMappingResolution =
  | { readonly status: "modeled"; readonly kind: SnesMapping }
  | { readonly status: "unmodeled"; readonly reason: string }
  | { readonly status: "ambiguous"; readonly reason: string };

/** The selected interpretation is a derivation, while every source candidate survives. */
export interface SnesRomMetadata {
  readonly copierHeader: SnesRomRegion | null;
  readonly rom: SnesRomRegion;
  readonly computedChecksum: number;
  readonly checksumAlgorithm: "snes-address-line-mirror-sum16";
  readonly headerCandidates: readonly SnesHeaderCandidate[];
  readonly selectedHeaderIndex: number | null;
  readonly mapping: SnesMappingResolution;
}

/** The conventional 24-bit cartridge ROM aperture cannot exceed eight MiB. */
export const SNES_MAX_ROM_BYTES = 0x800000;
export const SNES_MAX_FILE_BYTES = SNES_MAX_ROM_BYTES + 512;

const HEADER_LOCATIONS = [
  ["lorom", 0x7fc0],
  ["hirom", 0xffc0],
  ["exlorom", 0x407fc0],
  ["exhirom", 0x40ffc0],
] as const;
const VECTORS = [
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
] as const;
const word = (bytes: Uint8Array, offset: number): number =>
  bytes[offset]! | (bytes[offset + 1]! << 8);

/**
 * Non-power-of-two mask ROM tails repeat according to connected address lines.
 * This is independent of the header checksum declarations.
 */
const checksum = (bytes: Uint8Array): number => {
  const sum = (start: number, size: number): number => {
    let block = 1;
    while (block * 2 <= size) block *= 2;
    let value = 0;
    for (let index = start; index < start + block; index++)
      value = (value + bytes[index]!) & 0xffff;
    const tail = size - block;
    if (tail === 0) return value;
    let tailExtent = 1;
    while (tailExtent < tail) tailExtent *= 2;
    return (value + sum(start + block, tail) * (block / tailExtent)) & 0xffff;
  };
  return sum(0, bytes.length);
};

const expectedLocation = (mode: number): SnesHeaderLocation | null => {
  switch (mode & 0xef) {
    case 0x20:
    case 0x22: // S-DD1 uses a LoROM header but a different mapping.
    case 0x23: // SA-1
      return "lorom";
    case 0x21:
    case 0x2a: // SPC7110
      return "hirom";
    case 0x25:
      return "exhirom";
    default:
      return null;
  }
};

const parseCandidate = (
  header: Uint8Array,
  location: SnesHeaderLocation,
  fileOffset: number,
  computedChecksum: number,
): SnesHeaderCandidate => {
  const titleBytes = header.subarray(0, 21);
  const title = titleBytes.every((byte) => byte >= 0x20 && byte <= 0x7e)
    ? String.fromCharCode(...titleBytes).trimEnd()
    : null;
  const mapMode = header[0x15]!;
  const romSizeCode = header[0x17]!;
  const ramSizeCode = header[0x18]!;
  const declaredRomBytes = romSizeCode <= 13 ? 1024 * 2 ** romSizeCode : null;
  const declaredRamBytes =
    ramSizeCode === 0 ? 0 : ramSizeCode <= 13 ? 1024 * 2 ** ramSizeCode : null;
  const resetAddress = word(header, 0x3c);
  const checksumComplement = word(header, 0x1c);
  const declaredChecksum = word(header, 0x1e);
  const issues: string[] = [];
  const modeLocation = expectedLocation(mapMode);
  if (
    modeLocation !== location &&
    !(location === "exlorom" && modeLocation === "lorom")
  )
    issues.push("Map mode does not identify this header location");
  if (resetAddress < 0x8000)
    issues.push("Reset vector does not address the bank-zero ROM window");
  if (
    (title === null || title.trim().length === 0) &&
    (declaredChecksum ^ checksumComplement) !== 0xffff
  )
    issues.push(
      "Neither a readable title nor a valid checksum/complement pair supports this header; raw title bytes are preserved",
    );
  if (declaredRomBytes === null || declaredRomBytes < 0x8000)
    issues.push(
      "ROM size declaration is outside the conventional supported range",
    );
  return {
    location,
    fileOffset,
    bytes: Array.from(header),
    title,
    mapMode,
    cartridgeType: header[0x16]!,
    romSizeCode,
    ramSizeCode,
    declaredRomBytes,
    declaredRamBytes,
    destinationCode: header[0x19]!,
    developerCode: header[0x1a]!,
    revision: header[0x1b]!,
    checksum: declaredChecksum,
    checksumComplement,
    checksumPairValid: (declaredChecksum ^ checksumComplement) === 0xffff,
    checksumMatches: declaredChecksum === computedChecksum,
    resetAddress,
    vectors: VECTORS.map(([mode, name, offset]) => ({
      mode,
      name,
      fileOffset: fileOffset + offset,
      address: word(header, offset),
    })),
    plausible: issues.length === 0,
    admissionIssues: issues,
  };
};

const resolveInterpretation = (
  headerCandidates: readonly SnesHeaderCandidate[],
  romSize: number,
): Result<
  { selectedHeaderIndex: number | null; mapping: SnesMappingResolution },
  string
> => {
  const plausible = headerCandidates.flatMap((header, index) =>
    header.plausible ? [index] : [],
  );
  if (plausible.length === 0)
    return err(
      "No coherent SNES header was found; filename, file alignment and checksum pairs alone do not identify a cartridge",
    );
  const selectedHeaderIndex = plausible.length === 1 ? plausible[0]! : null;
  const selected =
    selectedHeaderIndex === null
      ? undefined
      : headerCandidates[selectedHeaderIndex]!;
  let mapping: SnesMappingResolution;
  if (selected === undefined) {
    mapping = {
      status: "ambiguous",
      reason:
        "Multiple coherent internal headers identify different cartridge interpretations",
    };
  } else if (selected.location === "exlorom") {
    mapping = {
      status: "unmodeled",
      reason: "Extended LoROM boards are not modeled",
    };
  } else if (selected.cartridgeType > 2) {
    mapping = {
      status: "unmodeled",
      reason: `Cartridge type 0x${selected.cartridgeType.toString(16).padStart(2, "0")} declares a coprocessor or special board; its address decoding is not modeled`,
    };
  } else if (![0x20, 0x21, 0x25].includes(selected.mapMode & 0xef)) {
    mapping = {
      status: "unmodeled",
      reason: `Map mode 0x${selected.mapMode.toString(16).padStart(2, "0")} requires a special board mapping`,
    };
  } else if (selected.declaredRomBytes !== 2 ** Math.ceil(Math.log2(romSize))) {
    mapping = {
      status: "unmodeled",
      reason: `Declared ROM capacity ${selected.declaredRomBytes} does not match the ${romSize}-byte payload or its next power-of-two address-line extent; truncation, overdumping or custom board layout remains unknown`,
    };
  } else if (selected.location !== "exhirom" && romSize > 0x400000) {
    mapping = {
      status: "unmodeled",
      reason: "More than four MiB of ROM requires an extended board mapping",
    };
  } else if (selected.location === "exhirom" && romSize <= 0x400000) {
    mapping = {
      status: "unmodeled",
      reason: "ExHiROM requires source bytes above the four MiB boundary",
    };
  } else {
    mapping = { status: "modeled", kind: selected.location };
  }
  return ok({ selectedHeaderIndex, mapping });
};

/** Validate derived header facts from their retained 64-byte sources without allocating a ROM. */
export const validateSnesRomMetadata = (
  metadata: SnesRomMetadata,
): Result<undefined, string> => {
  if (
    ![0, 512].includes(metadata.rom.offset) ||
    !Number.isInteger(metadata.rom.size) ||
    metadata.rom.size < 0x8000 ||
    metadata.rom.size > SNES_MAX_ROM_BYTES ||
    metadata.rom.size % 0x8000 !== 0
  )
    return err(
      "ROM source range is outside the aligned conventional cartridge aperture",
    );
  if (
    !isDeepStrictEqual(
      metadata.copierHeader,
      metadata.rom.offset === 0 ? null : { offset: 0, size: 512 },
    )
  )
    return err("Copier prefix does not match original ROM source coordinates");
  const locations = HEADER_LOCATIONS.filter(
    ([, offset]) => offset + 64 <= metadata.rom.size,
  );
  if (metadata.headerCandidates.length !== locations.length)
    return err(
      "Header candidates do not cover every readable source location exactly once",
    );
  for (const [index, [location, offset]] of locations.entries()) {
    const candidate = metadata.headerCandidates[index]!;
    if (
      candidate.bytes.length !== 64 ||
      candidate.bytes.some(
        (byte) => !Number.isInteger(byte) || byte < 0 || byte > 255,
      )
    )
      return err("Header source must retain exactly 64 original bytes");
    const derived = parseCandidate(
      Uint8Array.from(candidate.bytes),
      location,
      metadata.rom.offset + offset,
      metadata.computedChecksum,
    );
    if (!isDeepStrictEqual(candidate, derived))
      return err(
        "Header candidate facts do not match their retained bytes and original source location",
      );
  }
  const resolved = resolveInterpretation(
    metadata.headerCandidates,
    metadata.rom.size,
  );
  if (!resolved.ok) return resolved;
  if (
    metadata.selectedHeaderIndex !== resolved.value.selectedHeaderIndex ||
    !isDeepStrictEqual(metadata.mapping, resolved.value.mapping)
  )
    return err(
      "Selected header and mapping do not match all retained header candidates",
    );
  return ok(undefined);
};

/**
 * No filename/signature is authoritative for SNES dumps. Admit aligned images
 * only when location, mode, reset vector and header evidence jointly support it.
 * Damaged checksums remain observations; multiple plausible headers remain ambiguous.
 * Header locations and mapping are checked against the original emulator owners:
 * https://github.com/ares-emulator/ares/blob/master/mia/medium/super-famicom.cpp
 * https://github.com/snes9xgit/snes9x/blob/master/memmap.cpp
 */
export const parseSnesRom = (
  bytes: Uint8Array,
): Result<SnesRomMetadata, string> => {
  const copierBytes = bytes.length % 0x8000 === 512 ? 512 : 0;
  const romSize = bytes.length - copierBytes;
  if (romSize < 0x8000 || romSize % 0x8000 !== 0)
    return err(
      "SNES ROM payload must contain complete 32 KiB blocks, optionally preceded by 512 copier bytes",
    );
  if (romSize > SNES_MAX_ROM_BYTES)
    return err(
      "SNES ROM payload exceeds the conventional eight MiB cartridge aperture",
    );
  const rom = bytes.subarray(copierBytes);
  const computedChecksum = checksum(rom);
  const headerCandidates: SnesHeaderCandidate[] = [];
  for (const [location, relativeOffset] of HEADER_LOCATIONS) {
    if (relativeOffset + 64 > romSize) continue;
    headerCandidates.push(
      parseCandidate(
        rom.subarray(relativeOffset, relativeOffset + 64),
        location,
        copierBytes + relativeOffset,
        computedChecksum,
      ),
    );
  }
  const resolved = resolveInterpretation(headerCandidates, romSize);
  if (!resolved.ok) return resolved;
  return ok({
    copierHeader: copierBytes === 0 ? null : { offset: 0, size: 512 },
    rom: { offset: copierBytes, size: romSize },
    computedChecksum,
    checksumAlgorithm: "snes-address-line-mirror-sum16",
    headerCandidates,
    ...resolved.value,
  });
};
