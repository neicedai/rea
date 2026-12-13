import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import { resumedSnesFrames } from "./snesReturnContinuation.js";
import type { SnesCpuDecodeContext } from "./snesCpu.js";
import type { SnesFlowFacts, SnesIndirectPointer } from "./snesControlFlow.js";
import { SNES_REGISTER_BYTES } from "./snesRegisterByte.js";
import {
  snesFlowFactsKey,
  snesFlowValueProvenanceKey,
} from "./snesControlFlow.js";
import { validateSnesRam, type SnesRamProofs } from "./snesRamValidation.js";
import {
  snesBlockMoveContinuation,
  snesBlockMoveStep,
} from "./snesBlockMove.js";
import { validateSnesDmaEdges } from "./snesDmaValidation.js";
import { validateSnesHdmaFlow } from "./snesHdmaValidation.js";
import { validateSnesInterruptFlow } from "./snesInterruptValidation.js";
import {
  planSnesStackPush,
  snesStackPushCaller,
  snesStackFrameModel,
  type SnesStackPushByte,
  snesCallStackBytes,
} from "./snesDiscoveryStack.js";
import {
  snesInterruptStackBytes,
  snesInterruptIContinuation,
} from "./snesInterrupt.js";
import { isDeepStrictEqual } from "node:util";
import { snesBranchCondition } from "./snesConditionFlags.js";
import {
  normalizeSnesRegisterBits,
  snesRegisterConstraintsPossible,
  snesValueContinuation,
} from "./snesRegisterBits.js";
import { normalizeSnesStackPointer } from "./snesStackPointer.js";
import { snesStackAnchorSources } from "./snesStackPosition.js";
import { SnesWramPort } from "./snesWramPort.js";
import { snesModeContinuation } from "./snesModeCondition.js";
import { snesValuePredicateParts } from "./snesValuePredicate.js";
import { validateSnesModeConditions } from "./snesModeConditionValidation.js";
import { snesIndexValueContinuation } from "./snesIndexCondition.js";
import { validateSnesIndexConditions } from "./snesIndexConditionValidation.js";
import {
  pushSnesRegisterContinuity,
  snesSavedRegisterFields,
} from "./snesRegisterContinuity.js";

type Issue = (path: (string | number)[], message: string) => void;
type Edge = SnesCodeDiscovery["edges"][number];
type Decoded = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Frontier = SnesCodeDiscovery["frontiers"][number];
const equalFacts = (a: SnesFlowFacts, b: SnesFlowFacts): boolean =>
  snesFlowFactsKey(a) === snesFlowFactsKey(b);
const equalContext = (
  a: SnesCpuDecodeContext,
  b: SnesCpuDecodeContext,
): boolean => a.e === b.e && a.m === b.m && a.x === b.x && a.c === b.c;

/** Both semantic equality and incoming witness checks use the same qualified edge. */
const edgeContinuation = (
  state: SnesCodeDiscovery["states"][number],
  edge: Edge,
) => {
  if (state.status === "pending" || state.status === "frontier") return null;
  if (state.status === "index-value-condition")
    return snesIndexValueContinuation(
      state.facts_after,
      state.context,
      state.bit_index,
      edge.kind,
      state.index,
    );
  const baseContext =
    state.status === "decoded"
      ? state.instruction.context_after
      : state.context;
  const mode =
    state.status === "mode-condition"
      ? snesModeContinuation(
          state.facts_after,
          state.context,
          state.flag,
          edge.kind,
        )
      : null;
  const context = mode?.context ?? baseContext;
  const interrupt =
    state.status === "interrupt-entry" &&
    state.interrupt_outcome === "conditional"
      ? snesInterruptIContinuation(state.facts_after, edge.kind)
      : null;
  const branch =
    state.status === "decoded" &&
    (edge.kind === "branch-taken" || edge.kind === "branch-not-taken")
      ? snesBranchCondition(
          state.instruction,
          state.facts_after,
          edge.kind === "branch-taken",
        )
      : null;
  const block =
    state.status === "decoded"
      ? snesBlockMoveContinuation(
          state.instruction,
          state.facts,
          branch?.facts ?? state.facts_after,
          state.index,
          edge.target_address!,
          branch?.context ?? context,
        )
      : {
          possible: true,
          facts: mode?.facts ?? interrupt ?? state.facts_after,
          context,
        };
  const continued = snesValueContinuation(block.facts, block.context);
  return {
    ...continued,
    possible:
      mode?.possible !== false &&
      branch?.admitted !== false &&
      block.possible &&
      continued.possible,
  };
};

