import type { SnesCpuDecodeContext, SnesInstruction } from "./snesCpu.js";
import {
  snesRamFootprintContains,
  snesRamFootprintIntersects,
  snesRamFootprintsIntersect,
} from "./snesRamFootprint.js";
import {
  clearSnesStackFacts,
  type SnesCallFrame,
  type SnesFlowFacts,
  type SnesFlowInstruction,
  type SnesStackByte,
  type SnesStackValue,
  type SnesStackAnchorSource,
} from "./snesControlFlow.js";
import {
  restoreSnesStatus,
  restoreSnesStatusPredicates,
  snesOwnedStatusProducer,
  snesStackValueBits,
  type SnesSavedStatusSource,
} from "./snesStatus.js";
import { assignSnesConditionSupport } from "./snesConditionSupport.js";
import {
  popSnesRegisterContinuity,
  pushSnesRegisterContinuity,
  retainSnesRegisterContinuity,
  snesSavedRegisterFields,
} from "./snesRegisterContinuity.js";
import {
  copySnesByteFacts,
  snesByteFacts,
  snesBitsValue,
  type SnesBits,
} from "./snesByteBits.js";
import {
  advanceSnesStackPointer,
  advanceSnesUnknownCountPointer,
  snesUnknownWidthMovements,
  setSnesStackPointerPosition,
  snesStackPointerBits,
  snesStackPointerDomain,
} from "./snesStackPointer.js";
import {
  snesStackPointerDomainIntersects,
  snesStackPointerWordDomain,
  type SnesStackPointerPosition,
  snesStackPointerDomainFromBits,
  snesStackPointerDomainIsPage01,
} from "./snesStackPointerDomain.js";
import type {
  SnesDataByte,
  SnesRamFootprint,
  SnesRamWrite,
} from "./snesRam.js";
import {
  snesInterruptStackBytes,
  type SnesInterruptKind,
} from "./snesInterrupt.js";
import {
  snesWramPortReadEffect,
  type SnesPortReadEffect,
} from "./snesWramPort.js";
import {
  snesStackWriteFootprints,
  snesWordStackFootprint,
  snesStackSlotFootprints,
} from "./snesStackFootprint.js";
import { normalizeSnesWramAddress } from "./snesWramAddress.js";
import { snesStackOperation } from "./snesStackOperation.js";
import {
  snesStackBytePositions,
  setSnesStackGap,
  snesStackAnchorSources,
  snesStackAnchoredPositions,
  compactSnesStackAnchors,
} from "./snesStackPosition.js";

export const snesStackFrameModel = (
  facts: Pick<SnesFlowFacts, "sp_value">,
  context: SnesCpuDecodeContext,
): SnesCallFrame["model"] =>
  facts.sp_value !== null
    ? "physical-wram"
    : context.e === true
      ? "opaque-emulation"
      : context.e === false
        ? "opaque-native"
        : "opaque-common";

export type SnesStackPushByte = Pick<
  SnesStackByte,
  | "value"
  | "byte_facts"
  | "status_context"
  | "status_interrupt_disable"
  | "status_decimal_mode"
  | "status_emulation_break"
  | "status_condition_flags"
  | "frame_index"
  | "role"
  | "register_source"
>;
export interface SnesStackAccess {
  valueOfRead?: import("./snesDiscoveryRam.js").SnesRamTransaction["valueOfRead"];
  bindRegisterReads?: import("./snesDiscoveryRam.js").SnesRamTransaction["bindRegisterReads"];
  joinRegisterValues?: import("./snesDiscoveryRam.js").SnesRamTransaction["joinRegisterValues"];
  /** Examined status inputs selected only by the actual owned P byte pulled. */
  statusSource?(state: number): SnesSavedStatusSource | undefined;
  read(address: number): SnesDataByte;
  unlocatedRead(address: number | null, effect: SnesPortReadEffect): void;
  /** Match a caller-selected owned byte to its physical push, independently of the RAM value witness. */
  matchesStackByte(byte: SnesDataByte, retained: SnesStackByte): boolean;
  knownByte(byte: SnesDataByte): SnesBits;
  /** Earlier examined register push; absent source information grants no dynamic copy. */
  stackProducer?(state: number):
    | {
        readonly index: number;
        readonly instruction: SnesInstruction;
        readonly facts: SnesFlowFacts;
      }
    | undefined;
}
export interface SnesStackReturn {
  facts: SnesFlowFacts;
  target: number | null;
  /** Complete saved-byte identity; nominal continuation admission also requires its exact raw target. */
  frame: number | null;
  reads: number[];
  data_reads: SnesDataByte[];
  reason: string | null;
  context: SnesCpuDecodeContext;
}
type Movement = {
  addresses: (number | null)[];
  sp: number | null;
  bits: SnesBits;
  domain: SnesStackPointerPosition["domain"];
  reason: string | null;
};
const commonBusPrefix = (plans: readonly Movement[]): number[] => {
  const addresses: number[] = [];
  for (const address of plans[0]!.addresses) {
    if (
      address === null ||
      !plans.every((plan) => plan.addresses[addresses.length] === address)
    )
      break;
    addresses.push(address);
  }
  return addresses;
};

