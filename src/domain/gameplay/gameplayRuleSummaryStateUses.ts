import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayValueNode } from "./gameplayValueProvenance.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
export type GameplayRuleStateUse = {
  space: "nes-ram" | "snes-wram";
  address: number;
  role:
    | "tested-value"
    | "guard-value"
    | "write-target"
    | "update-operand"
    | "value-source"
    | "address-source";
  at_point_id: string;
  source_refs: string[];
};
type Query = {
  rule: Rule;
  guards: readonly Rule[];
  changes: readonly GameplayEffect[];
  value_nodes?: readonly GameplayValueNode[];
  address_node_ids?: ReadonlySet<string>;
  address_reads?: readonly GameplayAccess[];
  data_node_ids?: ReadonlySet<string>;
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
};

function stateAccess(
  access: GameplayAccess | undefined,
  point: string,
  reference: string,
  kind: GameplayAccess["kind"],
): access is GameplayAccess & {
  space: GameplayRuleStateUse["space"];
  address: number;
} {
  return (
    access !== undefined &&
    access.source_ref === reference &&
    access.point_id === point &&
    access.kind === kind &&
    access.purpose === "data" &&
    (access.space === "nes-ram" || access.space === "snes-wram") &&
    access.address !== null
  );
}

function appendValueUses(
  query: Query,
  result: GameplayRuleStateUse[],
  allocation?: GameplayAllocation,
) {
  for (const node of query.value_nodes ?? []) {
    if (node.kind !== "read" || !query.scope.has(node.point_id)) continue;
    const read = query.accesses.get(node.read_ref);
    if (!stateAccess(read, node.point_id, node.read_ref, "read")) continue;
    allocation?.reserve(128, "draft-rule-summary-value-state-roles");
    const roles: GameplayRuleStateUse["role"][] = [];
    if (query.data_node_ids === undefined || query.data_node_ids.has(node.id))
      roles.push("value-source");
    if (query.address_node_ids?.has(node.id)) roles.push("address-source");
    for (const role of roles) {
      allocation?.reserve(256, "draft-rule-summary-value-state-use");
      result.push({
        space: read.space,
        address: read.address,
        role,
        at_point_id: read.point_id,
        source_refs: gameplayReferences(
          allocation,
          "draft-rule-summary-value-state-proof",
          node.source_refs,
          [read.source_ref],
        ),
      });
    }
  }
}

function appendPointerUses(
  query: Query,
  result: GameplayRuleStateUse[],
  allocation?: GameplayAllocation,
) {
  for (const pointer of query.address_reads ?? []) {
    const read = query.accesses.get(pointer.source_ref);
    if (
      read?.kind !== "read" ||
      read.point_id !== pointer.point_id ||
      !query.scope.has(read.point_id) ||
      (read.purpose !== "data" && read.purpose !== "transfer") ||
      read.address === null ||
      (read.space !== "nes-ram" && read.space !== "snes-wram")
    )
      continue;
    allocation?.reserve(256, "draft-rule-summary-pointer-state-use");
    result.push({
      space: read.space,
      address: read.address,
      role: "address-source",
      at_point_id: read.point_id,
      source_refs: [read.source_ref],
    });
  }
}

/** Preserve each owner's declared roles; references never discover another use. */
export function gameplayRuleSummaryStateUses(
  query: Query,
  allocation?: GameplayAllocation,
): GameplayRuleStateUse[] {
  allocation?.reserve(128, "draft-rule-summary-state-uses");
  const result: GameplayRuleStateUse[] = [];
  const condition = (rule: Rule, role: "tested-value" | "guard-value") => {
    if (rule.admission !== "followed" || !query.scope.has(rule.branch.id))
      return;
    for (const subject of rule.condition.subjects) {
      if (
        subject.kind !== "state-variable" ||
        !query.scope.has(subject.at_point_id)
      )
        continue;
      if (subject.relation === "actual-read") {
        const read =
          subject.access_ref === null
            ? undefined
            : query.accesses.get(subject.access_ref);
        if (
          read?.kind !== "read" ||
          read.purpose !== "data" ||
          read.source_ref !== subject.access_ref ||
          read.space !== subject.space ||
          read.address !== subject.address ||
          !query.scope.has(read.point_id)
        )
          continue;
      }
      allocation?.reserve(256, "draft-rule-summary-condition-state-use");
      result.push({
        space: subject.space,
        address: subject.address,
        role,
        at_point_id: subject.at_point_id,
        source_refs: gameplayReferences(
          allocation,
          "draft-rule-summary-condition-state-proof",
          [rule.edge_ref, rule.branch.analysis_ref],
          rule.condition.producer_refs,
          rule.condition.predicate_refs,
          subject.source_refs,
          subject.access_ref === null ? [] : [subject.access_ref],
        ),
      });
    }
  };
  condition(query.rule, "tested-value");
  for (const guard of query.guards) condition(guard, "guard-value");
  for (const change of query.changes) {
    if (!query.scope.has(change.point.id)) continue;
    for (const write of change.writes) {
      const access = query.accesses.get(write.source_ref);
      if (
        !stateAccess(access, change.point.id, write.source_ref, "write") ||
        write.point_id !== access.point_id ||
        write.kind !== access.kind ||
        write.purpose !== access.purpose ||
        write.space !== access.space ||
        write.address !== access.address
      )
        continue;
      allocation?.reserve(256, "draft-rule-summary-write-state-use");
      result.push({
        space: access.space,
        address: access.address,
        role: "write-target",
        at_point_id: access.point_id,
        source_refs: change.source_refs,
      });
    }
    for (const operand of change.operand_reads ?? []) {
      const access = query.accesses.get(operand.read_ref);
      if (!stateAccess(access, change.point.id, operand.read_ref, "read"))
        continue;
      allocation?.reserve(256, "draft-rule-summary-operand-state-use");
      result.push({
        space: access.space,
        address: access.address,
        role: "update-operand",
        at_point_id: access.point_id,
        source_refs: change.source_refs,
      });
    }
  }
  appendValueUses(query, result, allocation);
  appendPointerUses(query, result, allocation);
  return result;
}
