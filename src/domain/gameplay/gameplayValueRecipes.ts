import type { GameplayAccess } from "./cartridgeGameplay.js";
import {
  gameplayStoredComparisonContext,
  type GameplayStoredComparisonBinding as Binding,
  type GameplayStoredComparisonQuery as Query,
} from "./gameplayStoredComparisonBindings.js";
import type {
  GameplayValueByte,
  GameplayValueFlagOperation,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { gameplayReferences } from "./gameplayAllocation.js";

export type GameplayValueRecipeByte = {
  node: number;
  byte_position: 0 | 1;
};
type Byte = GameplayValueRecipeByte;
export type GameplayValueRecipeNode =
  | { kind: "stored"; width_bits: 8; bindings: readonly Binding[] }
  | { kind: "constant"; width_bits: 8; value: number }
  | {
      kind: "unknown";
      width_bits: 8 | 16;
      reason:
        | "missing-or-unscoped"
        | "original-unknown"
        | "invalid-byte"
        | "cyclic";
      source?: GameplayValueNode;
    }
  | {
      kind: "read";
      width_bits: 8;
      source: Extract<GameplayValueNode, { kind: "read" }>;
      access: GameplayAccess | undefined;
    }
  | {
      kind: "transport";
      width_bits: 8;
      source: Extract<GameplayValueNode, { kind: "transport" }>;
      input: Byte;
    }
  | {
      kind: "operation";
      width_bits: 8 | 16;
      source: GameplayValueFlagOperation;
      left: readonly Byte[];
      right: readonly Byte[];
      inputs: readonly Byte[];
    };
type Node = GameplayValueRecipeNode;
function inputs(node: Node): readonly Byte[] {
  return node.kind === "transport"
    ? [node.input]
    : node.kind === "operation"
      ? node.source.kind === "unary"
        ? node.inputs
        : [...node.left, ...node.right]
      : [];
}

/** A flat, event-local recipe. Certificates alias exact historical bytes only. */
export class GameplayValueRecipeBuilder {
  readonly nodes: Node[] = [];
  readonly originals: GameplayValueNode[] = [];
  readonly pending: { node: GameplayValueNode; index: number }[] = [];
  readonly values = new Map<string, Map<0 | 1, Byte>>();
  readonly operations = new Map<GameplayValueNode, number>();
  readonly atoms = new Map<string, Map<0 | 1, Binding[]>>();
  constructor(
    readonly bindings: readonly Binding[],
    readonly query: Query,
  ) {
    query.allocation?.reserve(
      1024 + bindings.length * 384,
      "draft-recipe-context",
    );
    for (const binding of bindings) {
      const { node_id, byte_position } = binding.packet.shared_source,
        bytes = this.atoms.get(node_id) ?? new Map<0 | 1, Binding[]>(),
        group = bytes.get(byte_position) ?? [];
      group.push(binding);
      bytes.set(byte_position, group);
      this.atoms.set(node_id, bytes);
    }
  }
  add(node: Node) {
    this.query.allocation?.reserve(640, "draft-recipe-node");
    const index = this.nodes.length;
    this.nodes.push(node);
    return index;
  }
  byte(source: GameplayValueByte): Byte {
    const previous = this.values.get(source.node_id)?.get(source.byte_position);
    if (previous !== undefined) return previous;
    const { allocation } = this.query;
    allocation?.reserve(384 + source.node_id.length * 2, "draft-recipe-byte");
    const aliases = this.atoms.get(source.node_id)?.get(source.byte_position);
    let index: number,
      position: 0 | 1 = 0;
    if (aliases !== undefined) {
      index = this.add({ kind: "stored", width_bits: 8, bindings: aliases });
    } else {
      const original = this.query.index.values.get(
        gameplayValueId(source.node_id, allocation),
      );
      if (original === undefined || !this.query.scope.has(original.point_id)) {
        index = this.add({
          kind: "unknown",
          width_bits: 8,
          reason: "missing-or-unscoped",
        });
      } else if (source.byte_position === 1 && original.width_bits !== 16) {
        index = this.add({
          kind: "unknown",
          width_bits: 8,
          reason: "invalid-byte",
          source: original,
        });
      } else {
        const existing = this.operations.get(original);
        if (existing !== undefined) {
          index = existing;
        } else {
          // The placeholder is filled once, after refs have been memoized. No recursion.
          index = this.add({
            kind: "unknown",
            width_bits: original.width_bits,
            reason: "cyclic",
            source: original,
          });
          this.operations.set(original, index);
          this.originals.push(original);
          this.pending.push({ node: original, index });
        }
        position = source.byte_position;
      }
    }
    const result: Byte = { node: index, byte_position: position },
      bytes = this.values.get(source.node_id) ?? new Map<0 | 1, Byte>();
    bytes.set(source.byte_position, result);
    this.values.set(source.node_id, bytes);
    return result;
  }
  tuple(sources: readonly GameplayValueByte[]): Byte[] {
    this.query.allocation?.reserve(
      64 + sources.length * 64,
      "draft-recipe-tuple",
    );
    return sources.map((source) => this.byte(source));
  }
  fill() {
    for (let cursor = 0; cursor < this.pending.length; cursor++) {
      const { node, index } = this.pending[cursor]!;
      switch (node.kind) {
        case "constant":
          this.nodes[index] = {
            kind: "constant",
            width_bits: 8,
            value: node.value,
          };
          break;
        case "unknown":
          this.nodes[index] = {
            kind: "unknown",
            width_bits: 8,
            reason: "original-unknown",
            source: node,
          };
          break;
        case "read": {
          const access = this.query.index.accesses.get(node.read_ref);
          this.nodes[index] = {
            kind: "read",
            width_bits: 8,
            source: node,
            access:
              access?.kind === "read" &&
              access.point_id === node.point_id &&
              this.query.scope.has(access.point_id)
                ? access
                : undefined,
          };
          break;
        }
        case "transport":
          this.nodes[index] = {
            kind: "transport",
            width_bits: 8,
            source: node,
            input: this.byte(node.source),
          };
          break;
        case "arithmetic":
        case "logical":
          this.nodes[index] = {
            kind: "operation",
            width_bits: node.width_bits,
            source: node,
            left: this.tuple(node.left),
            right: this.tuple(node.right),
            inputs: [],
          };
          break;
        case "unary":
          this.nodes[index] = {
            kind: "operation",
            width_bits: node.width_bits,
            source: node,
            left: [],
            right: [],
            inputs: this.tuple(node.sources),
          };
          break;
      }
    }
    this.cutCycles();
  }
  cutCycles() {
    // Dependency counts admit shared DAGs, and make malformed cycles explicitly unknown.
    this.query.allocation?.reserve(
      256 + this.nodes.length * 320,
      "draft-recipe-topology",
    );
    const counts: number[] = [],
      parents: number[][] = [],
      ready: number[] = [];
    for (let index = 0; index < this.nodes.length; index++) parents.push([]);
    for (const [index, node] of this.nodes.entries()) {
      const children = inputs(node);
      counts.push(children.length);
      if (children.length === 0) ready.push(index);
      for (const child of children) parents[child.node]!.push(index);
    }
    for (let cursor = 0; cursor < ready.length; cursor++)
      for (const parent of parents[ready[cursor]!]!)
        if (--counts[parent]! === 0) ready.push(parent);
    for (const [index, count] of counts.entries())
      if (count !== 0) {
        const node = this.nodes[index]!;
        this.nodes[index] = {
          kind: "unknown",
          width_bits: node.width_bits,
          reason: "cyclic",
          ...("source" in node ? { source: node.source } : {}),
        };
        ready.push(index);
      }
    // Name every shared definition after its inputs. Remap each memoized byte once.
    this.query.allocation?.reserve(
      128 + this.nodes.length * 128,
      "draft-recipe-order",
    );
    const positions: number[] = [],
      ordered: Node[] = [];
    for (const [position, index] of ready.entries()) {
      positions[index] = position;
      ordered.push(this.nodes[index]!);
    }
    for (const bytes of this.values.values())
      for (const byte of bytes.values()) byte.node = positions[byte.node]!;
    for (const [index, node] of ordered.entries()) this.nodes[index] = node;
  }
  *references() {
    for (const binding of this.bindings) {
      yield* binding.packet.source_refs;
      yield* binding.condition.source_refs;
      yield binding.rule.edge_ref;
      yield* binding.rule.condition.producer_refs;
      yield* binding.rule.condition.predicate_refs;
    }
    for (const node of this.originals) yield* node.source_refs;
  }
}

export type GameplayValueRecipe = {
  nodes: readonly GameplayValueRecipeNode[];
  outputs: readonly GameplayValueRecipeByte[];
  source_refs: readonly string[];
};

/** Preserve a complete scoped numeric source DAG without historical stored aliases. */
export function gameplayValueRecipe(
  sources: readonly GameplayValueByte[],
  original: Query,
): GameplayValueRecipe {
  const query = gameplayStoredComparisonContext(original);
  query.allocation?.reserve(256 + sources.length * 128, "draft-value-recipe");
  const builder = new GameplayValueRecipeBuilder([], query),
    outputs = builder.tuple(sources);
  builder.fill();
  return {
    nodes: builder.nodes,
    outputs,
    source_refs: gameplayReferences(
      query.allocation,
      "draft-recipe-proof",
      builder.references(),
    ),
  };
}
