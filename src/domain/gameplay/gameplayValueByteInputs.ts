import type {
  GameplayValueByte,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import { gameplayOperationByteInputs } from "./gameplayOperationByteInputs.js";

/** Structural source-byte recipes; these are not Boolean influence or sampled-value proofs. */
export function* gameplayValueByteInputs(
  node: GameplayValueNode,
  byte_position: 0 | 1,
): Generator<GameplayValueByte> {
  if (node.width_bits === 8 && byte_position !== 0) return;
  if (node.kind === "transport") yield node.source;
  else if (
    node.kind === "logical" ||
    node.kind === "arithmetic" ||
    node.kind === "unary"
  )
    for (const input of gameplayOperationByteInputs(node, byte_position))
      yield node.kind === "unary"
        ? node.sources[input.position]!
        : input.side === "left"
          ? node.left[input.position]!
          : node.right[input.position]!;
}
