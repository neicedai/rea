import type { SnesCodeDiscovery } from "./snesCodeDiscovery.js";
import type { SnesOtherBusWrite } from "./snesDma.js";
import type { SnesDataByte, SnesDataPointer, SnesRamWrite } from "./snesRam.js";
import { snesWramOffset } from "./snesMemory.js";
import { snesWramPortRegister } from "./snesWramPort.js";
import { isDeepStrictEqual } from "node:util";
import {
  pushSnesRegisterContinuity,
  snesSavedRegisterFields,
} from "./snesRegisterContinuity.js";
import { readSnesRamTree } from "./snesRamTree.js";
import { applySnesDiscoveryData } from "./snesDiscoveryData.js";
import {
  normalizeSnesRegisterBits,
  applySnesIndexWidth,
} from "./snesRegisterBits.js";
import { applySnesStackPointerEffects } from "./snesStackPointerEffects.js";
import {
  advanceSnesUnknownCountPointer,
  setSnesStackPointerPosition,
} from "./snesStackPointer.js";
import type { SnesStackByte } from "./snesControlFlow.js";
import {
  planSnesStackWrite,
  snesCallStackBytes,
  SnesDiscoveryStack,
  snesStackPushCaller,
  anchorSnesStackPosition,
} from "./snesDiscoveryStack.js";
import type { SnesStackReturn } from "./snesDiscoveryStack.js";
import {
  SnesMemoryProof,
  type SnesMemoryProofTransaction,
} from "./snesMemoryProofTransaction.js";
import {
  validateSnesDmaStart,
  validateSnesDmaState,
  validateSnesDmaPrefetch,
} from "./snesDmaValidation.js";
import {
  advanceSnesProgramCounter,
  type SnesInstruction,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import { decodeSnesDiscoveryInstruction } from "./snesDiscoveryFetch.js";
import {
  snesHardwareStackDmaStart,
  snesInstructionStackDmaStart,
} from "./snesStackBus.js";
import { planSnesInterruptEntry } from "./snesInterrupt.js";
import { SnesStackExecutionProof } from "./snesStackExecutionValidation.js";
import type { SnesFlowFacts, SnesFlowInstruction } from "./snesControlFlow.js";
import { validateSnesStackInstruction } from "./snesStackInstructionValidation.js";
import { snesStackWriteFootprints } from "./snesStackFootprint.js";
import {
  snesInstructionPull,
  snesInstructionPush,
  snesStackWidthFlag,
} from "./snesStackInstruction.js";
import { resolveSnesIndirectPointer } from "./snesDiscoveryPointer.js";
import type { SnesIndirectPointer } from "./snesControlFlow.js";
import { err, ok } from "./result.js";
import { validateSnesHdmaState } from "./snesHdmaValidation.js";
import { validateSnesInterruptState } from "./snesInterruptValidation.js";
import { snesStatusAfterInstruction } from "./snesStatus.js";
import { assignSnesConditionSupport } from "./snesConditionSupport.js";
import {
  snesInstructionModeCause,
  needsSnesDecimalMode,
  needsSnesCarryInput,
  needsSnesStatusMaskMode,
  snesExchangeModeFlag,
  needsSnesStackMode,
} from "./snesModeCondition.js";
import { snesDataWidthCondition } from "./snesOperandWidth.js";
import { needsSnesDirectPageMode } from "./snesDirectPage.js";
import { snesBitsValue } from "./snesByteBits.js";
import { snesStackValueBits } from "./snesStatus.js";

type Issue = (path: (string | number)[], message: string) => void;
type Decoded = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
export type SnesRamReadValidator = (
  byte: SnesDataByte,
  version: number | null,
  path: (string | number)[],
) => void;
export interface SnesRamProofs {
  returns: ReadonlyMap<number, SnesStackReturn>;
  readonly validateByte: SnesRamReadValidator;
  readonly writeAt: (
    version: number | null,
    offset: number,
  ) => SnesRamWrite | undefined;
}

const decodeRetained = (
  state: {
    address: number;
    context: SnesCpuDecodeContext;
    facts: SnesFlowFacts;
    other_writes?: readonly SnesOtherBusWrite[];
  },
  bytes: SnesFlowInstruction["source_bytes"],
) =>
  decodeSnesDiscoveryInstruction(
    (address) => {
      const byte = bytes[(address - state.address) & 65535];
      return byte === undefined ||
        byte.cpu_address !== address ||
        !Number.isInteger(byte.value) ||
        byte.value < 0 ||
        byte.value > 255
        ? err("Missing or invalid retained instruction byte")
        : ok(byte);
    },
    state.address,
    state.context,
    state.facts,
    (address) =>
      state.other_writes?.some(
        (write) =>
          write.cpu_address === address &&
          write.admission === "rom-ignored" &&
          write.source.kind === "unowned-stack",
      ) ?? false,
  );

const validateData = (
  graph: SnesCodeDiscovery,
  state: Decoded,
  stackBytes: readonly SnesStackByte[],
  issue: Issue,
  controlPointer: SnesIndirectPointer | undefined,
  proof: SnesMemoryProofTransaction,
):
  | {
      instruction: SnesInstruction;
      push: ReturnType<typeof snesInstructionPush>;
      pull: ReturnType<typeof snesInstructionPull>;
      returned: SnesStackReturn | null;
      unqualifiedStack: SnesFlowFacts | null;
    }
  | undefined => {
  const decoded = decodeRetained(state, state.instruction.source_bytes);
  if (
    !decoded.ok ||
    decoded.value.mnemonic !== state.instruction.mnemonic ||
    decoded.value.addressing_mode !== state.instruction.addressing_mode ||
    decoded.value.length !== state.instruction.length ||
    JSON.stringify(decoded.value.flow) !==
      JSON.stringify(state.instruction.flow)
  ) {
    issue(
      ["states", state.index, "instruction"],
      "Dataflow must belong to the retained opcode encoding and its complete operands.",
    );
    return;
  }
  if (snesInstructionStackDmaStart(decoded.value, state.facts))
    issue(
      ["states", state.index],
      "A stack write that can enable MDMA requires a boundary before instruction effects, pointer/vector reads or call admission.",
    );
  if (snesStackWidthFlag(decoded.value) !== null)
    issue(
      ["states", state.index],
      "A width-dependent stack operation must qualify its byte count before stack or register effects.",
    );
  if (
    state.context.e === null &&
    snesInstructionModeCause(decoded.value) !== null
  ) {
    issue(
      ["states", state.index],
      "An E-dependent entry/return must qualify its mode before CPU effects.",
    );
    return;
  }
  if (snesExchangeModeFlag(decoded.value) !== null) {
    issue(
      ["states", state.index],
      "XCE must qualify its original E and C before exchanging mode, projecting SP or clearing index high bytes.",
    );
    return;
  }
  if (needsSnesStatusMaskMode(decoded.value)) {
    issue(
      ["states", state.index],
      "REP must qualify unknown E before clearing M/X or changing any register, status or bus facts.",
    );
    return;
  }
  if (needsSnesStackMode(decoded.value, state.facts)) {
    issue(
      ["states", state.index],
      "Unknown E must be qualified before mode-dependent status, unproved SP replacement or stack buses without a common complete movement.",
    );
    return;
  }
  if (snesDataWidthCondition(decoded.value) !== null) {
    issue(
      ["states", state.index],
      "A width-dependent data operation must qualify its width before pointer, data, register, flag or DMA effects.",
    );
    return;
  }
  if (needsSnesDirectPageMode(decoded.value, state.facts)) {
    issue(
      ["states", state.index],
      "An E-dependent direct-page access must qualify its wrapping before any pointer, data, port or stack effect.",
    );
    return;
  }
  if (needsSnesDecimalMode(decoded.value, state.facts)) {
    issue(
      ["states", state.index],
      "ADC/SBC with unknown P.D must qualify binary/decimal mode before data, flag or RAM effects.",
    );
    return;
  }
  if (needsSnesCarryInput(decoded.value)) {
    issue(
      ["states", state.index],
      "An unknown ADC/SBC/ROL/ROR input carry must be qualified before operand, flag, RAM or port effects.",
    );
    return;
  }
  const expected = applySnesDiscoveryData(
    decoded.value,
    state.facts,
    proof,
    state.index,
  );
  expected.facts.prefetch_index = null;
  if (state.facts_after.prefetch_index !== null)
    issue(
      ["states", state.index, "facts_after", "prefetch_index"],
      "An executed CPU instruction consumes its earlier boundary byte; it cannot be reused by a later opcode.",
    );
  expected.facts = proof.memory.stackAfter(expected.facts);
  const pull = snesInstructionPull(
    decoded.value,
    expected.facts,
    graph.stack_bytes,
    graph.call_frames,
    proof,
    state.index,
  );
  const returned =
    decoded.value.flow.kind === "return"
      ? new SnesDiscoveryStack(graph.stack_bytes, graph.call_frames).return(
          decoded.value,
          expected.facts,
          proof,
          state.index,
        )
      : null;
  let context = returned?.context ??
    pull?.context ?? {
      ...decoded.value.context_after,
      c: expected.carry,
    };
  if (
    (["e", "m", "x"] as const).some(
      (flag) => state.instruction.context_after[flag] !== context[flag],
    ) ||
    (decoded.value.flow.kind === "interrupt" &&
      state.instruction.context_after.c !== context.c)
  ) {
    issue(
      ["states", state.index, "instruction", "context_after"],
      "Decode flags must follow the retained encoding, operand-derived carry and intact pulled status byte.",
    );
    return;
  }
  if (decoded.value.flow.kind === "interrupt") {
    validateSnesInterruptState(state, proof, stackBytes, expected.facts);
    return {
      instruction: decoded.value,
      push: null,
      pull,
      returned,
      unqualifiedStack: null,
    };
  }
  if (state.software_interrupt !== null)
    issue(
      ["states", state.index, "software_interrupt"],
      "Only decoded BRK/COP may retain software interrupt metadata.",
    );
  if (returned !== null) {
    assignSnesConditionSupport(
      expected.facts,
      returned.facts.condition_support,
    );
    if (returned.facts.register_continuity === undefined)
      delete expected.facts.register_continuity;
    else
      expected.facts.register_continuity = returned.facts.register_continuity;
    if (returned.facts.current_value_domains === undefined)
      delete expected.facts.current_value_domains;
    else
      expected.facts.current_value_domains =
        returned.facts.current_value_domains;
    Object.assign(expected.facts, {
      interrupt_disable: returned.facts.interrupt_disable,
      decimal_mode: returned.facts.decimal_mode,
      condition_flags: returned.facts.condition_flags,
      condition_value: returned.facts.condition_value,
      condition_compare: returned.facts.condition_compare,
      stack_pointer_copies: returned.facts.stack_pointer_copies,
    });
  } else if (decoded.value.mnemonic !== "PLP") {
    const status = snesStatusAfterInstruction(
      decoded.value,
      expected.facts,
      state.index,
    );
    assignSnesConditionSupport(expected.facts, status.condition_support);
    Object.assign(expected.facts, status);
  }
  const pointerEffects = applySnesStackPointerEffects(
    decoded.value,
    expected.facts,
    context,
    state.index,
    graph.stack_bytes,
    graph.call_frames,
  );
  expected.facts = pointerEffects.facts;
  const push = snesInstructionPush(
    decoded.value,
    expected.facts,
    expected.pointer,
    proof,
    state.index,
  );
  const call = decoded.value.flow.kind === "call";
  let unqualifiedStack: SnesFlowFacts | null = null;
  if (push?.reason != null) {
    const footprints = snesStackWriteFootprints(
      expected.facts,
      context,
      "width",
    );
    setSnesStackPointerPosition(
      expected.facts,
      advanceSnesUnknownCountPointer(expected.facts, context, "push"),
      context,
      state.index,
    );
    proof.memory.unlocatedStackWrite(
      footprints,
      "Unknown push width prevents a qualified RAM update.",
    );
  } else if (push !== null || call) {
    const long = decoded.value.mnemonic === "JSL";
    const plan = planSnesStackWrite(
      state.facts,
      context,
      call
        ? snesCallStackBytes(decoded.value, state.facts_after.frame_index ?? 0)
        : push!.bytes,
      call
        ? long || decoded.value.addressing_mode === "absolute-indexed-indirect"
        : push!.native,
    );
    expected.facts = snesStackPushCaller(
      expected.facts,
      context,
      graph.stack_bytes,
      graph.call_frames,
      plan,
      call
        ? long || decoded.value.addressing_mode === "absolute-indexed-indirect"
        : push!.native,
    );
    setSnesStackPointerPosition(
      expected.facts,
      plan,
      context,
      state.index,
      -(call ? (long ? 3 : 2) : push!.bytes.length),
    );
    proof.memory.stackPush(stackBytes, plan, expected.facts, push?.value_reads);
    if (plan.reason === null)
      for (const byte of stackBytes)
        if (snesSavedRegisterFields(byte).length !== 0)
          expected.facts.register_continuity = pushSnesRegisterContinuity(
            expected.facts.register_continuity,
            byte.index,
            snesSavedRegisterFields(byte),
            expected.facts.register_aliases,
          );
    if (plan.reason !== null) {
      expected.facts = proof.memory.stackAfter(
        anchorSnesStackPosition(
          expected.facts,
          context,
          state.index,
          graph.stack_bytes,
          graph.call_frames,
          state.facts,
        ),
      );
      unqualifiedStack = expected.facts;
    }
  }
  if (
    controlPointer !== undefined &&
    decoded.value.flow.indirect &&
    ["call", "jump"].includes(decoded.value.flow.kind)
  ) {
    let position = 0;
    const expectedControl = resolveSnesIndirectPointer(
      (address) =>
        proof.retainedRead(address, controlPointer.source_bytes[position++]),
      decoded.value,
      state.facts,
      {
        index: controlPointer.index,
        state_index: state.index,
        ram_version: state.facts_after.ram_version,
      },
      (address, effect) => proof.unlocatedRead(address, effect),
      (byte) => proof.knownByte(byte),
    );
    if (!isDeepStrictEqual(expectedControl, controlPointer))
      issue(
        ["indirect_pointers", controlPointer.index],
        "Control pointers must retain every ordered byte read, its current source, and the exact target or first unknown-byte reason.",
      );
  }
  if (pull !== null) expected.facts = pull.facts;
  if (pull === null)
    applySnesIndexWidth(
      expected.facts,
      decoded.value.context_before,
      context,
      state.index,
    );
  context = {
    ...context,
    c: normalizeSnesRegisterBits(expected.facts, context),
  };
  expected.facts = proof.finish(expected.facts);
  validateSnesDmaStart(state, proof);
  if (state.instruction.context_after.c !== context.c)
    issue(
      ["states", state.index, "instruction", "context_after", "c"],
      "Current carry must include the actual result, pulled status and common flag-support closure.",
    );
  if (
    !isDeepStrictEqual(
      state.facts_after.register_continuity,
      expected.facts.register_continuity,
    )
  )
    issue(
      ["states", state.index, "facts_after", "register_continuity"],
      "Saved-status continuity must follow original owned P saves, executed register-byte writes, width effects and bounded stack retirement.",
    );
  if (
    !isDeepStrictEqual(
      state.facts_after.stack_pointer_copies,
      expected.facts.stack_pointer_copies,
    )
  )
    issue(
      ["states", state.index, "facts_after", "stack_pointer_copies"],
      "Dynamic SP copies must follow examined register writes, transfers and exact stack movements; equal masks cannot grant a copy relation.",
    );
  if (
    !isDeepStrictEqual(
      state.facts_after.condition_value,
      expected.facts.condition_value,
    )
  )
    issue(
      ["states", state.index, "facts_after", "condition_value"],
      "N/Z value relations must follow their actual register/operand producer and all flag, width and value changes.",
    );
  if (
    !isDeepStrictEqual(
      state.facts_after.condition_compare,
      expected.facts.condition_compare,
    )
  )
    issue(
      ["states", state.index, "facts_after", "condition_compare"],
      "Comparison relations must retain their examined operand snapshot, width, flag ownership and producing instruction.",
    );
  if (
    !isDeepStrictEqual(
      state.facts_after.condition_support,
      expected.facts.condition_support,
    )
  )
    issue(
      ["states", state.index, "facts_after", "condition_support"],
      "Current-P C/Z/N/V support must follow the actual result or support-transform witness, status replacement and owned saved-P restoration.",
    );
  if (
    !isDeepStrictEqual(
      state.facts_after.register_byte_facts,
      expected.facts.register_byte_facts,
    )
  )
    issue(
      ["states", state.index, "facts_after", "register_byte_facts"],
      "Known register bits must follow the instruction's operands, width and exact derivation witnesses.",
    );
  if (state.facts_after.interrupt_disable !== expected.facts.interrupt_disable)
    issue(
      ["states", state.index, "facts_after", "interrupt_disable"],
      "I must follow CLI/SEI/REP/SEP or the actual pulled status; RTI preserves handler register effects.",
    );
  if (state.facts_after.decimal_mode !== expected.facts.decimal_mode)
    issue(
      ["states", state.index, "facts_after", "decimal_mode"],
      "Decimal mode must follow CLD/SED/REP/SEP, the actual pulled status or an intact RTI frame.",
    );
  if (
    !isDeepStrictEqual(
      state.facts_after.condition_flags,
      expected.facts.condition_flags,
    )
  )
    issue(
      ["states", state.index, "facts_after", "condition_flags"],
      "N/Z/V must derive from the actual operand, register destination or intact saved status.",
    );
  if (
    proof.pointerPosition !== (state.data_pointer?.source_bytes.length ?? 0) ||
    !isDeepStrictEqual(expected.pointer, state.data_pointer)
  )
    issue(
      ["states", state.index, "data_pointer"],
      "Data pointers must derive from the instruction, incoming register facts and complete retained pointer sources.",
    );
  if (proof.readPosition !== state.data_reads.length)
    issue(
      ["states", state.index, "data_reads"],
      "Data reads must belong to this modeled load.",
    );
  const after = state.facts_after,
    mnemonic = state.instruction.mnemonic;
  if (
    ((push === null && !call) || unqualifiedStack !== null) &&
    returned === null &&
    (
      [
        "stack_index",
        "stack_height",
        "stack_gap",
        "stack_anchor",
        "frame_index",
      ] as const
    ).some((field) => !isDeepStrictEqual(after[field], expected.facts[field]))
  )
    issue(
      ["states", state.index, "facts_after"],
      "Stack aliases must retain exactly the intact top segment and only complete frames within it.",
    );
  if (
    after.a_low !== expected.facts.a_low ||
    after.a_high !== expected.facts.a_high
  )
    issue(
      ["states", state.index, "facts_after"],
      "Accumulator facts must derive from this instruction and retained data sources.",
    );
  for (const field of ["x_value", "y_value"] as const)
    if (after[field] !== expected.facts[field])
      issue(
        ["states", state.index, "facts_after", field],
        "Index facts must derive from this instruction and selected width.",
      );
  if (after.d_value !== expected.facts.d_value)
    issue(
      ["states", state.index, "facts_after", "d_value"],
      "Direct-page facts must retain their actual data source.",
    );
  if (after.dbr_value !== expected.facts.dbr_value)
    issue(
      ["states", state.index, "facts_after", "dbr_value"],
      "Data-bank facts must retain their actual data source.",
    );
  const pointerAfter = returned?.facts ?? expected.facts;
  if (
    after.sp_value !== pointerAfter.sp_value ||
    !isDeepStrictEqual(after.sp_bits, pointerAfter.sp_bits) ||
    !isDeepStrictEqual(after.sp_domain, pointerAfter.sp_domain)
  )
    issue(
      ["states", state.index, "facts_after", "sp_bits"],
      "SP must follow its exact source bits, mode projection and every possible stack byte count.",
    );
  if (
    ["TXS", "TCS", "XCE"].includes(mnemonic) &&
    (
      [
        "frame_index",
        "stack_index",
        "stack_height",
        "stack_gap",
        "stack_anchor",
      ] as const
    ).some(
      (field) => !isDeepStrictEqual(after[field], pointerEffects.facts[field]),
    )
  )
    issue(
      ["states", state.index, "facts_after"],
      "Pointer changes must discard only a proved live prefix and preserve complete owned ancestors.",
    );
  return {
    instruction: decoded.value,
    push,
    pull,
    returned: returned === null ? null : { ...returned, context },
    unqualifiedStack,
  };
};

/** Replay small RAM deltas into private persistent roots; never copy full 128 KiB images per state. */
export const validateSnesRam = (
  graph: SnesCodeDiscovery,
  issue: Issue,
): SnesRamProofs => {
  const returns = new Map<number, SnesStackReturn>();
  const proof = new SnesMemoryProof(graph, issue);
  const stackExecution = new SnesStackExecutionProof(
    graph,
    issue,
    proof.prefetch,
  );
  const stackByState = new Map<number, SnesStackByte[]>();
  const controlByState = new Map(
    graph.indirect_pointers.map((pointer) => [pointer.state_index, pointer]),
  );
  for (const byte of graph.stack_bytes) {
    const bytes = stackByState.get(byte.origin_state) ?? [];
    bytes.push(byte);
    stackByState.set(byte.origin_state, bytes);
  }
  const root = (version: number | null) =>
    version === null ? null : (proof.memory.roots[version] ?? null);
  const validateByte: SnesRamReadValidator = (byte, version, path) => {
    if (byte.source === "stack-relative") {
      const retained = graph.stack_bytes[byte.stack_index];
      if (
        retained?.physical_address !== null ||
        snesBitsValue(snesStackValueBits(retained)) !== byte.value
      )
        issue(
          path,
          "An unlocated stack-relative read must retain its original opaque byte value; ordered replay proves the displacement and live path ownership.",
        );
      return;
    }
    const offset = snesWramOffset(byte.cpu_address);
    if (byte.source === "stack") {
      const retained = graph.stack_bytes[byte.stack_index];
      // Ordered replay proves live ownership and position at each actual read.
      if (
        retained?.physical_address !== null ||
        snesBitsValue(snesStackValueBits(retained)) !== byte.value ||
        (byte.access === "ram"
          ? offset !== byte.ram_offset
          : snesWramPortRegister(byte.cpu_address) !== 0x2180)
      )
        issue(
          path,
          "A located opaque stack read must retain its original byte and actual WRAM bus route.",
        );
    } else if (byte.source === "wram-port") {
      const write =
        byte.ram_offset === null
          ? null
          : readSnesRamTree(root(version), byte.ram_offset);
      if (
        snesWramPortRegister(byte.cpu_address) !== 0x2180 ||
        write !== byte.write_index ||
        byte.value !==
          (write === null ? null : graph.ram_writes[write]?.value) ||
        (byte.value === null) !== (byte.reason !== null)
      )
        issue(
          path,
          "WRAM port reads must retain the selected physical byte's current-path witness and uncertainty.",
        );
    } else if (byte.source === "ram") {
      const write = readSnesRamTree(root(version), byte.ram_offset);
      if (
        offset !== byte.ram_offset ||
        write !== byte.write_index ||
        byte.value !== (write === null ? null : graph.ram_writes[write]?.value)
      )
        issue(
          path,
          "RAM reads must identify the current path's physical WRAM value witness.",
        );
    } else if (offset !== null)
      issue(
        path,
        "WRAM cannot be represented as immutable ROM or an unclassified device.",
      );
  };
  const writeAt: SnesRamProofs["writeAt"] = (version, offset) => {
    const index = readSnesRamTree(root(version), offset);
    return index === null ? undefined : graph.ram_writes[index];
  };
  for (const [position, write] of graph.ram_writes.entries())
    if (
      write.index !== position ||
      ![
        "decoded",
        "dma-transfer",
        "hdma-step",
        "interrupt-entry",
        "stack-step",
      ].includes(graph.states[write.state_index]?.status ?? "") ||
      snesWramOffset(write.cpu_address) !== write.ram_offset
    )
      issue(
        ["ram_writes", position],
        "RAM byte identities must identify their producer and canonical physical WRAM location.",
      );
  for (const state of graph.states) {
    const prefix =
      state.facts.prefetch_index === null
        ? undefined
        : proof.prefetch.records[state.facts.prefetch_index];
    if (
      state.facts.prefetch_index !== null &&
      (prefix === undefined ||
        prefix.origin_state >= state.index ||
        (prefix.byte.cpu_address !== state.address &&
          state.facts.stack_bus_cursor === null))
    )
      issue(
        ["states", state.index, "facts", "prefetch_index"],
        "A CPU boundary byte must identify its earlier actual read and matching instruction or suspended stack continuation.",
      );
    const version = state.facts.ram_version;
    if (version !== null && proof.memory.roots[version] === undefined)
      issue(
        ["states", state.index, "facts", "ram_version"],
        "RAM state must identify an earlier committed path version.",
      );
    const source =
      state.status === "decoded"
        ? state.instruction.source_bytes
        : state.status === "frontier" ||
            state.status === "mode-condition" ||
            state.status === "index-value-condition" ||
            state.status === "stack-step"
          ? state.source_bytes
          : [];
    const fetch = proof.memory.reader(
      version !== null && proof.memory.roots[version] === undefined
        ? { ...state.facts, ram_version: null }
        : state.facts,
      state.context,
    );
    source.forEach((byte, position) => {
      const cached =
        position === 0 &&
        byte.cpu_address === state.address &&
        state.facts.prefetch_index !== null &&
        (state.status === "decoded" ||
          state.status === "mode-condition" ||
          state.status === "index-value-condition" ||
          state.status === "frontier" ||
          (state.status === "stack-step" &&
            state.stack_action === "start-instruction"));
      if (cached) {
        const opcode = proof.prefetch.opcode(
          state.facts.prefetch_index!,
          state.address,
        );
        if (
          !opcode.ok ||
          !isDeepStrictEqual(
            { cpu_address: state.address, ...opcode.value },
            byte,
          )
        )
          issue(
            ["states", state.index, "source_bytes", position],
            "The opcode must retain its authenticated earlier boundary read; only later operands use the current RAM version.",
          );
        return;
      }
      if (
        "source" in byte &&
        (byte.source === "ram" || byte.source === "stack")
      ) {
        const expected = fetch(byte.cpu_address);
        if (
          !expected.ok ||
          !isDeepStrictEqual(
            { cpu_address: byte.cpu_address, ...expected.value },
            byte,
          )
        )
          issue(
            ["states", state.index, "source_bytes", position],
            "Instruction bytes require their actual current-path RAM or live stack witness and fully qualified fetch value; historical writers remain unchanged.",
          );
        return;
      }
      validateByte({ ...byte, source: "rom" }, version, [
        "states",
        state.index,
        ...(state.status === "decoded" ? ["instruction"] : []),
        "source_bytes",
        position,
      ]);
    });
    if (state.status === "frontier") {
      const opcode =
        state.facts.prefetch_index === null
          ? undefined
          : proof.prefetch.opcode(state.facts.prefetch_index, state.address);
      if (
        state.reason === "prefetch-source" ||
        (opcode !== undefined && !opcode.ok && state.source_bytes.length === 0)
      ) {
        const failed =
          opcode !== undefined && !opcode.ok
            ? decodeSnesDiscoveryInstruction(
                () => opcode,
                state.address,
                state.context,
                state.facts,
              )
            : undefined;
        if (
          state.reason !== "prefetch-source" ||
          failed === undefined ||
          failed.ok ||
          state.source_bytes.length !== 0 ||
          state.message !== failed.error.message
        )
          issue(
            ["states", state.index],
            "A prefetch-source boundary must retain the actual earlier unknown or unmodeled CPU byte without substituting a later RAM value.",
          );
        continue;
      }
      const decoded = decodeRetained(state, state.source_bytes);
      if (
        decoded.ok ||
        decoded.error.reason !== state.reason ||
        decoded.error.source_bytes.length !== state.source_bytes.length ||
        state.source_bytes.some(
          (byte, index) =>
            byte.cpu_address !==
            advanceSnesProgramCounter(state.address, index),
        )
      )
        issue(
          ["states", state.index],
          "A failed fetch must retain exactly its authenticated instruction prefix and qualified boundary.",
        );
      if (state.reason === "unmapped-source") {
        const address = advanceSnesProgramCounter(
          state.address,
          state.source_bytes.length,
        );
        if (snesWramOffset(address) !== null && fetch(address).ok)
          issue(
            ["states", state.index],
            "A known current-path WRAM byte cannot be represented as an unavailable fetch.",
          );
      }
    }
    if (state.status === "pending" || state.status === "frontier") continue;
    if (
      state.status === "interrupt-entry" &&
      planSnesInterruptEntry(
        state.interrupt_kind,
        state.context,
        state.facts.interrupt_disable,
      ).admission === "enter" &&
      snesHardwareStackDmaStart(
        state.interrupt_kind,
        state.address,
        state.context,
        state.facts,
      )
    )
      issue(
        ["states", state.index],
        "A hardware stack write that can enable MDMA requires a boundary before any entry effect or vector read.",
      );
    const transaction = proof.begin(state);
    if (state.status === "dma-prefetch") {
      validateSnesDmaPrefetch(state, transaction);
      continue;
    }
    if (state.status === "stack-step") {
      stackExecution.validate(
        state,
        transaction,
        controlByState.get(state.index),
      );
      continue;
    }
    if (state.status === "index-value-condition") {
      const decoded = decodeRetained(state, state.source_bytes);
      if (
        decoded.ok ||
        decoded.error.reason !== "unknown-index-value" ||
        decoded.error.bit_index !== state.bit_index ||
        decoded.error.source_bytes.length !== 1
      )
        issue(
          ["states", state.index, "source_bytes"],
          "A numeric X checkpoint requires exactly its authenticated indexed-JMP/JSR opcode and first unknown effective X bit, before operands or stack effects.",
        );
      transaction.finish(state.facts);
      continue;
    }
    if (state.status === "mode-condition") {
      if (state.cause === "nmi" || state.cause === "irq") {
        if (state.source_bytes.length !== 0)
          issue(
            ["states", state.index, "source_bytes"],
            "Hardware E checks cannot invent instruction fetches.",
          );
      } else if (
        state.cause === "instruction-width" ||
        state.cause === "index-width"
      ) {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          decoded.ok ||
          decoded.error.reason !==
            (state.cause === "instruction-width"
              ? "unknown-width"
              : "unknown-index-width") ||
          decoded.error.required_flag !== state.flag ||
          decoded.error.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index, "source_bytes"],
            "An encoding/index-width check requires exactly its authenticated opcode and unknown required flag before operands or stack effects.",
          );
      } else if (
        state.cause === "operand-width" ||
        state.cause === "accumulator-width" ||
        state.cause === "register-width"
      ) {
        const decoded = decodeRetained(state, state.source_bytes);
        const condition = decoded.ok
          ? snesDataWidthCondition(decoded.value)
          : null;
        if (
          !decoded.ok ||
          condition?.cause !== state.cause ||
          condition.flag !== state.flag ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index],
            "A data-width checkpoint requires its exact operand, accumulator or register cause, unknown M/X flag and complete encoding before register, flag, pointer or bus effects.",
          );
      } else if (state.cause === "status-mask") {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          !decoded.ok ||
          !needsSnesStatusMaskMode(decoded.value) ||
          state.flag !== "e" ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index],
            "A status-mask checkpoint requires unknown E and exactly the complete authenticated REP encoding that clears M/X, before any instruction effects.",
          );
      } else if (state.cause === "stack-mode") {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          state.flag !== "e" ||
          (decoded.ok
            ? !needsSnesStackMode(decoded.value, state.facts) ||
              decoded.value.source_bytes.length !== state.source_bytes.length
            : decoded.error.reason !== "unknown-stack-mode" ||
              decoded.error.source_bytes.length !== state.source_bytes.length)
        )
          issue(
            ["states", state.index],
            "A stack-mode checkpoint requires unknown E and its authenticated status/SP operation, complete movement-dependent instruction or exact late-call prefix, before status, pointer, operand or bus effects.",
          );
      } else if (state.cause === "xce") {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          !decoded.ok ||
          snesExchangeModeFlag(decoded.value) !== state.flag ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index],
            "An XCE checkpoint requires its complete authenticated opcode and original unknown E before C, without executing the exchange or changing SP, widths, registers or saved status.",
          );
      } else if (state.cause === "direct-page") {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          !decoded.ok ||
          !needsSnesDirectPageMode(decoded.value, state.facts) ||
          state.flag !== "e" ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index],
            "A direct-page mode checkpoint requires its exact complete encoding and E-dependent retained direct/index bounds before pointer or bus effects.",
          );
      } else if (state.cause === "decimal-mode") {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          !decoded.ok ||
          !needsSnesDecimalMode(decoded.value, state.facts) ||
          state.flag !== "d" ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index],
            "A decimal-mode checkpoint requires its complete authenticated ADC/SBC encoding, known operand width and unknown current P.D before any arithmetic or data effect.",
          );
      } else if (state.cause === "carry-input") {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          !decoded.ok ||
          !needsSnesCarryInput(decoded.value) ||
          needsSnesDecimalMode(decoded.value, state.facts) ||
          needsSnesDirectPageMode(decoded.value, state.facts) ||
          state.flag !== "c" ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index],
            "A carry-input checkpoint requires its complete ADC/SBC/ROL/ROR encoding after width, address and decimal qualification, before any operand or ALU effect.",
          );
      } else if (state.cause === "stack-width") {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          !decoded.ok ||
          snesStackWidthFlag(decoded.value) !== state.flag ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index],
            "A stack-width checkpoint requires its authenticated push/pull opcode and exact unknown M/X flag before any stack access.",
          );
      } else {
        const decoded = decodeRetained(state, state.source_bytes);
        if (
          !decoded.ok ||
          snesInstructionModeCause(decoded.value) !== state.cause ||
          decoded.value.source_bytes.length !== state.source_bytes.length
        )
          issue(
            ["states", state.index, "source_bytes"],
            "A CPU E check requires its authenticated complete opcode/signature prefix.",
          );
      }
      transaction.finish(state.facts);
      continue;
    }
    if (state.status === "hdma-step") {
      validateSnesHdmaState(state, transaction);
      continue;
    }
    if (state.status === "interrupt-entry") {
      validateSnesInterruptState(
        state,
        transaction,
        stackByState.get(state.index) ?? [],
      );
      continue;
    }
    if (state.status !== "decoded") {
      validateSnesDmaState(state, transaction);
      continue;
    }
    const pushed = stackByState.get(state.index) ?? [];
    const decoded = validateData(
      graph,
      state,
      pushed,
      issue,
      controlByState.get(state.index),
      transaction,
    );
    if (decoded !== undefined) {
      if (decoded.returned !== null) returns.set(state.index, decoded.returned);
      validateSnesStackInstruction(
        graph,
        state,
        decoded.instruction,
        decoded.push,
        decoded.pull,
        decoded.unqualifiedStack,
        pushed,
        issue,
      );
    }
    state.data_reads.forEach((byte, position) =>
      validateByte(byte, version, [
        "states",
        state.index,
        "data_reads",
        position,
      ]),
    );
    state.data_pointer?.source_bytes.forEach((byte, position) =>
      validateByte(byte, version, [
        "states",
        state.index,
        "data_pointer",
        "source_bytes",
        position,
      ]),
    );
  }
  stackExecution.finish();
  proof.finish();
  // HDMAEN may be caller-assumed; channel, RAM and stack ownership still start empty.
  for (const item of graph.roots)
    if (
      graph.states[item.state_index]?.facts.stack_pointer_copies !== null ||
      graph.states[item.state_index]?.facts.stack_index !== null ||
      graph.states[item.state_index]?.facts.stack_height !== 0 ||
      graph.states[item.state_index]?.facts.frame_index !== null ||
      graph.states[item.state_index]?.facts.ram_version !== null ||
      graph.states[item.state_index]?.facts.dma_version !== null ||
      graph.states[item.state_index]?.facts.dma_cursor !== null ||
      graph.states[item.state_index]?.facts.dma_pending_trigger !== null ||
      graph.states[item.state_index]?.facts.prefetch_index !== null ||
      graph.states[item.state_index]?.facts.stack_bus_cursor !== null ||
      (
        [
          "wram_address_low",
          "wram_address_mid",
          "wram_address_high",
          "wram_address_domain",
        ] as const
      ).some((field) => graph.states[item.state_index]?.facts[field] !== null)
    )
      issue(
        ["roots", item.input_index],
        "Roots start without instruction-derived SP copies, owned stack bytes or frames, and with unknown WRAM and port addresses; no implicit initialization is permitted.",
      );
  for (const [position, frontier] of graph.frontiers.entries()) {
    const state = graph.states[frontier.state_index];
    if (state === undefined) continue;
    // The phase proof authenticates historical prefixes across intervening DMA versions.
    if (state.status === "stack-step") continue;
    const source =
      state.status === "decoded"
        ? state.instruction.source_bytes
        : state.status === "frontier"
          ? state.source_bytes
          : [];
    if (
      source === null ||
      JSON.stringify(source) !== JSON.stringify(frontier.source_bytes)
    )
      issue(
        ["frontiers", position, "source_bytes"],
        "Frontier bytes must retain their owning instruction or failed fetch prefix.",
      );
  }
  return {
    returns,
    validateByte,
    writeAt,
  };
};
