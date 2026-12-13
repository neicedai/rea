import type {
  GameplayExplanationEntry,
  GameplayExplanationEntryCondition,
  GameplayExplanationEntryQuery,
} from "./gameplayExplanationEntries.js";
import type {
  GameplayComparisonStatePredicate,
  GameplayComparisonStatePredicateByte,
} from "./gameplayComparisonStatePredicate.js";
import type { GameplayComparisonStateTransition } from "./gameplayComparisonStateTransition.js";
import type { GameplayStateUpdateFormula } from "./gameplayStateUpdateFormula.js";
import type { GameplayValueByte } from "./gameplayValueProvenance.js";
import { GameplayConditionFormulaSuppliers } from "./gameplayConditionFormulaSuppliers.js";
import {
  gameplayComparisonId,
  gameplayValueId,
} from "./gameplayValueProvenanceGraph.js";
import { gameplayValueSourceQualificationMatches } from "./gameplayValueSourceQualification.js";

type Condition = Extract<
  GameplayExplanationEntryCondition,
  { kind: "flow-card" }
>;
type Byte = GameplayComparisonStatePredicateByte;
type Target = {
  entry: GameplayExplanationEntry;
  condition: Condition;
  transition: GameplayComparisonStateTransition;
  formula: GameplayStateUpdateFormula;
};
export type GameplayStateConditionBinding = {
  state: GameplayComparisonStatePredicate;
  role: "lhs" | "rhs";
  literal: number;
  before: readonly number[];
  after: readonly number[];
};

