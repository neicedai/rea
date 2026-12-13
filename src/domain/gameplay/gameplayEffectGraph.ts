import type { GameplayClues } from "./cartridgeGameplayProjection.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayMechanicGraph } from "./gameplayMechanicGraphSchema.js";
import { gameplayMemoryResultEffect } from "./gameplayMemoryResult.js";
import {
  gameplayEffectId,
  gameplayRuleId,
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";

/** One flag-use link names the existing effect, without copying its native fact. */
export function appendGameplayMemoryResultGraph(
  clues: Pick<GameplayClues, "state_changes" | "conditional_rules">,
  links: GameplayMechanicGraph["links"],
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    256 + clues.state_changes.length * 192,
    "graph-memory-result-index",
  );
  const effects = new Map(
    clues.state_changes.map((effect) => [effect.point.id, effect]),
  );
  for (const rule of clues.conditional_rules) {
    const root = rule.condition.memory_result,
      flag = rule.condition.flag;
    if (
      root === undefined ||
      flag === "v" ||
      gameplayMemoryResultEffect(root, flag, effects) === null
    )
      continue;
    allocation?.reserve(256, "graph-memory-result-condition");
    links.push({
      from: gameplayEffectId(root.effect_point_id),
      to: gameplayRuleId(rule.edge_ref),
      kind: "memory-result-condition",
      relation: root.qualification,
      at_point_id: rule.branch.id,
      flag,
      role: null,
      byte_position: null,
      mask: null,
      source_refs: root.source_refs,
    });
  }
}

type Clues = Pick<GameplayClues, "state_changes" | "memory_accesses">;
type WriteRelation = "physical-write" | "possible-write" | "unknown-write";
type Context = {
  add: (node: GameplayMechanicGraph["nodes"][number]) => void;
  links: GameplayMechanicGraph["links"];
  writeRelations: ReadonlyMap<string, WriteRelation>;
  allocation?: GameplayAllocation | undefined;
};

export function appendGameplayEffects(clues: Clues, context: Context) {
  const { add, links } = context;
  const accesses = new Map(
    clues.memory_accesses.map((access) => [access.source_ref, access]),
  );
  for (const effect of clues.state_changes) {
    const target = gameplayEffectId(effect.point.id);
    add({
      id: target,
      kind: "effect",
      point_id: effect.point.id,
      space: null,
      address: effect.point.address,
      source_refs: effect.source_refs,
    });
    for (const input of effect.register_inputs)
      links.push({
        from: gameplayInputId(input.input_ref),
        to: target,
        kind: "input-effect",
        at_point_id: effect.point.id,
        relation: input.relation,
        role: "bit-operand",
        byte_position: input.byte_position,
        mask: input.mask,
        source_refs: input.source_refs,
      });
    for (const operand of effect.operand_reads ?? []) {
      const read = accesses.get(operand.read_ref)!;
      add({
        id: gameplayMemoryReadId(operand.read_ref),
        kind: "memory-read",
        point_id: read.point_id,
        space:
          read.space === "nes-ram" || read.space === "snes-wram"
            ? read.space
            : null,
        address: read.address,
        source_refs: [operand.read_ref],
      });
      links.push({
        from: gameplayMemoryReadId(operand.read_ref),
        to: target,
        kind: "operand-effect",
        at_point_id: effect.point.id,
        relation: "actual-operand",
        role: null,
        byte_position: operand.byte_position,
        mask: null,
        source_refs: gameplayReferences(
          context.allocation,
          "graph-operand-effect",
          [operand.read_ref],
          effect.source_refs,
        ),
      });
    }
    const writes = new Map<
      string,
      { variable: string; relation: WriteRelation; refs: string[] }
    >();
    for (const write of effect.writes) {
      const fact = effect.write_facts.find(
        (item) => item.write_ref === write.source_ref,
      )!;
      const relation = context.writeRelations.get(write.source_ref)!;
      links.push({
        from: target,
        to: gameplayMemoryWriteId(write.source_ref),
        kind: "effect-memory-write",
        at_point_id: write.point_id,
        relation,
        role: null,
        byte_position: fact.byte_position,
        mask: null,
        source_refs: [effect.point.analysis_ref, write.source_ref],
      });
      if (write.address === null) continue;
      const variable = gameplayVariableId(write.space, write.address);
      const key = `${variable}:${relation}`;
      const stored = writes.get(key);
      if (stored === undefined)
        writes.set(key, { variable, relation, refs: [write.source_ref] });
      else stored.refs.push(write.source_ref);
    }
    for (const { variable, relation, refs } of writes.values())
      links.push({
        from: target,
        to: variable,
        kind: "effect-write",
        at_point_id: effect.point.id,
        relation,
        role: null,
        byte_position: null,
        mask: null,
        source_refs: refs,
      });
  }
}
