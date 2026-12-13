import type { SnesCpuDecodeContext, SnesInstruction } from "./snesCpu.js";
import type {
  SnesFlowFacts,
  SnesStackByte,
  SnesCallFrame,
} from "./snesControlFlow.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import { snesWordBits } from "./snesByteBits.js";
import {
  projectSnesStackPointerBits,
  setSnesStackPointerBits,
  snesStackPointerBits,
  projectSnesStackPointer,
  setSnesStackPointerPosition,
  snesStackPointerDomain,
  advanceSnesStackPointer,
} from "./snesStackPointer.js";
import {
  retainSnesStackPrefix,
  discardSnesStackPrefix,
  anchorSnesStackPosition,
} from "./snesDiscoveryStack.js";
import {
  snesStackSlotFootprints,
  snesStackWriteFootprints,
} from "./snesStackFootprint.js";
import { snesRamFootprintIntersects } from "./snesRamFootprint.js";
import {
  snesStackPointerDomainIsPage01,
  snesStackPointerPosition,
} from "./snesStackPointerDomain.js";
import {
  setSnesStackPointerCopy,
  translateSnesStackPointerCopies,
  snesStackCopyIsSwapped,
} from "./snesStackPointerCopy.js";
import {
  snesStackBytePositions,
  setSnesStackGap,
} from "./snesStackPosition.js";

/** SP transfers reserve or release positions without manufacturing saved bytes in the holes. */
const movedStack = (
  before: SnesFlowFacts,
  after: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  movement: number,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
): SnesFlowFacts | null => {
  if (movement === 0 || before.stack_height === 0) return after;
  const capacity = context.e === false ? 65536 : 256;
  const position = snesStackBytePositions(pool, before, context);
  let head = before.stack_index,
    first = 0,
    last = 0,
    consumed = 0,
    next = 0;
  for (let depth = 0; depth < before.stack_height; depth++) {
    const byte = head === null ? undefined : pool[head];
    if (byte === undefined) return null;
    const offset = position(byte).offset;
    if (offset === null || offset <= last || offset > capacity) return null;
    if (depth === 0) first = offset;
    if (offset <= movement) consumed++;
    else if (next === 0) next = offset;
    last = offset;
    head = byte.parent_index;
  }
  if (movement <= last) {
    const released = discardSnesStackPrefix(after, consumed, pool, frames);
    if (released.stack_height !== 0)
      setSnesStackGap(released, next - movement - 1);
    return released;
  }
  const reserved = capacity - movement;
  if (
    context.e === null ||
    reserved + last > capacity ||
    snesStackWriteFootprints(before, context, reserved) === null
  )
    return null;
  setSnesStackGap(after, reserved + first - 1);
  return after;
};

/** Locate only a live owned byte, never a historical parent beyond the current bound. */
const restoredPrefix = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  pool: readonly SnesStackByte[],
  target: number,
): number | null => {
  const word = (target + 1) & 65535;
  const page = 0x100 | ((target + 1) & 255);
  if (context.e === null && word !== page) return null;
  const position = snesStackBytePositions(pool, facts, context);
  let head = facts.stack_index;
  for (let depth = 0; depth < facts.stack_height; depth++) {
    const byte = head === null ? undefined : pool[head];
    if (byte === undefined) break;
    const at = position(byte).address;
    if (at !== null && (at === word || (context.e === true && at === page)))
      return depth;
    head = byte.parent_index;
  }
  return null;
};

/** Pointer changes do not overwrite saved memory; unlocated bytes still need a position proof. */
const retainedPositions = (
  instruction: SnesInstruction,
  before: SnesFlowFacts,
  after: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  state: number,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
): { facts: SnesFlowFacts; effects: string[] } => {
  const exchange = instruction.mnemonic === "XCE";
  const unknown = instruction.context_before.e === null || context.e === null;
  const useBefore =
    unknown || (instruction.context_before.e === false && context.e === true);
  const domain = snesStackPointerDomain(
    useBefore ? before : after,
    useBefore ? instruction.context_before : context,
  );
  const mode = unknown ? null : false;
  const oldPositions = snesStackBytePositions(
    pool,
    before,
    instruction.context_before,
  );
  let facts = after;
  let newPositions = snesStackBytePositions(pool, facts, context);
  const located = before.sp_value !== null || before.stack_anchor !== null;
  let head = before.stack_index,
    height = 0;
  const capacity = context.e === false ? 65536 : 256;
  for (; height < before.stack_height; height++) {
    const byte = head === null ? undefined : pool[head];
    if (byte === undefined) break;
    if (byte.physical_address !== null) {
      head = byte.parent_index;
      continue;
    }
    const oldPosition = oldPositions(byte);
    const offset = oldPosition.offset;
    const address = located ? oldPosition.address : null;
    if (address !== null) {
      if (newPositions(byte).address !== address) {
        if (before.sp_value === null || instruction.context_before.e === null)
          break;
        facts = anchorSnesStackPosition(
          facts,
          instruction.context_before,
          state,
          pool,
          frames,
          before,
        );
        newPositions = snesStackBytePositions(pool, facts, context);
        if (newPositions(byte).address !== address) break;
      }
    } else {
      if (
        !exchange ||
        facts.sp_value !== null ||
        offset === null ||
        offset > capacity
      )
        break;
      const positions = snesStackSlotFootprints(domain, mode, offset - 1);
      if (
        positions === null ||
        positions.some(
          (position) =>
            snesRamFootprintIntersects(position, 0, 0x100) ||
            snesRamFootprintIntersects(position, 0x200, 0x20000),
        )
      )
        break;
    }
    head = byte.parent_index;
  }
  facts = retainSnesStackPrefix(facts, height, pool, frames);
  return {
    facts,
    effects: exchange
      ? height === before.stack_height
        ? []
        : ["An E-mode transition retires the incompatible saved-stack tail."]
      : [
          height === 0
            ? `${instruction.mnemonic} replaced the tracked stack position.`
            : `${instruction.mnemonic} replaces the stack pointer while retaining ${height} located saved byte${height === 1 ? "" : "s"}.`,
        ],
  };
};

