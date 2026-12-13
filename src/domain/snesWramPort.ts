import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  snesCommonBits,
  snesValueBits,
  type SnesBits,
} from "./snesByteBits.js";
import {
  normalizeSnesWramAddress,
  snesWramAddressBits,
  type SnesWramAddressDomain,
} from "./snesWramAddress.js";
import type {
  SnesDataByte,
  SnesRamWrite,
  SnesWramPortWrite,
} from "./snesRam.js";

const fields = [
  "wram_address_low",
  "wram_address_mid",
  "wram_address_high",
] as const;
type AddressFacts = Pick<
  SnesFlowFacts,
  (typeof fields)[number] | "wram_address_domain"
>;
const fromBytes = (
  facts: Pick<AddressFacts, (typeof fields)[number]>,
): SnesWramAddressDomain => {
  let mask = 0,
    value = 0;
  for (const [index, field] of fields.entries()) {
    const byte = facts[field];
    if (byte !== null) {
      mask |= (index === 2 ? 1 : 255) << (index * 8);
      value |= byte << (index * 8);
    }
  }
  return normalizeSnesWramAddress(mask, value);
};

export type SnesPortReadEffect = "none" | "possible" | "definite";
export type SnesReadPosition = { position: number; mandatory: boolean };

/** Prove some/all candidates against only the instruction's inverse word-address points. */
export const snesWramPortReadEffect = (
  bank: number,
  positions: readonly SnesReadPosition[],
  intersects: (start: number, end: number) => boolean,
): SnesPortReadEffect => {
  if (snesWramPortRegister((bank << 16) | 0x2180) !== 0x2180) return "none";
  const targets = positions.map((p) => ({
    address: (0x2180 - p.position) & 65535,
    mandatory: p.mandatory,
  }));
  if (!targets.some((t) => intersects(t.address, t.address + 1))) return "none";
  const mandatory = [
    ...new Set(targets.filter((t) => t.mandatory).map((t) => t.address)),
  ].sort((a, b) => a - b);
  let start = 0;
  for (const address of mandatory) {
    if (intersects(start, address)) return "possible";
    start = address + 1;
  }
  return intersects(start, 65536) ? "possible" : "definite";
};

/** Only the low-bank I/O windows select CPU device registers. */
export const snesWramPortRegister = (address: number): number | null =>
  ((address >>> 16) & 0x7f) < 0x40 &&
  (address & 65535) >= 0x2180 &&
  (address & 65535) <= 0x2183
    ? address & 65535
    : null;

/** Invert the fixed read span at WMDATA; no unknown address values are enumerated. */
export const snesWramPortReadIsPossible = (
  bank: number,
  displacement: number,
  count: 1 | 2 | 3 | 4,
  admitsIndex: (index: number) => boolean,
): boolean => {
  if (snesWramPortRegister((bank << 16) | 0x2180) !== 0x2180) return false;
  for (let position = 0; position < count; position++)
    if (admitsIndex((0x2180 - displacement - position) & 65535)) return true;
  return false;
};

