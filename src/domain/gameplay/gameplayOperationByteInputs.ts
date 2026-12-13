export type GameplayOperationByteInput = {
  side: "left" | "right" | "sources";
  position: 0 | 1;
};

/** Structural byte ports shared by value provenance and physical-memory formulas, not a CPU evaluator. */
export function* gameplayOperationByteInputs(
  operation: {
    kind: "logical" | "arithmetic" | "unary";
    operator: string;
    width_bits: 8 | 16;
  },
  position: 0 | 1,
): Generator<GameplayOperationByteInput> {
  if (operation.width_bits === 8 && position !== 0) return;
  if (operation.kind === "logical") {
    yield { side: "left", position };
    yield { side: "right", position };
  } else if (operation.kind === "arithmetic") {
    yield { side: "left", position: 0 };
    yield { side: "right", position: 0 };
    if (position === 1) {
      yield { side: "left", position: 1 };
      yield { side: "right", position: 1 };
    }
  } else if (operation.width_bits === 8) yield { side: "sources", position: 0 };
  else if (operation.operator === "LSR" || operation.operator === "ROR") {
    if (position === 0) yield { side: "sources", position: 0 };
    yield { side: "sources", position: 1 };
  } else {
    yield { side: "sources", position: 0 };
    if (position === 1) yield { side: "sources", position: 1 };
  }
}
