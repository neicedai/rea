export const SNES_REGISTER_BYTES = [
  "a_low",
  "a_high",
  "x_low",
  "x_high",
  "y_low",
  "y_high",
  "d_low",
  "d_high",
  "dbr",
] as const;
export type SnesRegisterByte = (typeof SNES_REGISTER_BYTES)[number];

export const SNES_VALUE_REGISTERS = ["a", "x", "y", "d", "dbr"] as const;
export type SnesValueRegister = (typeof SNES_VALUE_REGISTERS)[number];