/** A possible alias retires that byte and every older byte, preserving the intact top segment. */
export const snesStackIntactPrefix = (
  facts: Readonly<
    Pick<
      SnesFlowFacts,
      | "stack_index"
      | "stack_height"
      | "stack_anchor"
      | "stack_gap"
      | "sp_value"
      | "sp_bits"
      | "sp_domain"
    >
  >,
  context: SnesCpuDecodeContext,
  bytes: readonly SnesStackByte[],
  footprints: readonly SnesRamFootprint[],
  relativeDisplacement?: number,
): number => {
  const intersects = (start: number, end: number) =>
    footprints.some((footprint) =>
      snesRamFootprintIntersects(footprint, start, end),
    );
  if (facts.stack_height === 0 || !intersects(0, 0x2000))
    return facts.stack_height;
  const domain = snesStackPointerDomain(facts, context);
  const position = snesStackBytePositions(bytes, facts, context);
  const aliases = (byte: SnesStackByte): boolean => {
    if (byte.physical_address !== null)
      return footprints.some((footprint) =>
        snesRamFootprintContains(footprint, byte.physical_address!),
      );
    const located = position(byte);
    if (located.address !== null || located.offset === null) {
      const address = located.address;
      return (
        address === null ||
        footprints.some((p) => snesRamFootprintContains(p, address))
      );
    }
    if (relativeDisplacement !== undefined) {
      const nativeAlias = located.offset % 65536 === relativeDisplacement;
      const pageAlias =
        relativeDisplacement < 256 &&
        located.offset % 256 === relativeDisplacement &&
        (relativeDisplacement === 0 ||
          snesStackPointerDomainIntersects(
            domain,
            0x100,
            0x200 - relativeDisplacement,
          ));
      if (
        !(context.e === false
          ? nativeAlias
          : context.e === true
            ? pageAlias
            : nativeAlias || pageAlias)
      )
        return false;
    }
    const positions = snesStackSlotFootprints(
      domain,
      context.e,
      located.offset - 1,
    );
    return (
      positions === null ||
      positions.some((position) =>
        footprints.some((footprint) =>
          snesRamFootprintsIntersect(position, footprint),
        ),
      )
    );
  };
  let head = facts.stack_index;
  for (let retained = 0; retained < facts.stack_height; retained++) {
    const byte = head === null ? undefined : bytes[head];
    if (byte === undefined || aliases(byte)) return retained;
    head = byte.parent_index;
  }
  return facts.stack_height;
};

/** Historical parent links remain evidence; only this bounded top segment grants ownership. */
export const retainSnesStackPrefix = (
  facts: SnesFlowFacts,
  height: number,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
): SnesFlowFacts => {
  const retained = Math.min(facts.stack_height, height);
  if (retained === 0) return clearSnesStackFacts(facts);
  const frame =
    facts.frame_index === null ? undefined : frames[facts.frame_index];
  let required = (frame?.stack_indices.length ?? 0) - 1;
  let head = facts.stack_index;
  const rebindValues =
    facts.register_continuity !== undefined && retained !== facts.stack_height;
  let valueHead: number | undefined, valueFloor: number | undefined;
  for (
    let remaining = retained;
    remaining > 0 && (required >= 0 || rebindValues);
    remaining--
  ) {
    if (head === null) break;
    if (required >= 0 && head === frame!.stack_indices[required]) required--;
    const byte = pool[head];
    if (
      rebindValues &&
      byte !== undefined &&
      snesSavedRegisterFields(byte).length !== 0
    ) {
      valueHead ??= head;
      valueFloor = head;
    }
    head = byte?.parent_index ?? null;
  }
  const after = {
    ...facts,
    stack_height: retained,
    frame_index: frame !== undefined && required < 0 ? frame.index : null,
  };
  if (rebindValues) {
    const continuity = retainSnesRegisterContinuity(
      facts.register_continuity,
      valueHead,
      valueFloor,
    );
    if (continuity === undefined) delete after.register_continuity;
    else after.register_continuity = continuity;
  }
  return after;
};

