import {
  advanceSnesProgramCounter,
  decodeSnesInstruction,
  normalizeSnesDecodeContext,
  snesOpcodeIndex,
  type SnesCpuByte,
  type SnesCpuByteReader,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import { snesWramOffset } from "./snesMemory.js";
import { snesCallPrefixMayAlias } from "./snesCallPrefix.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import { err } from "./result.js";
import { snesIndexValueBit } from "./snesIndexCondition.js";
import {
  snesLateCallStackDmaStart,
  SNES_STACK_DMA_START_MESSAGE,
  SNES_STACK_CALL_START_MESSAGE,
  snesLateCallHasPhysicalStack,
  snesLateCallNeedsStackMode,
  SNES_STACK_MODE_MESSAGE,
} from "./snesStackBus.js";

/** JSL fetches its bank after one push; indexed JSR fetches its high operand after both pushes. */
export const decodeSnesDiscoveryInstruction = (
  read: SnesCpuByteReader<SnesCpuByte>,
  address: number,
  inputContext: SnesCpuDecodeContext,
  facts: SnesFlowFacts,
  ignoredStackWrite: (address: number) => boolean = () => false,
) => {
  const context = normalizeSnesDecodeContext(inputContext);
  const first = read(address);
  if (first.ok && context.x === null) {
    const index = snesOpcodeIndex(first.value.value);
    if (index !== null && facts[`${index}_value`] === null) {
      const high = snesRegisterBits(facts, `${index}_high`, context);
      if (high.known_mask !== 255 || high.value !== 0)
        return err({
          address,
          reason: "unknown-index-width" as const,
          message:
            "An unknown address index requires byte/word X alternatives before operand fetch or CPU effects.",
          required_flag: "x" as const,
          source_bytes: [{ cpu_address: address, ...first.value }],
        });
    }
  }
  if (first.ok && (first.value.value === 0x7c || first.value.value === 0xfc)) {
    const bit = snesIndexValueBit(facts, context);
    if (bit !== null)
      return err({
        address,
        reason: "unknown-index-value" as const,
        bit_index: bit,
        message:
          "An indexed indirect control requires a numeric X-bit alternative before operand fetch or stack effects.",
        source_bytes: [{ cpu_address: address, ...first.value }],
      });
  }
  let lateAddress: number | null = null;
  let interleaved = false;
  let dma = false;
  let physicalCall = false;
  let stackMode = false;
  const decoded = decodeSnesInstruction(
    (at) => {
      if (at === lateAddress) {
        interleaved = true;
        return err(
          stackMode
            ? SNES_STACK_MODE_MESSAGE
            : dma
              ? SNES_STACK_DMA_START_MESSAGE
              : physicalCall
                ? SNES_STACK_CALL_START_MESSAGE
                : "A stack write can change this RAM call operand before it is fetched; interleaved call fetch is unresolved.",
        );
      }
      const byte = at === address ? first : read(at);
      if (
        at === address &&
        byte.ok &&
        (byte.value.value === 0x22 || byte.value.value === 0xfc)
      ) {
        const long = byte.value.value === 0x22;
        const late = advanceSnesProgramCounter(address, long ? 3 : 2);
        if (snesLateCallNeedsStackMode(context, facts, long)) {
          stackMode = true;
          lateAddress = late;
        }
        if (snesLateCallStackDmaStart(address, context, facts, long)) {
          dma = true;
          lateAddress = late;
        }
        const offset = snesWramOffset(late);
        if (offset !== null) {
          if (
            snesCallPrefixMayAlias(
              address,
              context,
              facts,
              long,
              offset,
              ignoredStackWrite,
            )
          ) {
            lateAddress = late;
            physicalCall = snesLateCallHasPhysicalStack(context, facts, long);
          }
        }
      }
      return byte;
    },
    address,
    context,
  );
  return !decoded.ok && interleaved
    ? err({
        ...decoded.error,
        message: stackMode
          ? SNES_STACK_MODE_MESSAGE
          : dma
            ? SNES_STACK_DMA_START_MESSAGE
            : decoded.error.message,
        reason: stackMode
          ? ("unknown-stack-mode" as const)
          : dma || physicalCall
            ? ("stack-bus-start" as const)
            : ("instruction-write-alias" as const),
      })
    : decoded;
};
