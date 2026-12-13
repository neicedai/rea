import type { GameplayCausalClues } from "./gameplayCausalSlice.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueNode,
  GameplayValueStore,
  GameplayValueProvenance,
  GameplayValueByte,
  GameplayValueCondition,
  GameplayValueComparison,
  GameplayAddressSelection,
  GameplayValueRegisterResult,
  GameplayIndirectAddressSelection,
  GameplayMemoryRegisterOperand,
  GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";
import { gameplayValueNodeInputs } from "./gameplayValueProvenance.js";

/** Index canonical identities once; each scoped slice owns its own walk. */
export class GameplayCausalValues {
  readonly nodes = new Map<string, GameplayValueNode>();
  readonly conditions = new Map<string, GameplayValueCondition>();
  readonly comparisons = new Map<string, GameplayValueComparison>();
  readonly registerResults = new Map<string, GameplayValueRegisterResult>();
  readonly memoryRegisterOperands = new Map<
    string,
    GameplayMemoryRegisterOperand
  >();
  readonly memoryTests = new Map<string, GameplayValueMemoryTest>();
  readonly addressSelections = new Map<string, GameplayAddressSelection>();
  readonly pointerReads = new Map<
    string,
    {
      selection: GameplayIndirectAddressSelection;
      pointer: GameplayIndirectAddressSelection["pointer"]["reads"][number];
    }
  >();
  readonly addressReads = new Map<string, GameplayAddressSelection>();
  readonly stores = new Map<
    string,
    { store: GameplayValueStore; source: GameplayValueStore["writes"][number] }
  >();
  readonly inputs: ReadonlySet<string>;
  readonly qualification: GameplayValueProvenance["qualification"] | undefined;
  readonly source: GameplayCausalClues["source"];
  private readonly useful = new Map<string, boolean>();
  constructor(
    clues: GameplayCausalClues,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      256 + (clues.input_candidates?.length ?? 0) * 128,
      "causal-value-input-index",
    );
    this.inputs = new Set(
      clues.input_candidates?.map((input) => input.access_ref),
    );
    this.qualification = clues.value_provenance?.qualification;
    this.source = clues.source;
    this.indexConditions(clues.value_provenance?.conditions);
    this.indexComparisons(clues.value_provenance?.comparisons);
    this.indexRegisterResults(clues.value_provenance?.register_results);
    this.indexMemoryTests(clues.value_provenance?.memory_tests);
    this.indexMemoryRegisterOperands(
      clues.value_provenance?.memory_register_operands,
    );
    this.indexAddressSelections(clues.value_provenance?.address_selections);
    for (const node of clues.value_provenance?.nodes ?? []) {
      if (this.nodes.has(node.id))
        throw new TypeError(`Duplicate causal value ${node.id}`);
      allocation?.reserve(192 + node.id.length * 2, "causal-value-node-index");
      this.nodes.set(node.id, node);
    }
    this.indexStores(clues.value_provenance?.stores);
  }
  private indexMemoryTests(tests: readonly GameplayValueMemoryTest[] = []) {
    for (const test of tests) {
      this.allocation?.reserve(
        256 + test.id.length * 2,
        "causal-memory-test-index",
      );
      if (this.memoryTests.has(test.id))
        throw new TypeError(`Duplicate causal memory test ${test.id}`);
      this.memoryTests.set(test.id, test);
    }
  }
  private indexMemoryRegisterOperands(
    records: readonly GameplayMemoryRegisterOperand[] = [],
  ) {
    for (const record of records) {
      if (this.memoryRegisterOperands.has(record.point_id))
        throw new TypeError(
          `Duplicate causal memory register operand ${record.point_id}`,
        );
      this.allocation?.reserve(
        256 + record.point_id.length * 2,
        "causal-memory-register-operand-index",
      );
      this.memoryRegisterOperands.set(record.point_id, record);
    }
  }
  private indexStores(stores: readonly GameplayValueStore[] = []) {
    for (const store of stores)
      for (const source of store.writes) {
        if (this.stores.has(source.write_ref))
          throw new TypeError(
            `Duplicate causal value store ${source.write_ref}`,
          );
        this.allocation?.reserve(256, "causal-value-store-index");
        this.stores.set(source.write_ref, { store, source });
      }
  }
  private indexRegisterResults(
    results: readonly GameplayValueRegisterResult[] = [],
  ) {
    for (const result of results) {
      if (this.registerResults.has(result.id))
        throw new TypeError(`Duplicate causal register result ${result.id}`);
      this.allocation?.reserve(
        256 + result.id.length * 2,
        "causal-register-result-index",
      );
      this.registerResults.set(result.id, result);
    }
  }
  private indexAddressSelections(
    selections: readonly GameplayAddressSelection[] = [],
  ) {
    for (const selection of selections) {
      if (this.addressSelections.has(selection.id))
        throw new TypeError(
          `Duplicate causal address selection ${selection.id}`,
        );
      this.allocation?.reserve(
        256 + selection.id.length * 2,
        "causal-address-selection-index",
      );
      this.addressSelections.set(selection.id, selection);
      this.indexPointerReads(selection);
      for (const read of selection.reads) {
        if (this.addressReads.has(read.read_ref))
          throw new TypeError(
            `Duplicate causal selected read ${read.read_ref}`,
          );
        this.allocation?.reserve(
          192 + read.read_ref.length * 2,
          "causal-selected-read-index",
        );
        this.addressReads.set(read.read_ref, selection);
      }
    }
  }
  private indexPointerReads(selection: GameplayAddressSelection) {
    if (selection.addressing_mode !== "indirect") return;
    for (const pointer of selection.pointer.reads) {
      if (this.pointerReads.has(pointer.read_ref))
        throw new TypeError(
          `Duplicate causal pointer read ${pointer.read_ref}`,
        );
      this.allocation?.reserve(
        256 + pointer.read_ref.length * 2,
        "causal-pointer-read-index",
      );
      this.pointerReads.set(pointer.read_ref, { selection, pointer });
    }
  }
  private indexComparisons(
    comparisons: readonly GameplayValueComparison[] = [],
  ) {
    for (const comparison of comparisons) {
      if (this.comparisons.has(comparison.id))
        throw new TypeError(`Duplicate causal comparison ${comparison.id}`);
      this.allocation?.reserve(
        256 + comparison.id.length * 2,
        "causal-comparison-index",
      );
      this.comparisons.set(comparison.id, comparison);
    }
  }
  private indexConditions(conditions: readonly GameplayValueCondition[] = []) {
    for (const condition of conditions) {
      const key = `${condition.point_id}:${condition.flag}`;
      if (this.conditions.has(key))
        throw new TypeError(`Duplicate causal value condition ${key}`);
      this.allocation?.reserve(
        256 + key.length * 2,
        "causal-value-condition-index",
      );
      this.conditions.set(key, condition);
    }
  }
  canContinue(source: GameplayValueByte): boolean {
    const cached = this.useful.get(source.node_id);
    if (cached !== undefined) return cached;
    this.allocation?.reserve(512, "causal-value-recipe");
    const active = new Set<string>(),
      pending = [{ id: source.node_id, exit: false }];
    while (pending.length > 0) {
      const current = pending.pop()!;
      if (this.useful.has(current.id)) continue;
      const node = this.nodes.get(current.id);
      this.allocation?.reserve(128, "causal-value-recipe-node");
      if (
        node === undefined ||
        node.kind === "read" ||
        node.kind === "arithmetic" ||
        node.kind === "unary"
      ) {
        this.useful.set(current.id, true);
        continue;
      }
      if (node.kind === "constant" || node.kind === "unknown") {
        this.useful.set(current.id, false);
        continue;
      }
      if (current.exit) {
        active.delete(current.id);
        let useful = false;
        for (const input of gameplayValueNodeInputs(node))
          useful ||= this.useful.get(input.node_id) !== false;
        this.useful.set(current.id, useful);
      } else if (active.has(current.id)) this.useful.set(current.id, true);
      else {
        active.add(current.id);
        this.allocation?.reserve(128, "causal-value-recipe-work");
        pending.push({ id: current.id, exit: true });
        for (const input of gameplayValueNodeInputs(node)) {
          this.allocation?.reserve(128, "causal-value-recipe-work");
          pending.push({ id: input.node_id, exit: false });
        }
      }
    }
    return this.useful.get(source.node_id) !== false;
  }
}
