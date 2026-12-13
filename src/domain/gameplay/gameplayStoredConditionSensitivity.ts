import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayStoredComparisonRecipe } from "./gameplayStoredComparisonRecipes.js";
import type { GameplayStoredComparisonBinding } from "./gameplayStoredComparisonBindings.js";
import type {
  GameplayValueByte,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import type {
  GameplayValueRecipeByte,
  GameplayValueRecipeNode,
} from "./gameplayValueRecipes.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import type { GameplaySensitivityAssumption } from "./gameplaySensitivityArithmetic.js";
import {
  GameplaySensitivityFunctions,
  type GameplaySensitivityReason,
} from "./gameplaySensitivityFunctions.js";

type Binding = GameplayStoredComparisonBinding;
type Recipe = GameplayStoredComparisonRecipe;
type ReadNode = Extract<GameplayValueNode, { kind: "read" }>;
export type GameplaySensitivityParameter =
  | { kind: "stored"; source: GameplayValueByte; bindings: readonly Binding[] }
  | { kind: "read"; source: ReadNode; access: GameplayAccess };
export type GameplaySensitivityWitness = {
  bit: number;
  zero: { value: number; truth: boolean };
  one: { value: number; truth: boolean };
  other_values: readonly {
    parameter: GameplaySensitivityParameter;
    value: number;
  }[];
};
export type GameplayStoredSensitivityByte = {
  source: GameplayValueByte;
  bindings: readonly Binding[];
  sensitive_mask: number;
  insensitive_mask: number;
  unknown_mask: number;
  witnesses: readonly GameplaySensitivityWitness[];
  reasons: readonly GameplaySensitivityReason[];
  source_refs: readonly string[];
};
export type GameplayStoredConditionSensitivity = {
  recipe: Recipe;
  bytes: readonly GameplayStoredSensitivityByte[];
  assumptions: readonly GameplaySensitivityAssumption[];
  source_refs: readonly string[];
};

type StoredParameter = Extract<
  GameplaySensitivityParameter,
  { kind: "stored" }
>;
type Bits = readonly number[];
type Target = { key: object; parameter: StoredParameter; bits: Bits };

/** The original recipe adapter owns atoms and byte coordinates; mathematics has one owner. */
class SensitivityCompiler {
  readonly functions: GameplaySensitivityFunctions<GameplaySensitivityParameter>;
  readonly targets: Target[];
  readonly nodes: Bits[];
  private readonly atoms: Map<string, Map<0 | 1, Target>>;
  constructor(
    readonly recipe: Recipe,
    readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      2048 + recipe.bindings.length * 512 + recipe.nodes.length * 192,
      "sensitivity-compiler",
    );
    this.functions = new GameplaySensitivityFunctions(
      recipe.bindings.length + recipe.nodes.length * 8 + 8,
      allocation,
    );
    this.targets = [];
    this.nodes = [];
    this.atoms = new Map();
    const groups = new Map<string, Map<0 | 1, Binding[]>>();
    for (const binding of recipe.bindings) {
      const source = binding.packet.shared_source,
        bytes = groups.get(source.node_id) ?? new Map<0 | 1, Binding[]>(),
        bindings = bytes.get(source.byte_position) ?? [];
      bindings.push(binding);
      bytes.set(source.byte_position, bindings);
      groups.set(source.node_id, bytes);
    }
    for (const bytes of groups.values())
      for (const bindings of bytes.values()) {
        const source = bindings[0]!.packet.shared_source,
          parameter = { kind: "stored" as const, source, bindings },
          target = {
            key: source,
            parameter,
            bits: this.functions.parameter(source, parameter),
          },
          positions =
            this.atoms.get(source.node_id) ?? new Map<0 | 1, Target>();
        positions.set(source.byte_position, target);
        this.atoms.set(source.node_id, positions);
        this.targets.push(target);
      }
  }
  private byte(source: GameplayValueRecipeByte): Bits {
    const value = this.nodes[source.node],
      start = source.byte_position * 8;
    return value === undefined || start + 8 > value.length
      ? this.functions.opaque("invalid-byte", 8)
      : value.slice(start, start + 8);
  }
  private tuple(
    sources: readonly GameplayValueRecipeByte[],
    width: number,
  ): Bits {
    this.allocation?.reserve(128 + width * 64, "sensitivity-tuple");
    if (sources.length !== width / 8)
      return this.functions.opaque("incomplete-word-source", width);
    const result: number[] = [];
    for (const source of sources)
      for (const bit of this.byte(source)) result.push(bit);
    return result;
  }
  private node(node: GameplayValueRecipeNode): Bits {
    if (node.kind === "constant")
      return Array.from({ length: 8 }, (_, bit) => (node.value >>> bit) & 1);
    if (node.kind === "unknown")
      return this.functions.opaque(node.reason, node.width_bits);
    if (node.kind === "transport") return [...this.byte(node.input)];
    if (node.kind === "stored") {
      const binding = node.bindings[0],
        source = binding?.packet.shared_source,
        target =
          source === undefined
            ? undefined
            : this.atoms.get(source.node_id)?.get(source.byte_position);
      return target !== undefined &&
        node.bindings.every((entry) =>
          target.parameter.bindings.includes(entry),
        )
        ? target.bits
        : this.functions.opaque("invalid-root", 8);
    }
    if (node.kind === "read") {
      const access = node.access;
      if (
        access?.kind !== "read" ||
        access.source_ref !== node.source.read_ref ||
        access.point_id !== node.source.point_id
      )
        return this.functions.opaque("missing-or-unscoped", 8);
      return this.functions.parameter(access, {
        kind: "read",
        source: node.source,
        access,
      });
    }
    return this.functions.operation(node.source, {
      left:
        node.source.kind === "unary"
          ? []
          : this.tuple(node.left, node.width_bits),
      right:
        node.source.kind === "unary"
          ? []
          : this.tuple(node.right, node.width_bits),
      inputs:
        node.source.kind === "unary"
          ? this.tuple(node.inputs, node.width_bits)
          : [],
    });
  }
  compile(): number {
    for (const node of this.recipe.nodes) {
      this.allocation?.reserve(128 + node.width_bits * 64, "sensitivity-node");
      this.nodes.push(this.node(node));
    }
    const predicate = this.recipe.binding.rule.condition.predicate,
      width = this.recipe.binding.comparison.width_bits;
    if (
      predicate === null ||
      predicate.width_bits !== width ||
      (predicate.kind !== "comparison" &&
        predicate.kind !== "wrapped-subtraction-sign")
    )
      return this.functions.opaque("unsupported-predicate", 1)[0]!;
    const left = this.tuple(this.recipe.left, width),
      right = this.tuple(this.recipe.right, width),
      f = this.functions.f;
    if (predicate.kind === "wrapped-subtraction-sign") {
      const sign = this.functions.comparisonFlag(left, right, "n");
      return predicate.is_set ? sign : f.not(sign);
    }
    const flag = this.functions.comparisonFlag(
      left,
      right,
      predicate.operator === "eq" || predicate.operator === "ne" ? "z" : "c",
    );
    return predicate.operator === "ne" || predicate.operator === "unsigned-lt"
      ? f.not(flag)
      : flag;
  }
}

