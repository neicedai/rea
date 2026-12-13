import type { Buffer } from "node:buffer";

export function snesCartridgeFixture(
  kind:
    | "unknown"
    | "lorom"
    | "headered"
    | "hirom"
    | "exhirom"
    | "ambiguous"
    | "bad-checksum"
    | "special"
    | "size-mismatch"
    | "code"
    | "code-headered",
): Buffer;
