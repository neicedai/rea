import type {
  CartridgeGameplayReport,
  GameplayEffect,
  GameplayMemoryFlow,
  GameplayInputStateLink,
  GameplayNode,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { buildGameplayDrafts } from "./gameplayDrafts.js";
import { buildGameplayMechanicGraph } from "./gameplayMechanicGraph.js";
import { gameplayMemoryFlowSourceMatches } from "./gameplayMemoryFlow.js";
import {
  gameplayInputLayouts,
  gameplayInputLayoutsForRead,
} from "./gameplayInputLayoutAdmission.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import { admitGameplayMemoryResults } from "./gameplayMemoryResultAdmission.js";
import { admitGameplayStoreBeforeReads } from "./gameplayStoreBeforeAdmission.js";
import { gameplayInputResults } from "./gameplayInputResults.js";
import { gameplayInputBits } from "./gameplayInputBits.js";
import { gameplayInputPairs } from "./gameplayInputPairs.js";
import { admitGameplayHardwareUses } from "./gameplayHardwareUseAdmission.js";

import type { GameplayAllocation } from "./gameplayAllocation.js";
import { admitGameplayClues } from "./gameplayClueAllocation.js";
import { GameplayConditionalRegionIndex } from "./gameplayConditionalRegion.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import { gameplayControlClues } from "./gameplayControlDependencies.js";
import { gameplayComparisonMemorySources } from "./gameplayComparisonMemorySources.js";
import { gameplayComparisonStoredResults } from "./gameplayComparisonStoredResults.js";
import { gameplayComparisonStoredDependencies } from "./gameplayComparisonStoredDependencies.js";
import { createGameplayStoredResultIndex } from "./gameplayStoredResultIndex.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Variable = CartridgeGameplayReport["state_variables"][number];
export type GameplayClues = Pick<
  CartridgeGameplayReport,
  | "input_candidates"
  | "memory_accesses"
  | "state_changes"
  | "input_result_links"
  | "input_pair_links"
  | "input_bit_links"
  | "memory_flows"
  | "hardware_uses"
  | "store_before_reads"
  | "value_provenance"
  | "comparison_memory_sources"
  | "comparison_stored_results"
  | "comparison_stored_dependencies"
  | "input_state_links"
  | "state_variables"
  | "conditional_rules"
  | "guard_continuations"
  | "guard_effect_controls"
  | "control_target_frontiers"
  | "dispatch_candidates"
>;

function variableFor(
  variables: Map<string, Variable>,
  space: Variable["space"],
  address: number,
): Variable {
  const key = `${space}:${address}`;
  const existing = variables.get(key);
  if (existing !== undefined) return existing;
  const prefix = space === "nes-ram" ? "RAM" : "WRAM";
  const digits = space === "nes-ram" ? 4 : 5;
  const variable: Variable = {
    space,
    address,
    name: `${prefix}[$${address.toString(16).toUpperCase().padStart(digits, "0")}]`,
    semantic_role: null,
    read_refs: [],
    write_refs: [],
    condition_refs: [],
  };
  variables.set(key, variable);
  return variable;
}

function inputBindings(source: GameplaySource) {
  const bindings = new Map<
    string,
    NonNullable<GameplaySource["input_bindings"]>[number]
  >();
  for (const binding of source.input_bindings ?? []) {
    if (
      source.operation !== "trace_nes_code" ||
      bindings.has(binding.access_ref)
    )
      throw new TypeError(
        `Inconsistent gameplay input binding ${binding.access_ref}`,
      );
    bindings.set(binding.access_ref, binding);
  }
  return bindings;
}

function collectPoints(source: GameplaySource) {
  const nodes = new Map<string, GameplayNode>();
  const accesses = new Map<string, GameplayNode["accesses"][number]>();
  const accessRefs = new Map<string, GameplayNode["accesses"][number]>();
  const variables = new Map<string, Variable>();
  const input_candidates: CartridgeGameplayReport["input_candidates"] = [];
  const bindings = inputBindings(source);
  const layouts = gameplayInputLayouts(source);
  const inputRefs = new Set<string>();
  for (const node of source.nodes) {
    if (nodes.has(node.point.id))
      throw new TypeError(`Duplicate gameplay point ${node.point.id}`);
    nodes.set(node.point.id, node);
    for (const access of node.accesses) {
      if (
        access.point_id !== node.point.id ||
        accesses.has(access.id) ||
        accessRefs.has(access.source_ref)
      )
        throw new TypeError(`Inconsistent gameplay access ${access.id}`);
      accesses.set(access.id, access);
      accessRefs.set(access.source_ref, access);
      if (
        access.purpose === "stack" ||
        access.address === null ||
        (access.space !== "nes-ram" && access.space !== "snes-wram")
      )
        continue;
      const variable = variableFor(variables, access.space, access.address);
      variable[access.kind === "read" ? "read_refs" : "write_refs"].push(
        access.source_ref,
      );
    }
    for (const id of node.input_candidates) {
      const access = accesses.get(id);
      if (access === undefined || access.point_id !== node.point.id)
        throw new TypeError(`Missing gameplay input access ${id}`);
      input_candidates.push({
        point_id: node.point.id,
        access_ref: access.source_ref,
        cpu_address: access.cpu_address,
        interpretation: "controller-register-read-candidate",
        button_mapping: bindings.get(access.source_ref) ?? null,
        layout_hypotheses: gameplayInputLayoutsForRead(access, layouts),
      });
      inputRefs.add(access.source_ref);
    }
  }
  for (const reference of [...bindings.keys(), ...layouts.keys()])
    if (!inputRefs.has(reference))
      throw new TypeError(`Missing gameplay bound input ${reference}`);
  return { nodes, accesses, accessRefs, variables, input_candidates };
}

function memoryFlows(
  source: GameplaySource,
  byRef: ReadonlyMap<string, GameplayNode["accesses"][number]>,
): GameplayMemoryFlow[] {
  const flows = [...(source.memory_flows ?? [])];
  if (flows.length === 0) return flows;
  const reads = new Set<string>();
  for (const flow of flows) {
    if (!gameplayMemoryFlowSourceMatches(source, flow))
      throw new TypeError(
        "Temporal memory flow requires its qualified source operation and memory space.",
      );
    const write = byRef.get(flow.write_ref);
    const read = byRef.get(flow.read_ref);
    if (
      reads.has(flow.read_ref) ||
      write?.kind !== "write" ||
      read?.kind !== "read" ||
      write.purpose !== "data" ||
      read.purpose !== "data" ||
      write.point_id !== flow.write_point_id ||
      read.point_id !== flow.read_point_id ||
      write.space !== flow.space ||
      read.space !== flow.space ||
      write.address !== flow.address ||
      read.address !== flow.address
    )
      throw new TypeError(`Inconsistent gameplay memory flow ${flow.read_ref}`);
    reads.add(flow.read_ref);
  }
  return flows;
}

function inputStateLinks(
  source: GameplaySource,
  accesses: ReadonlyMap<string, GameplayNode["accesses"][number]>,
  candidates: CartridgeGameplayReport["input_candidates"],
  nodes: ReadonlyMap<string, GameplayNode>,
): GameplayInputStateLink[] {
  const links = [...(source.input_state_links ?? [])];
  const inputs = new Map(
    candidates.map((input) => [input.access_ref, input.point_id]),
  );
  const seen = new Set<string>();
  for (const link of links) {
    const input = accesses.get(link.input_ref),
      write = accesses.get(link.write_ref);
    const key = link.write_ref;
    if (
      seen.has(key) ||
      inputs.get(link.input_ref) !== link.input_point_id ||
      input?.kind !== "read" ||
      input.purpose !== "data" ||
      input.point_id !== link.input_point_id ||
      write?.kind !== "write" ||
      write.purpose !== "data" ||
      write.point_id !== link.write_point_id ||
      write.space !== link.space ||
      write.address !== link.address ||
      !["STA", "STX", "STY"].includes(
        nodes.get(link.write_point_id)?.point.mnemonic ?? "",
      ) ||
      !link.source_refs.includes(link.input_ref) ||
      !link.source_refs.includes(link.write_ref)
    )
      throw new TypeError(
        `Inconsistent gameplay input-state link ${link.write_ref}`,
      );
    seen.add(key);
  }
  return links;
}

function collectRules(
  source: GameplaySource,
  nodes: ReadonlyMap<string, GameplayNode>,
  changes: ReadonlyMap<string, GameplayEffect>,
  allocation?: GameplayAllocation,
) {
  const regions = new GameplayConditionalRegionIndex({
    source,
    nodes,
    changes,
    allocation,
  });
  const conditional_rules: Rule[] = [];
  const dispatch_candidates: CartridgeGameplayReport["dispatch_candidates"] =
    [];
  for (const edge of source.transfers) {
    if (
      (edge.kind === "branch-taken" || edge.kind === "branch-not-taken") &&
      edge.condition !== null
    )
      conditional_rules.push({
        branch: nodes.get(edge.from)!.point,
        edge_ref: edge.source_ref,
        outcome: edge.kind,
        admission: edge.admission,
        unresolved_reason: edge.unresolved_reason,
        condition: edge.condition,
        ...regions.branch(edge),
        interpretation: "conditional-machine-state-candidate",
      });
    if (edge.indirect && (edge.kind === "call" || edge.kind === "jump"))
      dispatch_candidates.push({
        point_id: edge.from,
        kind: edge.kind,
        target_address: edge.target_address,
        admission: edge.admission,
        unresolved_reason: edge.unresolved_reason,
        source_ref: edge.source_ref,
      });
  }
  const guard_continuations = regions.continuations(conditional_rules);
  const controlClues = gameplayControlClues({
    source,
    nodes,
    changes,
    rules: conditional_rules,
    allocation,
  });
  return {
    conditional_rules,
    dispatch_candidates,
    ...(guard_continuations.length === 0 ? {} : { guard_continuations }),
    ...controlClues,
  };
}

function includeConditionVariables(
  variables: Map<string, Variable>,
  rules: readonly Rule[],
) {
  for (const rule of rules)
    for (const subject of rule.condition.subjects) {
      if (subject.kind !== "state-variable") continue;
      const variable = variableFor(variables, subject.space, subject.address);
      variable.condition_refs.push(rule.edge_ref);
    }
  for (const variable of variables.values())
    variable.condition_refs = [...new Set(variable.condition_refs)];
}

function unansweredQuestions(
  source: GameplaySource,
  report: Pick<
    CartridgeGameplayReport,
    "input_candidates" | "state_variables" | "conditional_rules"
  >,
): CartridgeGameplayReport["unresolved_questions"] {
  const rootRefs = source.entries.map((entry) => entry.source_ref);
  const variableRefs = report.state_variables.flatMap((variable) => [
    ...variable.read_refs,
    ...variable.write_refs,
  ]);
  const ruleRefs = report.conditional_rules.map((rule) => rule.edge_ref);
  return [
    {
      topic: "game-inventory",
      question:
        "Which menu selections and entry paths represent distinct games or modes?",
      source_refs: rootRefs,
    },
    {
      topic: "controls",
      question:
        "Which button actions correspond to the observed input reads and state changes?",
      source_refs: report.input_candidates.map((item) => item.access_ref),
    },
    {
      topic: "state-meaning",
      question:
        "What gameplay meaning does each observed RAM state variable have?",
      source_refs: variableRefs,
    },
    {
      topic: "objective",
      question: "What must the player accomplish in each game or mode?",
      source_refs: rootRefs,
    },
    {
      topic: "progression",
      question:
        "Which state changes advance a stage, round, level or game mode?",
      source_refs: ruleRefs,
    },
    {
      topic: "win-loss",
      question:
        "Which conditions establish success, failure, restart or game over?",
      source_refs: ruleRefs,
    },
    {
      topic: "coverage",
      question:
        "Which unexamined inputs, execution paths and runtime observations remain necessary to explain the game rules?",
      source_refs: [...source.frontier_refs, ...source.pending_refs],
    },
  ];
}

/** One owner assembles source-linked clues for full reports and scoped comparison drafts. */
export function projectCartridgeGameplayClues(
  source: GameplaySource,
  allocation?: GameplayAllocation,
): GameplayClues {
  admitGameplayClues(source, allocation);
  const { nodes, accesses, accessRefs, variables, input_candidates } =
    collectPoints(source);
  const changes = gameplayStateChanges(source);
  admitGameplayMemoryResults(source, changes, allocation);
  const rules = collectRules(source, nodes, changes, allocation);
  includeConditionVariables(variables, rules.conditional_rules);
  const state_changes = [...changes.values()];
  const store_before_reads = admitGameplayStoreBeforeReads(
    source,
    { nodes, accesses: accessRefs, effects: changes },
    allocation,
  );
  const hardware_uses = admitGameplayHardwareUses(
    source,
    { nodes, accesses: accessRefs, effects: changes },
    allocation,
  );
  const clues: GameplayClues = {
    input_candidates,
    memory_accesses: [...accesses.values()],
    state_changes,
    input_result_links: gameplayInputResults(state_changes, accessRefs),
    input_pair_links: gameplayInputPairs(source, accessRefs, input_candidates, {
      effects: state_changes,
      allocation,
    }),
    input_bit_links: gameplayInputBits(source, accessRefs, input_candidates, {
      effects: state_changes,
      allocation,
    }),
    memory_flows: memoryFlows(source, accessRefs),
    input_state_links: inputStateLinks(
      source,
      accessRefs,
      input_candidates,
      nodes,
    ),
    state_variables: [...variables.values()],
    ...rules,
    ...(store_before_reads === undefined ? {} : { store_before_reads }),
    ...(hardware_uses === undefined ? {} : { hardware_uses }),
  };
  const value_provenance = admitGameplayValueProvenance(
    source,
    changes,
    allocation,
  );
  if (value_provenance !== undefined) clues.value_provenance = value_provenance;
  const comparison_memory_sources = gameplayComparisonMemorySources(
    clues,
    allocation,
  );
  if (comparison_memory_sources.length > 0)
    clues.comparison_memory_sources = comparison_memory_sources;
  const storedResultIndex = createGameplayStoredResultIndex(
    source,
    clues,
    allocation,
  );
  const comparison_stored_results =
    storedResultIndex === null
      ? []
      : gameplayComparisonStoredResults(storedResultIndex);
  if (comparison_stored_results.length > 0)
    clues.comparison_stored_results = comparison_stored_results;
  const comparison_stored_dependencies =
    storedResultIndex === null
      ? []
      : gameplayComparisonStoredDependencies(storedResultIndex);
  if (comparison_stored_dependencies.length > 0)
    clues.comparison_stored_dependencies = comparison_stored_dependencies;
  return clues;
}

/** Preserve one source identity for the report and its read-only gameplay views. */
export function gameplaySourceIdentity(
  source: GameplaySource,
  evidenceId: string,
): CartridgeGameplayReport["source"] {
  return {
    evidence_id: evidenceId,
    operation:
      source.operation ??
      (source.platform === "nes" ? "discover_nes_code" : "discover_snes_code"),
    platform: source.platform,
    artifact: source.artifact,
  };
}

/** Derive source-linked machine-state clues, without assigning gameplay meanings. */
export function projectCartridgeGameplay(
  source: GameplaySource,
  evidenceId: string,
  games?: readonly GameplayGameInput[],
  allocation?: GameplayAllocation,
): CartridgeGameplayReport {
  const clues = projectCartridgeGameplayClues(source, allocation),
    identity = gameplaySourceIdentity(source, evidenceId);
  return {
    source: identity,
    coverage: {
      source_status: source.status,
      source_termination: source.termination,
      examined_instruction_points: source.nodes.filter(
        (node) => node.point.kind === "instruction",
      ).length,
      memory_accesses: clues.memory_accesses.length,
      frontier_refs: [...source.frontier_refs],
      pending_refs: [...source.pending_refs],
      whole_game_rules_complete: false,
    },
    entry_points: [...source.entries],
    points: source.nodes.map((node) => node.point),
    ...clues,
    mechanic_graph: buildGameplayMechanicGraph(clues, allocation),
    game_drafts: buildGameplayDrafts(
      source,
      { ...clues, source: identity },
      games,
      allocation,
    ),
    unresolved_questions: unansweredQuestions(source, clues),
    limitations: [
      ...new Set([
        ...source.limitations,
        "Conditional rules describe nearby machine-state changes in one source analysis context. They do not establish gameplay meanings or complete behavior across calls, joins, interrupts or transfer phases.",
        "Controller-register reads are input candidates. Button mappings, variable meanings, game inventory, objectives, progression and win/loss rules remain unverified.",
        "All source references are JSON pointers into the linked source Evidence normalized_result; examined static coverage or a qualified trace does not prove whole-game rule completeness.",
        "Memory-flow edges require an exact actual read and physical latest-write proof, qualified by a conditional NES trace or source-qualified SFC physical paths and unanimous acyclic joins. Original roots, frontiers, unsupported incoming control, unproved calls or returns, cycles and execution phases retain their boundaries. An absent edge is unknown; shared addresses or equal values do not establish a dependency.",
        "Register-value provenance retains actual read, transport and arithmetic/logical operation identities through exact data-store bytes. Carry, decimal mode, width and original value knowledge remain qualified by the source. A value dependency does not prove input-bit influence, a target's old value, a player's action or a victory condition.",
        "Input-state links describe a locally proved byte copy or masked copy into an actual RAM data write. They do not identify the player's action, variable meaning or behavior across unexamined control boundaries.",
      ]),
    ],
  };
}