function validRecipe(recipe: Recipe) {
  const { binding } = recipe;
  return (
    recipe.bindings.length > 0 &&
    recipe.bindings.includes(binding) &&
    recipe.bindings.every(
      (entry) =>
        entry.effect === binding.effect &&
        entry.comparison === binding.comparison &&
        entry.rule === binding.rule &&
        entry.condition.point_id === binding.rule.branch.id &&
        entry.condition.flag === binding.rule.condition.flag,
    )
  );
}

function resultByte(
  compiler: SensitivityCompiler,
  target: Target,
  root: number,
): GameplayStoredSensitivityByte {
  return {
    source: target.parameter.source,
    bindings: target.parameter.bindings,
    ...compiler.functions.sensitivity(root, target.key),
    source_refs: compiler.recipe.source_refs,
  };
}

/** Mathematical variability of the retained expression, never observed input or game behavior. */
export function gameplayStoredConditionSensitivity(
  recipe: Recipe,
  allocation?: GameplayAllocation,
): GameplayStoredConditionSensitivity {
  const compiler = new SensitivityCompiler(recipe, allocation),
    root = validRecipe(recipe)
      ? compiler.compile()
      : compiler.functions.opaque("invalid-root", 1)[0]!;
  allocation?.reserve(
    256 + compiler.targets.length * 128,
    "sensitivity-results",
  );
  return {
    recipe,
    bytes: compiler.targets.map((target) => resultByte(compiler, target, root)),
    assumptions: compiler.functions.assumptions,
    source_refs: gameplayReferences(
      allocation,
      "sensitivity-proof",
      recipe.source_refs,
    ),
  };
}
