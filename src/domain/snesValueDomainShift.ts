import type {
  SnesValueDomain,
  SnesValueDomainControl,
} from "./snesValueDomain.js";
import { snesMapValueDomain } from "./snesValueDomainImage.js";
import { mapSnesRegisterImageValue } from "./snesRegisterImageOperation.js";

/** Exact image and C/N/Z from each same admitted physical input word.
 * Byte operations retain hidden A.high. The callback visits at most the
 * architectural 65,536 scalar inputs; no independent operand is expanded.
 */
export const snesShiftValueDomain = (
  input_domain: SnesValueDomain,
  mnemonic: "ASL" | "LSR" | "ROL" | "ROR",
  count: 8 | 16,
  carry: boolean,
  control?: SnesValueDomainControl,
): { domain: SnesValueDomain; flag_support: number } => {
  if (input_domain.width !== 16)
    throw new RangeError("Register shifts require physical word coordinates");
  const mask = count === 8 ? 255 : 65535,
    sign = (mask + 1) >>> 1,
    left = mnemonic === "ASL" || mnemonic === "ROL";
  let flag_support = 0;
  const domain = snesMapValueDomain(
    input_domain,
    (input) => {
      const result = mapSnesRegisterImageValue(
          {
            register: "a",
            narrow: count === 8,
            operation: { kind: "shift", mnemonic, carry },
          },
          input,
        ),
        value = result & mask,
        row =
          Number((input & (left ? sign : 1)) !== 0) |
          (Number(value === 0) << 1) |
          (Number((value & sign) !== 0) << 2);
      flag_support |= 1 << row;
      return result;
    },
    control,
  );
  return { domain, flag_support };
};
