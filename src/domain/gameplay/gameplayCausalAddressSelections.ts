import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayCausalSlice } from "./gameplayCausalSlice.js";
import {
  GameplayCausalAncestry,
  gameplayCausalKey,
} from "./gameplayCausalAncestry.js";

/** Preserve selected address dependencies without promoting them into updates. */
export function gameplayCausalAddressReach(
  ancestry: GameplayCausalAncestry,
  result: GameplayCausalSlice,
  selection: { roots: readonly string[]; updated: ReadonlySet<string> },
  allocation?: GameplayAllocation,
) {
  const { roots, updated } = selection;
  allocation?.reserve(
    512 + result.address_selections.length * 192 + updated.size * 64,
    "causal-address-reach",
  );
  const addresses = new Set(
      result.address_selections.map((selection) =>
        gameplayCausalKey("address", selection.id, allocation),
      ),
    ),
    selected = ancestry.useDependencies(roots, addresses),
    nodes = new Set(updated),
    numericRoots = new Set<string>();
  for (const key of selected.nodes) {
    allocation?.reserve(64, "causal-address-retained");
    nodes.add(key);
  }
  for (const root of roots)
    if (nodes.has(root)) {
      allocation?.reserve(64, "causal-address-numeric-root");
      numericRoots.add(root);
    }
  return {
    nodes,
    data: ancestry.dependencies(numericRoots, addresses),
    address: ancestry.dependencies(addresses),
  };
}

export function gameplayCausalAddressRoleQuery(
  result: GameplayCausalSlice,
  allocation?: GameplayAllocation,
): {
  address_node_ids?: ReadonlySet<string>;
  address_reads?: readonly GameplayCausalSlice["address_reads"][number][];
  data_node_ids?: ReadonlySet<string>;
} {
  allocation?.reserve(128, "causal-address-role-query");
  return result.address_selections.length === 0
    ? {}
    : {
        address_node_ids: result.address_node_ids,
        address_reads: result.cyclic ? [] : result.address_reads,
        data_node_ids: result.data_node_ids,
      };
}

/** A real read can participate in both roles; no source values are recomputed. */
export function gameplayCausalAddressRoles(
  result: GameplayCausalSlice,
  reach: { data: ReadonlySet<string>; address: ReadonlySet<string> },
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    512 + (result.value_nodes.length + result.value_inputs.length) * 256,
    "causal-address-roles",
  );
  const data = new Set<string>(),
    address = new Set<string>(),
    dataReads = new Set<string>(),
    addressReads = new Set<string>();
  for (const node of result.value_nodes) {
    const key = gameplayCausalKey("value", node.id, allocation);
    if (reach.data.has(key)) {
      data.add(node.id);
      if (node.kind === "read") dataReads.add(node.read_ref);
    }
    if (reach.address.has(key)) {
      address.add(node.id);
      if (node.kind === "read") addressReads.add(node.read_ref);
    }
  }
  result.data_node_ids = data;
  result.address_node_ids = address;
  allocation?.reserve(
    256 + (result.address_inputs.length + result.value_inputs.length) * 128,
    "causal-pointer-input-roles",
  );
  const inputs = new Map(
    result.address_inputs.map((read) => [read.source_ref, read]),
  );
  for (const read of result.value_inputs)
    if (addressReads.has(read.source_ref)) inputs.set(read.source_ref, read);
  result.address_inputs = [...inputs.values()];
  result.value_inputs = result.value_inputs.filter((read) =>
    dataReads.has(read.source_ref),
  );
}