const validateFacts = (
  graph: SnesCodeDiscovery,
  facts: SnesFlowFacts,
  context: SnesCpuDecodeContext,
  depths: readonly number[],
  path: (string | number)[],
  issue: Issue,
): void => {
  for (const [index, entry] of (facts.current_value_domains ?? []).entries())
    for (const field of entry.fields)
      if (facts.register_aliases?.[field] !== undefined)
        issue(
          [...path, "current_value_domains", index, "fields"],
          "Current value factors must name the earliest actual register-byte class members.",
        );
  for (const field of SNES_REGISTER_BYTES)
    if (
      facts.register_ram_aliases?.[field] !== undefined &&
      facts.register_aliases?.[field] !== undefined
    )
      issue(
        [...path, "register_ram_aliases", field],
        "A current register/RAM class must retain one bridge on its earliest register byte; ordered memory replay proves its current physical RAM member.",
      );
  const cursor =
    facts.stack_bus_cursor === null
      ? undefined
      : graph.stack_bus_cursors[facts.stack_bus_cursor];
  const nativeCall =
    cursor?.source_bytes[0]?.value === 0x22 ||
    cursor?.source_bytes[0]?.value === 0xfc;
  const pointerContext = nativeCall ? { ...context, e: false } : context;
  const depth = facts.stack_index === null ? 0 : depths[facts.stack_index];
  if (
    (facts.stack_index === null) !== (facts.stack_height === 0) ||
    depth === undefined ||
    facts.stack_height > depth ||
    (facts.stack_height === 0 && facts.stack_gap !== undefined) ||
    (facts.frame_index !== null &&
      graph.call_frames[facts.frame_index] === undefined)
  )
    issue(
      path,
      "Stack facts must identify a nonempty bounded top segment and existing call frames.",
    );
  const frame =
    facts.frame_index === null
      ? undefined
      : graph.call_frames[facts.frame_index];
  const continuity = facts.register_continuity;
  if (
    continuity !== undefined &&
    (facts.stack_index === null ||
      continuity.head > facts.stack_index ||
      [continuity.head, continuity.floor].some((index) => {
        const byte = graph.stack_bytes[index];
        const statusDepth = depths[index];
        return (
          byte === undefined ||
          snesSavedRegisterFields(byte).length === 0 ||
          statusDepth === undefined ||
          depth === undefined ||
          statusDepth > depth ||
          depth - statusDepth >= facts.stack_height
        );
      }))
  )
    issue(
      [...path, "register_continuity"],
      "Register continuity requires original register/P saves within the current bounded stack segment.",
    );
  if (continuity !== undefined)
    for (const value of Object.values(continuity)) {
      if (typeof value !== "object") continue;
      const byte = graph.stack_bytes[value.save_index];
      if (
        byte === undefined ||
        (byte.status_context === null &&
          (byte.register_source !== value.register_byte ||
            byte.register_identity?.save_index !== value.save_index ||
            byte.register_identity.register_byte !== value.register_byte))
      )
        issue(
          [...path, "register_continuity"],
          "Register value identities require an original P snapshot or that exact original saved register byte; historical value proof grants no stack ownership.",
        );
    }
  const anchor = facts.stack_anchor;
  for (const position of snesStackAnchorSources(anchor)) {
    const source = graph.states[position.origin_state];
    const creation = position.created_state ?? position.origin_state;
    const birth = graph.states[creation];
    const born =
      birth !== undefined && "facts_after" in birth
        ? birth.facts_after.stack_anchor
        : null;
    const declared = born === null ? null : { ...born };
    if (declared !== null) delete declared.older_positions;
    const current = path[1];
    if (
      facts.stack_height === 0 ||
      typeof current !== "number" ||
      position.origin_state > creation ||
      creation > current ||
      (creation === current && path[2] !== "facts_after") ||
      source === undefined ||
      birth === undefined ||
      !["decoded", "interrupt-entry", "stack-step"].includes(source.status) ||
      (position.created_state !== undefined &&
        (creation === position.origin_state ||
          source.status !== "stack-step" ||
          !source.stack_action.startsWith("start-") ||
          birth.status !== "stack-step" ||
          birth.stack_action !== "push" ||
          birth.facts.stack_bus_cursor === null ||
          graph.stack_bus_cursors[birth.facts.stack_bus_cursor]
            ?.operation_state !== position.origin_state)) ||
      source.facts.sp_value !== position.sp_value ||
      source.context.e !== position.e ||
      source.facts.stack_index !== position.stack_index ||
      source.facts.stack_height < position.stack_height ||
      (source.facts.stack_gap ?? 0) !== (position.head_gap ?? 0) ||
      !isDeepStrictEqual(declared, position)
    )
      issue(
        [...path, "stack_anchor"],
        "Each source span must retain its examined origin's concrete SP, mode and bounded prefix, with its actual ordinary or staged birth and opaque tail.",
      );
  }
  if (frame !== undefined) {
    // Producer replay owns membership; depth bounds avoid traversing the history at every state.
    const bottom = depths[frame.stack_indices[0]!],
      top = depths[frame.stack_indices.at(-1)!];
    if (
      depth === undefined ||
      bottom === undefined ||
      top === undefined ||
      top > depth ||
      depth - bottom >= facts.stack_height
    )
      issue(
        path,
        "A current frame must be complete within the owned top stack segment.",
      );
  }
  if (
    pointerContext.e === true &&
    facts.sp_value !== null &&
    (facts.sp_value < 256 || facts.sp_value > 511)
  )
    issue(
      path,
      "Emulation SP must remain in page 01; retained physical bytes follow their actual saved positions and overwrite history.",
    );
  if (context.x === true && facts.x_value !== null && facts.x_value > 255)
    issue(path, "An eight-bit X register cannot retain a high byte.");
  if (context.x === true && facts.y_value !== null && facts.y_value > 255)
    issue(path, "An eight-bit Y register cannot retain a high byte.");
  if (
    context.x === null &&
    ((facts.x_value !== null && facts.x_value > 255) ||
      (facts.y_value !== null && facts.y_value > 255) ||
      (facts.register_byte_facts?.x_high?.value ?? 0) !== 0 ||
      (facts.register_byte_facts?.y_high?.value ?? 0) !== 0)
  )
    issue(
      path,
      "An unknown X width can retain only index high bits common to a cleared high byte.",
    );
  const normalized = { ...facts };
  const portFacts = new SnesWramPort(facts).facts;
  for (const field of [
    "wram_address_low",
    "wram_address_mid",
    "wram_address_high",
    "wram_address_domain",
  ] as const)
    if (!isDeepStrictEqual(facts[field], portFacts[field]))
      issue(
        [...path, field],
        "WRAM port facts must retain the canonical cursor domain and its common whole-byte projection.",
      );
  if (
    pointerContext.e !== false &&
    ((facts.sp_value !== null &&
      (facts.sp_value < 256 || facts.sp_value > 511)) ||
      (facts.sp_bits !== null &&
        ((facts.sp_bits.value ^ 256) & facts.sp_bits.known_mask & 65280) !== 0))
  )
    issue(path, "Known SP bits outside page 01 must establish native E mode.");
  normalizeSnesStackPointer(normalized, pointerContext);
  if (
    normalized.sp_value !== facts.sp_value ||
    !isDeepStrictEqual(normalized.sp_bits, facts.sp_bits) ||
    !isDeepStrictEqual(normalized.sp_domain, facts.sp_domain)
  )
    issue(
      path,
      "Partial SP facts cannot duplicate a full pointer or implicit emulation high bits.",
    );
  if (!snesRegisterConstraintsPossible(facts, context))
    issue(path, "Register values must satisfy their retained N/Z predicates.");
  const normalizedCarry = normalizeSnesRegisterBits(normalized, context);
  if (
    !isDeepStrictEqual(
      normalized.register_byte_facts,
      facts.register_byte_facts,
    ) ||
    normalized.a_low !== facts.a_low ||
    normalized.a_high !== facts.a_high ||
    normalized.x_value !== facts.x_value ||
    normalized.y_value !== facts.y_value ||
    normalized.d_value !== facts.d_value ||
    normalized.dbr_value !== facts.dbr_value ||
    !isDeepStrictEqual(normalized.condition_value, facts.condition_value) ||
    !isDeepStrictEqual(normalized.condition_compare, facts.condition_compare) ||
    !isDeepStrictEqual(normalized.condition_support, facts.condition_support) ||
    !isDeepStrictEqual(normalized.condition_flags, facts.condition_flags) ||
    normalizedCarry !== context.c
  )
    issue(
      path,
      "Register byte facts cannot duplicate concrete values or retain discarded high bytes.",
    );
  for (const byte of [
    ...Object.values(facts.register_byte_facts ?? {}),
    facts.sp_bits,
    facts.sp_domain,
  ]) {
    if (byte === null) continue;
    const producer = graph.states[byte.origin_state];
    if (
      producer === undefined ||
      (!["decoded", "interrupt-entry", "index-value-condition"].includes(
        producer.status,
      ) &&
        !(
          (byte === facts.sp_bits || byte === facts.sp_domain) &&
          producer.status === "stack-step"
        )) ||
      (typeof path[1] === "number" &&
        (byte.origin_state > path[1] ||
          (byte.origin_state === path[1] && path.at(-1) !== "facts_after")))
    )
      issue(
        path,
        "Known register and SP bits must identify their examined producing instruction, interrupt entry or admitted numeric index qualification.",
      );
  }
  if (facts.condition_value !== null) {
    const predicate = facts.condition_value;
    if (!predicate.negative && predicate.zero === null)
      issue(path, "Empty value predicates must use null.");
    for (const { relation } of snesValuePredicateParts(predicate)) {
      const source = graph.states[relation.origin_state];
      if (
        source?.status !== "decoded" ||
        (typeof path[1] === "number" &&
          (relation.origin_state > path[1] ||
            (relation.origin_state === path[1] &&
              path.at(-1) !== "facts_after")))
      )
        issue(
          path,
          "Value predicates must retain an examined instruction's relation witness.",
        );
    }
  }
  if (facts.condition_support !== undefined) {
    const producer = graph.states[facts.condition_support.origin_state];
    if (
      producer?.status !== "decoded" ||
      (typeof path[1] === "number" &&
        (facts.condition_support.origin_state > path[1] ||
          (facts.condition_support.origin_state === path[1] &&
            path.at(-1) !== "facts_after")))
    )
      issue(
        path,
        "Current-P C/Z/N/V support requires an examined result producer or actual status-support transformation; its origin grants no value or frame identity.",
      );
  }
  if (facts.condition_compare !== null) {
    const comparison = facts.condition_compare,
      producer = graph.states[comparison.origin_state];
    if (
      producer?.status !== "decoded" ||
      (typeof path[1] === "number" &&
        (comparison.origin_state > path[1] ||
          (comparison.origin_state === path[1] &&
            path.at(-1) !== "facts_after")))
    )
      issue(
        path,
        "Comparison predicates require an examined instruction's relation witness.",
      );
    if (
      snesValuePredicateParts(facts.condition_value).some(
        ({ relation }) =>
          (relation.negative && comparison.active_flags.negative) ||
          (relation.zero !== null && comparison.active_flags.zero),
      )
    )
      issue(
        path,
        "Each current condition flag must have one value/comparison owner.",
      );
  }
  if (facts.stack_pointer_copies !== null) {
    const copies = Object.values(facts.stack_pointer_copies);
    if (copies.every((copy) => copy == null))
      issue(path, "Empty dynamic SP copies must use null.");
    for (const copy of copies) {
      if (copy == null) continue;
      const producer = graph.states[copy.origin_state];
      if (
        producer?.status !== "decoded" ||
        (typeof path[1] === "number" &&
          (copy.origin_state > path[1] ||
            (copy.origin_state === path[1] && path.at(-1) !== "facts_after")))
      )
        issue(
          path,
          "Dynamic SP copies require an examined instruction's copy witness.",
        );
    }
  }
};

