import type {
  CartridgeGameplayReport,
  GameplayEffect,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import {
  GameplayCausalIndex,
  type GameplayCausalSlice,
  type GameplayCausalStop,
} from "./gameplayCausalSlice.js";
import { variableLabel, type Labels } from "./gameplayDraftLabels.js";
import {
  machineConditionContext,
  machineStatement,
} from "./gameplayMachineStatements.js";
import { gameplayStateChangeDescription } from "./gameplayStateChangeStatements.js";
import {
  buildGameplayRuleSummary,
  type PendingGameplayRuleSummary,
} from "./gameplayRuleSummaries.js";
import type { GameplayInputWriteStatement } from "./gameplayInputStatements.js";
import { gameplayRegisterInputNarratives } from "./gameplayRegisterInputStatements.js";
import { gameplayInputResultConditionNarratives } from "./gameplayInputResultStatements.js";
import { gameplayInputUse } from "./gameplayInputConditionNarrative.js";
import { gameplayInputBitConditionStatements } from "./gameplayInputBitStatements.js";
import { gameplayInputPairConditionStatements } from "./gameplayInputPairStatements.js";
import {
  gameplayCausalBoundaryTexts,
  gameplayUpdateChainText,
} from "./gameplayUpdateChainText.js";
import {
  gameplayEffectId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayVariableId,
  gameplayValueId,
} from "./gameplayMechanicGraph.js";
import { gameplayValueProvenanceNarratives } from "./gameplayValueProvenanceNarrative.js";
import { gameplayComparisonId } from "./gameplayValueProvenanceGraph.js";
import { gameplayMemoryResultStatement } from "./gameplayMemoryResultStatements.js";
import { gameplayCausalAddressRoleQuery } from "./gameplayCausalAddressSelections.js";

import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  gameplayReferenceValues,
  gameplayText,
} from "./gameplayAllocationCollections.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
type Query = {
  index: GameplayCausalIndex;
  rules: readonly Rule[];
  labels: Labels;
  scope: ReadonlySet<string>;
  game: GameplayGameInput | undefined;
  outcome_supports: ReadonlyMap<string, GameplayStatement>;
  inputWrites: ReadonlyMap<string, GameplayInputWriteStatement>;
};
const unique = <T>(items: readonly T[]) => [...new Set(items)];

function selectedChanges(
  index: GameplayCausalIndex,
  slice: GameplayCausalSlice,
) {
  if (!slice.cyclic) return slice.changes;
  const changes = new Map<string, GameplayEffect>();
  for (const flow of slice.terminal_flows) {
    const change = index.writers.get(flow.write_ref)!.change;
    changes.set(change.point.id, change);
  }
  if (slice.memory_result !== null) {
    const effect = index.effects.get(slice.memory_result.effect_point_id)!;
    changes.set(effect.point.id, effect);
  }
  return [...changes.values()];
}
function contextRules(
  query: Query,
  changes: readonly GameplayEffect[],
  target: Rule,
) {
  const owners = new Map<string, Rule>();
  for (const change of changes)
    for (const owner of query.index.owners.get(change.point.id) ?? [])
      if (
        owner.edge_ref !== target.edge_ref &&
        query.scope.has(owner.branch.id)
      )
        owners.set(owner.edge_ref, owner);
  return [...owners.values()];
}
function flowDescriptions(query: Query, flows: readonly GameplayMemoryFlow[]) {
  return flows.map((flow) => {
    const write = variableLabel(
      query.labels,
      flow.space,
      flow.address,
      flow.write_point_id,
    );
    const read = variableLabel(
      query.labels,
      flow.space,
      flow.address,
      flow.read_point_id,
    );
    return {
      text: gameplayText(
        query.labels.allocation,
        "draft-update-flow-text",
      )`${write.text} 的这次写入被后续 ${read.text} 的实际读取接收`,
      annotations: [...write.annotations, ...read.annotations],
    };
  });
}
function eventNodes(change: GameplayEffect) {
  return [
    gameplayEffectId(change.point.id),
    ...(change.operand_reads ?? []).map((read) =>
      gameplayMemoryReadId(read.read_ref),
    ),
    ...change.writes.flatMap((write) => [
      gameplayMemoryWriteId(write.source_ref),
      ...(write.address === null
        ? []
        : [gameplayVariableId(write.space, write.address)]),
    ]),
  ];
}

