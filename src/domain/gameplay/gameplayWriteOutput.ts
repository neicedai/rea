import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import {
  GameplaySensitivityFunctions,
  type GameplaySensitivityResult,
} from "./gameplaySensitivityFunctions.js";
import { GameplayConditionFormulaValues } from "./gameplayConditionFormulaValues.js";
import type {
  GameplayConditionFormulaQuery,
  GameplayConditionFormulaReason,
  GameplayConditionFormulaSupplier,
} from "./gameplayConditionFormulaSuppliers.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import type { GameplayFormulaTrace } from "./gameplayFormulaTrace.js";

type Functions = GameplaySensitivityFunctions<
  { access: GameplayAccess },
  GameplayConditionFormulaReason
>;
type Sensitivity = GameplaySensitivityResult<
  { access: GameplayAccess },
  GameplayConditionFormulaReason
>;
export type GameplayWriteOutputByte = {
  write: GameplayAccess;
  write_byte_position: 0 | 1;
  roots: readonly number[];
  inputs: readonly GameplayAccess[];
  bit_reasons: readonly (readonly GameplayConditionFormulaReason[])[];
};
export type GameplayWriteOutput = {
  context: Pick<GameplayConditionFormulaQuery, "index" | "scope" | "labels">;
  effect: GameplayEffect;
  functions: Functions;
  outputs: readonly GameplayWriteOutputByte[];
  unavailable: readonly {
    write_ref: string;
    write_byte_position: 0 | 1 | null;
    reason: GameplayConditionFormulaReason;
  }[];
  inputs: readonly GameplayAccess[];
  suppliers: readonly GameplayConditionFormulaSupplier[];
  bytes: readonly {
    read: GameplayAccess;
    outputs: readonly {
      output: GameplayWriteOutputByte;
      bits: readonly { bit: number; sensitivity: Sensitivity }[];
      sensitive_mask: number;
      insensitive_mask: number;
      unknown_mask: number;
    }[];
    sensitive_mask: number;
    insensitive_mask: number;
    unknown_mask: number;
  }[];
  reasons: readonly GameplayConditionFormulaReason[];
  trace: GameplayFormulaTrace;
  source_refs: readonly string[];
};

function canonical(
  effect: GameplayEffect,
  query: GameplayConditionFormulaQuery,
) {
  const allocation = query.allocation ?? query.labels.allocation;
  allocation?.reserve(
    128 + effect.point.id.length * 2,
    "write-output-effect-key",
  );
  return (
    query.clues.state_changes.includes(effect) &&
    query.scope.has(effect.point.id) &&
    query.index.effects.get(gameplayEffectId(effect.point.id)) === effect &&
    effect.writes.some(
      (write) => write.space === "nes-ram" || write.space === "snes-wram",
    )
  );
}
function actualInput(
  read: GameplayAccess,
  query: GameplayConditionFormulaQuery,
) {
  const input = query.index.inputs.get(read.source_ref);
  return (
    query.index.accesses.get(read.source_ref) === read &&
    read.kind === "read" &&
    read.purpose === "data" &&
    query.scope.has(read.point_id) &&
    input?.access_ref === read.source_ref &&
    input.point_id === read.point_id &&
    query.clues.input_candidates.includes(input)
  );
}
function roots(
  effect: GameplayEffect,
  graph: GameplayConditionFormulaValues,
  query: GameplayConditionFormulaQuery,
) {
  graph.allocation?.reserve(
    512 + effect.write_facts.length * 192,
    "write-output-roots",
  );
  const result: {
      write: GameplayAccess;
      write_byte_position: 0 | 1;
      byte: NonNullable<ReturnType<GameplayConditionFormulaValues["write"]>>;
    }[] = [],
    reasons = new Set<GameplayConditionFormulaReason>(),
    unavailable: GameplayWriteOutput["unavailable"][number][] = [],
    seen = new Set<string>();
  for (const fact of effect.write_facts) {
    if (fact.phase === "rmw-dummy") continue;
    if (fact.byte_position !== 0 && fact.byte_position !== 1) {
      reasons.add("invalid-byte");
      unavailable.push({
        write_ref: fact.write_ref,
        write_byte_position: fact.byte_position,
        reason: "invalid-byte",
      });
      continue;
    }
    if (seen.has(fact.write_ref)) continue;
    seen.add(fact.write_ref);
    const write = query.index.accesses.get(fact.write_ref),
      byte = graph.write(effect, fact.write_ref, fact.byte_position);
    if (byte === null || write === undefined) {
      reasons.add("unqualified-flow");
      unavailable.push({
        write_ref: fact.write_ref,
        write_byte_position: fact.byte_position,
        reason: "unqualified-flow",
      });
      continue;
    }
    result.push({ write, write_byte_position: fact.byte_position, byte });
  }
  if (result.length === 0) reasons.add("missing-write-source");
  return { result, reasons, unavailable };
}
function matrix(
  read: GameplayAccess,
  outputs: readonly GameplayWriteOutputByte[],
  functions: Functions,
  query: GameplayConditionFormulaQuery,
): GameplayWriteOutput["bytes"][number] {
  query.allocation?.reserve(
    512 + outputs.length * 1024,
    "write-output-input-matrix",
  );
  const rows: GameplayWriteOutput["bytes"][number]["outputs"][number][] = [];
  let sensitive_mask = 0,
    insensitive_mask = 255;
  for (const output of outputs) {
    if (!output.inputs.includes(read)) continue;
    const bits: { bit: number; sensitivity: Sensitivity }[] = [];
    let outputSensitive = 0,
      outputInsensitive = 255;
    for (const [bit, root] of output.roots.entries()) {
      const sensitivity = functions.sensitivity(root, read);
      sensitive_mask |= sensitivity.sensitive_mask;
      insensitive_mask &= sensitivity.insensitive_mask;
      outputSensitive |= sensitivity.sensitive_mask;
      outputInsensitive &= sensitivity.insensitive_mask;
      bits.push({ bit, sensitivity });
    }
    rows.push({
      output,
      bits,
      sensitive_mask: outputSensitive,
      insensitive_mask: outputInsensitive,
      unknown_mask: 255 & ~(outputSensitive | outputInsensitive),
    });
  }
  return {
    read,
    outputs: rows,
    sensitive_mask,
    insensitive_mask,
    unknown_mask: 255 & ~(sensitive_mask | insensitive_mask),
  };
}