const validateFrames = (graph: SnesCodeDiscovery, issue: Issue): void => {
  for (const [position, frame] of graph.call_frames.entries()) {
    const path = ["call_frames", position];
    const state = graph.states[frame.call_state];
    const interrupt = frame.kind === "rti";
    if (
      !interrupt &&
      state?.status === "stack-step" &&
      state.stack_result?.kind === "call"
    )
      continue;
    if (
      frame.index !== position ||
      (interrupt
        ? state?.status !== "interrupt-entry" &&
          (state?.status !== "decoded" ||
            state.instruction.flow.kind !== "interrupt")
        : state?.status !== "decoded" ||
          state.instruction.flow.kind !== "call") ||
      (frame.parent_frame !== null &&
        (frame.parent_frame >= position ||
          graph.call_frames[frame.parent_frame] === undefined))
    ) {
      issue(
        path,
        "Frames must identify their call or interrupt entry and an earlier parent frame.",
      );
      continue;
    }
    if (state?.status !== "decoded" && state?.status !== "interrupt-entry")
      continue;
    const facts = state.facts;
    const long =
      state.status === "decoded" && state.instruction.mnemonic === "JSL";
    const native =
      !interrupt &&
      (long ||
        (state.status === "decoded" &&
          state.instruction.addressing_mode === "absolute-indexed-indirect"));
    const specifications: SnesStackPushByte[] = interrupt
      ? snesInterruptStackBytes(
          state.status === "interrupt-entry"
            ? state.interrupt_kind
            : state.instruction.mnemonic === "BRK"
              ? "brk"
              : "cop",
          state.status === "decoded"
            ? state.instruction.next_address
            : state.address,
          state.context,
          facts,
          position,
        )
      : state.status === "decoded"
        ? snesCallStackBytes(state.instruction, position)
        : [];
    const plan = planSnesStackPush(
      facts,
      state.context,
      specifications.length,
      native,
    );
    const caller = snesStackPushCaller(
      facts,
      state.context,
      graph.stack_bytes,
      graph.call_frames,
      plan,
      native,
    );
    if (
      plan.reason !== null ||
      frame.kind !== (interrupt ? "rti" : long ? "rtl" : "rts") ||
      frame.return_address !==
        (state.status === "decoded"
          ? state.instruction.next_address
          : state.address) ||
      frame.stack_indices.length !== specifications.length ||
      frame.parent_frame !== caller.frame_index ||
      frame.caller_stack_index !== caller.stack_index ||
      frame.caller_stack_height !== caller.stack_height ||
      frame.sp_before !== facts.sp_value ||
      frame.sp_after !== plan.sp ||
      state.facts_after.frame_index !== position ||
      frame.model !== snesStackFrameModel(facts, state.context) ||
      (state.status === "interrupt-entry" &&
        (state.interrupt_frame !== position ||
          state.vector_address === null)) ||
      (state.status === "decoded" &&
        interrupt &&
        (state.software_interrupt?.interrupt_frame !== position ||
          state.software_interrupt.vector_address === null))
    )
      issue(
        path,
        "Frames must preserve exact entry mode, caller stack, saved continuation and stack movement.",
      );
    let parent = caller.stack_index;
    let continuity = caller.register_continuity;
    for (const [offset, specification] of specifications.entries()) {
      const byte = graph.stack_bytes[frame.stack_indices[offset]!];
      const fields = snesSavedRegisterFields(specification);
      const captured =
        byte === undefined || fields.length === 0
          ? continuity
          : pushSnesRegisterContinuity(
              continuity,
              byte.index,
              fields,
              caller.register_aliases,
            );
      if (
        byte === undefined ||
        byte.origin_state !== state.index ||
        byte.parent_index !== parent ||
        byte.register_parent_index !==
          (fields.length === 0 ? undefined : continuity?.head) ||
        byte.register_source !== specification.register_source ||
        !isDeepStrictEqual(
          byte.register_identity,
          specification.register_source === undefined
            ? undefined
            : captured?.[specification.register_source],
        ) ||
        (byte.parent_gap ?? 0) !==
          (offset === 0 && parent !== null ? (caller.stack_gap ?? 0) : 0) ||
        byte.physical_address !== plan.addresses[offset] ||
        !isDeepStrictEqual(
          {
            value: byte.value,
            byte_facts: byte.byte_facts,
            role: byte.role,
            frame_index: byte.frame_index,
            status_context: byte.status_context,
            status_interrupt_disable: byte.status_interrupt_disable,
            status_decimal_mode: byte.status_decimal_mode,
            status_emulation_break: byte.status_emulation_break,
            status_condition_flags: byte.status_condition_flags,
          },
          specification,
        )
      )
        issue(
          [...path, "stack_indices", offset],
          "Saved bytes require exact entry, value/status, position and chain provenance.",
        );
      parent = frame.stack_indices[offset] ?? null;
      continuity = captured;
    }
    if (
      state.facts_after.stack_index !== parent ||
      state.facts_after.stack_gap !== undefined ||
      state.facts_after.stack_height !==
        caller.stack_height + specifications.length ||
      !isDeepStrictEqual(state.facts_after.stack_anchor, caller.stack_anchor) ||
      !isDeepStrictEqual(state.facts_after.register_continuity, continuity) ||
      state.facts_after.sp_value !== plan.sp
    )
      issue(
        path,
        "Frame entry must retain its complete resulting byte chain and stack position.",
      );
  }
};

