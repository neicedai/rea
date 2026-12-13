import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
  GameplayInputStateLink,
  GameplayInputResultLink,
  GameplayInputBitLink,
  GameplayInputPairLink,
  GameplayMemoryFlow,
  GameplayRegisterInput,
} from "./cartridgeGameplay.js";
import { gameplayFlowReadMatchesSubject } from "./gameplayMemoryFlow.js";
import { GameplayCausalValues } from "./gameplayCausalValues.js";
import { GameplayCausalWalk } from "./gameplayCausalWalk.js";
import { gameplayMemoryResultEffect } from "./gameplayMemoryResult.js";
import type { GameplayMemoryResult } from "./gameplayMemoryFlags.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueNode,
  GameplayValueStore,
  GameplayValueCondition,
  GameplayValueProvenance,
  GameplayValueComparison,
  GameplayAddressSelection,
  GameplayValueRegisterResult,
  GameplayMemoryRegisterOperand,
  GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type GameplayCausalClues = Pick<
  CartridgeGameplayReport,
  | "memory_accesses"
  | "state_changes"
  | "memory_flows"
  | "input_state_links"
  | "conditional_rules"
  | "input_result_links"
  | "input_bit_links"
  | "input_pair_links"
  | "value_provenance"
> &
  Partial<Pick<CartridgeGameplayReport, "input_candidates" | "source">>;
export type GameplayCausalWriter = {
  change: GameplayEffect;
  write: GameplayAccess;
  fact: GameplayEffect["write_facts"][number];
};
export type GameplayCausalStop = {
  ref: string;
  reason:
    | "missing-flow"
    | "missing-writer"
    | "out-of-scope"
    | "qualification"
    | "uncertain-write"
    | "store"
    | "non-rmw"
    | "dummy"
    | "missing-operands"
    | "missing-value"
    | "unknown-value"
    | "cycle";
};
function effectIndex(
  changes: readonly GameplayEffect[],
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(256 + changes.length * 192, "causal-memory-effect-index");
  const effects = new Map<string, GameplayEffect>();
  for (const change of changes) {
    if (effects.has(change.point.id))
      throw new TypeError(`Duplicate causal effect ${change.point.id}`);
    effects.set(change.point.id, change);
  }
  return effects;
}
export interface GameplayCausalSlice {
  qualification: GameplayMemoryFlow["qualification"] | null;
  value_qualification: GameplayValueProvenance["qualification"] | null;
  value_conditions: GameplayValueCondition[];
  value_comparisons: GameplayValueComparison[];
  register_results: GameplayValueRegisterResult[];
  memory_register_operands: GameplayMemoryRegisterOperand[];
  memory_tests: GameplayValueMemoryTest[];
  value_context: boolean;
  memory_result: GameplayMemoryResult | null;
  terminal_flows: GameplayMemoryFlow[];
  flows: GameplayMemoryFlow[];
  changes: GameplayEffect[];
  inputs: GameplayInputStateLink[];
  register_inputs: { point_id: string; input: GameplayRegisterInput }[];
  value_nodes: GameplayValueNode[];
  value_inputs: GameplayAccess[];
  address_selections: GameplayAddressSelection[];
  address_inputs: GameplayAccess[];
  address_reads: GameplayAccess[];
  address_node_ids: ReadonlySet<string>;
  data_node_ids: ReadonlySet<string>;
  value_stores: GameplayValueStore[];
  stops: GameplayCausalStop[];
  has_update: boolean;
  cyclic: boolean;
}
/** One report index; slicing joins original event refs, never cell aliases or value equality. */
export class GameplayCausalIndex {
  readonly accesses: ReadonlyMap<string, GameplayAccess>;
  readonly writers: ReadonlyMap<string, GameplayCausalWriter>;
  readonly owners: ReadonlyMap<string, readonly Rule[]>;
  readonly effects: ReadonlyMap<string, GameplayEffect>;
  readonly resultLinks = new Map<string, GameplayInputResultLink[]>();
  readonly bitLinks = new Map<string, GameplayInputBitLink[]>();
  readonly pairLinks = new Map<string, GameplayInputPairLink[]>();
  private readonly flows = new Map<string, GameplayMemoryFlow>();
  private readonly inputs = new Map<string, GameplayInputStateLink>();
  readonly values: GameplayCausalValues;
  constructor(
    clues: GameplayCausalClues,
    readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(512, "causal-value-indices");
    this.values = new GameplayCausalValues(clues, allocation);
    for (const link of clues.input_pair_links) {
      const links = this.pairLinks.get(link.write_ref) ?? [];
      links.push(link);
      this.pairLinks.set(link.write_ref, links);
    }
    for (const link of clues.input_bit_links) {
      const links = this.bitLinks.get(link.write_ref) ?? [];
      links.push(link);
      this.bitLinks.set(link.write_ref, links);
    }
    for (const link of clues.input_result_links) {
      const links = this.resultLinks.get(link.write_ref) ?? [];
      links.push(link);
      this.resultLinks.set(link.write_ref, links);
    }
    this.accesses = new Map(
      clues.memory_accesses.map((access) => [access.source_ref, access]),
    );
    const effects = effectIndex(clues.state_changes, allocation),
      writers = new Map<string, GameplayCausalWriter>(),
      owners = new Map<string, Rule[]>();
    for (const change of clues.state_changes) {
      const facts = new Map(
        change.write_facts.map((fact) => [fact.write_ref, fact]),
      );
      for (const write of change.writes) {
        const fact = facts.get(write.source_ref);
        if (fact === undefined || writers.has(write.source_ref))
          throw new TypeError(`Inconsistent causal writer ${write.source_ref}`);
        writers.set(write.source_ref, { change, write, fact });
      }
    }
    for (const rule of clues.conditional_rules) {
      if (rule.admission !== "followed") continue;
      for (const change of rule.effects) {
        const group = owners.get(change.point.id) ?? [];
        group.push(rule);
        owners.set(change.point.id, group);
      }
    }
    for (const flow of clues.memory_flows) {
      if (this.flows.has(flow.read_ref))
        throw new TypeError(`Duplicate causal read ${flow.read_ref}`);
      this.flows.set(flow.read_ref, flow);
    }
    for (const input of clues.input_state_links) {
      if (this.inputs.has(input.write_ref))
        throw new TypeError(`Duplicate causal input write ${input.write_ref}`);
      this.inputs.set(input.write_ref, input);
    }
    this.writers = writers;
    this.effects = effects;
    this.owners = owners;
  }

