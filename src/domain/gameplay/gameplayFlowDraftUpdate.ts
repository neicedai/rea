import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import {
  gameplayValueStoreMnemonic,
  type GameplayValueByte,
  type GameplayValueStore,
  type GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import {
  gameplayValueRecipe,
  type GameplayValueRecipe,
  type GameplayValueRecipeByte,
} from "./gameplayValueRecipes.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

type Query = Omit<GameplayPlayGuideOwnerQuery, "owner">;
type Fact = GameplayEffect["write_facts"][number];
type InputWrite = { write: GameplayAccess; write_byte_position: 0 | 1 | null };
export type GameplayFlowDraftUpdateReason =
  | "unmatched-write"
  | "write-out-of-scope"
  | "uncertain-write"
  | "unclassified-phase"
  | "unknown-byte-position"
  | "store-target-before-unknown"
  | "missing-operand"
  | "ambiguous-operand"
  | "operand-out-of-scope"
  | "operand-space-mismatch";
export type GameplayFlowDraftUpdateBefore =
  | { kind: "same-cell"; read: GameplayAccess }
  | { kind: "operand"; read: GameplayAccess }
  | { kind: "unknown"; reason: GameplayFlowDraftUpdateReason };
export type GameplayFlowDraftUpdateWrite = {
  write: GameplayAccess;
  byte_position: 0 | 1 | null;
  phase: Fact["phase"] | null;
  before: GameplayFlowDraftUpdateBefore;
};
export type GameplayFlowDraftUpdateSave = {
  store: GameplayValueStore;
  qualification: GameplayValueProvenance["qualification"] | null;
  mappings: readonly {
    write: GameplayAccess;
    byte_position: 0 | 1;
    source: GameplayValueByte;
    output: GameplayValueRecipeByte;
  }[];
  recipe: GameplayValueRecipe;
};
export type GameplayFlowDraftUpdate = {
  effect: GameplayEffect;
  width_bits: GameplayEffect["width_bits"];
  writes: readonly GameplayFlowDraftUpdateWrite[];
  saves: readonly GameplayFlowDraftUpdateSave[];
};
type Slot = {
  item: GameplayFlowDraftUpdateWrite;
  fact: Fact | null;
  trusted: boolean;
};
const unknown = (
  reason: GameplayFlowDraftUpdateReason,
): GameplayFlowDraftUpdateBefore => ({ kind: "unknown", reason });

function normalize(original: Query): Query {
  const allocation = original.allocation ?? original.labels.allocation;
  if (
    original.allocation === allocation &&
    original.labels.allocation === allocation
  )
    return original;
  allocation?.reserve(256, "flow-update-query");
  return {
    ...original,
    allocation,
    labels:
      original.labels.allocation === allocation
        ? original.labels
        : { ...original.labels, allocation },
  };
}

function operandBefore(
  effect: GameplayEffect,
  fact: Fact,
  write: GameplayAccess,
  query: Query,
): GameplayFlowDraftUpdateBefore {
  if (fact.byte_position === null) return unknown("unknown-byte-position");
  query.allocation?.reserve(
    128 + (effect.operand_reads?.length ?? 0) * 64,
    "flow-update-operand",
  );
  const operands =
    effect.operand_reads?.filter(
      (item) => item.byte_position === fact.byte_position,
    ) ?? [];
  if (operands.length === 0) return unknown("missing-operand");
  if (operands.length !== 1) return unknown("ambiguous-operand");
  const ref = operands[0]!.read_ref,
    read = query.index.accesses.get(ref);
  if (
    read?.kind !== "read" ||
    read.source_ref !== ref ||
    read.purpose !== "data" ||
    read.point_id !== effect.point.id ||
    !query.scope.has(read.point_id)
  )
    return unknown("operand-out-of-scope");
  if (read.space !== write.space) return unknown("operand-space-mismatch");
  return {
    kind:
      read.address !== null &&
      write.address !== null &&
      read.address === write.address
        ? "same-cell"
        : "operand",
    read,
  };
}

function originalWrite(
  effect: GameplayEffect,
  write: GameplayAccess,
  query: Query,
) {
  return (
    query.index.accesses.get(write.source_ref) === write &&
    write.kind === "write" &&
    write.purpose === "data" &&
    write.point_id === effect.point.id &&
    (write.space === "nes-ram" || write.space === "snes-wram") &&
    effect.writes.some(
      (item) =>
        item.source_ref === write.source_ref &&
        item.point_id === write.point_id &&
        item.kind === write.kind &&
        item.purpose === write.purpose &&
        item.space === write.space &&
        item.address === write.address,
    )
  );
}

function slot(effect: GameplayEffect, input: InputWrite, query: Query): Slot {
  const { write, write_byte_position } = input;
  query.allocation?.reserve(
    256 + effect.write_facts.length * 64,
    "flow-update-write",
  );
  const facts = effect.write_facts.filter(
      (fact) => fact.write_ref === write.source_ref,
    ),
    fact = facts.length === 1 ? facts[0]! : null;
  let before = unknown("unmatched-write"),
    trusted = false;
  if (!query.scope.has(write.point_id)) before = unknown("write-out-of-scope");
  else if (
    originalWrite(effect, write, query) &&
    fact !== null &&
    fact.byte_position === write_byte_position &&
    (fact.byte_position !== 1 || effect.width_bits === 16)
  ) {
    if (fact.certainty !== "definite") before = unknown("uncertain-write");
    else if (fact.phase !== "store" && fact.phase !== "rmw-result")
      before = unknown("unclassified-phase");
    else {
      trusted = true;
      before =
        fact.phase === "store"
          ? unknown("store-target-before-unknown")
          : operandBefore(effect, fact, write, query);
    }
  }
  return {
    item: {
      write,
      byte_position: write_byte_position,
      phase: fact?.phase ?? null,
      before,
    },
    fact,
    trusted,
  };
}

type StoreMapping = {
  store: GameplayValueStore;
  write: GameplayAccess;
  byte_position: 0 | 1;
  source: GameplayValueByte;
};
function mapping(
  effect: GameplayEffect,
  value: Slot,
  stores: readonly GameplayValueStore[],
  query: Query,
): StoreMapping | null {
  if (
    !value.trusted ||
    value.fact?.phase !== "store" ||
    value.fact.byte_position === null ||
    effect.operation !== "store" ||
    effect.point.kind !== "instruction"
  )
    return null;
  query.allocation?.reserve(
    128 + stores.length * 128,
    "flow-update-store-selection",
  );
  let selected: StoreMapping | null = null;
  for (const store of stores) {
    if (
      store.point_id !== effect.point.id ||
      effect.point.mnemonic !== gameplayValueStoreMnemonic(store)
    )
      continue;
    for (const original of store.writes) {
      if (
        original.write_ref !== value.item.write.source_ref ||
        original.byte_position !== value.fact.byte_position ||
        (original.byte_position === 1 && effect.width_bits !== 16)
      )
        continue;
      if (selected !== null) return null;
      selected = {
        store,
        write: value.item.write,
        byte_position: original.byte_position,
        source: original.source,
      };
    }
  }
  return selected;
}

function saves(
  effect: GameplayEffect,
  slots: readonly Slot[],
  query: Query,
): GameplayFlowDraftUpdateSave[] {
  const stores = query.index.value_stores?.get(effect.point.id) ?? [];
  query.allocation?.reserve(
    256 + (stores.length + slots.length) * 192,
    "flow-update-saves",
  );
  const groups = new Map<GameplayValueStore, StoreMapping[]>();
  for (const value of slots) {
    const selected = mapping(effect, value, stores, query);
    if (selected === null) continue;
    const group = groups.get(selected.store) ?? [];
    group.push(selected);
    groups.set(selected.store, group);
  }
  const result: GameplayFlowDraftUpdateSave[] = [];
  for (const [store, mappings] of groups) {
    query.allocation?.reserve(
      256 + mappings.length * 256,
      "flow-update-save-recipe",
    );
    const recipe = gameplayValueRecipe(
      mappings.map((item) => item.source),
      query,
    );
    result.push({
      store,
      qualification: query.index.value_qualification ?? null,
      recipe,
      mappings: mappings.map(({ write, byte_position, source }, index) => ({
        write,
        byte_position,
        source,
        output: recipe.outputs[index]!,
      })),
    });
  }
  return result;
}

/** Describe only the original event's physical operands or exact register-store provenance. */
export function projectGameplayFlowDraftUpdate(
  effect: GameplayEffect,
  writes: readonly InputWrite[],
  original: Query,
): GameplayFlowDraftUpdate | null {
  const query = normalize(original);
  query.allocation?.reserve(
    256 + effect.point.id.length * 2 + writes.length * 192,
    "flow-update",
  );
  if (
    !query.scope.has(effect.point.id) ||
    query.index.effects.get(gameplayEffectId(effect.point.id)) !== effect
  )
    return null;
  const slots = writes.map((write) => slot(effect, write, query));
  if (!slots.some((value) => value.trusted)) return null;
  return {
    effect,
    width_bits: effect.width_bits,
    writes: slots.map((value) => value.item),
    saves: saves(effect, slots, query),
  };
}
