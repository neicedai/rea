import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesRamWrite } from "../snesRam.js";
import type {
  GameplayInputBitLink,
  GameplayInputPairLink,
  GameplayInputStateLink,
} from "./cartridgeGameplay.js";
import { gameplayInputPairTruthTables } from "./gameplayInputPairs.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import {
  snesGameplayInputReferenceValues,
  snesGameplayStateRef,
  type SnesGameplayInputByte as Byte,
  type SnesGameplayInputState as State,
} from "./snesGameplayInputValue.js";

type Store = {
  write_ref: string;
  write_point_id: string;
  space: "snes-wram";
  address: number;
};
type Context = {
  store: Store;
  byte_position: 0 | 1;
  anchors: readonly string[];
};
type Links = {
  copies: GameplayInputStateLink[];
  bits: GameplayInputBitLink[];
  pairs: GameplayInputPairLink[];
};

/** One owner materializes old byte copies and new bit functions from the same values. */
class SnesGameplayInputLinks {
  readonly links: Links;
  constructor(private readonly inputs: SnesGameplayInputTrace) {
    inputs.allocation?.reserve(3 * 128, "snes-input-link-output");
    this.links = { copies: [], bits: [], pairs: [] };
  }
  record(state: State, write: SnesRamWrite): void {
    if (
      write.state_index !== state.index ||
      !write.definite ||
      write.source.kind !== "register" ||
      (write.byte_index !== 0 && write.byte_index !== 1)
    )
      return;
    const write_ref = `/discovery/ram_writes/${write.index}`,
      state_ref = snesGameplayStateRef(state.index),
      query = {
        state,
        after: false,
        field: `${write.source.register}_${write.source.part}` as const,
        byte_position:
          write.source.part === "low" ? (0 as const) : (1 as const),
        role: "result" as const,
        mask: 255,
      },
      value = this.inputs.byte(query),
      subjects = this.inputs.register(query),
      context: Context = {
        store: {
          write_ref,
          write_point_id: `snes-state:${state.index}`,
          space: "snes-wram",
          address: write.ram_offset,
        },
        byte_position: write.byte_index,
        anchors: [
          write_ref,
          state_ref,
          `${write_ref}/source`,
          `${state_ref}/instruction`,
          `${state_ref}/facts/ram_version`,
          `${state_ref}/facts_after/ram_version`,
        ],
      };
    for (const subject of subjects) {
      if (subject.kind !== "input-read") continue;
      this.inputs.allocation?.reserve(512, "snes-input-store-link");
      this.links.copies.push({
        ...context.store,
        input_ref: subject.access_ref,
        input_point_id: subject.at_point_id,
        ...(subject.mask === null
          ? { relation: "local-copy" as const, mask: null }
          : { relation: "local-masked-copy" as const, mask: subject.mask }),
        source_refs: gameplayReferences(
          this.inputs.allocation,
          "snes-input-store-proof",
          subject.source_refs,
          context.anchors,
        ),
      });
    }
    this.functions(value, context);
  }
  private functions(
    value: Byte,
    { store, byte_position, anchors }: Context,
  ): void {
    for (const [target_bit, bit] of value.bits.entries()) {
      const direct = this.inputs.expressions.inputSource(bit.expression),
        inverted =
          direct === null
            ? this.inputs.expressions.inputSource(
                this.inputs.expressions.invert(bit.expression),
              )
            : null,
        source = direct ?? inverted;
      if (source !== null && (bit.transformed || inverted !== null)) {
        this.inputs.allocation?.reserve(640, "snes-input-bit-link");
        this.links.bits.push({
          ...store,
          byte_position,
          input_ref: source.access_ref,
          input_point_id: `snes-state:${source.state}`,
          source_bit: source.bit,
          target_bit,
          relation:
            inverted === null
              ? "local-path-bit-copy"
              : "local-path-bit-inversion",
          source_refs: gameplayReferences(
            this.inputs.allocation,
            "snes-input-bit-proof",
            anchors,
            snesGameplayInputReferenceValues(this.inputs.allocation, bit.proof),
          ),
        });
      }
      const pair = this.inputs.expressions.pair(bit.expression),
        truth_table = gameplayInputPairTruthTables.find(
          (table) => table === pair?.truth_table,
        );
      if (pair !== null && truth_table !== undefined) {
        this.inputs.allocation?.reserve(768, "snes-input-pair-link");
        this.links.pairs.push({
          ...store,
          byte_position,
          earlier_input_ref: pair.earlier.access_ref,
          earlier_input_point_id: `snes-state:${pair.earlier.state}`,
          earlier_source_bit: pair.earlier.bit,
          later_input_ref: pair.later.access_ref,
          later_input_point_id: `snes-state:${pair.later.state}`,
          later_source_bit: pair.later.bit,
          target_bit,
          truth_table,
          relation: "local-path-bit-function",
          source_refs: gameplayReferences(
            this.inputs.allocation,
            "snes-input-pair-proof",
            anchors,
            snesGameplayInputReferenceValues(this.inputs.allocation, bit.proof),
          ),
        });
      }
    }
  }
}

/** Input links belong to definite physical register stores, never neighboring writes. */
export function snesGameplayInputLinks(
  graph: SnesCodeDiscovery,
  inputs: SnesGameplayInputTrace,
): Links {
  const producer = new SnesGameplayInputLinks(inputs);
  for (const state of graph.states) {
    if (
      state.status !== "decoded" ||
      snesGameplayMemoryPurpose(state) !== "data"
    )
      continue;
    for (const index of state.ram_writes) {
      const write = graph.ram_writes[index];
      if (write !== undefined) producer.record(state, write);
    }
  }
  return producer.links;
}
