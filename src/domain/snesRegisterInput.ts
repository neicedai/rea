import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";
import { projectCurrentValueDomains } from "./snesCurrentValueProjection.js";
import {
  readCurrentDomain,
  retainSnesCurrentValueDomains,
} from "./snesCurrentValueDomains.js";
import {
  snesRegisterValueBytes,
  snesRegisterConstraintsPossible,
} from "./snesRegisterBits.js";
import {
  snesRestrictValueDomain,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import { snesValueSourceFields } from "./snesValueSource.js";
import { snesRegisterAliasFields } from "./snesRegisterAliases.js";

export const prepareSnesRegisterInput = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  register: "a" | "x" | "y",
  narrow: boolean,
) => {
  const fields: [`${typeof register}_low`, `${typeof register}_high`] = [
      `${register}_low`,
      `${register}_high`,
    ],
    current = { ...facts };
  retainSnesCurrentValueDomains(
    current,
    projectCurrentValueDomains(facts, context),
  );
  const bytes = snesRegisterValueBytes(current, register, context),
    bits = {
      known_mask: bytes[0].known_mask | (bytes[1].known_mask << 8),
      value: bytes[0].value | (bytes[1].value << 8),
    },
    domain = snesRestrictValueDomain(readCurrentDomain(current, fields), bits),
    written = register === "a" && narrow ? [fields[0]] : fields,
    inputClasses = (narrow ? [fields[0]] : fields).flatMap((field) =>
      snesRegisterAliasFields(current.register_aliases, field),
    ),
    relatedInput =
      inputClasses.some(
        (field) => !written.some((target) => target === field),
      ) ||
      (current.current_value_domains ?? []).some(
        (factor) =>
          factor.fields.length === 2 &&
          factor.fields.some((field) => inputClasses.includes(field)),
      ),
    comparisonInput =
      facts.condition_compare !== null &&
      snesValueSourceFields(facts.condition_compare).some(
        (field) => field !== null && inputClasses.includes(field),
      );
  return {
    register,
    fields,
    current,
    bits,
    domain,
    relatedInput,
    comparisonInput,
  };
};

/** Every row qualifies the same pre-write physical bytes, including hidden AH. */
export function* snesRegisterInputRows(
  prepared: ReturnType<typeof prepareSnesRegisterInput>,
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
): Generator<{ row: number; domain: SnesValueDomain }> {
  const previous = snesCurrentFlagSupportMask(facts, context.c);
  for (let row = 0; row < 16; row++) {
    if ((previous & (1 << row)) === 0) continue;
    const selected = {
        ...prepared.current,
        condition_flags: {
          negative: (row & 4) !== 0,
          zero: (row & 2) !== 0,
          overflow: (row & 8) !== 0,
        },
        condition_support: {
          origin_state: facts.condition_support?.origin_state ?? 0,
          allowed_mask: 1 << row,
        },
      },
      mode = { ...context, c: (row & 1) !== 0 };
    if (
      !retainSnesCurrentValueDomains(
        selected,
        projectCurrentValueDomains(selected, mode),
      ) ||
      !snesRegisterConstraintsPossible(selected, mode)
    )
      continue;
    const actual = snesRegisterValueBytes(selected, prepared.register, mode);
    yield {
      row,
      domain: snesRestrictValueDomain(
        readCurrentDomain(selected, prepared.fields),
        {
          known_mask: actual[0].known_mask | (actual[1].known_mask << 8),
          value: actual[0].value | (actual[1].value << 8),
        },
      ),
    };
  }
}