const validatePointers = (
  graph: SnesCodeDiscovery,
  issue: Issue,
  ram: SnesRamProofs,
): ReadonlyMap<number, SnesIndirectPointer> => {
  const owners = new Map<number, SnesIndirectPointer>();
  for (const [position, pointer] of graph.indirect_pointers.entries()) {
    const path = ["indirect_pointers", position],
      state = graph.states[pointer.state_index];
    const instruction =
      state?.status === "decoded"
        ? state.instruction
        : state?.status === "stack-step" && state.stack_result?.kind === "call"
          ? state.stack_instruction
          : null;
    if (
      pointer.index !== position ||
      state === undefined ||
      instruction === null ||
      !instruction.flow.indirect ||
      pointer.mode !== instruction.addressing_mode ||
      !("facts_after" in state)
    ) {
      issue(path, "Pointers must identify their indirect control instruction.");
      continue;
    }
    if (owners.has(state.index))
      issue(
        path,
        "Each decoded indirect transfer owns exactly one pointer record.",
      );
    owners.set(state.index, pointer);
    const indexed = pointer.mode === "absolute-indexed-indirect";
    if (pointer.ram_version !== state.facts_after.ram_version)
      issue(
        path,
        "Pointer reads must use the post-push RAM version of their control instruction.",
      );
    if (pointer.x_value !== (indexed ? state.facts.x_value : null))
      issue(
        path,
        "Indexed pointer resolution must use the state's proven X value.",
      );
    // The resolver replay owns addresses, read completeness, port effects and failure reasons.
    for (const [offset, byte] of pointer.source_bytes.entries())
      ram.validateByte(byte, pointer.ram_version, [
        ...path,
        "source_bytes",
        offset,
      ]);
  }
  for (const state of graph.states)
    if (
      ((state.status === "decoded" &&
        state.instruction.flow.indirect &&
        ["call", "jump"].includes(state.instruction.flow.kind)) ||
        (state.status === "stack-step" &&
          state.stack_result?.kind === "call" &&
          state.stack_instruction?.flow.indirect)) &&
      !owners.has(state.index)
    )
      issue(
        ["states", state.index],
        "An examined indirect transfer must retain its pointer record.",
      );
  return owners;
};

