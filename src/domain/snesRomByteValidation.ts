import type { SnesRomMetadata } from "./snes.js";
import type { SnesDataByte } from "./snesRam.js";
import { mapSnesCpuAddress } from "./snesMapper.js";

type Issue = (path: (string | number)[], message: string) => void;
type RomWitness = { cpu_address: number; file_offset: number; value: number };

/** Cartridge-bound ROM consistency. No file I/O, full-ROM allocation or mutation of RAM versions. */
export class SnesRomByteValidation {
  private readonly values = new Map<number, number>();
  constructor(
    readonly header: SnesRomMetadata,
    readonly issue: Issue,
  ) {
    for (const candidate of header.headerCandidates)
      candidate.bytes.forEach((value, offset) =>
        this.values.set(candidate.fileOffset + offset, value),
      );
  }

  byte(byte: RomWitness | SnesDataByte, path: (string | number)[]): void {
    if (!("file_offset" in byte)) {
      if (byte.source === "unavailable")
        this.unavailable(byte.cpu_address, path);
      return;
    }
    const mapped = mapSnesCpuAddress(this.header, byte.cpu_address);
    if (mapped.status !== "rom" || mapped.file_offset !== byte.file_offset) {
      this.issue(
        [...path, "file_offset"],
        "ROM byte CPU and original-file coordinates must agree with the admitted cartridge mapping.",
      );
      return;
    }
    const previous = this.values.get(mapped.file_offset);
    if (previous !== undefined && previous !== byte.value)
      this.issue(
        [...path, "value"],
        "ROM byte must agree with retained header bytes and all other witnesses at the same physical file offset.",
      );
    this.values.set(mapped.file_offset, byte.value);
  }

  unavailable(address: number, path: (string | number)[]): void {
    if (mapSnesCpuAddress(this.header, address).status === "rom")
      this.issue(
        path,
        "An address backed by the admitted captured ROM cannot be reported as an unavailable source byte.",
      );
  }
}