function valueNarratives(query: Query, slice: GameplayCausalSlice) {
  return gameplayValueProvenanceNarratives({
    nodes: slice.cyclic
      ? slice.value_nodes.filter((node) =>
          slice.value_conditions.some(
            (condition) =>
              "operation_id" in condition && condition.operation_id === node.id,
          ),
        )
      : slice.value_nodes,
    conditions: slice.value_conditions,
    comparisons: slice.value_comparisons,
    register_results: slice.register_results,
    memory_tests: slice.memory_tests,
    memory_register_operands: slice.cyclic
      ? []
      : slice.memory_register_operands,
    stores: slice.cyclic ? [] : slice.value_stores,
    inputs: slice.cyclic ? [] : slice.value_inputs,
    address_inputs: slice.cyclic ? [] : slice.address_inputs,
    address_selections: slice.address_selections,
    ...gameplayCausalAddressRoleQuery(slice, query.labels.allocation),
    scope: query.scope,
    accesses: query.index.accesses,
    labels: query.labels,
  });
}

function inputNarratives(
  query: Query,
  rule: Rule,
  slice: GameplayCausalSlice,
  guards: readonly Rule[],
) {
  const values = valueNarratives(query, slice);
  const memory =
    slice.memory_result === null
      ? undefined
      : gameplayMemoryResultStatement(
          slice.memory_result,
          rule.condition.flag,
          query.index.effects,
          query.labels,
        );
  const copiedInputs = slice.cyclic
    ? []
    : slice.inputs.flatMap((link) => {
        const input = query.inputWrites.get(link.write_ref);
        return input === undefined ? [] : [input];
      });
  const copies = copiedInputs.map((input) => input.statement);
  const registerNarratives = slice.cyclic
    ? []
    : gameplayRegisterInputNarratives(
        slice.register_inputs,
        query.labels,
        query.scope,
      );
  const registers = registerNarratives.map((input) => input.statement);
  const resultNarratives = slice.cyclic
    ? []
    : gameplayInputResultConditionNarratives({
        rule,
        flows: slice.terminal_flows,
        links: query.index.resultLinks,
        accesses: query.index.accesses,
        labels: query.labels,
        scope: query.scope,
      });
  const bitResults = resultNarratives.map((input) => input.statement);
  const packed = slice.cyclic
    ? []
    : [rule, ...guards].flatMap((condition) => {
        const context = {
          rule: condition,
          flows:
            condition === rule
              ? slice.terminal_flows
              : query.index.conditionFlows(condition),
          accesses: query.index.accesses,
          labels: query.labels,
          scope: query.scope,
        };
        return [
          ...gameplayInputBitConditionStatements({
            ...context,
            links: query.index.bitLinks,
          }),
          ...gameplayInputPairConditionStatements({
            ...context,
            links: query.index.pairLinks,
          }),
        ];
      });
  return {
    copies,
    registers,
    inputs: [...copies, ...registers, ...values.inputs],
    valueStatements: [
      ...values.values,
      ...values.meanings,
      ...(memory === undefined ? [] : [memory]),
    ],
    bitResults: [...bitResults, ...packed.map((result) => result.statement)],
    summaryInputs: [
      ...copies,
      ...registers,
      ...values.inputs,
      ...bitResults,
      ...packed.map((result) => result.summary),
    ],
    bitInputs: packed.flatMap((result) => result.input_refs),
    inputUses: [
      ...copiedInputs.map((input) =>
        gameplayInputUse(
          { access_ref: input.link.input_ref, mask: input.link.mask },
          input.statement,
          query.labels.allocation,
        ),
      ),
      ...registerNarratives.map((input) => input.input_use),
      ...resultNarratives.flatMap((input) => input.input_uses),
      ...packed.flatMap((input) => input.input_uses),
      ...values.input_uses,
    ],
    hasPacked: packed.length > 0,
  };
}

