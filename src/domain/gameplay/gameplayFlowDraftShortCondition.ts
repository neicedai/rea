import type { GameplayStoredComparisonRecipe } from "./gameplayStoredComparisonRecipes.js";
import type { GameplayValueRecipeByte as Byte } from "./gameplayValueRecipes.js";
import type { GameplayStoredComparisonBinding } from "./gameplayStoredComparisonBindings.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

export type GameplayFlowDraftOperand =
  | {
      kind: "historical-byte";
      write: GameplayStoredComparisonBinding["write"];
      write_byte_position: 0 | 1;
      masks: readonly number[];
    }
  | { kind: "literal-byte"; value: number };
export type GameplayFlowDraftShortCondition =
  | {
      kind: "byte-check";
      left: GameplayFlowDraftOperand;
      right: GameplayFlowDraftOperand;
      annihilator: boolean;
    }
  | { kind: "original-condition"; width_bits: 8 | 16 };
type Recipe = GameplayStoredComparisonRecipe;

class RecipeBytes {
  readonly aliases: (number | null)[] = [];
  readonly literals: (number | null)[] = [];
  constructor(
    readonly recipe: Recipe,
    allocation: GameplayAllocation | undefined,
  ) {
    allocation?.reserve(
      256 + recipe.nodes.length * 128,
      "draft-flow-short-index",
    );
    for (const [index, node] of recipe.nodes.entries()) {
      let alias: number | null = index;
      if (node.width_bits !== 8) alias = null;
      else if (node.kind === "transport")
        alias =
          node.input.byte_position === 0 && node.input.node < index
            ? (this.aliases[node.input.node] ?? null)
            : null;
      this.aliases.push(alias);
      this.literals.push(
        node.kind === "constant"
          ? node.value
          : node.kind === "transport" && alias !== null
            ? (this.literals[alias] ?? null)
            : null,
      );
    }
  }
  byte(source: Byte): number | null {
    return source.byte_position === 0
      ? (this.aliases[source.node] ?? null)
      : null;
  }
  literal(source: Byte): number | null {
    const index = this.byte(source);
    return index === null ? null : (this.literals[index] ?? null);
  }
}
function storedByte(
  recipe: Recipe,
  bytes: RecipeBytes,
  start: Byte,
  allocation: GameplayAllocation | undefined,
): GameplayFlowDraftOperand | null {
  allocation?.reserve(128, "draft-flow-short-path");
  const masks: number[] = [];
  let cursor = start;
  while (true) {
    const index = bytes.byte(cursor);
    if (index === null) return null;
    const node = recipe.nodes[index]!;
    if (node.kind === "stored") {
      const first = node.bindings[0];
      if (
        first === undefined ||
        node.bindings.some(
          (item) =>
            item.write !== first.write ||
            item.packet.write_byte_position !==
              first.packet.write_byte_position,
        )
      )
        return null;
      return {
        kind: "historical-byte",
        write: first.write,
        write_byte_position: first.packet.write_byte_position,
        masks: masks.reverse(),
      };
    }
    if (
      node.kind !== "operation" ||
      node.source.kind !== "logical" ||
      node.source.operator !== "AND" ||
      node.left.length !== 1 ||
      node.right.length !== 1
    )
      return null;
    const left = node.left[0]!,
      right = node.right[0]!,
      leftLiteral = bytes.literal(left),
      rightLiteral = bytes.literal(right);
    let next: Byte, mask: number;
    if (rightLiteral !== null && leftLiteral === null) {
      next = left;
      mask = rightLiteral;
    } else if (leftLiteral !== null && rightLiteral === null) {
      next = right;
      mask = leftLiteral;
    } else return null;
    if (next.node >= index) return null;
    allocation?.reserve(64, "draft-flow-short-mask");
    masks.push(mask);
    cursor = next;
  }
}

/** Recognize literal structure only; native sampled scalars/bits never become constants. */
export function gameplayFlowDraftShortCondition(
  recipe: Recipe,
  allocation?: GameplayAllocation,
): GameplayFlowDraftShortCondition {
  const width_bits = recipe.binding.comparison.width_bits;
  allocation?.reserve(256, "draft-flow-short-condition");
  if (width_bits !== 8 || recipe.left.length !== 1 || recipe.right.length !== 1)
    return { kind: "original-condition", width_bits };
  const bytes = new RecipeBytes(recipe, allocation),
    leftLiteral = bytes.literal(recipe.left[0]!),
    rightLiteral = bytes.literal(recipe.right[0]!);
  if (rightLiteral !== null && leftLiteral === null) {
    const left = storedByte(recipe, bytes, recipe.left[0]!, allocation);
    if (left?.kind === "historical-byte")
      return {
        kind: "byte-check",
        left,
        right: { kind: "literal-byte", value: rightLiteral },
        annihilator: left.masks.includes(0),
      };
  }
  if (leftLiteral !== null && rightLiteral === null) {
    const right = storedByte(recipe, bytes, recipe.right[0]!, allocation);
    if (right?.kind === "historical-byte")
      return {
        kind: "byte-check",
        left: { kind: "literal-byte", value: leftLiteral },
        right,
        annihilator: right.masks.includes(0),
      };
  }
  return { kind: "original-condition", width_bits };
}
