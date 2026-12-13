import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesRegisterByte } from "./snesRegisterByte.js";
import { snesValueBits, type SnesBits } from "./snesByteBits.js";

export type SnesRawRegisterFacts = Partial<
  Pick<
    SnesFlowFacts,
    | "a_low"
    | "a_high"
    | "x_value"
    | "y_value"
    | "d_value"
    | "dbr_value"
    | "register_byte_facts"
  >
>;
/** Missing query facts are unknown; only the current index mode supplies architectural high zeros. */
export const rawSnesRegisterBits = (
  facts: SnesRawRegisterFacts,
  field: SnesRegisterByte,
  context: SnesCpuDecodeContext,
): SnesBits => {
  if (field === "a_low" || field === "a_high")
    return snesValueBits(
      facts[field] ?? null,
      facts.register_byte_facts?.[field],
    );
  if (field === "dbr")
    return snesValueBits(
      facts.dbr_value ?? null,
      facts.register_byte_facts?.dbr,
    );
  const value =
    facts[
      field.startsWith("x")
        ? "x_value"
        : field.startsWith("y")
          ? "y_value"
          : "d_value"
    ] ?? null;
  if (!field.startsWith("d") && field.endsWith("high") && context.x === true)
    return snesValueBits(0);
  return snesValueBits(
    value === null ? null : field.endsWith("low") ? value & 255 : value >>> 8,
    facts.register_byte_facts?.[field],
  );
};