/** Pointer knowledge and protected byte ownership have separate lifetimes. */
export const applySnesStackPointerEffects = (
  instruction: SnesInstruction,
  before: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  state: number,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
): { facts: SnesFlowFacts; effects: string[] } => {
  const { mnemonic } = instruction;
  const transfer = mnemonic === "TCS" || mnemonic === "TXS";
  if (
    !transfer &&
    (mnemonic !== "XCE" ||
      (instruction.context_before.e === context.e && context.e !== null))
  )
    return { facts: before, effects: [] };
  const source = transfer
    ? snesWordBits([
        snesRegisterBits(
          before,
          mnemonic === "TCS" ? "a_low" : "x_low",
          instruction.context_before,
        ),
        snesRegisterBits(
          before,
          mnemonic === "TCS" ? "a_high" : "x_high",
          instruction.context_before,
        ),
      ])
    : snesStackPointerBits(before, instruction.context_before);
  let facts = { ...before };
  const domainBefore = snesStackPointerDomain(
    before,
    instruction.context_before,
  );
  if (transfer) {
    const copy = before.stack_pointer_copies?.[mnemonic === "TCS" ? "a" : "x"];
    const movements: { width: 8 | 16; offset: number; copied: boolean }[] =
      copy == null || snesStackCopyIsSwapped(copy)
        ? []
        : [{ width: copy.width, offset: copy.offset, copied: true }];
    const target = projectSnesStackPointerBits(source, context.e);
    if (before.sp_value !== null && target.known_mask === 65535)
      movements.push({
        width: 16,
        offset:
          (target.value - before.sp_value) & (context.e === true ? 255 : 65535),
        copied: false,
      });
    for (const candidate of movements) {
      const movement =
        context.e === true ? candidate.offset & 255 : candidate.offset;
      const native = advanceSnesStackPointer(
        before,
        { ...context, e: false },
        movement,
      );
      const withinPage =
        snesStackPointerDomainIsPage01(domainBefore) &&
        (native.bits.known_mask & 0xff00) === 0xff00 &&
        (native.bits.value & 0xff00) === 0x100;
      const common = context.e !== null || movement === 0 || withinPage;
      const sameHigh =
        (source.known_mask & native.bits.known_mask & 0xff00) === 0xff00 &&
        ((source.value ^ native.bits.value) & 0xff00) === 0;
      if (
        !candidate.copied ||
        candidate.width === 16 ||
        context.e === true ||
        (sameHigh && common)
      ) {
        setSnesStackPointerPosition(
          facts,
          target.known_mask === 65535
            ? { bits: target, domain: null }
            : movement === 0
              ? snesStackPointerPosition(domainBefore)
              : advanceSnesStackPointer(before, context, movement),
          context,
          state,
          movement,
        );
        facts.stack_pointer_copies = before.stack_pointer_copies;
        translateSnesStackPointerCopies(
          facts,
          movement,
          context.e === false || movement === 0 || withinPage,
        );
        if (!candidate.copied)
          setSnesStackPointerCopy(facts, mnemonic === "TCS" ? "a" : "x", {
            width: context.e === false ? 16 : 8,
            offset: 0,
            origin_state: state,
          });
        const moved = common
          ? movedStack(before, facts, context, movement, pool, frames)
          : null;
        if (moved !== null)
          return {
            facts: moved,
            effects:
              movement === 0
                ? []
                : moved.stack_height < before.stack_height
                  ? [
                      `${mnemonic} discards ${before.stack_height - moved.stack_height} currently owned stack byte${before.stack_height - moved.stack_height === 1 ? "" : "s"}.`,
                    ]
                  : [
                      `${mnemonic} moves the stack pointer while retaining ${moved.stack_height} live saved byte${moved.stack_height === 1 ? "" : "s"}.`,
                    ],
          };
        const discarded =
          target.known_mask === 65535
            ? movement === 0
              ? 0
              : restoredPrefix(before, context, pool, target.value)
            : null;
        if (discarded !== null)
          return {
            facts: discardSnesStackPrefix(facts, discarded, pool, frames),
            effects:
              discarded === 0
                ? []
                : [
                    `${mnemonic} discards ${discarded} currently owned stack byte${discarded === 1 ? "" : "s"}.`,
                  ],
          };
        return retainedPositions(
          instruction,
          before,
          facts,
          context,
          state,
          pool,
          frames,
        );
      }
    }
  }
  if (transfer)
    setSnesStackPointerBits(
      facts,
      projectSnesStackPointerBits(source, context.e),
      context,
      state,
    );
  else
    setSnesStackPointerPosition(
      facts,
      projectSnesStackPointer(before, instruction.context_before, context.e),
      context,
      state,
    );
  if (transfer)
    setSnesStackPointerCopy(facts, mnemonic === "TCS" ? "a" : "x", {
      width: context.e === false ? 16 : 8,
      offset: 0,
      origin_state: state,
    });
  else {
    facts.stack_pointer_copies = before.stack_pointer_copies;
    translateSnesStackPointerCopies(
      facts,
      0,
      context.e === false || snesStackPointerDomainIsPage01(domainBefore),
    );
  }
  return retainedPositions(
    instruction,
    before,
    facts,
    context,
    state,
    pool,
    frames,
  );
};