/** One owner for partial WRAM address bits and correlated definite/possible stream increments. */
export class SnesWramPort {
  private cursor: SnesWramAddressDomain;
  private projection: AddressFacts | null = null;
  constructor(before: AddressFacts) {
    this.cursor = before.wram_address_domain ?? fromBytes(before);
  }
  get facts(): AddressFacts {
    if (this.projection !== null) return this.projection;
    const bits = snesWramAddressBits(this.cursor);
    const byte = (shift: number, mask: number) =>
      (bits.known_mask & (mask << shift)) === mask << shift
        ? (bits.value >>> shift) & mask
        : null;
    const facts: AddressFacts = {
      wram_address_low: byte(0, 255),
      wram_address_mid: byte(8, 255),
      wram_address_high: byte(16, 1),
      wram_address_domain: null,
    };
    const product = fromBytes(facts);
    if (
      product.known_mask !== this.cursor.known_mask ||
      product.offset !== this.cursor.offset ||
      product.span !== this.cursor.span
    )
      facts.wram_address_domain = this.cursor;
    this.projection = facts;
    return facts;
  }
  address(): number | null {
    const {
      wram_address_low: low,
      wram_address_mid: mid,
      wram_address_high: high,
    } = this.facts;
    return low === null || mid === null || high === null
      ? null
      : low | (mid << 8) | (high << 16);
  }
  invalidate(): void {
    this.cursor = normalizeSnesWramAddress(0, 0);
    this.projection = null;
  }
  private advance(effect: Exclude<SnesPortReadEffect, "none">): void {
    this.cursor = normalizeSnesWramAddress(
      this.cursor.known_mask,
      this.cursor.offset + (effect === "definite" ? 1 : 0),
      this.cursor.span + (effect === "possible" ? 1 : 0),
    );
    this.projection = null;
  }
  /** A derived span effect selects no operand byte or physical stack position. */
  unlocatedRead(address: number | null, effect: SnesPortReadEffect): void {
    if (effect === "none") return;
    if (address !== null && snesWramPortRegister(address) !== 0x2180) return;
    this.advance(effect);
  }
  read(
    address: number,
    physical: (address: number) => SnesDataByte,
  ): SnesDataByte | null {
    if (snesWramPortRegister(address) !== 0x2180) return null;
    const offset = this.address();
    const byte = offset === null ? null : physical(0x7e0000 + offset);
    this.advance("definite");
    if (byte?.source === "stack")
      return { ...byte, access: "wram-port", cpu_address: address };
    return {
      source: "wram-port",
      cpu_address: address,
      ram_offset: offset,
      value: byte?.value ?? null,
      write_index: byte?.source === "ram" ? byte.write_index : null,
      reason:
        offset === null
          ? "The 17-bit WRAM port address is not fully known."
          : byte?.value == null
            ? "The selected WRAM port byte has no known current-path value."
            : null,
    };
  }
  write(
    event: Omit<SnesWramPortWrite, "ram_write_index">,
    // A footprint-only query returns null instead of allocating a physical RAM witness.
    physical: (
      address: number,
      value: number | null,
      source: SnesRamWrite["source"],
      definite: boolean,
      byteIndex: number,
    ) => number | null,
    unknown: (domain: SnesWramAddressDomain) => void,
    bits: SnesBits | null = null,
  ): SnesWramPortWrite | null {
    const register = snesWramPortRegister(event.cpu_address);
    if (register === null) return null;
    let written: number | null = null;
    if (register === 0x2180) {
      const offset = this.address();
      if (offset === null) unknown(this.cursor);
      else
        written = physical(
          0x7e0000 + offset,
          event.definite ? event.value : null,
          event.source,
          event.definite,
          event.byte_index,
        );
      this.advance(event.definite ? "definite" : "possible");
    } else {
      const shift = (register - 0x2181) * 8,
        mask = register === 0x2183 ? 1 : 255;
      const before = snesWramAddressBits(this.cursor),
        source =
          event.value === null
            ? (bits ?? snesValueBits(null))
            : snesValueBits(event.value);
      const old = {
        known_mask: (before.known_mask >>> shift) & mask,
        value: (before.value >>> shift) & mask,
      };
      const next = {
        known_mask: source.known_mask & mask,
        value: source.value & mask,
      };
      if (
        next.known_mask !== mask ||
        old.known_mask !== mask ||
        next.value !== old.value
      ) {
        const written = event.definite ? next : snesCommonBits(old, next);
        this.cursor = normalizeSnesWramAddress(
          (before.known_mask & ~(mask << shift)) |
            (written.known_mask << shift),
          (before.value & ~(mask << shift)) | (written.value << shift),
        );
        this.projection = null;
      }
    }
    return { ...event, ram_write_index: written };
  }
}
