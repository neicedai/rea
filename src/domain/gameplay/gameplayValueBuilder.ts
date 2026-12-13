import { isDeepStrictEqual } from "node:util";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayAddressSelectionIndexSources } from "./gameplayAddressSelectionIndex.js";
import {
  gameplayValueNodeInputs,
  type GameplayValueByte,
  type GameplayValueNode,
  type GameplayValueProvenance,
  type GameplayValueStore,
  type GameplayValueCondition,
  type GameplayValueComparison,
  type GameplayAddressSelection,
  type GameplayValueRegisterResult,
  type GameplayMemoryRegisterOperand,
  type GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";

/** Original event identities share prefixes; serialization follows store and condition roots once. */
export class GameplayValueBuilder {
  private readonly nodes = new Map<string, GameplayValueNode>();
  private readonly stores: GameplayValueStore[] = [];
  private readonly memoryTests = new Map<string, GameplayValueMemoryTest>();
  private readonly conditions = new Map<string, GameplayValueCondition>();
  private readonly comparisons = new Map<string, GameplayValueComparison>();
  private readonly registerResults = new Map<
    string,
    GameplayValueRegisterResult
  >();
  private readonly addressSelections = new Map<
    string,
    GameplayAddressSelection
  >();
  private readonly selectionReads = new Map<string, GameplayAddressSelection>();
  private readonly memoryRegisterOperands = new Map<
    string,
    GameplayMemoryRegisterOperand
  >();
  constructor(
    private readonly qualification: GameplayValueProvenance["qualification"],
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(512, "gameplay-value-builder");
  }
  add(node: GameplayValueNode): GameplayValueByte {
    this.allocation?.reserve(128, "gameplay-value-node-normalization");
    const source_refs = gameplayReferences(
      this.allocation,
      "gameplay-value-node-proof",
      node.source_refs,
    );
    const normalized = { ...node, source_refs };
    const previous = this.nodes.get(node.id);
    if (previous !== undefined) {
      if (!isDeepStrictEqual(previous, normalized))
        throw new TypeError(`Conflicting original value node ${node.id}`);
      this.allocation?.reserve(128, "gameplay-value-byte-reference");
      return { node_id: node.id, byte_position: 0 };
    }
    this.allocation?.reserve(
      1024 + node.id.length * 2 + node.point_id.length * 2,
      "gameplay-value-node",
    );
    this.nodes.set(node.id, normalized);
    return { node_id: node.id, byte_position: 0 };
  }
  store(store: GameplayValueStore): void {
    this.allocation?.reserve(
      512 + store.writes.length * 192,
      "gameplay-value-store",
    );
    this.stores.push({
      ...store,
      source_refs: gameplayReferences(
        this.allocation,
        "gameplay-value-store-proof",
        store.source_refs,
      ),
    });
  }
  comparison(comparison: GameplayValueComparison): void {
    this.allocation?.reserve(
      4096 + (comparison.id.length + comparison.point_id.length) * 2,
      "gameplay-value-comparison",
    );
    const normalized = {
        ...comparison,
        source_refs: gameplayReferences(
          this.allocation,
          "gameplay-value-comparison-proof",
          comparison.source_refs,
        ),
      },
      previous = this.comparisons.get(comparison.id);
    if (previous !== undefined && !isDeepStrictEqual(previous, normalized))
      throw new TypeError(`Conflicting original comparison ${comparison.id}`);
    this.comparisons.set(comparison.id, normalized);
  }
  addressSelection(selection: GameplayAddressSelection): void {
    this.allocation?.reserve(
      4096 + (selection.id.length + selection.point_id.length) * 2,
      "gameplay-address-selection",
    );
    const normalized = {
        ...selection,
        source_refs: gameplayReferences(
          this.allocation,
          "gameplay-address-selection-proof",
          selection.source_refs,
        ),
      },
      previous = this.addressSelections.get(selection.id);
    if (previous !== undefined) {
      if (!isDeepStrictEqual(previous, normalized))
        throw new TypeError(
          `Conflicting original address selection ${selection.id}`,
        );
      return;
    }
    for (const read of selection.reads) {
      if (this.selectionReads.has(read.read_ref))
        throw new TypeError(
          `Conflicting original indexed read ${read.read_ref}`,
        );
    }
    for (const read of normalized.reads)
      this.selectionReads.set(read.read_ref, normalized);
    this.addressSelections.set(selection.id, normalized);
  }
  registerResult(result: GameplayValueRegisterResult): void {
    this.allocation?.reserve(
      4096 + (result.id.length + result.point_id.length) * 2,
      "gameplay-value-register-result",
    );
    const normalized = {
        ...result,
        source_refs: gameplayReferences(
          this.allocation,
          "gameplay-value-register-result-proof",
          result.source_refs,
        ),
      },
      previous = this.registerResults.get(result.id);
    if (previous !== undefined && !isDeepStrictEqual(previous, normalized))
      throw new TypeError(`Conflicting original register result ${result.id}`);
    this.registerResults.set(result.id, normalized);
  }
  memoryRegisterOperand(operand: GameplayMemoryRegisterOperand): void {
    this.allocation?.reserve(
      1024 + operand.point_id.length * 4 + operand.sources.length * 192,
      "gameplay-memory-register-operand",
    );
    const normalized = {
        ...operand,
        source_refs: gameplayReferences(
          this.allocation,
          "gameplay-memory-register-operand-proof",
          operand.source_refs,
        ),
      },
      previous = this.memoryRegisterOperands.get(operand.point_id);
    if (previous !== undefined && !isDeepStrictEqual(previous, normalized))
      throw new TypeError(
        `Conflicting original memory register operand ${operand.point_id}`,
      );
    this.memoryRegisterOperands.set(operand.point_id, normalized);
  }
  memoryTest(test: GameplayValueMemoryTest): void {
    this.allocation?.reserve(
      2048 +
        (test.id.length +
          test.point_id.length +
          test.flags_after.z.source_ref.length) *
          4,
      "gameplay-value-memory-test",
    );
    for (const read of "operand_reads" in test ? test.operand_reads : [])
      this.allocation?.reserve(
        192 + read.read_ref.length * 4,
        "gameplay-value-memory-test-read",
      );
    if ("operand_sources" in test)
      for (const source of test.operand_sources)
        this.allocation?.reserve(
          192 + source.node_id.length * 4,
          "gameplay-value-memory-test-source",
        );
    const normalized = {
        ...test,
        source_refs: gameplayReferences(
          this.allocation,
          "gameplay-value-memory-test-proof",
          test.source_refs,
        ),
      },
      previous = this.memoryTests.get(test.id);
    if (previous !== undefined && !isDeepStrictEqual(previous, normalized))
      throw new TypeError(`Conflicting original memory test ${test.id}`);
    this.memoryTests.set(test.id, normalized);
  }
  condition(condition: GameplayValueCondition): void {
    const target =
      "operation_id" in condition
        ? condition.operation_id
        : "comparison_id" in condition
          ? condition.comparison_id
          : "register_result_id" in condition
            ? condition.register_result_id
            : condition.memory_test_id;
    this.allocation?.reserve(
      512 + (condition.point_id.length + target.length) * 2,
      "gameplay-value-condition",
    );
    const normalized = {
      ...condition,
      source_refs: gameplayReferences(
        this.allocation,
        "gameplay-value-condition-proof",
        condition.source_refs,
      ),
    };
    const key = `${condition.point_id}:${condition.flag}`,
      previous = this.conditions.get(key);
    if (previous !== undefined) {
      if (!isDeepStrictEqual(previous, normalized))
        throw new TypeError(
          `Conflicting original flag condition ${condition.point_id}`,
        );
      return;
    }
    this.conditions.set(key, normalized);
  }
  private enqueueRoots(enqueue: (source: GameplayValueByte) => void) {
    const comparisons = new Map<string, GameplayValueComparison>(),
      registerResults = new Map<string, GameplayValueRegisterResult>(),
      memoryTests = new Map<string, GameplayValueMemoryTest>();
    for (const operand of this.memoryRegisterOperands.values())
      for (const source of operand.sources) enqueue(source);
    for (const store of this.stores)
      for (const write of store.writes) enqueue(write.source);
    for (const condition of this.conditions.values()) {
      if ("operation_id" in condition)
        enqueue({ node_id: condition.operation_id, byte_position: 0 });
      else if ("comparison_id" in condition) {
        const comparison = this.comparisons.get(condition.comparison_id);
        if (comparison === undefined)
          throw new TypeError(
            `Missing original comparison ${condition.comparison_id}`,
          );
        if (comparisons.has(comparison.id)) continue;
        this.allocation?.reserve(192, "gameplay-value-reachable-comparison");
        comparisons.set(comparison.id, comparison);
        for (const source of [...comparison.left, ...comparison.right])
          enqueue(source);
      } else if ("register_result_id" in condition)
        this.enqueueRegisterResult(
          condition.register_result_id,
          registerResults,
          enqueue,
        );
      else {
        const test = this.memoryTests.get(condition.memory_test_id);
        if (
          test === undefined ||
          !this.memoryRegisterOperands.has(test.point_id)
        )
          throw new TypeError(
            `Missing original memory test ${condition.memory_test_id}`,
          );
        this.allocation?.reserve(192, "gameplay-value-reachable-memory-test");
        memoryTests.set(test.id, test);
        if ("operand_sources" in test)
          for (const source of test.operand_sources) enqueue(source);
      }
    }
    return { comparisons, registerResults, memoryTests };
  }
  private enqueueRegisterResult(
    id: string,
    selected: Map<string, GameplayValueRegisterResult>,
    enqueue: (source: GameplayValueByte) => void,
  ) {
    const result = this.registerResults.get(id);
    if (result === undefined)
      throw new TypeError(`Missing original register result ${id}`);
    if (selected.has(id)) return;
    this.allocation?.reserve(192, "gameplay-value-reachable-register-result");
    selected.set(id, result);
    for (const source of result.sources) if (source !== null) enqueue(source);
  }
  private enqueueAddressSelection(
    read: Extract<GameplayValueNode, { kind: "read" }>,
    selected: Map<string, GameplayAddressSelection>,
    enqueue: (source: GameplayValueByte) => void,
  ) {
    const selection = this.selectionReads.get(read.read_ref);
    if (selection === undefined || selected.has(selection.id)) return;
    this.allocation?.reserve(192, "gameplay-address-selection-reachable");
    selected.set(selection.id, selection);
    for (const source of gameplayAddressSelectionIndexSources(selection))
      if (source !== null) enqueue(source);
  }
  finish(): GameplayValueProvenance {
    this.allocation?.reserve(
      512 +
        (this.stores.length +
          this.conditions.size +
          this.memoryRegisterOperands.size) *
          128,
      "gameplay-value-reachable",
    );
    const selected = new Set<string>(),
      selections = new Map<string, GameplayAddressSelection>(),
      pending: GameplayValueByte[] = [];
    const enqueue = (value: GameplayValueByte) => {
      this.allocation?.reserve(96, "gameplay-value-pending");
      pending.push(value);
    };
    const { comparisons, registerResults, memoryTests } =
      this.enqueueRoots(enqueue);
    for (
      let value = pending.pop();
      value !== undefined;
      value = pending.pop()
    ) {
      const node = this.nodes.get(value.node_id);
      if (node === undefined || value.byte_position >= node.width_bits / 8)
        throw new TypeError(`Missing original value byte ${value.node_id}`);
      if (selected.has(node.id)) continue;
      this.allocation?.reserve(128, "gameplay-value-reachable-node");
      selected.add(node.id);
      for (const input of gameplayValueNodeInputs(node)) enqueue(input);
      if (node.kind === "read")
        this.enqueueAddressSelection(node, selections, enqueue);
    }
    this.allocation?.reserve(
      256 + selected.size * 128,
      "gameplay-value-output",
    );
    const nodes: GameplayValueNode[] = [];
    for (const node of this.nodes.values())
      if (selected.has(node.id)) nodes.push(node);
    return {
      qualification: this.qualification,
      nodes,
      stores: [...this.stores],
      ...(comparisons.size === 0
        ? {}
        : { comparisons: [...comparisons.values()] }),
      ...(this.conditions.size === 0
        ? {}
        : { conditions: [...this.conditions.values()] }),
      ...(registerResults.size === 0
        ? {}
        : { register_results: [...registerResults.values()] }),
      ...(selections.size === 0
        ? {}
        : { address_selections: [...selections.values()] }),
      ...(this.memoryRegisterOperands.size === 0
        ? {}
        : {
            memory_register_operands: [...this.memoryRegisterOperands.values()],
          }),
      ...(memoryTests.size === 0
        ? {}
        : { memory_tests: [...memoryTests.values()] }),
    };
  }
}