/** Keep old opaque coordinates independent of CPU movement across unowned bus positions. */
export const anchorSnesStackPosition = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  state: number,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
  original = facts,
  created = state,
): SnesFlowFacts => {
  if (facts.stack_height === 0) return facts;
  let head = facts.stack_index,
    physical = 0;
  for (; physical < facts.stack_height; physical++) {
    const byte = head === null ? undefined : pool[head];
    if (byte === undefined || byte.physical_address === null) break;
    head = byte.parent_index;
  }
  if (physical === facts.stack_height) return facts;
  const first = head === null ? undefined : pool[head];
  const previous = facts.stack_anchor;
  // Every old owned opaque byte already belongs to the retained source chain.
  // Only newer saves above its newest head need another source position.
  if (
    previous !== null &&
    first !== undefined &&
    first.index <= previous.stack_index
  )
    return facts;
  if (
    original.sp_value === null ||
    context.e === null ||
    original.stack_index === null
  )
    return retainSnesStackPrefix(facts, physical, pool, frames);
  let bound = original.stack_height,
    opaqueTail: number | null = null;
  const older: SnesStackAnchorSource[] = [];
  if (previous !== null) {
    const sources = snesStackAnchorSources(previous);
    const positioned = snesStackAnchoredPositions(pool, previous);
    const live = new Set<number>();
    let current = facts.stack_index;
    for (let depth = 0; depth < facts.stack_height; depth++) {
      const byte: SnesStackByte | undefined =
        current === null ? undefined : pool[current];
      if (byte === undefined) break;
      if (byte.physical_address === null) {
        const source = positioned(byte);
        if (source !== null) live.add(source.source_index);
      }
      current = byte.parent_index;
    }
    older.push(...sources.filter((_, position) => live.has(position)));
    bound = 0;
    current = original.stack_index;
    for (; bound < original.stack_height; bound++) {
      const byte: SnesStackByte | undefined =
        current === null ? undefined : pool[current];
      if (byte === undefined || byte.index <= previous.stack_index) break;
      if (byte.physical_address === null) opaqueTail = byte.index;
      current = byte.parent_index;
    }
    if (bound === 0 || opaqueTail === null)
      return retainSnesStackPrefix(facts, physical, pool, frames);
  }
  return {
    ...facts,
    stack_anchor: {
      sp_value: original.sp_value,
      e: context.e,
      stack_index: original.stack_index,
      stack_height: bound,
      origin_state: state,
      ...(created === state ? {} : { created_state: created }),
      ...((original.stack_gap ?? 0) === 0
        ? {}
        : { head_gap: original.stack_gap! }),
      ...(opaqueTail === null ? {} : { opaque_tail_index: opaqueTail }),
      ...(older.length === 0 ? {} : { older_positions: older }),
    },
  };
};

/** Discard only currently owned bytes, retiring every frame whose saved bytes were consumed. */
export const discardSnesStackPrefix = (
  facts: SnesFlowFacts,
  count: number,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
): SnesFlowFacts => {
  if (count === 0) return facts;
  if (count >= facts.stack_height) return clearSnesStackFacts(facts);
  let head = facts.stack_index;
  let frame = facts.frame_index;
  let gap = 0;
  const continuity = { ...facts };
  for (let remaining = count; remaining > 0; remaining--) {
    const byte = head === null ? undefined : pool[head];
    if (byte === undefined) return clearSnesStackFacts(facts);
    popSnesRegisterContinuity(continuity, byte);
    head = byte.parent_index;
    gap = byte.parent_gap ?? 0;
    if (frame !== null && byte.frame_index === frame)
      frame = frames[frame]?.parent_frame ?? null;
  }
  const after = {
    ...continuity,
    stack_index: head,
    stack_height: facts.stack_height - count,
    frame_index: frame,
  };
  // The last discarded saved byte owns the separation to its retained parent.
  setSnesStackGap(after, gap);
  const caller =
    facts.frame_index === null ? undefined : frames[facts.frame_index];
  const intactCaller =
    caller !== undefined &&
    frame === caller.parent_frame &&
    after.stack_index === caller.caller_stack_index &&
    after.stack_height === caller.caller_stack_height;
  return compactSnesStackAnchors(
    frame === facts.frame_index || intactCaller
      ? after
      : retainSnesStackPrefix(after, after.stack_height, pool, frames),
  );
};