const validateReturn = (
  frontiers: readonly Frontier[],
  state: Extract<SnesCodeDiscovery["states"][number], { status: "decoded" }>,
  edges: readonly Edge[],
  issue: Issue,
  ram: SnesRamProofs,
): void => {
  const edge = edges[0];
  if (edges.length !== 1 || edge?.kind !== "return") {
    issue(
      ["states", state.index],
      "Each return instruction must retain exactly one stack-qualified return edge.",
    );
    return;
  }
  const path = ["edges", edge.index];
  const expected = ram.returns.get(state.index);
  if (expected === undefined) {
    issue(path, "A return requires its replayed stack/RAM access proof.");
    return;
  }
  const frontier = frontiers[0];
  if (
    frontiers.length !== (expected.target === null ? 1 : 0) ||
    (expected.target === null &&
      (frontier === undefined ||
        frontier.address !== state.address ||
        frontier.message !== expected.reason ||
        !isDeepStrictEqual(
          frontier.source_bytes,
          state.instruction.source_bytes,
        )))
  )
    issue(
      ["states", state.index],
      "An unresolved return requires exactly its own pulled-byte failure boundary and instruction bytes; a known return target retains none.",
    );
  // Instruction replay owns final width and flag-support closure. This proof
  // retains its qualified final context, actual pull and protected stack identity.
  if (
    edge.admission !== (expected.target === null ? "unresolved" : "followed") ||
    edge.frame_index !== expected.frame ||
    edge.reason !== expected.reason ||
    edge.target_address !== expected.target ||
    !isDeepStrictEqual(edge.stack_reads, expected.reads) ||
    !equalContext(state.instruction.context_after, expected.context) ||
    !isDeepStrictEqual(state.facts_after.sp_bits, expected.facts.sp_bits) ||
    !isDeepStrictEqual(state.facts_after.sp_domain, expected.facts.sp_domain) ||
    !isDeepStrictEqual(
      state.facts_after.stack_anchor,
      expected.facts.stack_anchor,
    ) ||
    (
      [
        "stack_index",
        "stack_height",
        "stack_gap",
        "frame_index",
        "sp_value",
        "interrupt_disable",
        "decimal_mode",
      ] as const
    ).some((field) => state.facts_after[field] !== expected.facts[field])
  )
    issue(
      path,
      "Return must retain exact pulled bytes, target admission, RTS/RTL/RTI bank/PC/status rules and only a fully matched frame.",
    );
};

/** Decode owns ordinary outcomes even when another root independently reaches the same code. */
const validateOrdinaryControl = (
  state: Decoded,
  evidence: {
    edges: readonly Edge[];
    pointer: SnesIndirectPointer | undefined;
    frontiers: readonly Frontier[];
    transfer: boolean;
  },
  issue: Issue,
): void => {
  const { edges, pointer, frontiers } = evidence;
  const { flow } = state.instruction;
  const unresolved =
    flow.indirect &&
    (flow.kind === "jump" || flow.kind === "call") &&
    pointer?.target_address === null;
  const frontier = frontiers[0];
  if (
    frontiers.length !== (unresolved ? 1 : 0) ||
    (unresolved &&
      (frontier === undefined ||
        frontier.address !== state.address ||
        frontier.message !== pointer?.reason ||
        !isDeepStrictEqual(
          frontier.source_bytes,
          state.instruction.source_bytes,
        )))
  )
    issue(
      ["states", state.index],
      "An unresolved control pointer must retain exactly its own source boundary, reason and instruction bytes.",
    );
  if (flow.kind === "stop") {
    if (edges.length !== 0)
      issue(
        ["states", state.index],
        "A stopped CPU instruction cannot produce a successor or wake edge.",
      );
    return;
  }
  if (flow.kind !== "fallthrough" && flow.kind !== "jump") return;
  // Transfer and block-move owners validate their phased CPU continuations.
  if (flow.kind === "fallthrough" && evidence.transfer) return;
  const target =
    flow.kind === "fallthrough"
      ? state.instruction.next_address
      : flow.indirect
        ? (pointer?.target_address ?? null)
        : (flow.targets[0] ?? null);
  const edge = edges[0];
  if (
    edges.length !== 1 ||
    edge === undefined ||
    edge.kind !== flow.kind ||
    edge.admission !== (target === null ? "unresolved" : "followed") ||
    edge.target_address !== target ||
    edge.reason !== (target === null ? (pointer?.reason ?? null) : null) ||
    edge.frame_index !== null ||
    edge.pointer_index !== (flow.indirect ? (pointer?.index ?? null) : null) ||
    edge.stack_reads.length !== 0
  )
    issue(
      ["states", state.index],
      "Every ordinary continuation must retain exactly its opcode-owned outcome, target and pointer witness without an unrelated frame.",
    );
};

