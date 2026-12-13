/** Authored literal cartridges; no production header detector or mapper imports. */
export function snesCartridgeFixture(kind) {
  if (kind === "unknown") return Buffer.alloc(32768);
  const bytes = Buffer.alloc(
    kind === "exhirom" ? 0x500000 : kind === "hirom" ? 0x20000 : 0x10000,
    0xea,
  );
  const header = (offset, title, mode, romSize, ramSize, cartridgeType = 2) => {
    bytes.fill(0x20, offset, offset + 21);
    bytes.write(title, offset, "ascii");
    bytes.set([mode, cartridgeType, romSize, ramSize, 1, 1, 0], offset + 21);
    bytes.writeUInt16LE(0xffff, offset + 28);
    bytes.writeUInt16LE(0, offset + 30);
    bytes.fill(0, offset + 32, offset + 64);
    for (const vectorOffset of [36, 38, 40, 42, 44, 46, 52, 54, 56, 58, 60, 62])
      bytes.writeUInt16LE(0x8000, offset + vectorOffset);
  };
  let headers;
  if (kind === "hirom") {
    bytes[0x8000] = 0x78;
    bytes[0x12345] = 0x39;
    header(0xffc0, "REA HIROM ORACLE", 0x31, 7, 3);
    headers = [0xffc0];
  } else if (kind === "exhirom") {
    bytes.fill(0x5a, 0x400000);
    bytes[0x8000] = 0x41;
    bytes[0x408000] = 0x78;
    bytes[0x400000] = 0x52;
    header(0x40ffc0, "REA EXHIROM ORACLE", 0x35, 13, 3);
    headers = [0x40ffc0];
  } else {
    bytes[0] = 0x78;
    bytes[0x8000] = 0x69;
    header(
      0x7fc0,
      "REA LOROM ORACLE",
      kind === "special" ? 0x23 : 0x20,
      kind === "size-mismatch" ? 7 : 6,
      3,
      kind === "special" ? 0x35 : 2,
    );
    headers = [0x7fc0];
    if (kind === "ambiguous") {
      bytes[0x8000] = 0x78;
      header(0xffc0, "REA HIROM ALTERNATIVE", 0x21, 6, 3);
      headers.push(0xffc0);
    }
  }
  if (kind === "code" || kind === "code-headered") {
    bytes.set(
      [
        0x78, 0x18, 0xfb, 0xc2, 0x30, 0xa9, 0x34, 0x12, 0xa2, 0x78, 0x56, 0xe2,
        0x20, 0xa9, 0xab, 0xe2, 0x10, 0xa2, 0xcd, 0x60,
      ],
      0,
    );
    bytes.set([0x20, 0x34, 0x92], 0x100); // JSR $9234
    bytes.set([0x22, 0x78, 0x56, 0xc0], 0x110); // JSL $C05678
    bytes.set([0xd0, 0xfc], 0x120); // BNE $811E
    bytes.set([0x6c, 0x00, 0x20], 0x130); // JMP ($2000)
    bytes.set([0x28, 0xa9, 0x34, 0x12], 0x140); // PLP then unknown-M LDA
    bytes.set([0xa2, 0x34, 0x12], 0x150); // unknown-X LDX
    bytes.set([0xa9], 0xffff); // Operand fetch wraps into bank-one WRAM mirror.
  }
  // The ExHiROM image has a physical 4 MiB + 1 MiB organization. The final
  // 1 MiB chip repeats four times for the 8 MiB declared checksum space.
  let sum = 0;
  for (let index = 0; index < bytes.length; index++)
    sum =
      (sum + bytes[index] * (kind === "exhirom" && index >= 0x400000 ? 4 : 1)) &
      0xffff;
  for (const offset of headers) {
    bytes.writeUInt16LE(sum ^ 0xffff, offset + 28);
    bytes.writeUInt16LE(sum, offset + 30);
  }
  if (kind === "bad-checksum") {
    bytes[0x7fde] ^= 1;
    bytes[0x1234] ^= 4;
  }
  if (kind === "headered" || kind === "code-headered") {
    const prefix = Buffer.alloc(512, 0x4d);
    prefix.set([0x43, 0x4f, 0x50, 0x49, 0x45, 0x52]);
    return Buffer.concat([prefix, bytes]);
  }
  return bytes;
}
