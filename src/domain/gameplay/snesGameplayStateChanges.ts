import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesRamWrite } from "../snesRam.js";
import type {
  GameplayRegisterInput,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import {
  snesGameplayMemoryPurpose,
  snesGameplayMemoryWidth,
} from "./snesGameplayAccesses.js";
import { snesGameplayWriteEvents } from "./snesGameplayWriteEvents.js";
import type { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { snesDataOperation } from "../snesOperandWidth.js";
import {
  captureGameplayMemoryFlags,
  gameplayMemoryResultOperator,
} from "./gameplayMemoryResult.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type WriteFact = GameplayStateChangeFact["writes"][number];
const position = (index: number): 0 | 1 | null =>
  index === 0 || index === 1 ? index : null;
function phase(source: SnesRamWrite["source"]): WriteFact["phase"] {
  return source.kind === "read-modify-write"
    ? "rmw-result"
    : source.kind === "register" || source.kind === "zero"
      ? "store"
      : "unclassified";
}
function operandReads(
  state: State,
  writes: readonly SnesRamWrite[],
): GameplayStateChangeFact["operand_reads"] {
  const modified = writes.filter(
      (write) => write.source.kind === "read-modify-write",
    ),
    width = snesGameplayMemoryWidth(state),
    // readValues(null) captures only the logical low byte. A known word
    // with one missing read has compressed indices and no proved position.
    count = width === 16 ? 2 : 1;
  if (modified.length === 0 || state.data_reads.length !== count) return null;
  if (
    modified.some(
      (write) =>
        write.source.kind !== "read-modify-write" ||
        write.source.read_indices.length !== count ||
        write.source.read_indices.some((index, offset) => index !== offset),
    )
  )
    return null;
  return state.data_reads.map((_, index) => ({
    read_ref: `/discovery/states/${state.index}/data_reads/${index}`,
    byte_position: index === 0 ? 0 : 1,
  }));
}

function registerInputs(
  state: State,
  inputs: SnesGameplayInputTrace,
): GameplayRegisterInput[] {
  const width = snesGameplayMemoryWidth(state);
  if (width === null || !["TSB", "TRB"].includes(state.instruction.mnemonic))
    return [];
  const positions: readonly (0 | 1)[] = width === 8 ? [0] : [0, 1],
    instruction = `/discovery/states/${state.index}/instruction`;
  return positions.flatMap((byte_position) =>
    inputs
      .register({
        state,
        after: false,
        field: byte_position === 0 ? "a_low" : "a_high",
        byte_position,
        role: "bit-input",
        mask: 255,
      })
      .flatMap((subject): GameplayRegisterInput[] =>
        subject.kind !== "input-read"
          ? []
          : [
              {
                input_ref: subject.access_ref,
                input_point_id: subject.at_point_id,
                register: "a",
                byte_position,
                mask: subject.mask,
                relation: "local-register-input",
                source_refs: gameplayReferences(
                  inputs.allocation,
                  "snes-register-input-proof",
                  [subject.access_ref, instruction],
                  subject.source_refs,
                ),
              },
            ],
      ),
  );
}

function memoryFlags(
  state: State,
  fact: GameplayStateChangeFact,
  allocation?: GameplayAllocation,
) {
  if (
    !gameplayMemoryResultOperator(state.instruction.mnemonic) ||
    !snesDataOperation(state.instruction).modify
  )
    return undefined;
  allocation?.reserve(2048, "snes-memory-result-native-flags");
  const ref = `/discovery/states/${state.index}`;
  return captureGameplayMemoryFlags(
    {
      fact,
      mnemonic: state.instruction.mnemonic,
      width_bits: snesGameplayMemoryWidth(state),
      native: {
        c: {
          value: state.instruction.context_after.c,
          source_ref: `${ref}/instruction/context_after/c`,
        },
        z: {
          value: state.facts_after.condition_flags.zero,
          source_ref: `${ref}/facts_after/condition_flags/zero`,
        },
        n: {
          value: state.facts_after.condition_flags.negative,
          source_ref: `${ref}/facts_after/condition_flags/negative`,
        },
      },
    },
    allocation,
  );
}

/** Original write metadata owns roles and coordinates, independently of value knowledge. */
export function snesGameplayStateChangeFacts(
  graph: SnesCodeDiscovery,
  inputs: SnesGameplayInputTrace,
): GameplayStateChangeFact[] {
  inputs.allocation?.reserve(128, "snes-state-change-output");
  const facts: GameplayStateChangeFact[] = [];
  for (const state of graph.states) {
    if (
      state.status !== "decoded" ||
      snesGameplayMemoryPurpose(state) !== "data"
    )
      continue;
    const raw = state.ram_writes
        .map((index) => graph.ram_writes[index]!)
        .filter(
          (write) =>
            write.source.kind !== "stack" &&
            write.source.kind !== "unowned-stack",
        ),
      ref = `/discovery/states/${state.index}`,
      writes: GameplayStateChangeFact["writes"] = [];
    for (const event of snesGameplayWriteEvents(state)) {
      if (event.kind === "invalidation") {
        writes.push({
          write_ref: `${ref}/ram_invalidations/${event.index}`,
          byte_position: null,
          phase: "unclassified",
          certainty: "possible",
        });
        continue;
      }
      const write = graph.ram_writes[event.index]!;
      if (
        write.source.kind === "stack" ||
        write.source.kind === "unowned-stack"
      )
        continue;
      writes.push({
        write_ref: `/discovery/ram_writes/${write.index}`,
        byte_position: position(write.byte_index),
        phase: phase(write.source),
        certainty: write.definite ? "definite" : "possible",
      });
    }
    if (writes.length === 0) continue;
    const operands = operandReads(state, raw),
      register_inputs = registerInputs(state, inputs);
    const referenceCount =
      4 +
      raw.length +
      writes.length +
      (operands?.length ?? 0) +
      register_inputs.reduce(
        (count, input) => count + input.source_refs.length,
        0,
      );
    inputs.allocation?.reserve(
      768 + referenceCount * 64,
      "snes-state-change-proof",
    );
    const fact: GameplayStateChangeFact = {
      point_id: `snes-state:${state.index}`,
      operand_reads: operands,
      register_inputs,
      writes,
      source_refs: [
        `${ref}/instruction`,
        `${ref}/ram_writes`,
        `${ref}/ram_invalidations`,
        `${ref}/data_reads`,
        ...raw.map((write) => `/discovery/ram_writes/${write.index}/source`),
        ...writes.map((write) => write.write_ref),
        ...(operands ?? []).map((read) => read.read_ref),
        ...registerReferences(register_inputs),
      ],
    };
    const flags = memoryFlags(state, fact, inputs.allocation);
    if (flags !== undefined) {
      fact.flags_after = flags;
      fact.source_refs = gameplayReferences(
        inputs.allocation,
        "snes-memory-result-flag-proof",
        fact.source_refs,
        Object.values(flags).map((flag) => flag.source_ref),
      );
    }
    facts.push(fact);
  }
  return facts;
}
function* registerReferences(
  inputs: readonly GameplayRegisterInput[],
): Generator<string> {
  for (const input of inputs) yield* input.source_refs;
}