/** Every decoded call owns a stack admission, a callee outcome and its nominal return uncertainty. */
const validateCallEvidence = (
  graph: SnesCodeDiscovery,
  byState: ReadonlyMap<number, readonly Edge[]>,
  pointers: ReadonlyMap<number, SnesIndirectPointer>,
  issue: Issue,
): void => {
  const resumed = resumedSnesFrames(graph.call_frames, graph.edges);
  const frames = new Map<number, number[]>();
  for (const [index, frame] of graph.call_frames.entries()) {
    if (frame.kind === "rti") continue;
    const owned = frames.get(frame.call_state) ?? [];
    owned.push(index);
    frames.set(frame.call_state, owned);
  }
  const frontiers = new Map<number, SnesCodeDiscovery["frontiers"]>();
  for (const [index, frontier] of graph.frontiers.entries()) {
    if (frontier.reason !== "call-return-context") continue;
    const source = graph.states[frontier.state_index];
    if (
      !(
        source?.status === "decoded" && source.instruction.flow.kind === "call"
      ) &&
      !(source?.status === "stack-step" && source.stack_result?.kind === "call")
    )
      issue(
        ["frontiers", index],
        "Only an examined call instruction can own call-return uncertainty.",
      );
    const retained = frontiers.get(frontier.state_index) ?? [];
    retained.push(frontier);
    frontiers.set(frontier.state_index, retained);
  }
  for (const edge of graph.edges) {
    if (edge.kind !== "call" && edge.kind !== "call-continuation") continue;
    const source = graph.states[edge.from_state];
    if (
      !(
        source?.status === "decoded" && source.instruction.flow.kind === "call"
      ) &&
      !(source?.status === "stack-step" && source.stack_result?.kind === "call")
    )
      issue(
        ["edges", edge.index],
        "Callee and call-continuation edges must belong to an examined call instruction.",
      );
    const frame =
      edge.frame_index === null
        ? undefined
        : graph.call_frames[edge.frame_index];
    if (
      edge.frame_index !== null &&
      (frame === undefined ||
        frame.kind === "rti" ||
        frame.call_state !== edge.from_state)
    )
      issue(
        ["edges", edge.index],
        "Call evidence must retain its original saved call frame and producing instruction.",
      );
  }
  for (const source of graph.states) {
    if (source.status !== "decoded" || source.instruction.flow.kind !== "call")
      continue;
    const instruction = source.instruction;
    const long = instruction.mnemonic === "JSL";
    const plan = planSnesStackPush(
      source.facts,
      source.context,
      long ? 3 : 2,
      long || instruction.addressing_mode === "absolute-indexed-indirect",
    );
    const owned = frames.get(source.index) ?? [];
    if (owned.length !== (plan.reason === null ? 1 : 0)) {
      issue(
        ["states", source.index],
        "A call must retain exactly the saved frame admitted by its actual stack movement; missing or unqualified frames cannot be inferred from the report's records.",
      );
      continue;
    }
    const frame = plan.reason === null ? owned[0]! : null;
    if (frame !== null && source.facts_after.frame_index !== frame)
      issue(
        ["states", source.index, "facts_after", "frame_index"],
        "Qualified call stack admission must retain its own new frame.",
      );
    const pointer = instruction.flow.indirect
      ? pointers.get(source.index)
      : undefined;
    if (instruction.flow.indirect && pointer === undefined)
      issue(
        ["states", source.index],
        "An indirect call must retain its own pointer interpretation even when its target is unknown.",
      );
    const pointerIndex = pointer?.index ?? null;
    const target = instruction.flow.indirect
      ? (pointer?.target_address ?? null)
      : (instruction.flow.targets[0] ?? null);
    const outgoing = byState.get(source.index) ?? [];
    const outcomes = outgoing.filter((edge) => edge.kind === "call");
    const outcome = outcomes[0];
    if (
      outcomes.length !== 1 ||
      outcome === undefined ||
      outcome.admission !== (target === null ? "unresolved" : "followed") ||
      outcome.target_address !== target ||
      outcome.frame_index !== frame ||
      outcome.pointer_index !== pointerIndex ||
      outcome.stack_reads.length !== 0 ||
      outcome.reason !== (target === null ? (pointer?.reason ?? null) : null)
    )
      issue(
        ["states", source.index],
        "A call must retain one callee outcome with its exact known target or unresolved pointer reason and its original frame/pointer witnesses.",
      );
    const edges = outgoing.filter((edge) => edge.kind === "call-continuation");
    const pending = frontiers.get(source.index) ?? [];
    if (frame !== null && resumed.has(frame)) {
      if (edges.length !== 0 || pending.length !== 0)
        issue(
          ["states", source.index],
          "A proven return to the original CPU address cannot retain an unresolved nominal call continuation.",
        );
      continue;
    }
    const edge = edges[0],
      frontier = pending[0];
    if (
      edges.length !== 1 ||
      pending.length !== 1 ||
      edge === undefined ||
      frontier === undefined ||
      edge.admission !== "unresolved" ||
      edge.to_state !== null ||
      edge.frame_index !== frame ||
      edge.target_address !== instruction.next_address ||
      edge.pointer_index !== pointerIndex ||
      edge.stack_reads.length !== 0 ||
      frontier.address !== instruction.next_address ||
      frontier.message !== edge.reason
    )
      issue(
        ["states", source.index],
        "Without an intact frame returning to its exact original CPU address, the call must retain one nominal continuation and matching frontier with their original pointer/frame witnesses.",
      );
  }
};