/** Retain ordered common bus prefixes; complete movements alone preserve byte ownership. */
export const planSnesStackMovement = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  count: number | "pull",
  pull: boolean,
  native: boolean,
): Movement => {
  if (typeof count !== "number") {
    const plans = snesUnknownWidthMovements(context).map(({ e, count }) =>
      planSnesStackMovement(facts, { ...context, e }, count, pull, native),
    );
    if (plans.length === 1) return plans[0]!;
    const { bits, domain } = advanceSnesUnknownCountPointer(
      facts,
      context,
      pull ? "pull" : "push",
    );
    return {
      addresses: commonBusPrefix(plans),
      sp: bits.known_mask === 65535 ? bits.value : null,
      bits,
      domain,
      reason: "Push/pull width is unknown.",
    };
  }
  if (context.e === null) {
    const nativePlan = planSnesStackMovement(
      facts,
      { ...context, e: false },
      count,
      pull,
      native,
    );
    const emulationPlan = planSnesStackMovement(
      facts,
      { ...context, e: true },
      count,
      pull,
      native,
    );
    const { bits, domain } = advanceSnesStackPointer(
      facts,
      context,
      pull ? count : -count,
    );
    if (
      nativePlan.reason === null &&
      emulationPlan.reason === null &&
      nativePlan.sp !== null &&
      nativePlan.addresses.every((address) => address !== null) &&
      nativePlan.sp === emulationPlan.sp &&
      nativePlan.addresses.every(
        (address, index) => address === emulationPlan.addresses[index],
      )
    )
      return nativePlan;
    // Null addresses alone prove no agreement. With every access already WRAM-qualified,
    // page-01 start/end domains also exclude wrap, so both mode movements agree pointwise.
    if (
      nativePlan.reason === null &&
      emulationPlan.reason === null &&
      nativePlan.addresses.every((address) => address === null) &&
      emulationPlan.addresses.every((address) => address === null) &&
      snesStackPointerDomainIsPage01(snesStackPointerDomain(facts, context)) &&
      snesStackPointerDomainIsPage01(
        nativePlan.domain ?? snesStackPointerDomainFromBits(nativePlan.bits),
      )
    )
      return nativePlan;
    return {
      addresses: commonBusPrefix([nativePlan, emulationPlan]),
      sp: bits.known_mask === 65535 ? bits.value : null,
      bits,
      domain,
      reason:
        nativePlan.reason !== null && nativePlan.reason === emulationPlan.reason
          ? nativePlan.reason
          : "Native and emulation stack movements lack a common complete physical movement.",
    };
  }
  const incoming = snesStackPointerBits(facts, context);
  const { bits, domain } = advanceSnesStackPointer(
    facts,
    context,
    pull ? count : -count,
  );
  let sp = incoming.known_mask === 65535 ? incoming.value : null;
  if (sp === null) {
    // Native-style operations use the full word between bytes. An opaque
    // emulation chain remains valid only if every bus access stays on page 01.
    const possible = snesStackPointerDomain(facts, context);
    const page01 = !snesStackPointerDomainIntersects(
      possible,
      pull ? 0x200 - count : 0x100,
      pull ? 0x200 : 0x100 + count - 1,
    );
    const word = snesStackPointerWordDomain(possible);
    const nativeWram =
      context.e === false &&
      snesWordStackFootprint(
        normalizeSnesWramAddress(
          word.known_mask,
          word.offset + (pull ? 1 : 1 - count),
          word.span + count - 1,
        ),
      ) !== null;
    if ((!context.e && !nativeWram) || (context.e && native && !page01))
      return {
        addresses: [],
        sp: null,
        bits,
        domain,
        reason:
          "This stack operation requires a concrete stack pointer and WRAM backing.",
      };
    return {
      addresses: Array<number | null>(count).fill(null),
      sp: null,
      bits,
      domain,
      reason: null,
    };
  }
  const addresses: number[] = [];
  const adjust = (value: number) =>
    context.e && !native ? 0x100 | (value & 255) : value & 65535;
  for (let i = 0; i < count; i++) {
    if (pull) sp = adjust(sp + 1);
    addresses.push(sp);
    if (!pull) sp = adjust(sp - 1);
  }
  if (context.e && native) sp = 0x100 | (sp & 255);
  return {
    addresses,
    sp,
    bits,
    domain,
    reason:
      !pull && addresses.some((address) => address >= 0x2000)
        ? "Stack bytes are outside proven bank-zero WRAM; source ROM is not writable stack storage."
        : null,
  };
};

/** Plan both producer and verifier stack writes before allocating byte identities. */
export const planSnesStackPush = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  count: number,
  native = false,
): Movement => {
  return planSnesStackMovement(facts, context, count, false, native);
};

export type SnesStackRegisterDataSegment = {
  head: number;
  height: number;
  floor: number;
  gap: number;
  addresses: number[];
};

/** A physical overwrite of an unframed PHP byte need not destroy the
 * independently saved register data directly below it. Retain only the proved
 * data segment; the changed P and every older protected tail remain unowned.
 */
export const snesRegisterDataBelowClobberedStatus = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  pool: readonly SnesStackByte[],
  footprint: SnesRamFootprint,
): SnesStackRegisterDataSegment | null => {
  if (
    facts.sp_value === null ||
    facts.stack_index === null ||
    facts.stack_height < 2 ||
    !("known_mask" in footprint) ||
    footprint.known_mask !== 0x1ffff
  )
    return null;
  const top = pool[facts.stack_index];
  if (
    top?.role !== "status" ||
    top.frame_index !== null ||
    top.physical_address === null ||
    !snesRamFootprintContains(footprint, top.physical_address)
  )
    return null;
  const positions = snesStackBytePositions(pool, facts, context);
  let current = top.parent_index;
  let segment: SnesStackRegisterDataSegment | null = null;
  for (let depth = 1; depth < facts.stack_height && current !== null; depth++) {
    const byte = pool[current];
    if (
      byte === undefined ||
      byte.role !== "data" ||
      byte.frame_index !== null ||
      byte.register_source === undefined ||
      byte.register_identity === undefined ||
      byte.physical_address === null ||
      snesRamFootprintContains(footprint, byte.physical_address)
    )
      break;
    const location = positions(byte);
    if (
      location.offset === null ||
      location.offset < 1 ||
      location.address !== byte.physical_address
    )
      break;
    if (segment === null)
      segment = {
        head: byte.index,
        height: 0,
        floor: byte.index,
        gap: location.offset - 1,
        addresses: [],
      };
    segment.height++;
    segment.floor = byte.index;
    segment.addresses.push(byte.physical_address);
    current = byte.parent_index;
  }
  return segment;
};

