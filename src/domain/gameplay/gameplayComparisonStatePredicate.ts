import type {
  GameplayAccess,
  GameplayEffect,
  CartridgeGameplayReport,
} from "./cartridgeGameplay.js";
import type { GameplayComparisonMemorySource } from "./gameplayComparisonMemorySource.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayPredicate } from "./gameplayPredicate.js";
import type {
  GameplayValueByte,
  GameplayValueComparison,
  GameplayValueCondition,
} from "./gameplayValueProvenance.js";
import {
  gameplayComparisonId,
  gameplayValueId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Predicate = Extract<
  GameplayPredicate,
  { kind: "comparison" | "wrapped-subtraction-sign" }
>;
type RamAccess = GameplayAccess & {
  space: "nes-ram" | "snes-wram";
  address: number;
};
export type GameplayComparisonStatePredicateByte =
  | { kind: "ram"; read: RamAccess; packet: GameplayComparisonMemorySource }
  | { kind: "constant"; value: number; path: readonly GameplayValueByte[] };
type RamByte = Extract<GameplayComparisonStatePredicateByte, { kind: "ram" }>;
type ConstantByte = Extract<
  GameplayComparisonStatePredicateByte,
  { kind: "constant" }
>;
export type GameplayComparisonStatePredicateOperand =
  | { kind: "ram-byte"; byte: RamByte }
  | { kind: "ram-word"; bytes: readonly [RamByte, RamByte] }
  | {
      kind: "byte-tuple";
      bytes: readonly [
        GameplayComparisonStatePredicateByte,
        GameplayComparisonStatePredicateByte,
      ];
    }
  | {
      kind: "constant";
      bytes: readonly [ConstantByte] | readonly [ConstantByte, ConstantByte];
      value: number;
    }
  | {
      kind: "original";
      role: "lhs" | "rhs";
      sources: readonly GameplayValueByte[];
    };
export type GameplayComparisonStatePredicate = {
  rule: Rule;
  comparison: GameplayValueComparison;
  predicate: Predicate;
  lhs: GameplayComparisonStatePredicateOperand;
  rhs: GameplayComparisonStatePredicateOperand;
  source_refs: string[];
};
type Binding = {
  rule: Rule;
  comparison: GameplayValueComparison;
  predicate: Predicate;
  condition: GameplayValueCondition;
};

function ramRead(
  access: GameplayAccess | undefined,
  packet: GameplayComparisonMemorySource,
  scope: ReadonlySet<string>,
): access is RamAccess {
  return (
    access?.kind === "read" &&
    access.purpose === "data" &&
    access.source_ref === packet.read_ref &&
    access.point_id === packet.read_point_id &&
    scope.has(access.point_id) &&
    (access.space === "nes-ram" || access.space === "snes-wram") &&
    access.address !== null
  );
}
function qualified(
  packet: GameplayComparisonMemorySource,
  read: RamAccess,
  comparison: GameplayValueComparison,
) {
  const nes = comparison.model === "nes-2a03";
  return (
    packet.qualification ===
      (nes
        ? "conditional-trace-register-value"
        : "local-discovery-register-value") &&
    (read.space === "nes-ram") === nes &&
    (nes
      ? packet.memory_qualification === "conditional-trace-last-writer"
      : packet.memory_qualification === "local-path-last-writer" ||
        packet.memory_qualification === "local-join-last-writer") &&
    packet.source_refs.includes(packet.read_ref) &&
    packet.source_refs.includes(packet.write_ref)
  );
}
function originalPredicate(
  rule: Rule,
  comparison: GameplayValueComparison,
): Predicate | null {
  const predicate = rule.condition.predicate;
  if (predicate === null || predicate.width_bits !== comparison.width_bits)
    return null;
  const { flag, value } = rule.condition;
  if (flag === "n")
    return predicate.kind === "wrapped-subtraction-sign" &&
      predicate.is_set === value
      ? predicate
      : null;
  if (predicate.kind !== "comparison") return null;
  const operator =
    flag === "z"
      ? value
        ? "eq"
        : "ne"
      : flag === "c"
        ? value
          ? "unsigned-ge"
          : "unsigned-lt"
        : null;
  return predicate.operator === operator ? predicate : null;
}
function binding(query: GameplayPlayGuideOwnerQuery): Binding | null {
  const rule = query.index.rules.get(query.owner.condition_ref);
  if (rule?.admission !== "followed" || !query.scope.has(rule.branch.id))
    return null;
  const condition = query.index.value_conditions
    ?.get(rule.branch.id)
    ?.get(rule.condition.flag);
  if (
    condition === undefined ||
    condition.point_id !== rule.branch.id ||
    condition.flag !== rule.condition.flag ||
    !("comparison_id" in condition)
  )
    return null;
  const comparison = query.index.comparisons.get(
    gameplayComparisonId(
      condition.comparison_id,
      query.allocation ?? query.labels.allocation,
    ),
  );
  if (comparison === undefined || !query.scope.has(comparison.point_id))
    return null;
  const predicate = originalPredicate(rule, comparison);
  if (predicate === null) return null;
  (query.allocation ?? query.labels.allocation)?.reserve(
    128,
    "comparison-state-binding",
  );
  return { rule, comparison, predicate, condition };
}
const sameByte = (
  left: GameplayValueByte | undefined,
  right: GameplayValueByte | undefined,
) =>
  left !== undefined &&
  right !== undefined &&
  left.node_id === right.node_id &&
  left.byte_position === right.byte_position;

class IdentityProjection {
  readonly allocation: GameplayAllocation | undefined;
  readonly effects: Map<string, GameplayEffect>;
  constructor(
    readonly query: GameplayPlayGuideOwnerQuery,
    readonly binding: Binding,
  ) {
    this.allocation = query.allocation ?? query.labels.allocation;
    let references = 0;
    for (const part of query.owner.state_changes)
      references += part.mechanic_node_ids.length;
    this.allocation?.reserve(
      512 + references * 192,
      "comparison-state-owner-effects",
    );
    this.effects = new Map();
    for (const part of query.owner.state_changes)
      for (const id of part.mechanic_node_ids) {
        const effect = query.index.effects.get(id);
        if (effect !== undefined && query.scope.has(effect.point.id))
          this.effects.set(effect.point.id, effect);
      }
  }
  private node(source: GameplayValueByte) {
    const node = this.query.index.values.get(
      gameplayValueId(source.node_id, this.allocation),
    );
    return node !== undefined && this.query.scope.has(node.point_id)
      ? node
      : undefined;
  }
  private path(
    packet: GameplayComparisonMemorySource,
    source: GameplayValueByte,
  ): boolean {
    if (
      !sameByte(packet.operand_source, source) ||
      !sameByte(packet.value_path[0], source)
    )
      return false;
    this.allocation?.reserve(
      128 + packet.value_path.length * 128,
      "comparison-state-identity-path",
    );
    const seen = new Set<string>();
    for (const [position, byte] of packet.value_path.entries()) {
      const node = this.node(byte);
      if (node === undefined || byte.byte_position !== 0 || seen.has(node.id))
        return false;
      if (!node.source_refs.every((ref) => packet.source_refs.includes(ref)))
        return false;
      seen.add(node.id);
      if (node.kind === "transport") {
        if (!sameByte(node.source, packet.value_path[position + 1]))
          return false;
      } else if (node.kind === "read") {
        return (
          position === packet.value_path.length - 1 &&
          node.read_ref === packet.read_ref &&
          node.point_id === packet.read_point_id
        );
      } else return false;
    }
    return false;
  }
  private write(
    packet: GameplayComparisonMemorySource,
    effect: GameplayEffect,
    read: RamAccess,
  ): boolean {
    const { query } = this,
      write = query.index.accesses.get(packet.write_ref);
    if (
      write?.kind !== "write" ||
      write.purpose !== "data" ||
      write.point_id !== effect.point.id ||
      write.source_ref !== packet.write_ref ||
      !query.scope.has(write.point_id) ||
      write.space !== read.space ||
      write.address !== read.address
    )
      return false;
    const fact = effect.write_facts.find(
      (entry) => entry.write_ref === packet.write_ref,
    );
    return (
      fact !== undefined &&
      fact.certainty === "definite" &&
      (fact.phase === "store" || fact.phase === "rmw-result") &&
      fact.byte_position === packet.write_byte_position &&
      effect.writes.some(
        (entry) =>
          entry.source_ref === packet.write_ref &&
          entry.point_id === effect.point.id,
      )
    );
  }
  private read(packet: GameplayComparisonMemorySource): RamAccess | null {
    const { query } = this,
      effect = this.effects.get(packet.effect_point_id),
      read = query.index.accesses.get(packet.read_ref);
    this.allocation?.reserve(
      64 + packet.effect_point_id.length * 2,
      "comparison-state-effect-identity",
    );
    if (
      effect === undefined ||
      query.index.effects.get(gameplayEffectId(effect.point.id)) !== effect ||
      !ramRead(read, packet, query.scope)
    )
      return null;
    return this.write(packet, effect, read) &&
      qualified(packet, read, this.binding.comparison)
      ? read
      : null;
  }
  private ram(
    role: "lhs" | "rhs",
    position: 0 | 1,
    source: GameplayValueByte,
  ): RamByte | null {
    let result: RamByte | null = null;
    const groups = this.query.index.comparison_memory_sources?.get(
      this.binding.comparison.id,
    );
    for (const packets of groups?.values() ?? [])
      for (const packet of packets) {
        if (
          packet.comparison_id !== this.binding.comparison.id ||
          packet.role !== role ||
          packet.operand_byte_position !== position ||
          !this.path(packet, source)
        )
          continue;
        const read = this.read(packet);
        if (read === null) continue;
        if (result !== null) return null;
        this.allocation?.reserve(128, "comparison-state-ram-byte");
        result = { kind: "ram", read, packet };
      }
    return result;
  }
  private constant(source: GameplayValueByte): ConstantByte | null {
    this.allocation?.reserve(256, "comparison-state-constant-path");
    const seen = new Set<string>(),
      path: GameplayValueByte[] = [];
    let selected = source;
    while (true) {
      const node = this.node(selected);
      if (
        node === undefined ||
        selected.byte_position !== 0 ||
        seen.has(node.id)
      )
        return null;
      this.allocation?.reserve(
        192 + node.id.length * 2,
        "comparison-state-constant-step",
      );
      seen.add(node.id);
      path.push(selected);
      if (node.kind === "constant")
        return { kind: "constant", value: node.value, path };
      if (node.kind !== "transport") return null;
      selected = node.source;
    }
  }
  operand(role: "lhs" | "rhs"): GameplayComparisonStatePredicateOperand {
    const sources =
      role === "lhs"
        ? this.binding.comparison.left
        : this.binding.comparison.right;
    this.allocation?.reserve(512, "comparison-state-operand");
    if (sources.length !== this.binding.comparison.width_bits / 8)
      return { kind: "original", role, sources };
    const bytes: GameplayComparisonStatePredicateByte[] = [];
    for (const [position, source] of sources.entries()) {
      const byte =
        this.ram(role, position === 0 ? 0 : 1, source) ?? this.constant(source);
      if (byte === null) return { kind: "original", role, sources };
      bytes.push(byte);
    }
    const low = bytes[0]!,
      high = bytes[1];
    if (
      low.kind === "constant" &&
      (high === undefined || high.kind === "constant")
    )
      return high === undefined
        ? { kind: "constant", bytes: [low], value: low.value }
        : {
            kind: "constant",
            bytes: [low, high],
            value: low.value + high.value * 256,
          };
    if (high === undefined && low.kind === "ram")
      return { kind: "ram-byte", byte: low };
    if (high === undefined) return { kind: "original", role, sources };
    if (
      low.kind === "ram" &&
      high.kind === "ram" &&
      low.read.point_id === high.read.point_id &&
      low.read.space === high.read.space &&
      low.read.address + 1 === high.read.address
    )
      return { kind: "ram-word", bytes: [low, high] };
    return { kind: "byte-tuple", bytes: [low, high] };
  }
  *references(
    operand: GameplayComparisonStatePredicateOperand,
  ): Generator<string> {
    if (operand.kind === "original") return;
    const bytes = operand.kind === "ram-byte" ? [operand.byte] : operand.bytes;
    for (const byte of bytes) {
      if (byte.kind === "ram") yield* byte.packet.source_refs;
      else
        for (const source of byte.path) yield* this.node(source)!.source_refs;
    }
  }
}

function hasRam(operand: GameplayComparisonStatePredicateOperand) {
  return (
    operand.kind === "ram-byte" ||
    operand.kind === "ram-word" ||
    operand.kind === "byte-tuple"
  );
}

/** A view-only identity projection of one original predicate; no value or writer is inferred. */
export function gameplayComparisonStatePredicate(
  query: GameplayPlayGuideOwnerQuery,
): GameplayComparisonStatePredicate | null {
  const original = binding(query);
  if (original === null) return null;
  const projection = new IdentityProjection(query, original),
    lhs = projection.operand("lhs"),
    rhs = projection.operand("rhs");
  if (!hasRam(lhs) && !hasRam(rhs)) return null;
  const { rule, comparison, predicate, condition } = original;
  const source_refs = gameplayReferences(
    projection.allocation,
    "comparison-state-proof",
    [rule.edge_ref, rule.branch.analysis_ref],
    condition.source_refs,
    rule.condition.producer_refs,
    rule.condition.predicate_refs,
    comparison.source_refs,
    projection.references(lhs),
    projection.references(rhs),
  );
  projection.allocation?.reserve(256, "comparison-state-projection");
  return { rule, comparison, predicate, lhs, rhs, source_refs };
}
