import { isDeepStrictEqual } from "node:util";
import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { GameplayStoredResultHistory } from "./gameplayStoredResultHistory.js";
import type {
  GameplayValueByte,
  GameplayValueComparison,
  GameplayValueNode,
  GameplayValueStore,
} from "./gameplayValueProvenance.js";

type Clues = Pick<
  CartridgeGameplayReport,
  "memory_accesses" | "state_changes" | "value_provenance"
>;
type RegisterStore = Extract<GameplayValueStore, { register: string }>;
export type StoredValuePath = {
  source: GameplayValueByte;
  shared: GameplayValueByte;
  next: StoredValuePath | null;
};
export type StoredResultBinding = {
  store: RegisterStore;
  write: GameplayValueStore["writes"][number];
  effect: GameplayEffect;
  path: StoredValuePath;
};
type Context = {
  paths: ValuePaths;
  nes: boolean;
  allocation: GameplayAllocation | undefined;
};
export type GameplayStoredResultIndex = {
  readonly nodes: ReadonlyMap<string, GameplayValueNode>;
  readonly paths: ValuePaths;
  readonly stores: ReadonlyMap<string, readonly StoredResultBinding[]>;
  readonly bindings: readonly StoredResultBinding[];
  readonly order: GameplayStoredResultHistory;
  readonly nes: boolean;
  readonly allocation: GameplayAllocation | undefined;
  readonly comparisons: readonly GameplayValueComparison[];
};

/** Transport preserves identity; operations, reads and literals are distinct original results. */
class ValuePaths {
  private readonly cache = new Map<string, StoredValuePath | null>();
  constructor(
    readonly nodes: ReadonlyMap<string, GameplayValueNode>,
    private readonly allocation?: GameplayAllocation,
  ) {}
  key(source: GameplayValueByte): string {
    this.allocation?.reserve(
      64 + source.node_id.length * 2,
      "stored-result-value-key",
    );
    return `${source.byte_position}:${source.node_id}`;
  }
  identity(source: GameplayValueByte): StoredValuePath | null {
    this.allocation?.reserve(256, "stored-result-value-walk");
    const pending: { source: GameplayValueByte; key: string }[] = [],
      seen = new Set<string>();
    let cursor = source,
      result: StoredValuePath | null = null;
    for (;;) {
      const key = this.key(cursor);
      if (this.cache.has(key)) {
        result = this.cache.get(key)!;
        break;
      }
      const node = this.nodes.get(cursor.node_id);
      if (
        node === undefined ||
        cursor.byte_position >= node.width_bits / 8 ||
        node.kind === "unknown" ||
        seen.has(key)
      )
        break;
      this.allocation?.reserve(320, "stored-result-value-step");
      seen.add(key);
      if (node.kind !== "transport") {
        result = { source: cursor, shared: cursor, next: null };
        this.cache.set(key, result);
        break;
      }
      pending.push({ source: cursor, key });
      cursor = node.source;
    }
    for (let index = pending.length - 1; index >= 0; index--) {
      const item = pending[index]!;
      if (result !== null) {
        this.allocation?.reserve(192, "stored-result-value-link");
        result = { source: item.source, shared: result.shared, next: result };
      }
      this.cache.set(item.key, result);
    }
    return result;
  }
  materialize(path: StoredValuePath): GameplayValueByte[] {
    let count = 0;
    for (
      let cursor: StoredValuePath | null = path;
      cursor !== null;
      cursor = cursor.next
    )
      count++;
    this.allocation?.reserve(128 + count * 128, "stored-result-value-path");
    const result: GameplayValueByte[] = [];
    for (
      let cursor: StoredValuePath | null = path;
      cursor !== null;
      cursor = cursor.next
    )
      result.push(cursor.source);
    return result;
  }
  *references(path: StoredValuePath): Generator<string> {
    for (
      let cursor: StoredValuePath | null = path;
      cursor !== null;
      cursor = cursor.next
    )
      yield* this.nodes.get(cursor.source.node_id)!.source_refs;
  }
}