function updateReferences(
  query: Query,
  slice: GameplayCausalSlice,
  sources: {
    changes: readonly GameplayEffect[];
    flows: readonly GameplayMemoryFlow[];
    statements: readonly GameplayStatement[];
  },
) {
  const { changes, flows, statements } = sources;
  return gameplayReferences(
    query.labels.allocation,
    "draft-update-chain",
    gameplayReferenceValues(changes, (change) => change.source_refs),
    gameplayReferenceValues(flows, function* (flow) {
      yield flow.write_ref;
      yield flow.read_ref;
      yield* flow.source_refs;
    }),
    gameplayReferenceValues(statements, (statement) => statement.source_refs),
    gameplayReferenceValues(slice.value_nodes, (node) => node.source_refs),
    gameplayReferenceValues(slice.value_stores, (store) => store.source_refs),
    gameplayReferenceValues(
      slice.value_comparisons,
      (comparison) => comparison.source_refs,
    ),
    gameplayReferenceValues(
      slice.value_conditions,
      (condition) => condition.source_refs,
    ),
    gameplayReferenceValues(slice.stops, (stop) =>
      query.index.accesses.has(stop.ref) ? [stop.ref] : [],
    ),
  );
}

function updateNodes(facts: {
  changes: readonly GameplayEffect[];
  flows: readonly GameplayMemoryFlow[];
  narrative: ReturnType<typeof inputNarratives>;
  owners: readonly GameplayStatement[];
  target: GameplayStatement;
  slice: GameplayCausalSlice;
  allocation?: GameplayAllocation | undefined;
}) {
  const { changes, flows, narrative, owners, target, slice } = facts;
  const { inputs, bitResults } = narrative;
  return unique([
    ...changes.flatMap(eventNodes),
    ...slice.value_comparisons.map((comparison) =>
      gameplayComparisonId(comparison.id, facts.allocation),
    ),
    ...(slice.cyclic
      ? []
      : slice.value_nodes.map((node) =>
          gameplayValueId(node.id, facts.allocation),
        )),
    ...narrative.valueStatements.flatMap((value) => value.mechanic_node_ids),
    ...flows.flatMap((flow) => [
      gameplayMemoryWriteId(flow.write_ref),
      gameplayMemoryReadId(flow.read_ref),
      gameplayVariableId(flow.space, flow.address),
    ]),
    ...inputs.flatMap((input) => input.mechanic_node_ids),
    ...bitResults.flatMap((result) => result.mechanic_node_ids),
    ...owners.flatMap((owner) => owner.mechanic_node_ids),
    ...target.mechanic_node_ids,
  ]);
}