/** Admission of existing comparison/transition products, independently of their sampled scalars. */
export class GameplayStateConditionBindings {
  private suppliers: GameplayConditionFormulaSuppliers | undefined;
  private readonly allocation;
  constructor(private readonly query: GameplayExplanationEntryQuery) {
    this.allocation = query.allocation ?? query.labels.allocation;
    this.allocation?.reserve(128, "state-condition-bindings");
  }
  private provider() {
    return (this.suppliers ??= new GameplayConditionFormulaSuppliers(
      this.query,
    ));
  }
  private originalRoute(
    entry: GameplayExplanationEntry,
    condition: Condition,
    transition: GameplayComparisonStateTransition,
  ) {
    const q = this.query,
      { route, evidence, rule } = condition,
      state = transition.state;
    if (
      condition.direction !== "write-to-condition" ||
      evidence.kind !== "comparison-memory" ||
      evidence.state === null ||
      !q.cards.includes(route.card) ||
      route.card.effect !== entry.event.effect ||
      !entry.event.routes.includes(route) ||
      !route.card.exits.includes(route.exit) ||
      route.exit.rule !== rule ||
      !route.exit.evidence.includes(evidence) ||
      !route.exit.substitutions.includes(transition) ||
      transition.effect !== entry.event.effect ||
      state.rule !== rule ||
      evidence.state.rule !== rule ||
      state.comparison !== route.card.comparison ||
      evidence.state.comparison !== state.comparison ||
      state.predicate !== rule.condition.predicate ||
      evidence.state.predicate !== state.predicate
    )
      return false;
    return true;
  }
  private originalState(
    condition: Condition,
    transition: GameplayComparisonStateTransition,
  ) {
    const q = this.query,
      { rule } = condition,
      state = transition.state,
      provenance = q.clues.value_provenance;
    if (
      q.index.rules.get(rule.edge_ref) !== rule ||
      rule.admission !== "followed" ||
      !q.scope.has(rule.branch.id) ||
      !q.scope.has(state.comparison.point_id) ||
      provenance === undefined ||
      provenance.comparisons?.includes(state.comparison) !== true ||
      !gameplayValueSourceQualificationMatches(
        q.clues.source,
        provenance.qualification,
      )
    )
      return false;
    const root = q.index.value_conditions
      ?.get(rule.branch.id)
      ?.get(rule.condition.flag);
    return (
      root !== undefined &&
      "comparison_id" in root &&
      root.comparison_id === state.comparison.id &&
      root.point_id === rule.branch.id &&
      root.flag === rule.condition.flag &&
      provenance.conditions?.includes(root) === true &&
      q.index.comparisons.get(
        gameplayComparisonId(state.comparison.id, this.allocation),
      ) === state.comparison
    );
  }
  private path(path: readonly GameplayValueByte[]) {
    const q = this.query;
    for (const source of path) {
      const node = q.index.values.get(
        gameplayValueId(source.node_id, this.allocation),
      );
      if (
        node === undefined ||
        !q.scope.has(node.point_id) ||
        !q.clues.value_provenance?.nodes.includes(node)
      )
        return false;
    }
    return path.length > 0;
  }
  private constant(
    byte: Extract<Byte, { kind: "constant" }>,
    source: GameplayValueByte | undefined,
  ) {
    if (
      !Number.isInteger(byte.value) ||
      byte.value < 0 ||
      byte.value > 255 ||
      !this.path(byte.path) ||
      source === undefined
    )
      return false;
    const first = byte.path[0]!;
    if (
      first.node_id !== source.node_id ||
      first.byte_position !== source.byte_position
    )
      return false;
    for (const [position, part] of byte.path.entries()) {
      const node = this.query.index.values.get(
          gameplayValueId(part.node_id, this.allocation),
        ),
        next = byte.path[position + 1];
      if (part.byte_position !== 0 || node?.width_bits !== 8) return false;
      if (next === undefined)
        return node.kind === "constant" && node.value === byte.value;
      if (
        node.kind !== "transport" ||
        node.source.node_id !== next.node_id ||
        node.source.byte_position !== next.byte_position
      )
        return false;
    }
    return false;
  }
  private predicate(
    condition: Condition,
    state: GameplayComparisonStatePredicate,
  ) {
    const { predicate, comparison } = state,
      { flag, value } = condition.rule.condition;
    if (predicate.width_bits !== comparison.width_bits) return false;
    if (flag === "n")
      return (
        predicate.kind === "wrapped-subtraction-sign" &&
        predicate.is_set === value
      );
    if (predicate.kind !== "comparison") return false;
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
    return operator !== null && predicate.operator === operator;
  }
  private identityPath(
    byte: Extract<Byte, { kind: "ram" }>,
    source: GameplayValueByte | undefined,
  ) {
    const { packet } = byte,
      first = packet.value_path[0];
    if (
      source === undefined ||
      first === undefined ||
      !this.path(packet.value_path) ||
      first.node_id !== source.node_id ||
      first.byte_position !== source.byte_position ||
      packet.operand_source.node_id !== source.node_id ||
      packet.operand_source.byte_position !== source.byte_position
    )
      return false;
    for (const [position, part] of packet.value_path.entries()) {
      const node = this.query.index.values.get(
          gameplayValueId(part.node_id, this.allocation),
        ),
        next = packet.value_path[position + 1];
      if (
        part.byte_position !== 0 ||
        node?.width_bits !== 8 ||
        !node.source_refs.every((ref) => packet.source_refs.includes(ref))
      )
        return false;
      if (next === undefined)
        return (
          node.kind === "read" &&
          node.read_ref === packet.read_ref &&
          node.point_id === packet.read_point_id
        );
      if (
        node.kind !== "transport" ||
        node.source.node_id !== next.node_id ||
        node.source.byte_position !== next.byte_position
      )
        return false;
    }
    return false;
  }
  private qualified(
    byte: Extract<Byte, { kind: "ram" }>,
    target: Target,
    position: number,
  ) {
    const { packet, read } = byte,
      state = target.transition.state,
      nes = state.comparison.model === "nes-2a03",
      sources =
        target.transition.role === "lhs"
          ? state.comparison.left
          : state.comparison.right;
    return (
      packet.qualification ===
        this.query.clues.value_provenance?.qualification &&
      packet.qualification ===
        (nes
          ? "conditional-trace-register-value"
          : "local-discovery-register-value") &&
      (nes
        ? packet.memory_qualification === "conditional-trace-last-writer"
        : packet.memory_qualification === "local-path-last-writer" ||
          packet.memory_qualification === "local-join-last-writer") &&
      read.kind === "read" &&
      read.purpose === "data" &&
      read.space === (nes ? "nes-ram" : "snes-wram") &&
      read.address !== null &&
      packet.source_refs.includes(packet.read_ref) &&
      packet.source_refs.includes(packet.write_ref) &&
      this.identityPath(byte, sources[position])
    );
  }
  private actual(
    byte: Extract<Byte, { kind: "ram" }>,
    position: number,
    target: Target,
  ) {
    const q = this.query,
      packet = byte.packet,
      { condition, formula, transition } = target,
      effect = formula.relation.effect;
    if (
      condition.evidence.kind !== "comparison-memory" ||
      packet.role !== transition.role ||
      packet.comparison_id !== condition.route.card.comparison?.id ||
      packet.operand_byte_position !== position ||
      packet.effect_point_id !== effect.point.id ||
      packet.read_ref !== byte.read.source_ref ||
      packet.read_point_id !== byte.read.point_id ||
      q.index.accesses.get(packet.read_ref) !== byte.read ||
      !q.clues.memory_accesses.includes(byte.read) ||
      !q.scope.has(byte.read.point_id) ||
      !condition.reads.includes(byte.read) ||
      !q.clues.comparison_memory_sources?.includes(packet) ||
      !q.index.comparison_memory_sources
        ?.get(packet.comparison_id)
        ?.get(packet.effect_point_id)
        ?.includes(packet) ||
      !this.qualified(byte, target, position)
    )
      return null;
    return this.supplied(byte, target);
  }
  private supplied(byte: Extract<Byte, { kind: "ram" }>, target: Target) {
    const { condition, formula } = target,
      packet = byte.packet,
      effect = formula.relation.effect;
    if (condition.evidence.kind !== "comparison-memory") return null;
    const current = this.provider().read(byte.read);
    if (
      current.kind !== "writer" ||
      current.writer.effect !== effect ||
      current.writer.write.source_ref !== packet.write_ref ||
      current.writer.position !== packet.write_byte_position ||
      !condition.evidence.bindings.some(
        (binding) =>
          binding.packet === packet &&
          binding.read === byte.read &&
          binding.write.source_ref === packet.write_ref,
      )
    )
      return null;
    const outputIndex = formula.relation.outputs.findIndex(
      (output) =>
        output.write.source_ref === packet.write_ref &&
        output.slot === packet.write_byte_position,
    );
    return outputIndex < 0 ? null : outputIndex;
  }
  bind(
    entry: GameplayExplanationEntry,
    condition: Condition,
    transition: GameplayComparisonStateTransition,
    formula: GameplayStateUpdateFormula,
  ): GameplayStateConditionBinding | null {
    if (
      !this.originalRoute(entry, condition, transition) ||
      !this.originalState(condition, transition) ||
      !this.predicate(condition, transition.state) ||
      transition.operation_width_bits !== entry.event.effect.width_bits
    )
      return null;
    this.allocation?.reserve(256, "state-condition-operand-selection");
    const state = transition.state,
      role = transition.role,
      stored = state[role],
      literal = state[role === "lhs" ? "rhs" : "lhs"],
      sources = role === "lhs" ? state.comparison.left : state.comparison.right,
      literalSources =
        role === "lhs" ? state.comparison.right : state.comparison.left,
      width = state.comparison.width_bits;
    if (
      literal.kind !== "constant" ||
      literal.bytes.length !== width / 8 ||
      transition.input_width_bits !== width ||
      literal.bytes.some(
        (byte, index) => !this.constant(byte, literalSources[index]),
      ) ||
      literal.value !==
        literal.bytes.reduce(
          (value, byte, index) => value + byte.value * 256 ** index,
          0,
        )
    )
      return null;
    const bytes =
      stored.kind === "ram-byte"
        ? [stored.byte]
        : stored.kind === "ram-word" || stored.kind === "byte-tuple"
          ? stored.bytes
          : null;
    if (bytes === null || bytes.length !== width / 8) return null;
    this.allocation?.reserve(
      512 + bytes.length * 512,
      "state-condition-byte-mapping",
    );
    return this.vectors(
      bytes,
      sources,
      { entry, condition, transition, formula },
      literal.value,
    );
  }
  private mapping(
    byte: Extract<Byte, { kind: "ram" }>,
    position: number,
    mapped: number,
    target: Target,
  ) {
    const index = this.actual(byte, position, target),
      mapping = target.transition.byte_mapping[mapped],
      write = target.transition.result_writes[mapped];
    return index !== null &&
      mapping !== undefined &&
      write !== undefined &&
      mapping.operand_slot === position &&
      mapping.write_ref === byte.packet.write_ref &&
      mapping.write_byte_position === byte.packet.write_byte_position &&
      write.source_ref === mapping.write_ref &&
      target.entry.event.effect.writes.includes(write)
      ? index
      : null;
  }
  private vectors(
    bytes: readonly Byte[],
    sources: readonly GameplayValueByte[],
    target: Target,
    literal: number,
  ): GameplayStateConditionBinding | null {
    const { formula, transition } = target,
      state = transition.state,
      role = transition.role,
      before: number[] = [],
      after: number[] = [];
    let used = 0,
      mapped = 0;
    for (const [position, byte] of bytes.entries()) {
      if (byte.kind === "constant") {
        if (!this.constant(byte, sources[position])) return null;
        for (let bit = 0; bit < 8; bit++) {
          const value = (byte.value >> bit) & 1;
          before.push(value);
          after.push(value);
        }
        continue;
      }
      const index = this.mapping(byte, position, mapped, target);
      if (index === null || (used & (1 << index)) !== 0) return null;
      used |= 1 << index;
      mapped++;
      for (let bit = 0; bit < 8; bit++) {
        before.push(formula.before[index * 8 + bit]!);
        after.push(formula.after[index * 8 + bit]!);
      }
    }
    if (
      mapped !== transition.byte_mapping.length ||
      mapped !== transition.result_writes.length ||
      mapped !== formula.relation.outputs.length ||
      before.length !== state.comparison.width_bits ||
      formula.before.length !== mapped * 8 ||
      formula.after.length !== mapped * 8
    )
      return null;
    return { state, role, literal, before, after };
  }
}