/** A historical final-write value function, independent of later RAM, predicates or branch choices. */
export function projectGameplayWriteOutput(
  effect: GameplayEffect,
  original: GameplayConditionFormulaQuery,
): GameplayWriteOutput | null {
  if (!canonical(effect, original)) return null;
  const allocation = original.allocation ?? original.labels.allocation;
  allocation?.reserve(1024, "write-output");
  const query = { ...original, allocation },
    bound =
      64 +
      (query.clues.value_provenance?.nodes.length ?? 0) * 16 +
      query.clues.memory_accesses.length * 12 +
      query.clues.state_changes.length * 8,
    functions = new GameplaySensitivityFunctions<
      { access: GameplayAccess },
      GameplayConditionFormulaReason
    >(bound, allocation),
    graph = new GameplayConditionFormulaValues(query, functions),
    selected = roots(effect, graph, query);
  graph.compile();
  allocation?.reserve(
    256 + selected.result.length * 1024 + graph.inputs.length * 192,
    "write-output-results",
  );
  const outputs: GameplayWriteOutputByte[] = [],
    inputs: GameplayAccess[] = [],
    bytes: GameplayWriteOutput["bytes"][number][] = [];
  for (const item of selected.result) {
    const values = graph.bits(item.byte),
      bit_reasons = values.map((root) => functions.unknownReasons(root));
    for (const reasons of bit_reasons)
      for (const reason of reasons) selected.reasons.add(reason);
    outputs.push({
      write: item.write,
      write_byte_position: item.write_byte_position,
      roots: values,
      inputs: graph.inputsFor(item.byte),
      bit_reasons,
    });
  }
  for (const read of graph.inputs) {
    if (
      !actualInput(read, query) ||
      !outputs.some((output) => output.inputs.includes(read))
    )
      continue;
    inputs.push(read);
    if (outputs.length > 0) bytes.push(matrix(read, outputs, functions, query));
  }
  return {
    context: { index: query.index, scope: query.scope, labels: query.labels },
    effect,
    functions,
    outputs,
    unavailable: selected.unavailable,
    inputs,
    suppliers: graph.suppliers.suppliers,
    bytes,
    reasons: [...selected.reasons],
    trace: graph.trace(
      selected.result.map((item) => ({
        kind: "byte",
        byte: item.byte,
        role: "write-output",
        slot: item.write_byte_position,
      })),
    ),
    source_refs: gameplayReferences(
      allocation,
      "write-output-proof",
      effect.source_refs,
      gameplayReferenceValues(outputs, (output) => [output.write.source_ref]),
      gameplayReferenceValues(graph.tasks, (task) => task.source_refs),
      gameplayReferenceValues(
        graph.suppliers.suppliers,
        (supplier) => supplier.source_refs,
      ),
    ),
  };
}

/** Each exact E gets its own parameter closure; earlier input graphs cannot leak into a later STZ. */
export function gameplayWriteOutputs(
  original: GameplayConditionFormulaQuery,
): readonly GameplayWriteOutput[] {
  let hasInput = false;
  for (const input of original.clues.input_candidates) {
    const read = original.index.accesses.get(input.access_ref);
    if (read !== undefined && actualInput(read, original)) {
      hasInput = true;
      break;
    }
  }
  if (!hasInput) return [];
  const allocation = original.allocation ?? original.labels.allocation,
    count = original.clues.state_changes.length,
    size =
      original.clues.memory_accesses.length +
      (original.clues.memory_flows?.length ?? 0) +
      (original.clues.value_provenance?.nodes.length ?? 0) +
      count;
  allocation?.reserve(
    1024 + count * (512 + size * 256),
    "write-output-projections",
  );
  const result: GameplayWriteOutput[] = [],
    seen = new Set<GameplayEffect>(),
    query = { ...original, allocation };
  for (const effect of original.clues.state_changes) {
    if (seen.has(effect)) continue;
    seen.add(effect);
    const output = projectGameplayWriteOutput(effect, query);
    if (output !== null) result.push(output);
  }
  return result;
}