export const retainSnesStackRegisterData = (
  facts: SnesFlowFacts,
  segment: SnesStackRegisterDataSegment,
): SnesFlowFacts => {
  const after = {
    ...facts,
    stack_index: segment.head,
    stack_height: segment.height,
    frame_index: null,
    stack_anchor: null,
  };
  setSnesStackGap(after, segment.gap);
  const continuity = retainSnesRegisterContinuity(
    facts.register_continuity,
    segment.head,
    segment.floor,
  );
  if (continuity === undefined) delete after.register_continuity;
  else after.register_continuity = continuity;
  return after;
};

/** Retire the first overwritten old byte and its older tail before allocating a new save.
 * Concrete native-style emulation writes may be outside page 01. Opaque ordinary
 * positions instead retain their shared SP correlation through the stack ring.
 */
export const snesStackPushCaller = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
  plan: Movement,
  native = false,
): SnesFlowFacts => {
  if (
    plan.reason !== null ||
    facts.stack_height === 0 ||
    plan.addresses.length === 0
  )
    return facts;
  const located = plan.addresses.every((address) => address !== null);
  if (located) {
    const height = snesStackIntactPrefix(
      facts,
      context,
      pool,
      plan.addresses.map((address) => ({
        value: address!,
        known_mask: 0x1ffff,
      })),
    );
    return height === facts.stack_height
      ? facts
      : retainSnesStackPrefix(facts, height, pool, frames);
  }
  const capacity = context.e === false ? 65536 : 256;
  const footprints = snesStackWriteFootprints(
    facts,
    context,
    plan.addresses.length,
    native,
  );
  let head = facts.stack_index,
    height = 0;
  const locations = snesStackBytePositions(pool, facts, context);
  for (; height < facts.stack_height; height++) {
    const byte = head === null ? undefined : pool[head];
    if (byte === undefined) break;
    const location = locations(byte);
    const offset = location.offset;
    const overwritten =
      location.address === null
        ? offset === null ||
          offset % capacity === 0 ||
          offset % capacity >= capacity - plan.addresses.length + 1
        : footprints === null ||
          footprints.some((p) =>
            snesRamFootprintContains(p, location.address!),
          );
    if (overwritten) break;
    head = byte.parent_index;
  }
  return height === facts.stack_height
    ? facts
    : retainSnesStackPrefix(facts, height, pool, frames);
};

/** Physical writes survive a failed ownership admission; their values never allocate protected identities. */
export type SnesStackWritePlan = Movement & {
  bytes: readonly SnesStackPushByte[];
  unlocated_footprints: SnesRamFootprint[] | null;
};
export const planSnesStackWrite = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  bytes: readonly SnesStackPushByte[],
  native = false,
): SnesStackWritePlan => {
  const plan = planSnesStackPush(facts, context, bytes.length, native);
  let located = 0;
  while (located < plan.addresses.length && plan.addresses[located] !== null)
    located++;
  return {
    ...plan,
    bytes,
    unlocated_footprints: snesStackWriteFootprints(
      facts,
      context,
      bytes.length,
      native,
      located,
    ),
  };
};

/** Canonical return values shared by complete calls and their not-yet-fetched operand prefix. */
export const snesCallStackValues = (
  address: number,
  nextAddress: number,
  long: boolean,
): number[] => {
  const saved = (nextAddress - 1) & 65535;
  return [...(long ? [address >>> 16] : []), saved >>> 8, saved & 255];
};

export const snesCallStackBytes = (
  instruction: Pick<SnesInstruction, "address" | "next_address" | "mnemonic">,
  frame: number,
): SnesStackPushByte[] => {
  const long = instruction.mnemonic === "JSL";
  const roles = ["return-bank", "return-high", "return-low"] as const;
  const byte = (
    value: number,
    role: SnesStackPushByte["role"],
  ): SnesStackPushByte => ({
    value,
    role,
    frame_index: frame,
    status_context: null,
    byte_facts: null,
    status_interrupt_disable: null,
    status_decimal_mode: null,
    status_emulation_break: null,
    status_condition_flags: null,
  });
  return snesCallStackValues(
    instruction.address,
    instruction.next_address,
    long,
  ).map((value, index) => byte(value, roles[index + (long ? 0 : 1)]!));
};

