import { appendGameplayEffectControlGraph } from "./gameplayEffectControlGraph.js";
import type {
  GameplayConditionSubject,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type { GameplayClues } from "./cartridgeGameplayProjection.js";
import type { GameplayMechanicGraph } from "./gameplayExplanation.js";
import { gameplayFlowReadMatchesSubject } from "./gameplayMemoryFlow.js";
import { gameplayConditionalEffectReferences } from "./gameplayCallContextProof.js";
import { appendGameplayGuardContinuationGraph } from "./gameplayGuardContinuationGraph.js";
import { appendGameplayValueProvenanceGraph } from "./gameplayValueProvenanceGraph.js";
import {
  appendGameplayEffects,
  appendGameplayMemoryResultGraph,
} from "./gameplayEffectGraph.js";

import { gameplayReferences } from "./gameplayAllocation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

export const gameplayInputId = (ref: string) => `input:${ref}`;
export const gameplayVariableId = (space: string, address: number) =>
  `variable:${space}:${address}`;
export const gameplayRuleId = (ref: string) => `condition:${ref}`;
export const gameplayEffectId = (point: string) => `effect:${point}`;
export const gameplayMemoryWriteId = (ref: string) => `memory-write:${ref}`;
export const gameplayMemoryReadId = (ref: string) => `memory-read:${ref}`;
export { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
type Clues = Omit<GameplayClues, "dispatch_candidates">;
type Node = GameplayMechanicGraph["nodes"][number];
type Link = GameplayMechanicGraph["links"][number];
type WriteRelation = "physical-write" | "possible-write" | "unknown-write";
type Context = {
  add: (node: Node) => void;
  links: Link[];
  writeRelations: ReadonlyMap<string, WriteRelation>;
  allocation?: GameplayAllocation | undefined;
};

function appendInputResults(
  inputs: Clues["input_result_links"],
  addWrite: (ref: string) => void,
  links: Link[],
) {
  for (const link of inputs) {
    addWrite(link.write_ref);
    links.push({
      from: gameplayInputId(link.input_ref),
      to: gameplayMemoryWriteId(link.write_ref),
      kind: "input-result-write",
      at_point_id: link.write_point_id,
      relation: link.relation,
      role: "bit-operand",
      byte_position: link.byte_position,
      mask: link.mask,
      source_refs: link.source_refs,
    });
  }
}

function appendInputBits(
  inputs: Clues["input_bit_links"],
  addWrite: (ref: string) => void,
  links: Link[],
) {
  for (const link of inputs) {
    addWrite(link.write_ref);
    links.push({
      from: gameplayInputId(link.input_ref),
      to: gameplayMemoryWriteId(link.write_ref),
      kind: "input-bit-write",
      at_point_id: link.write_point_id,
      ...(link.relation === "conditional-trace-bit-copy"
        ? { relation: link.relation, byte_position: 0 as const }
        : { relation: link.relation, byte_position: link.byte_position }),
      role: "bit-input",
      mask: 1 << link.target_bit,
      bit_mapping: { source_bit: link.source_bit, target_bit: link.target_bit },
      source_refs: link.source_refs,
    });
  }
}
function appendInputPairs(
  inputs: Clues["input_pair_links"],
  addWrite: (ref: string) => void,
  links: Link[],
) {
  for (const link of inputs) {
    addWrite(link.write_ref);
    for (const operand of ["earlier", "later"] as const)
      links.push({
        from: gameplayInputId(link[`${operand}_input_ref`]),
        to: gameplayMemoryWriteId(link.write_ref),
        kind: "input-pair-write",
        at_point_id: link.write_point_id,
        ...(link.relation === "conditional-trace-bit-function"
          ? { relation: link.relation, byte_position: 0 as const }
          : { relation: link.relation, byte_position: link.byte_position }),
        role: "bit-input",
        mask: 1 << link.target_bit,
        bit_mapping: {
          source_bit: link[`${operand}_source_bit`],
          target_bit: link.target_bit,
        },
        input_pair: { operand, truth_table: link.truth_table },
        source_refs: link.source_refs,
      });
  }
}

function gameplayWriteRelations(changes: Clues["state_changes"]) {
  const result = new Map<string, WriteRelation>();
  for (const change of changes)
    for (const fact of change.write_facts)
      result.set(
        fact.write_ref,
        fact.certainty === "definite"
          ? "physical-write"
          : fact.certainty === "possible"
            ? "possible-write"
            : "unknown-write",
      );
  return result;
}

function appendMemoryEvents(
  clues: Clues,
  add: Context["add"],
  links: Link[],
  allocation?: GameplayAllocation,
) {
  const accesses = new Map(
      clues.memory_accesses.map((access) => [access.source_ref, access]),
    ),
    reads = new Map<string, GameplayMemoryFlow>(),
    writers = new Set<string>(),
    writeRelations = gameplayWriteRelations(clues.state_changes);
  const addWrite = (ref: string) => {
    if (writers.has(ref)) return;
    const write = accesses.get(ref);
    if (
      write === undefined ||
      write.kind !== "write" ||
      write.purpose !== "data" ||
      (write.space !== "nes-ram" && write.space !== "snes-wram")
    )
      throw new TypeError(`Missing gameplay write event ${ref}`);
    writers.add(ref);
    add({
      id: gameplayMemoryWriteId(ref),
      kind: "memory-write",
      point_id: write.point_id,
      space: write.space,
      address: write.address,
      source_refs: [ref],
    });
    if (write.address !== null)
      links.push({
        from: gameplayMemoryWriteId(ref),
        to: gameplayVariableId(write.space, write.address),
        kind: "state-write",
        at_point_id: write.point_id,
        relation: writeRelations.get(ref) ?? "physical-write",
        role: null,
        byte_position: null,
        mask: null,
        source_refs: [ref],
      });
  };
  for (const change of clues.state_changes)
    for (const write of change.writes) addWrite(write.source_ref);
  for (const flow of clues.memory_flows) {
    const read = accesses.get(flow.read_ref);
    if (read === undefined)
      throw new TypeError("Missing gameplay memory-flow access");
    addWrite(flow.write_ref);
    reads.set(flow.read_ref, flow);
    add({
      id: gameplayMemoryReadId(flow.read_ref),
      kind: "memory-read",
      point_id: read.point_id,
      space: flow.space,
      address: flow.address,
      source_refs: [flow.read_ref],
    });
    links.push({
      from: gameplayMemoryWriteId(flow.write_ref),
      to: gameplayMemoryReadId(flow.read_ref),
      kind: "reaching-write",
      at_point_id: flow.read_point_id,
      relation: flow.qualification,
      role: null,
      byte_position: null,
      mask: null,
      source_refs: gameplayReferences(
        allocation,
        "graph-memory-flow",
        [flow.write_ref, flow.read_ref],
        flow.source_refs,
      ),
    });
  }
  for (const link of clues.input_state_links) {
    addWrite(link.write_ref);
    links.push({
      from: gameplayInputId(link.input_ref),
      to: gameplayMemoryWriteId(link.write_ref),
      kind: "input-state-write",
      at_point_id: link.write_point_id,
      relation: link.relation,
      role: null,
      byte_position: null,
      mask: link.mask,
      source_refs: link.source_refs,
    });
  }
  appendInputResults(clues.input_result_links, addWrite, links);
  appendInputBits(clues.input_bit_links, addWrite, links);
  appendInputPairs(clues.input_pair_links, addWrite, links);
  return { reads, writeRelations };
}

function appendReadCondition(query: {
  subject: GameplayConditionSubject;
  rule: Clues["conditional_rules"][number];
  reads: ReadonlyMap<string, GameplayMemoryFlow>;
  links: Link[];
  allocation?: GameplayAllocation | undefined;
}): void {
  const { subject } = query;
  if (subject.kind !== "state-variable" || subject.access_ref === null) return;
  const flow = query.reads.get(subject.access_ref);
  if (flow === undefined || !gameplayFlowReadMatchesSubject(flow, subject))
    return;
  query.links.push({
    from: gameplayMemoryReadId(flow.read_ref),
    to: gameplayRuleId(query.rule.edge_ref),
    kind: "read-condition",
    at_point_id: flow.read_point_id,
    relation: "actual-read",
    role: subject.role,
    byte_position: subject.byte_position,
    mask: subject.mask,
    source_refs: gameplayReferences(
      query.allocation,
      "graph-read-condition",
      [flow.read_ref, query.rule.edge_ref],
      subject.source_refs,
    ),
  });
}

function appendConditionalEffects(
  rule: Clues["conditional_rules"][number],
  links: Link[],
  allocation?: GameplayAllocation,
) {
  if (rule.admission !== "followed") return;
  const sourceReferences = gameplayConditionalEffectReferences(
    rule,
    allocation,
  );
  for (const effect of rule.effects)
    links.push({
      from: gameplayRuleId(rule.edge_ref),
      to: gameplayEffectId(effect.point.id),
      kind: "conditional-effect",
      at_point_id: effect.point.id,
      relation: "conditional-region",
      role: null,
      byte_position: null,
      mask: null,
      source_refs: sourceReferences(effect),
    });
}

function mechanicNodes(allocation?: GameplayAllocation) {
  const nodes = new Map<string, { value: Node; refs: Set<string> }>();
  const add = (value: Node) => {
    let stored = nodes.get(value.id);
    if (stored === undefined) {
      allocation?.reserve(3 * 128, "graph-node");
      stored = { value, refs: new Set<string>() };
      nodes.set(value.id, stored);
    }
    for (const ref of value.source_refs) {
      if (stored.refs.has(ref)) continue;
      allocation?.reserve(64 + ref.length * 2, "graph-node-references");
      stored.refs.add(ref);
    }
  };
  return {
    add,
    has: (id: string) => nodes.has(id),
    values: () =>
      [...nodes.values()].map(({ value, refs }) => {
        allocation?.reserve(128 + refs.size * 64, "graph-node-output");
        return { ...value, source_refs: [...refs] };
      }),
  };
}

function appendInputAndVariableNodes(
  clues: Clues,
  add: Context["add"],
  allocation?: GameplayAllocation,
) {
  for (const input of clues.input_candidates)
    add({
      id: gameplayInputId(input.access_ref),
      kind: "input",
      point_id: input.point_id,
      space: null,
      address: input.cpu_address,
      source_refs: gameplayReferences(
        allocation,
        "graph-input",
        [input.access_ref],
        input.button_mapping?.source_refs ?? [],
      ),
    });
  for (const variable of clues.state_variables)
    add({
      id: gameplayVariableId(variable.space, variable.address),
      kind: "state-variable",
      point_id: null,
      space: variable.space,
      address: variable.address,
      source_refs: gameplayReferences(
        allocation,
        "graph-variable",
        variable.read_refs,
        variable.write_refs,
        variable.condition_refs,
      ),
    });
}

/** A shared memory cell is an index for investigation, never a temporal dataflow proof. */
export function buildGameplayMechanicGraph(
  clues: Clues,
  allocation?: GameplayAllocation,
): GameplayMechanicGraph {
  const nodes = mechanicNodes(allocation);
  const { add } = nodes;
  const links: Link[] = [];
  appendInputAndVariableNodes(clues, add, allocation);
  const memory = appendMemoryEvents(clues, add, links, allocation);
  appendGameplayEffects(clues, {
    add,
    links,
    writeRelations: memory.writeRelations,
    allocation,
  });
  appendGameplayValueProvenanceGraph(clues, { add, links, allocation });
  appendGameplayMemoryResultGraph(clues, links, allocation);
  for (const rule of clues.conditional_rules) {
    const condition = gameplayRuleId(rule.edge_ref);
    add({
      id: condition,
      kind: "condition",
      point_id: rule.branch.id,
      space: null,
      address: rule.branch.address,
      source_refs: gameplayReferences(
        allocation,
        "graph-condition",
        [rule.edge_ref],
        rule.condition.predicate_refs,
        rule.condition.producer_refs,
      ),
    });
    for (const subject of rule.condition.subjects) {
      const from =
        subject.kind === "input-read"
          ? gameplayInputId(subject.access_ref)
          : gameplayVariableId(subject.space, subject.address);
      if (!nodes.has(from))
        throw new TypeError(`Missing gameplay subject ${from}`);
      links.push({
        from,
        to: condition,
        kind:
          subject.kind === "input-read" ? "condition-input" : "condition-state",
        at_point_id: subject.at_point_id,
        relation: subject.relation,
        role: subject.role,
        byte_position: subject.byte_position,
        mask: subject.mask,
        source_refs: subject.source_refs,
      });
      appendReadCondition({
        subject,
        rule,
        reads: memory.reads,
        links,
        allocation,
      });
    }
    appendConditionalEffects(rule, links, allocation);
  }
  appendGameplayGuardContinuationGraph(clues, links, allocation);
  appendGameplayEffectControlGraph(clues, links, allocation);
  return {
    nodes: nodes.values(),
    links,
    limitations: [
      "State-variable nodes group a physical memory cell. Connections through that cell do not prove that a particular write reaches a later read, or that the cell has the same gameplay meaning in every context.",
      "Retained actual-read, local-dataflow and current value-equivalence witnesses connect inputs or state to conditions. Explicit memory-result-condition links bind a native flag to its original physical RMW effect, separately from that effect's operand reads. Missing links remain unknown; these are static relationships, not an observed play sequence.",
      "Reaching-write links connect exact write/read events qualified by a conditional NES trace, a local SFC CPU-data path or a unanimous acyclic SFC join. Such WRAM paths may cross each followed child of an original source-qualified branch with both edge admissions retained. Siblings keep separate physical histories. Source-proven direct BRA/BRL/JMP/JML transfers retain exact instruction, edge and RAM-version proof without extending symbolic identities or call authority. An acyclic join requires every original followed incoming edge to be qualified and to retain the same exact physical writer; equal values or RAM versions cannot merge different writer identities. This does not widen symbolic input/register or flag identity. Read-condition links require the condition subject's exact actual read; a shared cell or current value-equivalence never creates this causal chain. Unconditional writers remain separate event nodes.",
      "Input-state-write links retain byte copy or masked-copy provenance through one examined local path. They do not establish a named gameplay action or differential response to another button state.",
      "Every state-change point has one effect node. Possible-write and unknown-write links retain uncertain source footprints and never establish a guaranteed physical update or a reaching-write relation.",
      "Actual-operand links name the producing instruction's retained operand reads. They do not assert that an operand came from the destination cell or that any earlier write reached the read. Value nodes retain original register-value dependencies and byte selections at exact source points. Their arithmetic and logical operands are not Boolean influence proofs. Value-write links name actual stores, without treating an earlier read as the destination's old value or reviving overwritten registers by equal values.",
      "Input-effect links name an input read locally retained in an accumulator operand of the producing update. Their byte position belongs to that operation and their mask belongs to the input byte; they do not prove copied input, output-bit contribution or a differential gameplay response.",
      "Input-result-write links retain conditional bit equations for one actual result write using the original operand's known bits. local-bit-copy preserves selected source bits and local-bit-inversion complements them. Neither establishes a different branch result under another input or a gameplay meaning.",
      "Input-bit-write links retain an exact source bit and target bit at a definite physical NES trace write. Their mask selects target positions. Committed ordinary branches retain their path assumptions; calls, jumps, returns and interrupts end this bit trace. Later condition use still requires an independently qualified reaching-write and exact actual read, even when standalone bit identities are known.",
      "Input-pair-write edges name the earlier and later actual input reads of one two-input bit function. Truth-table rows use earlier*2+later and mask selects target positions. Read order does not establish frame order or separate hardware samples. A same-button active-high model can qualify a candidate state change; two active reads never prove uninterrupted holding.",
      "Guard-continuation links retain adjacent condition order on one conditional trace or unique local discovery corridor. They do not establish exclusive action availability, simultaneous truth, transitive effect ownership or the same state value at a later condition.",
    ],
  };
}