function updateStatement(query: Query, rule: Rule, slice: GameplayCausalSlice) {
  const changes = selectedChanges(query.index, slice),
    guards = contextRules(query, changes, rule);
  const narrative = inputNarratives(query, rule, slice, guards);
  const { inputs, bitResults, bitInputs, summaryInputs } = narrative;
  const flows = slice.cyclic ? slice.terminal_flows : slice.flows,
    descriptions = changes.map((change) =>
      gameplayStateChangeDescription(change, {
        labels: query.labels,
        accesses: query.index.accesses,
      }),
    ),
    owners = guards.map((owner) =>
      machineConditionContext(owner, query.labels),
    ),
    target = machineStatement(rule, query.labels, query.index.accesses),
    outcomes =
      query.game?.outcomes.filter(
        (outcome) => outcome.edge_ref === rule.edge_ref,
      ) ?? [],
    connections = flowDescriptions(query, flows),
    boundaries = gameplayCausalBoundaryTexts(
      slice.stops,
      query.labels.allocation,
    ),
    annotations = unique([
      ...descriptions.flatMap((value) => value.annotations),
      ...connections.flatMap((value) => value.annotations),
      ...inputs.flatMap((value) => value.annotation_ids),
      ...narrative.valueStatements.flatMap((value) => value.annotation_ids),
      ...bitResults.flatMap((value) => value.annotation_ids),
      ...owners.flatMap((value) => value.annotation_ids),
      ...target.annotation_ids,
      ...outcomes.map((outcome) => outcome.id),
    ]);
  const statement: GameplayStatement = {
    topic: "mechanic",
    text: gameplayUpdateChainText(query.labels, slice, {
      ...narrative,
      changes,
      descriptions,
      owners,
      target,
      outcomes,
      connections,
      boundaries,
    }),
    basis:
      annotations.length === 0 ? "static-derivation" : "caller-interpretation",
    verification:
      annotations.length === 0 ? "machine-evidence" : "unverified-meaning",
    source_refs: updateReferences(query, slice, {
      changes,
      flows,
      statements: [
        ...inputs,
        ...bitResults,
        ...narrative.valueStatements,
        ...owners,
        target,
      ],
    }),
    annotation_ids: annotations,
    mechanic_node_ids: updateNodes({
      allocation: query.labels.allocation,
      changes,
      flows,
      narrative,
      owners,
      target,
      slice,
    }),
  };
  const input_refs = unique([...admittedInputRefs(query, slice), ...bitInputs]);
  return {
    statement,
    input_refs,
    summary: buildGameplayRuleSummary({
      rule,
      relation: "state-update-chain",
      qualification: slice.qualification,
      labels: query.labels,
      scope: query.scope,
      accesses: query.index.accesses,
      support: statement,
      inputs: summaryInputs,
      input_refs,
      input_uses: narrative.inputUses,
      guards,
      changes,
      value_nodes: slice.cyclic ? [] : slice.value_nodes,
      ...gameplayCausalAddressRoleQuery(slice, query.labels.allocation),
      value_conditions: slice.value_context ? slice.value_conditions : [],
      values: narrative.valueStatements,
      outcomes,
      outcome_supports: query.outcome_supports,
      boundaries,
    }),
  };
}
function admittedInputRefs(query: Query, slice: GameplayCausalSlice) {
  if (slice.cyclic) return [];
  return unique([
    ...slice.inputs
      .filter((link) => query.inputWrites.has(link.write_ref))
      .map((link) => link.input_ref),
    ...slice.register_inputs.map((origin) => origin.input.input_ref),
    ...slice.value_inputs.map((read) => read.source_ref),
    ...slice.address_inputs.map((read) => read.source_ref),
  ]);
}

/** One union slice per terminal condition, never combinations of possible upstream paths. */
export function gameplayUpdateChainStatements(query: Query) {
  const statements: GameplayStatement[] = [],
    summaries: PendingGameplayRuleSummary[] = [],
    coveredReads = new Map<string, ReadonlySet<string>>(),
    inputConditions: { edge_ref: string; input_refs: string[] }[] = [],
    boundaries: GameplayCausalStop[] = [];
  for (const rule of query.rules) {
    const slice = query.index.slice(rule, query.scope);
    if (!slice.has_update) continue;
    const narrative = updateStatement(query, rule, slice);
    statements.push(narrative.statement);
    summaries.push(narrative.summary);
    if (narrative.input_refs.length > 0)
      inputConditions.push({
        edge_ref: rule.edge_ref,
        input_refs: narrative.input_refs,
      });
    boundaries.push(...slice.stops.filter((stop) => stop.reason !== "store"));
    coveredReads.set(
      rule.edge_ref,
      new Set(slice.terminal_flows.map((flow) => flow.read_ref)),
    );
  }
  return { statements, summaries, coveredReads, inputConditions, boundaries };
}