/** Read the CPU bus in hardware order; disjoint unowned reads consume no protected identity. */
export const pullSnesStack = (
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  pool: readonly SnesStackByte[],
  frames: readonly SnesCallFrame[],
  memory: SnesStackAccess,
  state: number,
  count: number | "pull",
  native = false,
): {
  facts: SnesFlowFacts;
  bytes: SnesStackValue[];
  stack_slots: (number | null)[];
  data_reads: SnesDataByte[];
  reason: string | null;
} => {
  const plan = planSnesStackMovement(facts, context, count, true, native);
  const positioned = { ...facts };
  setSnesStackPointerPosition(
    positioned,
    plan,
    context,
    state,
    typeof count === "number" ? count : undefined,
  );
  let head = facts.stack_index;
  let intact = plan.reason === null;
  let consumed = 0;
  const bytes: SnesStackValue[] = [];
  const stack_slots: (number | null)[] = [];
  const data_reads: SnesDataByte[] = [];
  const positions = snesStackBytePositions(pool, facts, context);
  for (let i = 0; i < plan.addresses.length; i++) {
    const address = plan.addresses[i]!;
    const retained =
      consumed >= facts.stack_height || head === null ? undefined : pool[head];
    const data = address === null ? null : memory.read(address);
    if (data !== null) data_reads.push(data);
    const location = retained === undefined ? null : positions(retained);
    const matched =
      intact &&
      retained !== undefined &&
      ((data?.source === "stack" && memory.matchesStackByte(data, retained)) ||
        (address === null &&
          location?.address === null &&
          location.offset === i + 1) ||
        (address !== null &&
          retained.physical_address === address &&
          (data === null ||
            (data.value === retained.value &&
              (retained.value !== null ||
                memory.matchesStackByte(data, retained))))));
    const gapRead =
      intact &&
      plan.reason === null &&
      (retained === undefined ||
        (location?.offset !== null &&
          location?.offset !== undefined &&
          location.offset > i + 1));
    if (address === null && !matched && !gapRead)
      return {
        facts: clearSnesStackFacts(positioned),
        bytes,
        stack_slots,
        data_reads,
        reason:
          "An opaque stack pull has no intact matching provenance at this position.",
      };
    const source = matched ? retained : undefined;
    const readBits =
      data === null ? snesStackValueBits(source) : memory.knownByte(data);
    const value =
      data === null ? (source?.value ?? null) : snesBitsValue(readBits);
    bytes.push({
      value,
      byte_facts:
        value === null
          ? (copySnesByteFacts(readBits) ??
            (data === null
              ? null
              : snesByteFacts(readBits, state, Math.min(i, 1))))
          : null,
      status_context: source?.status_context ?? null,
      status_interrupt_disable: source?.status_interrupt_disable ?? null,
      status_decimal_mode: source?.status_decimal_mode ?? null,
      status_emulation_break: source?.status_emulation_break ?? null,
      status_condition_flags: source?.status_condition_flags ?? null,
    });
    stack_slots.push(matched ? retained.index : null);
    if (matched) {
      consumed++;
      head = consumed === facts.stack_height ? null : retained.parent_index;
    } else if (
      !intact ||
      (address === null && !gapRead) ||
      (address !== null &&
        snesStackIntactPrefix(facts, context, pool, [
          { value: address, known_mask: 0x1ffff },
        ]) !== facts.stack_height)
    ) {
      intact = false;
      head = null;
    }
  }
  if (plan.reason !== null && context.e !== true) {
    const maximum = typeof count === "number" ? count : 2;
    const minimum = typeof count === "number" ? count : 1;
    const possible = snesStackPointerDomain(facts, context);
    const positions = Array.from(
      { length: maximum - plan.addresses.length },
      (_, offset) => {
        const position = plan.addresses.length + offset;
        return { position: position + 1, mandatory: position < minimum };
      },
    );
    const effect = snesWramPortReadEffect(0, positions, (start, end) =>
      snesStackPointerDomainIntersects(possible, start, end),
    );
    if (effect !== "none") memory.unlocatedRead(0x2180, effect);
  }
  const after =
    plan.reason !== null || !intact
      ? clearSnesStackFacts(positioned)
      : discardSnesStackPrefix(positioned, consumed, pool, frames);
  const next =
    consumed === plan.addresses.length || after.stack_index === null
      ? undefined
      : pool[after.stack_index];
  const nextOffset = next === undefined ? null : positions(next).offset;
  if (
    intact &&
    plan.reason === null &&
    nextOffset !== null &&
    nextOffset > plan.addresses.length
  )
    setSnesStackGap(after, nextOffset - plan.addresses.length - 1);
  return {
    facts:
      intact &&
      plan.reason === null &&
      consumed !== plan.addresses.length &&
      (nextOffset === null || nextOffset <= plan.addresses.length)
        ? anchorSnesStackPosition(after, context, state, pool, frames, facts)
        : after,
    bytes,
    stack_slots,
    data_reads,
    reason: plan.reason,
  };
};

/** A complete new call derives ownership from its actual ordered physical push events.
 * Pending prefixes allocate no saved bytes; an earlier frame is never recreated from equal values.
 */
