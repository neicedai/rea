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
import { snesTranslateValueDomain } from "./snesValueDomainImage.js";
import { snesShiftValueDomain } from "./snesValueDomainShift.js";
import {
  createSnesRegisterImageProjection,
  type SnesRegisterImageSpec,
} from "./snesRegisterImageOperation.js";

/** Ephemeral actual producer result; no serialized history or byte identity. */
export type SnesRegisterImage = SnesRegisterImageSpec & SnesRegisterResultImage;

/** Qualify each admitted old P row before mapping its actual register inputs.
 * Steps preserve C/V, shifts replace C/N/Z, and narrow A retains hidden AH.
 */
export const snesRegisterImage = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  spec: SnesRegisterImageSpec,
): SnesRegisterImage | null => {
  const { register, narrow, operation } = spec,
    prepared = prepareSnesRegisterInput(facts, context, register, narrow),
    full = narrow ? 255 : 65535,
    known = prepared.bits.known_mask & full;
  // Independent shift cubes remain cubes; partial step cubes can be nonproduct.
  // Actual old copies and external factors still require the image binder.
  if (
    snesValueDomainKey(prepared.domain) ===
      snesValueDomainKey(snesValueDomainFromBits(16, prepared.bits)) &&
    (known === full ||
      (!prepared.comparisonInput &&
        !prepared.relatedInput &&
        (operation.kind === "shift" || known === 0)))
  )
    return null;
  const transition = Array<number>(16).fill(0),
    images = new Map<
      string,
      { domain: SnesValueDomain; flag_support: number }
    >();
  let inputDomain = snesEmptyValueDomain(16),
    outputDomain = snesEmptyValueDomain(16);
  for (const { row, domain: input } of snesRegisterInputRows(
    prepared,
    facts,
    context,
  )) {
    const key = snesValueDomainKey(input);
    let image = images.get(key);
    if (image === undefined) {
      if (operation.kind === "shift")
        image = snesShiftValueDomain(
          input,
          operation.mnemonic,
          narrow ? 8 : 16,
          operation.carry,
        );
      else {
        const translated = snesTranslateValueDomain(input, operation.delta, {
          count: narrow ? 8 : 16,
        });
        let flag_support = 0;
        for (let nz = 0; nz < 4; nz++)
          if ((translated.nz_support & (1 << nz)) !== 0)
            flag_support |= 1 << (nz * 2);
        image = { domain: translated.domain, flag_support };
      }
      images.set(key, image);
      inputDomain = snesUnionValueDomains(inputDomain, input);
      outputDomain = snesUnionValueDomains(outputDomain, image.domain);
    }
    // Shift producers expose complete fresh P rows, including unchanged V,
    // just like the existing bit-operation producer. The write mask still
    // replaces only architectural C/N/Z when consumers compose this relation.
    transition[row] =
      operation.kind === "shift" && (row & 8) !== 0
        ? image.flag_support << 8
        : image.flag_support;
  }
  return {
    ...spec,
    ...finishSnesRegisterImage(
      facts,
      context,
      {
        register,
        narrow,
        input_domain: inputDomain,
        output_domain: outputDomain,
        projection: createSnesRegisterImageProjection(spec),
      },
      transition,
      operation.kind === "shift" ? 7 : 6,
    ),
  };
};
