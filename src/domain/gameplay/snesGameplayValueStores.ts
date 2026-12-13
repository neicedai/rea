import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import type {
  GameplayValueByte,
  GameplayValueStore,
} from "./gameplayValueProvenance.js";
import {
  snesGameplayStateRef as stateRef,
  type SnesGameplayInputState as State,
} from "./snesGameplayInputValue.js";

type Owner = {
  builder: GameplayValueBuilder;
  allows: (state: State) => boolean;
  value: (state: State, field: SnesRegisterByte) => GameplayValueByte;
  allocation: GameplayAllocation | undefined;
};
function registerStores(graph: SnesCodeDiscovery, state: State, owner: Owner) {
  for (const register of ["a", "x", "y"] as const) {
    const writes: GameplayValueStore["writes"] = [];
    for (const index of state.ram_writes) {
      const write = graph.ram_writes[index]!;
      if (
        !write.definite ||
        write.source.kind !== "register" ||
        write.source.register !== register ||
        (write.byte_index !== 0 && write.byte_index !== 1)
      )
        continue;
      writes.push({
        write_ref: `/discovery/ram_writes/${index}`,
        byte_position: write.byte_index,
        source: owner.value(state, `${register}_${write.source.part}`),
      });
    }
    if (writes.length === 0) continue;
    owner.allocation?.reserve(2048, "snes-value-store");
    owner.builder.store({
      point_id: `snes-state:${state.index}`,
      register,
      writes,
      source_refs: [
        `${stateRef(state.index)}/instruction`,
        `${stateRef(state.index)}/context`,
        `${stateRef(state.index)}/facts`,
        `${stateRef(state.index)}/ram_writes`,
        ...writes.map((write) => write.write_ref),
      ],
    });
  }
}
function literalStore(graph: SnesCodeDiscovery, state: State, owner: Owner) {
  if (
    !state.ram_writes.some((index) => {
      const write = graph.ram_writes[index]!;
      return (
        write.definite &&
        write.source.kind === "zero" &&
        (write.byte_index === 0 || write.byte_index === 1)
      );
    })
  )
    return;
  owner.allocation?.reserve(1024, "snes-value-literal-store-context");
  const writes: GameplayValueStore["writes"] = [],
    source_refs = [
      `${stateRef(state.index)}/instruction`,
      `${stateRef(state.index)}/context`,
      `${stateRef(state.index)}/facts`,
      `${stateRef(state.index)}/ram_writes`,
    ];
  for (const index of state.ram_writes) {
    const write = graph.ram_writes[index]!;
    if (
      !write.definite ||
      write.source.kind !== "zero" ||
      (write.byte_index !== 0 && write.byte_index !== 1)
    )
      continue;
    owner.allocation?.reserve(2048, "snes-value-literal-store-byte");
    const write_ref = `/discovery/ram_writes/${index}`,
      proof = `${write_ref}/source`,
      source = owner.builder.add({
        id: `snes-value:literal-zero:${state.index}:${proof}`,
        kind: "constant",
        width_bits: 8,
        point_id: `snes-state:${state.index}`,
        value: 0,
        source_refs: [`${stateRef(state.index)}/instruction`, proof],
      });
    writes.push({ write_ref, byte_position: write.byte_index, source });
    source_refs.push(write_ref, proof);
  }
  if (writes.length === 0) return;
  owner.allocation?.reserve(2048, "snes-value-literal-store");
  writes.sort((left, right) => left.byte_position - right.byte_position);
  owner.builder.store({
    point_id: `snes-state:${state.index}`,
    source_kind: "literal-zero",
    writes,
    source_refs,
  });
}

/** Register sources retain their original queries; literal sources come only from native zero writes. */
export function snesGameplayValueStores(
  graph: SnesCodeDiscovery,
  owner: Owner,
): void {
  for (const state of graph.states) {
    if (state.status !== "decoded" || !owner.allows(state)) continue;
    owner.allocation?.reserve(
      512 + state.ram_writes.length * 192,
      "snes-value-store-inputs",
    );
    registerStores(graph, state, owner);
    literalStore(graph, state, owner);
  }
}