export const planSnesStagedCall = (
  state: number,
  instruction: SnesFlowInstruction,
  before: SnesFlowFacts,
  after: SnesFlowFacts,
  writes: readonly SnesRamWrite[],
  frameIndex: number,
  byteIndex: number,
): {
  facts: SnesFlowFacts;
  frame: SnesCallFrame;
  bytes: SnesStackByte[];
} | null => {
  const long = instruction.mnemonic === "JSL";
  if (
    !long &&
    (instruction.mnemonic !== "JSR" ||
      instruction.addressing_mode !== "absolute-indexed-indirect")
  )
    return null;
  const values = snesCallStackBytes(instruction, frameIndex);
  const plan = planSnesStackPush(
    before,
    instruction.context_before,
    values.length,
    true,
  );
  if (
    plan.reason !== null ||
    writes.length !== values.length ||
    writes.some(
      (write, position) =>
        write.state_index >= state ||
        (position > 0 &&
          write.state_index <= writes[position - 1]!.state_index) ||
        write.cpu_address !== plan.addresses[position] ||
        write.ram_offset !== write.cpu_address ||
        write.value !== values[position]!.value ||
        write.byte_facts !== null ||
        !write.definite ||
        write.source.kind !== "unowned-stack" ||
        write.byte_index !== position,
    )
  )
    return null;
  const bytes = values.map((value, position): SnesStackByte => ({
    ...value,
    index: byteIndex + position,
    parent_index: position === 0 ? after.stack_index : byteIndex + position - 1,
    ...(position === 0 &&
    after.stack_index !== null &&
    (before.stack_gap ?? 0) !== 0
      ? { parent_gap: before.stack_gap! }
      : {}),
    origin_state: writes[position]!.state_index,
    physical_address: plan.addresses[position]!,
  }));
  const frame: SnesCallFrame = {
    index: frameIndex,
    call_state: state,
    parent_frame: after.frame_index,
    caller_stack_index: after.stack_index,
    caller_stack_height: after.stack_height,
    sp_before: before.sp_value,
    sp_after: plan.sp,
    return_address: instruction.next_address,
    kind: long ? "rtl" : "rts",
    model: "physical-wram",
    stack_indices: bytes.map((byte) => byte.index),
  };
  const completedFacts = {
    ...after,
    frame_index: frameIndex,
    stack_index: bytes.at(-1)!.index,
    stack_height: after.stack_height + bytes.length,
  };
  setSnesStackGap(completedFacts, 0);
  return {
    bytes,
    frame,
    facts: completedFacts,
  };
};

export class SnesDiscoveryStack {
  constructor(
    readonly bytes: SnesStackByte[] = [],
    readonly frames: SnesCallFrame[] = [],
  ) {}

  push(
    state: number,
    facts: SnesFlowFacts,
    context: SnesCpuDecodeContext,
    bytes: readonly SnesStackPushByte[],
    native = false,
  ): {
    facts: SnesFlowFacts;
    caller: SnesFlowFacts;
    indices: number[];
    plan: SnesStackWritePlan;
  } {
    const plan = planSnesStackWrite(facts, context, bytes, native);
    const caller = snesStackPushCaller(
      facts,
      context,
      this.bytes,
      this.frames,
      plan,
      native,
    );
    const positioned = { ...caller };
    setSnesStackPointerPosition(
      positioned,
      plan,
      context,
      state,
      -bytes.length,
    );
    const reason = plan.reason;
    if (reason !== null)
      return {
        facts: anchorSnesStackPosition(
          positioned,
          context,
          state,
          this.bytes,
          this.frames,
          facts,
        ),
        caller,
        indices: [],
        plan,
      };
    let head = caller.stack_index;
    const indices: number[] = [];
    for (const [position, byte] of bytes.entries()) {
      const index = this.bytes.length;
      const fields = snesSavedRegisterFields(byte);
      const previous = positioned.register_continuity?.head;
      if (fields.length !== 0)
        positioned.register_continuity = pushSnesRegisterContinuity(
          positioned.register_continuity,
          index,
          fields,
          positioned.register_aliases,
        );
      this.bytes.push({
        index,
        parent_index: head,
        ...(fields.length !== 0 && previous !== undefined
          ? { register_parent_index: previous }
          : {}),
        ...(position === 0 && head !== null && (caller.stack_gap ?? 0) !== 0
          ? { parent_gap: caller.stack_gap! }
          : {}),
        origin_state: state,
        ...byte,
        ...(byte.register_source === undefined
          ? {}
          : {
              register_identity:
                positioned.register_continuity![byte.register_source]!,
            }),
        physical_address: plan.addresses[position] ?? null,
      });
      head = index;
      indices.push(index);
    }
    const after = {
      ...positioned,
      stack_index: head,
      stack_height: caller.stack_height + bytes.length,
    };
    setSnesStackGap(after, 0);
    return {
      facts: after,
      caller,
      indices,
      plan,
    };
  }

  call(
    state: number,
    instruction: SnesFlowInstruction,
    facts: SnesFlowFacts,
  ): { facts: SnesFlowFacts; frame: number | null; plan: SnesStackWritePlan } {
    const long = instruction.mnemonic === "JSL";
    const native = snesStackOperation(instruction)!.native;
    const frame = this.frames.length;
    const bytes = snesCallStackBytes(instruction, frame);
    const pushed = this.push(
      state,
      facts,
      instruction.context_after,
      bytes,
      native,
    );
    if (pushed.plan.reason !== null)
      return { facts: pushed.facts, frame: null, plan: pushed.plan };
    this.frames.push({
      index: frame,
      call_state: state,
      parent_frame: pushed.caller.frame_index,
      caller_stack_index: pushed.caller.stack_index,
      caller_stack_height: pushed.caller.stack_height,
      sp_before: facts.sp_value,
      sp_after: pushed.facts.sp_value,
      return_address: instruction.next_address,
      kind: long ? "rtl" : "rts",
      model: snesStackFrameModel(facts, instruction.context_after),
      stack_indices: pushed.indices,
    });
    return {
      facts: { ...pushed.facts, frame_index: frame },
      frame,
      plan: pushed.plan,
    };
  }

