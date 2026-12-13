import { snesDataOperation } from "../snesOperandWidth.js";
import type {
  SnesGameplayInputByte as Byte,
  SnesGameplayInputPlan as Plan,
  SnesGameplayRegisterRequest as Request,
} from "./snesGameplayInputValue.js";
import type { SnesGameplayValueSources } from "./snesGameplayValueSources.js";

type Owner = { values: SnesGameplayValueSources; opaque: () => Byte };

/** Preserve the physical byte's numeric source without extending Boolean copy proofs. */
function snesGameplayNumericPreservation(query: Request, owner: Owner): Plan {
  return {
    dependencies: [{ ...query, after: false }],
    build: ([value]) => ({
      ...owner.opaque(),
      value_source: owner.values.source(value!),
    }),
  };
}

/** Preserve untouched A bytes while retaining each instruction's original Boolean boundary. */
export function snesGameplayNumericPreservationPlan(
  query: Request,
  owner: Owner,
): Plan | undefined {
  if (!query.after || !query.field.startsWith("a_")) return undefined;
  const instruction = query.state.instruction,
    name = instruction.mnemonic;
  if (name === "REP" || name === "SEP")
    return snesGameplayNumericPreservation(query, owner);
  // TSB/TRB already preserve their Boolean copy proof in the original output plan.
  if (snesDataOperation(instruction).modify && name !== "TSB" && name !== "TRB")
    return snesGameplayNumericPreservation(query, owner);
  return query.field === "a_high" &&
    instruction.context_before.m === true &&
    (name === "ADC" || name === "SBC")
    ? snesGameplayNumericPreservation(query, owner)
    : undefined;
}
