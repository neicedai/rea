import {
  prepareSnesRegisterInput,
  snesRegisterInputRows,
} from "./snesRegisterInput.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import {
  finishSnesRegisterImage,
  type SnesRegisterResultImage,
} from "./snesRegisterImageData.js";
import {
  snesEmptyValueDomain,
  snesValueDomainFromBits,
  snesValueDomainKey,
  snesUnionValueDomains,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import {
  createSnesLogicalImageProjection,
  type SnesLogicalRegisterImageSpec,
} from "./snesLogicalImageProjection.js";
import { snesLogicalValueDomain } from "./snesValueDomainLogical.js";

/** A partial operand denotes all admitted bit choices, never a chosen value.
 * Physical endpoint classes and current A domains qualify every old-P row.
 */
export const snesRegisterLogicalImage = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  spec: SnesLogicalRegisterImageSpec,
): SnesRegisterResultImage | null => {
  const prepared = prepareSnesRegisterInput(facts, context, "a", spec.narrow),
    rhs = spec.narrow ? [2] : [2, 3],
    aliasedOperand =
      rhs.some((position) =>
        [0, 1].some(
          (input) => spec.partition[input] === spec.partition[position],
        ),
      ) ||
      (!spec.narrow && spec.partition[2] === spec.partition[3]);
  // Independent input/operand cubes map to independent result bits. Current
  // copies, finite nonproduct inputs and shared endpoints need projections.
  if (
    !prepared.relatedInput &&
    !prepared.comparisonInput &&
    !aliasedOperand &&
    snesValueDomainKey(prepared.domain) ===
      snesValueDomainKey(snesValueDomainFromBits(16, prepared.bits))
  )
    return null;
  const transition = Array<number>(16).fill(0),
    images = new Map<
      string,
      { input: SnesValueDomain; output: SnesValueDomain; nz: number }
    >(),
    options = {
      operation: spec.operation,
      count: spec.narrow ? (8 as const) : (16 as const),
      operand: spec.operand,
      partition: spec.partition,
    };
  let inputDomain = snesEmptyValueDomain(16),
    outputDomain = snesEmptyValueDomain(16);
  for (const selected of snesRegisterInputRows(prepared, facts, context)) {
    const key = snesValueDomainKey(selected.domain);
    let image = images.get(key);
    if (image === undefined) {
      const output = snesLogicalValueDomain(selected.domain, options),
        input = snesLogicalValueDomain(selected.domain, {
          ...options,
          projection: ["input_low", "input_high"],
        });
      image = {
        input: input.domain,
        output: output.domain,
        nz: output.nz_support,
      };
      images.set(key, image);
      inputDomain = snesUnionValueDomains(inputDomain, image.input);
      outputDomain = snesUnionValueDomains(outputDomain, image.output);
    }
    for (let nz = 0; nz < 4; nz++)
      if ((image.nz & (1 << nz)) !== 0)
        transition[selected.row]! |= 1 << ((selected.row & 9) | (nz * 2));
  }
  return finishSnesRegisterImage(
    facts,
    context,
    {
      register: "a",
      narrow: spec.narrow,
      input_domain: inputDomain,
      output_domain: outputDomain,
      projection: createSnesLogicalImageProjection(spec),
    },
    transition,
    6,
  );
};