  completeStagedCall(
    state: number,
    instruction: SnesFlowInstruction,
    before: SnesFlowFacts,
    after: SnesFlowFacts,
    writes: readonly SnesRamWrite[],
  ) {
    const completed = planSnesStagedCall(
      state,
      instruction,
      before,
      after,
      writes,
      this.frames.length,
      this.bytes.length,
    );
    if (completed === null) return null;
    this.bytes.push(...completed.bytes);
    this.frames.push(completed.frame);
    return completed;
  }

  interrupt(
    state: number,
    kind: SnesInterruptKind,
    address: number,
    context: SnesCpuDecodeContext,
    facts: SnesFlowFacts,
  ): {
    facts: SnesFlowFacts;
    frame: number | null;
    indices: number[];
    plan: SnesStackWritePlan;
  } {
    const frame = this.frames.length;
    const pushed = this.push(
      state,
      facts,
      context,
      snesInterruptStackBytes(kind, address, context, facts, frame),
    );
    if (pushed.plan.reason !== null) return { ...pushed, frame: null };
    this.frames.push({
      index: frame,
      call_state: state,
      parent_frame: pushed.caller.frame_index,
      caller_stack_index: pushed.caller.stack_index,
      caller_stack_height: pushed.caller.stack_height,
      sp_before: facts.sp_value,
      sp_after: pushed.facts.sp_value,
      return_address: address,
      kind: "rti",
      model: snesStackFrameModel(facts, context),
      stack_indices: pushed.indices,
    });
    return { ...pushed, facts: { ...pushed.facts, frame_index: frame }, frame };
  }

  return(
    instruction: SnesInstruction,
    facts: SnesFlowFacts,
    memory: SnesStackAccess,
    state: number,
  ): SnesStackReturn {
    const frame =
      facts.frame_index === null ? undefined : this.frames[facts.frame_index];
    const expected =
      instruction.mnemonic === "RTS"
        ? "rts"
        : instruction.mnemonic === "RTL"
          ? "rtl"
          : instruction.mnemonic === "RTI"
            ? "rti"
            : null;
    if (expected === null)
      return {
        facts: clearSnesStackFacts(facts),
        target: null,
        frame: null,
        reads: [],
        data_reads: [],
        context: instruction.context_after,
        reason: "Only RTS, RTL and RTI select return stack bytes.",
      };
    if (expected === "rti" && instruction.context_before.e === null)
      return {
        facts,
        target: null,
        frame: null,
        reads: [],
        data_reads: [],
        context: instruction.context_before,
        reason: "RTI requires an E checkpoint before reading its frame.",
      };
    const operation = snesStackOperation(instruction);
    const count =
      expected === "rti"
        ? instruction.context_before.e
          ? 3
          : 4
        : operation!.count!;
    const pulled = pullSnesStack(
      facts,
      instruction.context_before,
      this.bytes,
      this.frames,
      memory,
      state,
      count,
      operation?.native ?? false,
    );
    const reads = pulled.stack_slots.filter(
      (index): index is number => index !== null,
    );
    const matched =
      pulled.reason === null &&
      frame?.kind === expected &&
      reads.length === frame.stack_indices.length &&
      // A matched prefix does not cover an additional unowned pull.
      pulled.bytes.length === reads.length &&
      reads.every(
        (index, position) => index === frame.stack_indices.at(-1 - position),
      );
    const rti = expected === "rti";
    const offset = rti ? 1 : 0;
    const restored = rti
      ? restoreSnesStatus(instruction.context_before, pulled.bytes[0])
      : null;
    const statusSlot = pulled.stack_slots[0];
    const statusProducer =
      !rti || statusSlot == null
        ? undefined
        : snesOwnedStatusProducer(this.bytes[statusSlot], this.frames);
    const predicates = rti
      ? restoreSnesStatusPredicates(
          statusProducer === undefined
            ? undefined
            : memory.statusSource?.(statusProducer),
          facts,
          statusSlot,
        )
      : null;
    const known =
      pulled.bytes.length === count &&
      pulled.bytes.slice(offset).every((byte) => byte.value !== null);
    const target = known
      ? ((expected === "rtl" || (rti && instruction.context_before.e === false)
          ? pulled.bytes[offset + 2]!.value!
          : instruction.address >>> 16) <<
          16) |
        ((pulled.bytes[offset]!.value! +
          pulled.bytes[offset + 1]!.value! * 256 +
          (rti ? 0 : 1)) &
          65535)
      : null;
    const returnedFacts = { ...pulled.facts };
    if (restored !== null) {
      assignSnesConditionSupport(returnedFacts, predicates?.condition_support);
      Object.assign(returnedFacts, {
        interrupt_disable: restored.interrupt_disable,
        decimal_mode: restored.decimal_mode,
        condition_flags: restored.condition_flags,
        ...predicates!,
      });
    }
    return {
      facts: returnedFacts,
      target,
      frame: matched ? frame!.index : null,
      reads,
      data_reads: pulled.data_reads,
      reason:
        target === null
          ? (pulled.reason ??
            "A return target requires every pulled PC/PBR byte to be known.")
          : null,
      context: restored?.context ?? instruction.context_after,
    };
  }
}
