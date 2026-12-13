import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import {
  snesDataOperandWidth,
  snesDataOperation,
} from "../snesOperandWidth.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import type {
  GameplayValueMemoryTest,
  GameplayValueByte,
} from "./gameplayValueProvenance.js";
import type { SnesGameplayFlagOrigins } from "./snesGameplayFlagOrigins.js";
import type { SnesGameplayInputResolver } from "./snesGameplayInputResolver.js";
import type { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import type { SnesGameplayValueSources } from "./snesGameplayValueSources.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";
import type { GameplayValueBuilder } from "./gameplayValueBuilder.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
export type SnesGameplayMemoryTestOrigin = {
  producer: State;
  width_bits: 8 | 16;
};

export function snesGameplayMemoryTestWidth(state: State): 8 | 16 | null {
  const name = state.instruction.mnemonic,
    width = snesDataOperandWidth(state.instruction).width;
  if (name === "BIT")
    return snesGameplayMemoryPurpose(state) === "data" &&
      width !== null &&
      (state.instruction.addressing_mode === "immediate-m"
        ? state.data_reads.length === 0 &&
          state.instruction.source_bytes.length === (width ? 2 : 3)
        : state.data_reads.length === (width ? 1 : 2))
      ? width
        ? 8
        : 16
      : null;
  return (name === "TSB" || name === "TRB") &&
    snesGameplayMemoryPurpose(state) === "data" &&
    snesDataOperation(state.instruction).modify &&
    width !== null &&
    state.data_reads.length === (width ? 1 : 2)
    ? width
      ? 8
      : 16
    : null;
}

export function snesGameplayMemoryTest(
  state: State,
  allocation?: GameplayAllocation,
  constant?: (value: number, ref: string) => GameplayValueByte,
): GameplayValueMemoryTest | null {
  const width = snesGameplayMemoryTestWidth(state);
  if (width === null) return null;
  allocation?.reserve(3072, "snes-value-memory-test");
  const ref = `/discovery/states/${state.index}`,
    z = {
      value: state.facts_after.condition_flags.zero,
      source_ref: `${ref}/facts_after/condition_flags/zero`,
    },
    common = {
      id: `snes-memory-test:${state.index}`,
      point_id: `snes-state:${state.index}`,
      flags_after: { z },
      source_refs: [
        `${ref}/instruction`,
        `${ref}/context`,
        `${ref}/facts`,
        z.source_ref,
        `${ref}/data_reads/0`,
        ...(width === 8 ? [] : [`${ref}/data_reads/1`]),
      ],
    },
    low = { read_ref: `${ref}/data_reads/0`, byte_position: 0 as const };
  if (state.instruction.mnemonic === "BIT") {
    if (state.instruction.addressing_mode === "immediate-m") {
      if (constant === undefined) return null;
      const low = constant(
        state.instruction.source_bytes[1]!.value,
        `${ref}/instruction/source_bytes/1`,
      );
      const source_refs = [
        ...common.source_refs.slice(0, 4),
        `${ref}/instruction/source_bytes/1`,
        ...(width === 8 ? [] : [`${ref}/instruction/source_bytes/2`]),
      ];
      return width === 8
        ? {
            ...common,
            source_refs,
            width_bits: 8,
            operator: "BIT",
            operand_sources: [low],
          }
        : {
            ...common,
            source_refs,
            width_bits: 16,
            operator: "BIT",
            operand_sources: [
              low,
              constant(
                state.instruction.source_bytes[2]!.value,
                `${ref}/instruction/source_bytes/2`,
              ),
            ],
          };
    }
    return width === 8
      ? { ...common, width_bits: 8, operator: "BIT", operand_reads: [low] }
      : {
          ...common,
          width_bits: 16,
          operator: "BIT",
          operand_reads: [
            low,
            { read_ref: `${ref}/data_reads/1`, byte_position: 1 },
          ],
        };
  }
  return width === 8
    ? { ...common, width_bits: 8, operand_reads: [low] }
    : {
        ...common,
        width_bits: 16,
        operand_reads: [
          low,
          { read_ref: `${ref}/data_reads/1`, byte_position: 1 },
        ],
      };
}

/** One bound registration policy keeps the resolver's original continuity owner. */
export function bindSnesMemoryTest(
  path: SnesGameplayLocalPath,
  values: SnesGameplayValueSources,
) {
  return (state: State, origin: SnesGameplayMemoryTestOrigin): boolean =>
    path.preservesValues(origin.producer.index, state.index) &&
    values.memoryTestCondition(state, origin.producer);
}

/** Preserve the legacy condition unchanged; the independent root supplies its missing proof. */
export function bindSnesGameplayMemoryTest(
  state: State,
  query: {
    flag: GameplayCondition["flag"];
    origins: Pick<SnesGameplayFlagOrigins, "memoryTest">;
    inputs: Pick<SnesGameplayInputResolver, "memoryTestCondition">;
  },
): void {
  const origin = query.origins.memoryTest(state.index, query.flag);
  if (origin !== null) query.inputs.memoryTestCondition(state, origin);
}

/** Selected BIT inputs are queried after every pre-existing finish pass. */
export class SnesGameplayBitTestInputs {
  private readonly pending: Set<State>;
  constructor(
    private readonly allocation: GameplayAllocation | undefined,
    private readonly constant: (
      state: State,
      value: number,
      ref: string,
    ) => GameplayValueByte,
  ) {
    allocation?.reserve(256, "snes-bit-test-requests");
    this.pending = new Set();
  }
  capture(state: State): GameplayValueMemoryTest | null {
    const test = snesGameplayMemoryTest(state, this.allocation, (value, ref) =>
      this.constant(state, value, ref),
    );
    if (
      test !== null &&
      state.instruction.mnemonic === "BIT" &&
      !this.pending.has(state)
    ) {
      this.allocation?.reserve(128, "snes-bit-test-request");
      this.pending.add(state);
    }
    return test;
  }
  retain(
    builder: GameplayValueBuilder,
    source: (state: State, field: "a_low" | "a_high") => GameplayValueByte,
  ): void {
    for (const state of this.pending) {
      const width = snesGameplayMemoryTestWidth(state);
      if (width === null) continue;
      this.allocation?.reserve(2048, "snes-bit-register-operand");
      const ref = `/discovery/states/${state.index}`,
        common = {
          point_id: `snes-state:${state.index}`,
          register: "a" as const,
          source_refs: [`${ref}/instruction`, `${ref}/context`, `${ref}/facts`],
        },
        low = source(state, "a_low");
      builder.memoryRegisterOperand(
        width === 8
          ? { ...common, width_bits: 8, sources: [low] }
          : {
              ...common,
              width_bits: 16,
              sources: [low, source(state, "a_high")],
            },
      );
    }
  }
}