  slice(rule: Rule, scope: ReadonlySet<string>): GameplayCausalSlice {
    this.allocation?.reserve(4096, "causal-value-slice");
    const seeds = new Map<string, GameplayMemoryFlow>();
    const stops: GameplayCausalStop[] = [];
    for (const subject of rule.condition.subjects) {
      if (
        subject.kind !== "state-variable" ||
        subject.access_ref === null ||
        subject.mask === 0
      )
        continue;
      const flow = this.flows.get(subject.access_ref);
      if (flow === undefined || !gameplayFlowReadMatchesSubject(flow, subject))
        continue;
      const writer = this.writers.get(flow.write_ref);
      if (
        writer === undefined ||
        (writer.fact.phase !== "rmw-result" &&
          this.valueStore(flow.write_ref) === undefined)
      )
        continue;
      if (writer.fact.certainty === "definite") seeds.set(flow.read_ref, flow);
      else stops.push({ ref: flow.write_ref, reason: "uncertain-write" });
    }
    const result: GameplayCausalSlice = {
      qualification: null,
      value_qualification: this.values.qualification ?? null,
      value_conditions: [],
      value_comparisons: [],
      register_results: [],
      memory_register_operands: [],
      memory_tests: [],
      value_context: false,
      memory_result: null,
      terminal_flows: [],
      flows: [],
      changes: [],
      inputs: [],
      register_inputs: [],
      value_nodes: [],
      value_inputs: [],
      address_selections: [],
      address_inputs: [],
      address_reads: [],
      address_node_ids: new Set(),
      data_node_ids: new Set(),
      value_stores: [],
      stops,
      has_update: false,
      cyclic: false,
    };
    if (rule.admission !== "followed" || !scope.has(rule.branch.id))
      return result;
    const condition = this.values.conditions.get(
      `${rule.branch.id}:${rule.condition.flag}`,
    );
    if (condition !== undefined) result.value_conditions.push(condition);
    const memory = rule.condition.memory_result;
    if (
      memory !== undefined &&
      gameplayMemoryResultEffect(memory, rule.condition.flag, this.effects) !==
        null
    )
      result.memory_result = memory;
    return new GameplayCausalWalk(this, result, seeds, {
      scope,
      flows: this.flows,
      inputLinks: this.inputs,
    }).run();
  }
  valueStore(ref: string) {
    const linked = this.values.stores.get(ref),
      writer = this.writers.get(ref);
    return linked !== undefined &&
      writer?.fact.phase === "store" &&
      linked.store.point_id === writer.write.point_id &&
      this.values.canContinue(linked.source.source)
      ? linked
      : undefined;
  }
  conditionFlows(rule: Rule): GameplayMemoryFlow[] {
    const flows = new Map<string, GameplayMemoryFlow>();
    for (const subject of rule.condition.subjects) {
      if (subject.kind !== "state-variable" || subject.access_ref === null)
        continue;
      const flow = this.flows.get(subject.access_ref);
      if (flow !== undefined && gameplayFlowReadMatchesSubject(flow, subject))
        flows.set(flow.read_ref, flow);
    }
    return [...flows.values()];
  }
}
