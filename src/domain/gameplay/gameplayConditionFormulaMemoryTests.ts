import type { GameplayValueMemoryTest } from "./gameplayValueProvenance.js";
import type {
  GameplayConditionFormulaValues,
  GameplayFormulaByte,
} from "./gameplayConditionFormulaValues.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";

/** Bind the original test reads and before-A directly, without a physical-effect surrogate. */
export function gameplayConditionFormulaMemoryTestInputs(
  test: GameplayValueMemoryTest,
  graph: GameplayConditionFormulaValues,
) {
  graph.allocation?.reserve(1536, "condition-formula-memory-test-inputs");
  const inputs: GameplayFormulaByte[] = [],
    register_inputs: GameplayFormulaByte[] = [];
  const proofs: (readonly string[])[] = [];
  for (let position = 0; position < test.width_bits / 8; position++) {
    if ("operand_sources" in test)
      inputs.push(graph.value(test.operand_sources[position]!));
    else {
      const operand = test.operand_reads[position]!,
        read = graph.query.index.accesses.get(operand.read_ref);
      inputs.push(
        read !== undefined &&
          read.point_id === test.point_id &&
          operand.byte_position === position &&
          graph.suppliers.actual(read)
          ? graph.read(read)
          : graph.unknown("missing-or-unscoped"),
      );
    }
    const source = graph.suppliers.registerOperand(
      test.point_id,
      test.width_bits,
      position === 0 ? 0 : 1,
    );
    register_inputs.push(
      source === null
        ? graph.unknown("missing-write-source")
        : source.kind === "value"
          ? graph.value(source.source)
          : graph.unknown(source.reason),
    );
    if (source !== null) proofs.push(source.source_refs);
  }
  return {
    inputs,
    register_inputs,
    source_refs: gameplayReferences(
      graph.allocation,
      "condition-formula-memory-test-input-proof",
      test.source_refs,
      gameplayReferenceValues(proofs, (proof) => proof),
    ),
  };
}