function indices(clues: Clues, allocation?: GameplayAllocation) {
  allocation?.reserve(
    1536 +
      ((clues.value_provenance?.nodes.length ?? 0) +
        clues.memory_accesses.length +
        clues.state_changes.length) *
        256,
    "stored-result-indices",
  );
  const nodes = new Map<string, GameplayValueNode>(),
    effects = new Map<string, GameplayEffect>(),
    accesses = new Map<string, GameplayAccess>();
  for (const node of clues.value_provenance?.nodes ?? []) {
    if (nodes.has(node.id))
      throw new TypeError(`Duplicate stored-result value ${node.id}`);
    nodes.set(node.id, node);
  }
  for (const effect of clues.state_changes) {
    if (effects.has(effect.point.id))
      throw new TypeError(`Duplicate stored-result effect ${effect.point.id}`);
    effects.set(effect.point.id, effect);
  }
  for (const access of clues.memory_accesses) {
    if (accesses.has(access.source_ref))
      throw new TypeError(
        `Duplicate stored-result access ${access.source_ref}`,
      );
    accesses.set(access.source_ref, access);
  }
  return { nodes, effects, accesses };
}

function actualStore(
  store: RegisterStore,
  write: GameplayValueStore["writes"][number],
  index: ReturnType<typeof indices>,
  nes: boolean,
) {
  const effect = index.effects.get(store.point_id),
    actual = index.accesses.get(write.write_ref),
    stored = effect?.writes.find(
      (access) => access.source_ref === write.write_ref,
    ),
    fact = effect?.write_facts.find(
      (item) => item.write_ref === write.write_ref,
    );
  return effect?.operation === "store" &&
    effect.point.mnemonic === `ST${store.register.toUpperCase()}` &&
    actual?.kind === "write" &&
    actual.purpose === "data" &&
    actual.point_id === store.point_id &&
    actual.space === (nes ? "nes-ram" : "snes-wram") &&
    actual.address !== null &&
    isDeepStrictEqual(actual, stored) &&
    fact?.certainty === "definite" &&
    fact.phase === "store" &&
    fact.byte_position === write.byte_position &&
    (write.byte_position === 0 || effect.width_bits === 16)
    ? effect
    : null;
}

function storedIndex(
  clues: Clues,
  index: ReturnType<typeof indices>,
  { paths, nes, allocation }: Context,
) {
  allocation?.reserve(384, "stored-result-store-index");
  const result = new Map<string, StoredResultBinding[]>(),
    bindings: StoredResultBinding[] = [],
    writes = new Set<string>();
  for (const store of clues.value_provenance?.stores ?? []) {
    // Literal writes have no surviving register value to bind to a comparison.
    if ("source_kind" in store) continue;
    for (const write of store.writes) {
      allocation?.reserve(320, "stored-result-store-binding");
      if (writes.has(write.write_ref))
        throw new TypeError(`Duplicate stored-result write ${write.write_ref}`);
      writes.add(write.write_ref);
      const effect = actualStore(store, write, index, nes),
        path = paths.identity(write.source);
      if (effect === null || path === null) continue;
      const key = paths.key(path.shared),
        group = result.get(key) ?? [];
      const binding = { store, write, effect, path };
      group.push(binding);
      bindings.push(binding);
      result.set(key, group);
    }
  }
  return { stores: result, bindings };
}

function comparisons(
  values: readonly GameplayValueComparison[],
  allocation: GameplayAllocation | undefined,
) {
  const seen = new Set<string>();
  for (const comparison of values) {
    allocation?.reserve(256, "stored-result-comparison");
    if (seen.has(comparison.id))
      throw new TypeError(
        `Duplicate stored-result comparison ${comparison.id}`,
      );
    seen.add(comparison.id);
  }
  return values;
}

/** One source-qualified normalization owns shared identity paths, bindings and actual order. */
export function createGameplayStoredResultIndex(
  source: GameplaySource,
  clues: Clues,
  allocation?: GameplayAllocation,
): GameplayStoredResultIndex | null {
  const value = clues.value_provenance;
  if (
    value === undefined ||
    value.stores.length === 0 ||
    (value.comparisons?.length ?? 0) === 0
  )
    return null;
  const nes =
      source.platform === "nes" && source.operation === "trace_nes_code",
    snes =
      source.platform === "snes" && source.operation === "discover_snes_code";
  if (
    (!nes && !snes) ||
    (value.qualification === "conditional-trace-register-value") !== nes
  )
    return null;
  const index = indices(clues, allocation),
    paths = new ValuePaths(index.nodes, allocation),
    stored = storedIndex(clues, index, { paths, nes, allocation }),
    order = new GameplayStoredResultHistory(source, allocation);
  return {
    nodes: index.nodes,
    paths,
    stores: stored.stores,
    bindings: stored.bindings,
    order,
    nes,
    allocation,
    comparisons: comparisons(value.comparisons ?? [], allocation),
  };
}
