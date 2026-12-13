import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext, SnesInstruction } from "./snesCpu.js";
import { snesStackPointerDomain } from "./snesStackPointer.js";
import { snesWramDomainsIntersect } from "./snesWramAddress.js";

/** Given an owned first pull byte, relate its actual producer SP to the final
 * consumer SP. Word coordinates always differ by pushed - pulled. If a page
 * operation intervenes, partition only its finitely many wrap boundaries;
 * never enumerate possible SP addresses or infer identity from equal bits.
 */
export const snesRestoredStackCopyOffset = (
  before: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  producer: { instruction: SnesInstruction; facts: SnesFlowFacts },
  pushed: 1 | 2,
  count: 1 | 2,
  nativePull: boolean,
): number | undefined => {
  const sourceContext = producer.instruction.context_before;
  const nativePush = producer.instruction.mnemonic === "PHD";
  let offset: number | undefined;
  const accept = (delta: number) => {
    if (offset !== undefined && offset !== delta) return false;
    offset = delta;
    return true;
  };
  for (const e of context.e === null ? [false, true] : [context.e])
    for (const sourceE of sourceContext.e === null
      ? [false, true]
      : [sourceContext.e]) {
      if (!e && !sourceE) {
        if (!accept((pushed - count) & 65535)) return undefined;
        continue;
      }
      const current = snesStackPointerDomain(before, { ...context, e });
      const source = snesStackPointerDomain(producer.facts, {
        ...sourceContext,
        e: sourceE,
      });
      const geometry = (sp: number) => {
        const read =
          e && !nativePull ? 0x100 | ((sp + 1) & 255) : (sp + 1) & 65535;
        const origin =
          sourceE && !nativePush
            ? 0x100 | ((read + pushed - 1) & 255)
            : (read + pushed - 1) & 65535;
        const written =
          sourceE && !nativePush
            ? 0x100 | ((origin - pushed + 1) & 255)
            : (origin - pushed + 1) & 65535;
        if (written !== read) return null;
        const after = e ? 0x100 | ((sp + count) & 255) : (sp + count) & 65535;
        return {
          shift: (origin - sp) & 65535,
          delta: (origin - after) & 65535,
        };
      };
      // If either operation uses page 01, an actually matched first byte puts
      // current SP in $00FE..$01FF. One/two-byte pushes and pulls can change
      // their word difference only at these page/carry boundaries.
      const cuts = [
        0xfe, 0xff, 0x100, 0x101, 0x1fc, 0x1fd, 0x1fe, 0x1ff, 0x200,
      ];
      for (let i = 1; i < cuts.length; i++) {
        const start = cuts[i - 1]!,
          end = cuts[i]!;
        const first = geometry(start),
          last = geometry(end - 1);
        if (first === null && last === null) continue;
        if (
          first === null ||
          last === null ||
          first.shift !== last.shift ||
          first.delta !== last.delta
        )
          return undefined;
        if (
          !snesWramDomainsIntersect(
            current,
            { ...source, offset: (source.offset - first.shift) & 65535 },
            e ? { known_mask: 0xff00, offset: 0x100, span: 0 } : undefined,
            sourceE
              ? {
                  known_mask: 0xff00,
                  offset: (0x100 - first.shift) & 65535,
                  span: 0,
                }
              : undefined,
            { known_mask: 65535, offset: start, span: end - start - 1 },
          )
        )
          continue;
        if (!accept(first.delta)) return undefined;
      }
    }
  return offset;
};
