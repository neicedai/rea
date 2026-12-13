/** Synthetic source bytes: no real game or emulator output is implied. */
export const snesCartridgeFixture = (
  options: {
    readonly mapping?: "lorom" | "hirom" | "exhirom";
    readonly size?: number;
    readonly copierHeader?: boolean;
    readonly cartridgeType?: number;
  } = {},
): Buffer => {
  const mapping = options.mapping ?? "lorom";
  const size = options.size ?? (mapping === "exhirom" ? 0x500000 : 0x10000);
  const prefix = options.copierHeader ? 512 : 0;
  const bytes = Buffer.alloc(size + prefix, 0xea);
  if (prefix > 0) bytes.fill(0x55, 0, prefix);
  const headerOffset =
    prefix +
    (mapping === "lorom" ? 0x7fc0 : mapping === "hirom" ? 0xffc0 : 0x40ffc0);
  bytes.fill(0, headerOffset, headerOffset + 64);
  bytes.write("REA SYNTHETIC SFC    ", headerOffset, "ascii");
  bytes[headerOffset + 0x15] =
    mapping === "lorom" ? 0x20 : mapping === "hirom" ? 0x21 : 0x35;
  bytes[headerOffset + 0x16] = options.cartridgeType ?? 0;
  bytes[headerOffset + 0x17] = Math.ceil(Math.log2(size / 1024));
  bytes[headerOffset + 0x18] = 0;
  bytes[headerOffset + 0x19] = 0;
  for (const offset of [
    0x24, 0x26, 0x28, 0x2a, 0x2e, 0x34, 0x38, 0x3a, 0x3c, 0x3e,
  ])
    bytes.writeUInt16LE(0x8000, headerOffset + offset);
  // Pair bytes sum to 510, so the checksum can be inserted without changing the sum.
  bytes.writeUInt16LE(0xffff, headerOffset + 0x1c);
  let first = 0;
  let tail = 0;
  const power = 2 ** Math.floor(Math.log2(size));
  for (let index = 0; index < size; index++) {
    if (index < power) first = (first + bytes[prefix + index]!) & 0xffff;
    else tail = (tail + bytes[prefix + index]!) & 0xffff;
  }
  const repeats =
    size === power ? 0 : power / 2 ** Math.ceil(Math.log2(size - power));
  const checksum = (first + tail * repeats) & 0xffff;
  bytes.writeUInt16LE(checksum ^ 0xffff, headerOffset + 0x1c);
  bytes.writeUInt16LE(checksum, headerOffset + 0x1e);
  return bytes;
};
