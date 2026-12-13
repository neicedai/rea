import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesBits } from "../snesByteBits.js";
import type { SnesDataByte } from "../snesRam.js";
import {
  snesDataOperandWidth,
  snesDataOperation,
} from "../snesOperandWidth.js";
import { snesWrittenConditionMask } from "../snesWrittenConditionMask.js";
import { snesRegisterConditionTarget } from "../snesConditionFlags.js";
import type {
  GameplayCondition,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  snesGameplayMemoryPurpose,
  snesGameplayReadBits,
} from "./snesGameplayAccesses.js";
import type { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import type { GameplayValueFlagOperation } from "./gameplayValueProvenance.js";
import { snesGameplayUnaryTarget } from "./snesGameplayUnaryValues.js";
import {
  gameplayMemoryFlag,
  gameplayMemoryResultOperator,
} from "./gameplayMemoryResult.js";
import {
  snesGameplayMemoryTestWidth,
  type SnesGameplayMemoryTestOrigin,
} from "./snesGameplayMemoryTests.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Flag = GameplayCondition["flag"];
export type SnesGameplayComparisonOrigin = {
  producer: State;
  compared: { width: boolean; operand: SnesBits };
  predicate_refs: string[];
};
export type SnesGameplayOperationOrigin = {
  producer: State;
  operator: GameplayValueFlagOperation["operator"];
  register: "a" | "x" | "y";
  width_bits: 8 | 16;
};
export type SnesGameplayPassiveOrigin = {
  producer: State;
  target: { register: "a" | "x" | "y"; width: boolean };
};
export type SnesGameplayMemoryOrigin = {
  producer: State;
  width_bits: 8 | 16;
  fact: GameplayStateChangeFact;
};
export type SnesGameplayBitOrigin = {
  producer: State;
  width_bits: 8 | 16;
};
type Origin =
  | { kind: "comparison"; origin: SnesGameplayComparisonOrigin }
  | { kind: "operation"; origin: SnesGameplayOperationOrigin }
  | { kind: "passive"; origin: SnesGameplayPassiveOrigin }
  | { kind: "memory"; origin: SnesGameplayMemoryOrigin }
  | { kind: "memory-test"; origin: SnesGameplayMemoryTestOrigin }
  | { kind: "operand-bit"; origin: SnesGameplayBitOrigin };
type Owners = Record<Flag, Origin | null>;
const flags = ["c", "z", "n", "v"] as const;
const empty = (): Owners => ({ c: null, z: null, n: null, v: null });
const stateRef = (index: number) => `/discovery/states/${index}`;

function witnessRefs(read: SnesDataByte, bits: SnesBits | null): string[] {
  if (read.value !== null || bits === null) return [];
  if (
    (read.source === "ram" || read.source === "wram-port") &&
    read.write_index !== null
  )
    return [`/discovery/ram_writes/${read.write_index}/byte_facts`];
  return read.source === "stack" || read.source === "stack-relative"
    ? [`/discovery/stack_bytes/${read.stack_index}`]
    : [];
}

function operand(
  graph: SnesCodeDiscovery,
  producer: State,
  width: boolean,
): { bits: SnesBits; refs: string[] } {
  const ref = stateRef(producer.index),
    retained = producer.facts_after.condition_compare;
  if (retained?.origin_state === producer.index && retained.width === width)
    return {
      bits: retained.operand,
      refs: [`${ref}/facts_after/condition_compare/operand`],
    };
  const immediate =
      producer.instruction.addressing_mode.startsWith("immediate"),
    refs: string[] = [];
  let known_mask = 0,
    value = 0;
  for (let position = 0; position < (width ? 1 : 2); position++) {
    const read = producer.data_reads[position],
      byte = producer.instruction.source_bytes[position + 1],
      bits = immediate
        ? byte === undefined
          ? null
          : { known_mask: 255, value: byte.value }
        : read === undefined
          ? null
          : snesGameplayReadBits(graph, read);
    if (bits !== null) {
      known_mask |= (bits.known_mask & 255) << (position * 8);
      value |= (bits.value & bits.known_mask & 255) << (position * 8);
    }
    if (immediate && byte !== undefined)
      refs.push(`${ref}/instruction/source_bytes/${position + 1}`);
    else if (!immediate && read !== undefined) {
      refs.push(`${ref}/data_reads/${position}`, ...witnessRefs(read, bits));
    }
  }
  return { bits: { known_mask, value }, refs };
}

function comparisonOrigin(
  graph: SnesCodeDiscovery,
  producer: State,
): SnesGameplayComparisonOrigin | null {
  if (!["CMP", "CPX", "CPY"].includes(producer.instruction.mnemonic))
    return null;
  const width = snesDataOperandWidth(producer.instruction).width;
  if (width === null) return null;
  const captured = operand(graph, producer, width),
    ref = stateRef(producer.index);
  return {
    producer,
    compared: { width, operand: captured.bits },
    predicate_refs: [
      ...captured.refs,
      `${ref}/instruction`,
      `${ref}/facts/ram_version`,
      "/discovery/edges",
      "/discovery/roots",
      "/discovery/states",
    ],
  };
}

const passiveWriters = new Set([
  "LDA",
  "LDX",
  "LDY",
  "TAX",
  "TAY",
  "TXY",
  "TYX",
  "TXA",
  "TYA",
  "XBA",
]);

function bitOrigin(state: State): SnesGameplayBitOrigin | null {
  const width = snesDataOperandWidth(state.instruction).width;
  return state.instruction.mnemonic === "BIT" &&
    !state.instruction.addressing_mode.startsWith("immediate") &&
    width !== null &&
    state.data_reads.length === (width ? 1 : 2)
    ? { producer: state, width_bits: width ? 8 : 16 }
    : null;
}

function instructionOrigin(
  graph: SnesCodeDiscovery,
  state: State,
  facts: ReadonlyMap<string, GameplayStateChangeFact> | undefined,
): Origin | null {
  const compared = comparisonOrigin(graph, state);
  if (compared !== null) return { kind: "comparison", origin: compared };
  const bit = bitOrigin(state);
  if (bit !== null) return { kind: "operand-bit", origin: bit };
  const memoryTestWidth = snesGameplayMemoryTestWidth(state);
  if (memoryTestWidth !== null)
    return {
      kind: "memory-test",
      origin: { producer: state, width_bits: memoryTestWidth },
    };
  const { mnemonic } = state.instruction,
    width = snesDataOperandWidth(state.instruction).width;
  if (["ADC", "SBC", "AND", "ORA", "EOR"].includes(mnemonic) && width !== null)
    return {
      kind: "operation",
      origin: {
        producer: state,
        operator: mnemonic as SnesGameplayOperationOrigin["operator"],
        register: "a",
        width_bits: width ? 8 : 16,
      },
    };
  const unary = snesGameplayUnaryTarget(state);
  if (unary !== undefined)
    return { kind: "operation", origin: { producer: state, ...unary } };
  if (
    gameplayMemoryResultOperator(mnemonic) &&
    snesDataOperation(state.instruction).modify &&
    width !== null
  ) {
    const fact = facts?.get(`snes-state:${state.index}`);
    return fact?.flags_after === undefined
      ? null
      : {
          kind: "memory",
          origin: { producer: state, width_bits: width ? 8 : 16, fact },
        };
  }
  if (!passiveWriters.has(mnemonic)) return null;
  const target = snesRegisterConditionTarget(state.instruction);
  return target !== null &&
    (target.register === "a" ||
      target.register === "x" ||
      target.register === "y")
    ? {
        kind: "passive",
        origin: {
          producer: state,
          target: { register: target.register, width: target.width },
        },
      }
    : null;
}

function flagOwnersAfter(
  state: State,
  previous: Owners,
  context: {
    graph: SnesCodeDiscovery;
    frontiers: ReadonlySet<number>;
    facts: ReadonlyMap<string, GameplayStateChangeFact> | undefined;
  },
): Owners {
  if (snesGameplayMemoryPurpose(state) !== "data") return empty();
  const written = snesWrittenConditionMask(state.instruction);
  if (written === null) return empty();
  const owners = { ...previous },
    origin = instructionOrigin(context.graph, state, context.facts);
  for (const [position, flag] of flags.entries()) {
    if ((written & (1 << position)) !== 0) owners[flag] = origin;
    if (
      context.frontiers.has(state.index) &&
      (owners[flag]?.kind === "operation" ||
        owners[flag]?.kind === "passive" ||
        owners[flag]?.kind === "memory" ||
        owners[flag]?.kind === "memory-test" ||
        owners[flag]?.kind === "operand-bit")
    )
      owners[flag] = null;
  }
  return owners;
}

/** Actual per-flag writers survive independently of current values or active constraints. */
export class SnesGameplayFlagOrigins {
  private readonly atState = new Map<number, Owners>();
  constructor(
    graph: SnesCodeDiscovery,
    private readonly path: SnesGameplayLocalPath,
    allocation?: GameplayAllocation,
    memoryFacts?: ReadonlyMap<string, GameplayStateChangeFact>,
  ) {
    allocation?.reserve(
      512 + graph.states.length * 256 + graph.frontiers.length * 64,
      "snes-gameplay-flag-owners",
    );
    const frontiers = new Set(
        graph.frontiers.map((frontier) => frontier.state_index),
      ),
      context = { graph, frontiers, facts: memoryFacts };
    for (const chain of path.chains()) {
      let owners = empty();
      for (const state of chain) {
        owners = flagOwnersAfter(state, owners, context);
        this.atState.set(state.index, owners);
      }
    }
  }
  comparison(state: number, flag: Flag): SnesGameplayComparisonOrigin | null {
    const owner = this.atState.get(state)?.[flag];
    return owner?.kind === "comparison" ? owner.origin : null;
  }
  operation(state: number, flag: Flag): SnesGameplayOperationOrigin | null {
    const owner = this.atState.get(state)?.[flag];
    return owner?.kind === "operation" ? owner.origin : null;
  }
  passive(state: number, flag: Flag): SnesGameplayPassiveOrigin | null {
    const owner = this.atState.get(state)?.[flag];
    return owner?.kind === "passive" &&
      this.path.preservesValues(owner.origin.producer.index, state)
      ? owner.origin
      : null;
  }
  memory(state: number, flag: Flag): SnesGameplayMemoryOrigin | null {
    const owner = this.atState.get(state)?.[flag];
    return owner?.kind === "memory" &&
      gameplayMemoryFlag(owner.origin.fact.flags_after, flag) !== undefined &&
      this.path.preservesValues(owner.origin.producer.index, state)
      ? owner.origin
      : null;
  }
  memoryTest(state: number, flag: Flag): SnesGameplayMemoryTestOrigin | null {
    if (flag !== "z") return null;
    const owner = this.atState.get(state)?.[flag];
    return (owner?.kind === "memory-test" || owner?.kind === "operand-bit") &&
      this.path.preservesValues(owner.origin.producer.index, state)
      ? owner.origin
      : null;
  }
  bit(state: number, flag: Flag): SnesGameplayBitOrigin | null {
    if (flag !== "n" && flag !== "v") return null;
    const owner = this.atState.get(state)?.[flag];
    return owner?.kind === "operand-bit" &&
      this.path.preservesValues(owner.origin.producer.index, state)
      ? owner.origin
      : null;
  }
}
