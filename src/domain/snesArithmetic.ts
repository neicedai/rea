import {
  snesAddBits,
  type SnesBits,
  type SnesArithmeticOptions,
  type SnesQualifiedArithmeticOptions,
  type SnesArithmeticResult,
  type SnesQualifiedArithmeticResult,
} from "./snesByteBits.js";

/** WDC decimal digits include A-F. V precedes the top digit correction; N/Z follow it.
 * The shared digit/carry engine owns ordinary and authenticated operand classes.
 */
export function snesDecimalBits(
  left: SnesBits,
  right: SnesBits,
  carry: boolean | null,
  subtract: boolean,
  count: 8 | 16,
  options: Omit<SnesQualifiedArithmeticOptions, "decimal">,
): SnesQualifiedArithmeticResult;
export function snesDecimalBits(
  left: SnesBits,
  right: SnesBits,
  carry: boolean | null,
  subtract: boolean,
  count: 8 | 16,
  options?: Omit<SnesArithmeticOptions, "decimal">,
): SnesArithmeticResult;
export function snesDecimalBits(
  left: SnesBits,
  right: SnesBits,
  carry: boolean | null,
  subtract: boolean,
  count: 8 | 16,
  options:
    | Omit<SnesArithmeticOptions, "decimal">
    | Omit<SnesQualifiedArithmeticOptions, "decimal"> = {},
): SnesArithmeticResult | SnesQualifiedArithmeticResult {
  return options.input === undefined
    ? snesAddBits(left, right, carry, subtract, count, {
        ...options,
        decimal: true,
      })
    : snesAddBits(left, right, carry, subtract, count, {
        ...options,
        decimal: true,
      });
}
