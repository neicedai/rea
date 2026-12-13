import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import type { SnesInstruction } from "./snesCpu.js";
import type { SnesFlowFacts, SnesStackByte } from "./snesControlFlow.js";
import { isDeepStrictEqual } from "node:util";
import { clearSnesStackFacts } from "./snesControlFlow.js";
import {
  planSnesStackPush,
  snesStackPushCaller,
} from "./snesDiscoveryStack.js";
import {
  advanceSnesUnknownCountPointer,
  setSnesStackPointerPosition,
} from "./snesStackPointer.js";
import type { snesInstructionPush } from "./snesStackInstruction.js";
import type { snesInstructionPull } from "./snesStackInstruction.js";
import { setSnesStackGap } from "./snesStackPosition.js";
import {
  pushSnesRegisterContinuity,
  snesSavedRegisterFields,
} from "./snesRegisterContinuity.js";

type Issue = (path: (string | number)[], message: string) => void;
const stackFields = [
  "sp_value",
  "sp_bits",
  "sp_domain",
  "stack_index",
  "stack_height",
  "stack_gap",
  "stack_anchor",
  "frame_index",
  "register_continuity",
] as const;

/** Check ordinary stack instructions against their producer-owned value/address interpretation. */
export const validateSnesStackInstruction = (
  graph: SnesCodeDiscovery,
  state: Extract<SnesCodeDiscovery["states"][number], { status: "decoded" }>,
  instruction: SnesInstruction,
  push: ReturnType<typeof snesInstructionPush>,
  pull: ReturnType<typeof snesInstructionPull>,
  unqualifiedStack: SnesFlowFacts | null,
  pushed: readonly SnesStackByte[],
  issue: Issue,
): void => {
  let expected: SnesFlowFacts | null = null;
  if (push !== null) {
    const plan =
      push.reason === null
        ? planSnesStackPush(
            state.facts,
            state.context,
            push.bytes.length,
            push.native,
          )
        : {
            reason: push.reason,
            sp: null,
            ...advanceSnesUnknownCountPointer(
              state.facts,
              state.context,
              "push",
            ),
            addresses: [],
          };
    const caller = snesStackPushCaller(
      state.facts,
      state.context,
      graph.stack_bytes,
      graph.call_frames,
      plan,
      push.native,
    );
    const positioned = { ...caller };
    setSnesStackPointerPosition(
      positioned,
      plan,
      state.context,
      state.index,
      push.reason === null ? -push.bytes.length : undefined,
    );
    if (plan.reason !== null) {
      expected = unqualifiedStack ?? clearSnesStackFacts(positioned);
      if (pushed.length !== 0)
        issue(
          ["states", state.index],
          "An unqualified push cannot create proven stack bytes.",
        );
    } else {
      let parent = caller.stack_index;
      let continuity = caller.register_continuity;
      if (pushed.length !== push.bytes.length)
        issue(
          ["states", state.index],
          "Push must retain exactly its instruction-selected bytes.",
        );
      for (const [position, specification] of push.bytes.entries()) {
        const byte = pushed[position];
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
            (position === 0 && parent !== null ? (caller.stack_gap ?? 0) : 0) ||
          byte.physical_address !== plan.addresses[position] ||
          byte.value !== specification.value ||
          !isDeepStrictEqual(byte.byte_facts, specification.byte_facts) ||
          byte.role !== specification.role ||
          byte.frame_index !== specification.frame_index ||
          byte.status_interrupt_disable !==
            specification.status_interrupt_disable ||
          byte.status_decimal_mode !== specification.status_decimal_mode ||
          byte.status_emulation_break !==
            specification.status_emulation_break ||
          !isDeepStrictEqual(
            byte.status_condition_flags,
            specification.status_condition_flags,
          ) ||
          (specification.status_context === null
            ? byte.status_context !== null
            : (["e", "m", "x", "c"] as const).some(
                (flag) =>
                  byte.status_context?.[flag] !==
                  specification.status_context?.[flag],
              ))
        )
          issue(
            ["states", state.index],
            "Pushed bytes must retain their actual register/operand/status source and stack positions.",
          );
        parent = byte?.index ?? null;
        continuity = captured;
      }
      expected = {
        ...positioned,
        stack_index: parent,
        stack_height: caller.stack_height + push.bytes.length,
      };
      setSnesStackGap(expected, 0);
      if (continuity !== undefined) expected.register_continuity = continuity;
    }
  } else if (
    instruction.flow.kind === "call" ||
    instruction.flow.kind === "interrupt"
  ) {
    const frameIndex =
      instruction.flow.kind === "interrupt"
        ? (state.software_interrupt?.interrupt_frame ?? null)
        : (pushed[0]?.frame_index ?? null);
    const frame =
      frameIndex === null ? undefined : graph.call_frames[frameIndex];
    if (
      pushed.length !== (frame?.stack_indices.length ?? 0) ||
      pushed.some(
        (byte, position) => byte.index !== frame?.stack_indices[position],
      )
    )
      issue(
        ["states", state.index],
        "Call byte ownership must match its retained frame exactly.",
      );
  } else if (pushed.length !== 0)
    issue(
      ["states", state.index],
      "Only a push or call instruction can produce retained stack bytes.",
    );
  if (pull !== null) {
    expected = pull.facts;
  }
  if (
    expected !== null &&
    stackFields.some(
      (field) => !isDeepStrictEqual(expected[field], state.facts_after[field]),
    )
  )
    issue(
      ["states", state.index, "facts_after"],
      "Stack instructions must preserve the exact resulting stack position, chain and frame.",
    );
};
