import type { SnesFlowFacts, SnesStackByte } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesStackAccess } from "./snesDiscoveryStack.js";
import {
  joinSnesStackPointerCopy,
  type SnesStackPointerCopy,
  type SnesStackPointerHighCopy,
  snesStackCopyIsSwapped,
  snesStackPointerCopyHigh,
  snesStackCopySourcePart,
  narrowSnesStackPointerCopy,
} from "./snesStackPointerCopy.js";
import { snesRestoredStackCopyOffset } from "./snesStackCopyGeometry.js";
import { snesStackPointerDomain } from "./snesStackPointer.js";
import { snesStackPointerDomainIntersects } from "./snesStackPointerDomain.js";
import { savedSnesStackRegisterByte } from "./snesStackRegisterSource.js";

type HighCopy = SnesStackPointerHighCopy;
type RestoredCopies = {
  copy: SnesStackPointerCopy | null;
  high: HighCopy | null;
};

/** Identify an actual register push and its examined value proofs, without reading equal bits. */
const savedSource = (
  byte: SnesStackByte | undefined,
  memory: Pick<SnesStackAccess, "stackProducer">,
  state: number,
) => {
  const source = savedSnesStackRegisterByte(byte, memory, state);
  if (source === null || source.register === "dbr") return null;
  const { producer, register } = source;
  const copy = producer.facts.stack_pointer_copies?.[register] ?? null;
  const high =
    snesStackPointerCopyHigh(copy) ??
    producer.facts.stack_pointer_copies?.[`${register}_high`] ??
    null;
  return {
    ...source,
    copy,
    high,
  };
};

/** Recover each half at its actual bus position; an unowned low byte cannot shift an owned high byte into a low copy. */
export const restoredSnesStackPointerCopies = (
  before: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  pool: readonly SnesStackByte[],
  slots: readonly (number | null)[],
  memory: Pick<SnesStackAccess, "stackProducer">,
  count: 1 | 2 | null,
  nativePull: boolean,
  state: number,
): RestoredCopies | null => {
  if (count === null) return null;
  const lowerByte = slots[0] == null ? undefined : pool[slots[0]];
  const upperByte = slots[1] == null ? undefined : pool[slots[1]];
  let projection: number | undefined = 0;
  if (nativePull && context.e !== false) {
    const page = snesStackPointerDomain(before, { ...context, e: true });
    const wraps = snesStackPointerDomainIntersects(page, 0x1fe, 0x200);
    const contained = snesStackPointerDomainIntersects(page, 0x100, 0x1fe);
    if (wraps)
      projection = context.e === true && !contained ? 0x100 : undefined;
  }
  let copy: SnesStackPointerCopy | null = null;
  const low = savedSource(lowerByte, memory, state);
  if (low?.copy != null) {
    const high =
      low.byte.parent_index === null ? undefined : pool[low.byte.parent_index];
    const original =
      low.pushed === 1
        ? low.byte.parent_index === low.producer.facts.stack_index
        : high?.origin_state === low.producer.index &&
          high.role === "data" &&
          high.frame_index === null &&
          high.parent_index === low.producer.facts.stack_index;
    if (original) {
      const word =
        low.copy.width === 16 &&
        low.pushed === 2 &&
        count === 2 &&
        slots[1] === high?.index &&
        projection !== undefined;
      const selected = narrowSnesStackPointerCopy(low.copy, word)!;
      const delta =
        !word && snesStackCopyIsSwapped(selected)
          ? snesRestoredStackCopyOffset(
              before,
              context,
              low.producer,
              low.pushed,
              count,
              nativePull,
            )
          : low.pushed - count + (word ? projection! : 0);
      const width = snesStackCopySourcePart(
        selected,
        word ? 65535 : 255,
      ).source_width;
      copy =
        delta === undefined
          ? null
          : {
              ...selected,
              offset: (selected.offset + delta) & (width === 8 ? 255 : 65535),
              origin_state: state,
            };
    }
  }
  let high: HighCopy | null = null;
  const upper = count === 2 ? savedSource(upperByte, memory, state) : null;
  // The second bus slot locates the saved high byte independently of low-byte ownership.
  if (
    upper?.high != null &&
    upper.pushed === 2 &&
    (projection !== undefined || snesStackCopyIsSwapped(upper.high)) &&
    upper.byte.parent_index === upper.producer.facts.stack_index &&
    (slots[0] === null || lowerByte?.parent_index === upper.byte.index)
  )
    high = {
      ...upper.high,
      offset:
        (upper.high.offset + (projection ?? 0)) &
        (snesStackCopyIsSwapped(upper.high) ? 255 : 65535),
      origin_state: state,
    };
  copy = joinSnesStackPointerCopy(copy, high);
  if (copy?.width === 16) high = null;
  return copy === null && high === null ? null : { copy, high };
};
