/** Conventional SFC WRAM identity, shared by source mapping and dataflow. */
export const snesWramOffset = (address: number): number | null => {
  const bank = address >>> 16,
    offset = address & 65535;
  if (bank === 0x7e || bank === 0x7f) return (bank - 0x7e) * 65536 + offset;
  return (bank & 0x7f) < 0x40 && offset < 0x2000 ? offset : null;
};
export const SNES_OTHER_WRITE_ADMISSIONS = [
  "rom-ignored",
  "ppu-register",
  "apu-register",
  "cpu-register",
  "unmodeled",
] as const;

/** Direct write footprint only: device values, interrupt generation and timing stay unmodeled.
 * Ares SFC cpu/{cpu,io}.cpp and smp/io.cpp: 2140-217F select the four CPU-to-SMP
 * latches by their low two bits; those writes cannot address CPU WRAM or its port.
 * Ares SFC cpu/io.cpp: NMITIMEN/WRIO/ALU/timers/MEMSEL do not write CPU WRAM,
 * change its port address or overwrite DMA registers. DMAEN/HDMAEN have separate owners.
 */
export const snesOtherWriteAdmission = (
  address: number,
  rom: boolean,
): (typeof SNES_OTHER_WRITE_ADMISSIONS)[number] => {
  if (((address >>> 16) & 0x7f) < 0x40) {
    const offset = address & 65535;
    if (offset >= 0x2100 && offset <= 0x213f) return "ppu-register";
    if (offset >= 0x2140 && offset <= 0x217f) return "apu-register";
    if ((offset >= 0x4200 && offset <= 0x420a) || offset === 0x420d)
      return "cpu-register";
  }
  return rom ? "rom-ignored" : "unmodeled";
};