/** Validate compact references in linear time; no recursive expansion of retained call chains. */
export const validateSnesDiscoveryFlow = (
  graph: SnesCodeDiscovery,
  issue: Issue,
): void => {
  const ram = validateSnesRam(graph, issue);
  const depths: number[] = [];
  for (const [position, byte] of graph.stack_bytes.entries()) {
    if (
      byte.index !== position ||
      !["decoded", "interrupt-entry", "stack-step"].includes(
        graph.states[byte.origin_state]?.status ?? "",
      ) ||
      (byte.parent_index !== null &&
        (byte.parent_index >= position ||
          depths[byte.parent_index] === undefined))
    )
      issue(
        ["stack_bytes", position],
        "Stack byte must identify its producing instruction and an earlier parent byte.",
      );
    depths.push(
      1 + (byte.parent_index === null ? 0 : (depths[byte.parent_index] ?? 0)),
    );
    if (
      byte.frame_index !== null &&
      graph.call_frames[byte.frame_index] === undefined
    )
      issue(
        ["stack_bytes", position, "frame_index"],
        "Saved return byte must identify its retained call frame.",
      );
    const status = byte.status_context !== null;
    if (
      ["status", "interrupt-status"].includes(byte.role) !== status ||
      status !== (byte.status_condition_flags !== null) ||
      (byte.role.startsWith("return-") || byte.role === "interrupt-status") !==
        (byte.frame_index !== null) ||
      (!status &&
        (byte.status_interrupt_disable !== null ||
          byte.status_decimal_mode !== null ||
          byte.status_emulation_break !== null)) ||
      (byte.register_source !== undefined && byte.role !== "data") ||
      (byte.register_source !== undefined) !==
        (byte.register_identity !== undefined) ||
      (snesSavedRegisterFields(byte).length === 0 &&
        byte.register_parent_index !== undefined) ||
      (byte.register_parent_index !== undefined &&
        (byte.register_parent_index >= byte.index ||
          graph.stack_bytes[byte.register_parent_index] === undefined ||
          snesSavedRegisterFields(
            graph.stack_bytes[byte.register_parent_index]!,
          ).length === 0))
    )
      issue(
        ["stack_bytes", position],
        "Status and return-byte roles require matching provenance.",
      );
    if (
      byte.byte_facts !== null &&
      (byte.value !== null ||
        byte.role !== "data" ||
        byte.byte_facts.known_mask === 255 ||
        byte.byte_facts.origin_state > byte.origin_state)
    )
      issue(
        ["stack_bytes", position, "byte_facts"],
        "Raw partial stack data must retain its source or current push's derived known bits without duplicating a concrete or saved-status byte.",
      );
    if (byte.physical_address !== null && byte.physical_address >= 0x2000)
      issue(
        ["stack_bytes", position],
        "Physical stack bytes require bank-zero WRAM storage.",
      );
  }
  for (const state of graph.states) {
    if (
      [
        "dma-transfer",
        "dma-unresolved",
        "hdma-step",
        "dma-prefetch",
        "mode-condition",
        "index-value-condition",
      ].includes(state.status) &&
      "facts_after" in state &&
      (!isDeepStrictEqual(state.facts.sp_bits, state.facts_after.sp_bits) ||
        !isDeepStrictEqual(
          state.facts.sp_domain,
          state.facts_after.sp_domain,
        ) ||
        !isDeepStrictEqual(
          state.facts.stack_pointer_copies,
          state.facts_after.stack_pointer_copies,
        ))
    )
      issue(
        ["states", state.index, "facts_after", "sp_bits"],
        "Memory transfers preserve exact CPU stack-pointer witnesses.",
      );
    if (
      state.status !== "decoded" &&
      "facts_after" in state &&
      !isDeepStrictEqual(
        state.facts.condition_value,
        state.facts_after.condition_value,
      )
    )
      issue(
        ["states", state.index, "facts_after", "condition_value"],
        "Transfer and interrupt-entry states preserve current CPU N/Z value relations.",
      );
    if (
      state.status !== "decoded" &&
      "facts_after" in state &&
      !isDeepStrictEqual(
        state.facts.condition_compare,
        state.facts_after.condition_compare,
      )
    )
      issue(
        ["states", state.index, "facts_after", "condition_compare"],
        "Transfer and interrupt-entry states preserve current comparison witnesses.",
      );
    if (
      state.status !== "decoded" &&
      "facts_after" in state &&
      !isDeepStrictEqual(
        state.facts.condition_support,
        state.facts_after.condition_support,
      )
    )
      issue(
        ["states", state.index, "facts_after", "condition_support"],
        "Transfer and interrupt-entry states preserve current Current-P C/Z/N/V support.",
      );
    validateFacts(
      graph,
      state.facts,
      state.context,
      depths,
      ["states", state.index, "facts"],
      issue,
    );
    if (
      state.status === "decoded" ||
      state.status === "dma-transfer" ||
      state.status === "dma-unresolved" ||
      state.status === "hdma-step" ||
      state.status === "interrupt-entry" ||
      state.status === "dma-prefetch" ||
      state.status === "stack-step"
    ) {
      validateFacts(
        graph,
        state.facts_after,
        state.status === "decoded"
          ? state.instruction.context_after
          : state.context,
        depths,
        ["states", state.index, "facts_after"],
        issue,
      );
    }
  }
  validateFrames(graph, issue);
  validateSnesDmaEdges(graph, issue);
  validateSnesHdmaFlow(graph, issue);
  validateSnesInterruptFlow(graph, issue);
  validateSnesModeConditions(graph, issue);
  validateSnesIndexConditions(graph, issue);
  const pointers = validatePointers(graph, issue, ram);
  const sourceEdges = new Map<number, Edge[]>();
  const controlFrontiers = new Map<number, Frontier[]>();
  const returnFrontiers = new Map<number, Frontier[]>();
  for (const [index, frontier] of graph.frontiers.entries()) {
    const source = graph.states[frontier.state_index];
    if (
      frontier.reason === "return-target" &&
      source?.status === "decoded" &&
      source.instruction.flow.kind === "return"
    ) {
      const owned = returnFrontiers.get(source.index) ?? [];
      owned.push(frontier);
      returnFrontiers.set(source.index, owned);
      continue;
    }
    if (frontier.reason !== "indirect-target") continue;
    if (
      !(
        source?.status === "decoded" &&
        source.instruction.flow.indirect &&
        ["jump", "call"].includes(source.instruction.flow.kind)
      ) &&
      !(
        source?.status === "stack-step" &&
        source.stack_result?.kind === "call" &&
        source.stack_instruction?.flow.indirect
      )
    )
      issue(
        ["frontiers", index],
        "An indirect-target boundary must belong to an examined indirect jump or call.",
      );
    const owned = controlFrontiers.get(frontier.state_index) ?? [];
    owned.push(frontier);
    controlFrontiers.set(frontier.state_index, owned);
  }
  const incomingValueProofs = new Map<number, Set<string>>();
  for (const edge of graph.edges) {
    const edges = sourceEdges.get(edge.from_state) ?? [];
    edges.push(edge);
    sourceEdges.set(edge.from_state, edges);
    const source = graph.states[edge.from_state];
    if (
      edge.admission === "followed" &&
      edge.to_state !== null &&
      source !== undefined
    ) {
      const proofs =
        incomingValueProofs.get(edge.to_state) ?? new Set<string>();
      const continued = edgeContinuation(source, edge);
      if (continued?.possible)
        proofs.add(snesFlowValueProvenanceKey(continued.facts));
      incomingValueProofs.set(edge.to_state, proofs);
    }
  }
  const rootStates = new Set(graph.roots.map((root) => root.state_index));
  validateCallEvidence(graph, sourceEdges, pointers, issue);
  for (const state of graph.states) {
    if (
      rootStates.has(state.index) &&
      state.facts.current_value_domains !== undefined
    )
      issue(
        ["states", state.index, "facts", "current_value_domains"],
        "Caller roots cannot assume instruction-derived nonproduct value domains.",
      );
    if (
      rootStates.has(state.index) &&
      state.facts.register_aliases !== undefined
    )
      issue(
        ["states", state.index, "facts", "register_aliases"],
        "Caller roots cannot assume instruction-derived equality between current register bytes.",
      );
    if (
      rootStates.has(state.index) &&
      state.facts.register_ram_aliases !== undefined
    )
      issue(
        ["states", state.index, "facts", "register_ram_aliases"],
        "Caller roots cannot assume an instruction-derived register/RAM value equality.",
      );
    if (
      rootStates.has(state.index) &&
      (state.facts.sp_bits !== null || state.facts.sp_domain !== null)
    )
      issue(
        ["states", state.index, "facts", "sp_bits"],
        "Caller roots cannot claim instruction-derived partial SP witnesses.",
      );
    if (
      !rootStates.has(state.index) &&
      !incomingValueProofs
        .get(state.index)
        ?.has(snesFlowValueProvenanceKey(state.facts))
    )
      issue(
        ["states", state.index, "facts"],
        "A shared value context must retain the exact register, SP and predicate witnesses of an admitted incoming path.",
      );
    if (state.status !== "decoded") continue;
    if (state.instruction.flow.kind === "return")
      validateReturn(
        returnFrontiers.get(state.index) ?? [],
        state,
        sourceEdges.get(state.index) ?? [],
        issue,
        ram,
      );
    const move = snesBlockMoveStep(state.instruction, state.facts);
    validateOrdinaryControl(
      state,
      {
        edges: sourceEdges.get(state.index) ?? [],
        pointer: pointers.get(state.index),
        frontiers: controlFrontiers.get(state.index) ?? [],
        transfer:
          move !== null ||
          state.dma_triggers.some((index) => {
            const trigger = graph.dma_triggers[index];
            return trigger !== undefined && trigger.write.value !== 0;
          }),
      },
      issue,
    );
    if (
      move !== null &&
      JSON.stringify(
        (sourceEdges.get(state.index) ?? []).map((edge) => edge.target_address),
      ) !==
        JSON.stringify(move.continuations.map((item) => item.target_address))
    )
      issue(
        ["states", state.index],
        "Each block-move step must retain every qualified repeat/continuation exactly once.",
      );
    if (state.instruction.flow.kind === "branch") {
      const edges = sourceEdges.get(state.index) ?? [];
      if (
        edges.length !== state.instruction.flow.targets.length ||
        state.instruction.flow.targets.some((target, position) => {
          const edge = edges[position],
            taken = position === 0;
          const expected = snesBranchCondition(
            state.instruction,
            state.facts_after,
            taken,
          );
          return (
            edge === undefined ||
            edge.target_address !== target ||
            edge.kind !== (taken ? "branch-taken" : "branch-not-taken") ||
            edge.admission !== (expected.admitted ? "followed" : "excluded")
          );
        })
      )
        issue(
          ["states", state.index],
          "Every decoded branch must retain its exact alternatives and condition-qualified admissions.",
        );
    }
  }
  for (const edge of graph.edges) {
    const path = ["edges", edge.index],
      state = graph.states[edge.from_state];
    if (
      state === undefined ||
      state.status === "pending" ||
      state.status === "frontier"
    )
      continue;
    const move =
      state.status === "decoded"
        ? snesBlockMoveStep(state.instruction, state.facts)
        : null;
    if (edge.kind === "block-repeat" || move !== null) {
      if (
        move === null ||
        edge.admission !== "followed" ||
        !move.continuations.some(
          (item) => item.target_address === edge.target_address,
        ) ||
        edge.kind !==
          (state.facts_after.dma_cursor !== null
            ? "dma-start"
            : edge.target_address === state.address
              ? "block-repeat"
              : "fallthrough")
      )
        issue(
          path,
          "Block moves must repeat or continue according to the incoming 16-bit counter.",
        );
    }
    if (
      edge.frame_index !== null &&
      graph.call_frames[edge.frame_index] === undefined
    )
      issue(path, "Edge frame reference must be retained.");
    if (edge.pointer_index !== null) {
      const pointer = graph.indirect_pointers[edge.pointer_index];
      if (
        pointer === undefined ||
        pointer.state_index !== state.index ||
        !["call", "jump", "call-continuation"].includes(edge.kind) ||
        (edge.admission === "followed" &&
          pointer.target_address !== edge.target_address)
      )
        issue(
          path,
          "Indirect edges must identify their own authenticated pointer and target.",
        );
    }
    if (
      edge.stack_reads.some(
        (index) => graph.stack_bytes[index] === undefined,
      ) ||
      (edge.kind !== "return" && edge.stack_reads.length !== 0)
    )
      issue(path, "Only returns may identify retained pulled stack bytes.");
    if (
      edge.kind === "return" &&
      (state.status !== "decoded" || state.instruction.flow.kind !== "return")
    )
      issue(
        path,
        "Only a return instruction can own pulled return bytes and a return target.",
      );
    if (edge.admission !== "followed" || edge.to_state === null) continue;
    const target = graph.states[edge.to_state];
    const continued = edgeContinuation(state, edge);
    if (
      target !== undefined &&
      (continued === null ||
        !continued.possible ||
        !equalFacts(continued.facts, target.facts) ||
        !equalContext(continued.context, target.context))
    )
      issue(
        path,
        "Followed states must preserve the source's resulting stack/register facts and edge context.",
      );
  }
};
