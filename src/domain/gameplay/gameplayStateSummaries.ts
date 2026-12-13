import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import {
  gameplayEffectId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import type { GameplayRuleStateUse } from "./gameplayRuleSummaryStateUses.js";
import { gameplayPointerReadMatches } from "./gameplayPointerSelectionAdmission.js";
import type { GameplayStateSummary } from "./gameplayStateSummaryContract.js";
import {
  gameplayStateUsageText,
  type GameplayStateConditionUse,
  type GameplayStateOperationUse,
} from "./gameplayStateSummaryText.js";

type StateAccess = GameplayAccess & {
  space: GameplayStateSummary["space"];
  address: number;
};
type Cell = {
  space: GameplayStateSummary["space"];
  address: number;
  reads: GameplayAccess[];
  writes: GameplayAccess[];
  operations: Map<string, GameplayStateOperationUse>;
  conditions: GameplayStateConditionUse[];
  condition_uses: GameplayStateSummary["condition_uses"];
  related_rules: Map<number, Set<GameplayRuleStateUse["role"]>>;
  proofs: string[][];
};
type Query = {
  clues: Pick<
    CartridgeGameplayReport,
    | "memory_accesses"
    | "state_changes"
    | "conditional_rules"
    | "value_provenance"
  >;
  scope: ReadonlySet<string>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  game: GameplayGameInput | undefined;
  summaries: readonly PendingGameplayRuleSummary[];
  statements: GameplayStatement[];
  variable_supports: ReadonlyMap<string, GameplayStatement>;
  allocation?: GameplayAllocation | undefined;
};

function stateAccess(
  access: GameplayAccess | undefined,
  scope: ReadonlySet<string>,
): access is StateAccess {
  return (
    access !== undefined &&
    scope.has(access.point_id) &&
    access.purpose === "data" &&
    access.address !== null &&
    (access.space === "nes-ram" || access.space === "snes-wram")
  );
}

class StateUsageIndex {
  readonly cells = new Map<string, Cell>();
  private readonly pointers = new Set<string>();
  constructor(private readonly query: Query) {
    for (const selection of query.clues.value_provenance?.address_selections ??
      []) {
      if (
        selection.addressing_mode !== "indirect" ||
        !query.scope.has(selection.point_id)
      )
        continue;
      for (const pointer of selection.pointer.reads) {
        const read = query.accesses.get(pointer.read_ref);
        if (!gameplayPointerReadMatches(selection, pointer, read)) continue;
        query.allocation?.reserve(
          128 + pointer.read_ref.length * 2,
          "draft-state-pointer-read-index",
        );
        this.pointers.add(pointer.read_ref);
      }
    }
  }
  private pointerAccess(access: GameplayAccess): access is StateAccess {
    return (
      access.kind === "read" &&
      this.pointers.has(access.source_ref) &&
      this.query.scope.has(access.point_id) &&
      access.address !== null &&
      (access.space === "nes-ram" || access.space === "snes-wram")
    );
  }

  cell(space: GameplayStateSummary["space"], address: number): Cell {
    const key = gameplayVariableId(space, address);
    let cell = this.cells.get(key);
    if (cell === undefined) {
      this.query.allocation?.reserve(1024, "draft-state-cell");
      cell = {
        space,
        address,
        reads: [],
        writes: [],
        operations: new Map(),
        conditions: [],
        condition_uses: [],
        related_rules: new Map(),
        proofs: [],
      };
      this.cells.set(key, cell);
    }
    return cell;
  }

  collectAccesses(): void {
    for (const access of this.query.clues.memory_accesses) {
      if (!stateAccess(access, this.query.scope) && !this.pointerAccess(access))
        continue;
      this.query.allocation?.reserve(128, "draft-state-access");
      const cell = this.cell(access.space, access.address);
      (access.kind === "read" ? cell.reads : cell.writes).push(access);
    }
  }

  private operation(access: StateAccess, effect: GameplayEffect) {
    const cell = this.cell(access.space, access.address);
    let use = cell.operations.get(effect.point.id);
    if (use === undefined) {
      this.query.allocation?.reserve(512, "draft-state-operation");
      use = { effect, writes: [], operands: [] };
      cell.operations.set(effect.point.id, use);
    }
    return use;
  }

  collectOperations(): void {
    for (const effect of this.query.clues.state_changes) {
      if (!this.query.scope.has(effect.point.id)) continue;
      for (const write of effect.writes) {
        if (!stateAccess(write, this.query.scope)) continue;
        this.query.allocation?.reserve(128, "draft-state-operation-write");
        this.operation(write, effect).writes.push(write);
      }
      for (const operand of effect.operand_reads ?? []) {
        const read = this.query.accesses.get(operand.read_ref);
        if (!stateAccess(read, this.query.scope) || read.kind !== "read")
          continue;
        this.query.allocation?.reserve(256, "draft-state-operation-operand");
        this.operation(read, effect).operands.push({
          read,
          byte_position: operand.byte_position,
        });
      }
    }
  }

  collectConditions(): void {
    for (const rule of this.query.clues.conditional_rules) {
      if (
        rule.admission !== "followed" ||
        !this.query.scope.has(rule.branch.id)
      )
        continue;
      for (const subject of rule.condition.subjects) {
        if (
          subject.kind !== "state-variable" ||
          !this.query.scope.has(subject.at_point_id)
        )
          continue;
        if (subject.relation === "actual-read") {
          const read =
            subject.access_ref === null
              ? undefined
              : this.query.accesses.get(subject.access_ref);
          if (
            !stateAccess(read, this.query.scope) ||
            read.kind !== "read" ||
            read.space !== subject.space ||
            read.address !== subject.address
          )
            continue;
        }
        this.query.allocation?.reserve(768, "draft-state-condition-use");
        const cell = this.cell(subject.space, subject.address);
        cell.conditions.push({ rule, subject });
        cell.condition_uses.push({
          condition_ref: rule.edge_ref,
          at_point_id: subject.at_point_id,
          access_ref: subject.access_ref,
          relation: subject.relation,
          role: subject.role,
          mask: subject.mask,
          byte_position: subject.byte_position,
          source_refs: gameplayReferences(
            this.query.allocation,
            "draft-state-condition-proof",
            [rule.edge_ref, rule.branch.analysis_ref],
            rule.condition.producer_refs,
            rule.condition.predicate_refs,
            subject.source_refs,
            subject.access_ref === null ? [] : [subject.access_ref],
          ),
        });
      }
    }
  }

  collectRuleUses(): void {
    for (const [index, summary] of this.query.summaries.entries())
      for (const use of summary.state_uses) {
        if (!this.query.scope.has(use.at_point_id)) continue;
        const cell = this.cell(use.space, use.address);
        let roles = cell.related_rules.get(index);
        if (roles === undefined) {
          this.query.allocation?.reserve(256, "draft-state-related-rule");
          roles = new Set();
          cell.related_rules.set(index, roles);
        }
        if (!roles.has(use.role)) {
          this.query.allocation?.reserve(128, "draft-state-related-role");
          roles.add(use.role);
        }
        this.query.allocation?.reserve(64, "draft-state-rule-proof");
        cell.proofs.push(use.source_refs);
      }
  }
}

function machineStatement(
  cell: Cell,
  allocation?: GameplayAllocation,
): GameplayStatement {
  allocation?.reserve(
    256 + cell.operations.size * 128,
    "draft-state-canonical",
  );
  const operations = [...cell.operations.values()];
  return {
    topic: "state",
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
    text: gameplayStateUsageText({ ...cell, operations, allocation }),
    source_refs: gameplayReferences(
      allocation,
      "draft-state-canonical-proof",
      gameplayReferenceValues(cell.reads, (access) => [access.source_ref]),
      gameplayReferenceValues(cell.writes, (access) => [access.source_ref]),
      gameplayReferenceValues(operations, (use) => use.effect.source_refs),
      gameplayReferenceValues(cell.condition_uses, (use) => use.source_refs),
      gameplayReferenceValues(cell.proofs, (refs) => refs),
    ),
    mechanic_node_ids: gameplayReferences(
      allocation,
      "draft-state-canonical-nodes",
      [gameplayVariableId(cell.space, cell.address)],
      gameplayReferenceValues(operations, (use) => [
        gameplayEffectId(use.effect.point.id),
      ]),
      gameplayReferenceValues(cell.conditions, (use) => [
        gameplayRuleId(use.rule.edge_ref),
      ]),
    ),
  };
}

function stateMeaningIndex(
  query: Query,
  statementIndices: ReadonlyMap<GameplayStatement, number>,
): ReadonlyMap<string, GameplayStateSummary["meanings"]> {
  query.allocation?.reserve(128, "draft-state-meaning-index");
  const result = new Map<string, GameplayStateSummary["meanings"]>();
  for (const variable of query.game?.variables ?? []) {
    if (variable.at_point_ids.some((point) => !query.scope.has(point)))
      continue;
    const statement = query.variable_supports.get(variable.id),
      index =
        statement === undefined ? undefined : statementIndices.get(statement);
    if (index === undefined)
      throw new TypeError("State meaning has no canonical caller statement");
    query.allocation?.reserve(
      256 + variable.at_point_ids.length * 128,
      "draft-state-meaning",
    );
    const key = gameplayVariableId(variable.space, variable.address);
    let meanings = result.get(key);
    if (meanings === undefined) {
      query.allocation?.reserve(256, "draft-state-meaning-cell");
      meanings = [];
      result.set(key, meanings);
    }
    meanings.push({
      annotation_id: variable.id,
      at_point_ids: [...variable.at_point_ids],
      statement_index: index,
    });
  }
  return result;
}

function stateBoundaries(
  cell: Cell,
  allocation?: GameplayAllocation,
): string[] {
  allocation?.reserve(512, "draft-state-boundaries");
  const boundaries = [
    "按同一物理 RAM 单元归组；共享地址不单独证明跨时刻、跨入口或跨规则的因果关系。",
    "关联规则保留各自输入、路径限定和候选结果；此处未增加新的胜负解释。",
  ];
  for (const use of cell.operations.values()) {
    if (use.effect.width_bits !== 16) continue;
    boundaries.push(
      "字节位置属于原始操作；同一次 16 位操作不会据此成为两个独立计数器，也不确认完整字变量的游戏用途。",
    );
    break;
  }
  return boundaries;
}

/** Group scoped physical cells, then index only exact roles supplied by each original rule owner. */
export function buildGameplayStateSummaries(
  query: Query,
): GameplayStateSummary[] {
  query.allocation?.reserve(
    256 + query.statements.length * 128,
    "draft-state-statement-index",
  );
  const statementIndices = new Map(
      query.statements.map((statement, index) => [statement, index]),
    ),
    meanings = stateMeaningIndex(query, statementIndices);
  const usage = new StateUsageIndex(query);
  usage.collectAccesses();
  usage.collectOperations();
  usage.collectConditions();
  usage.collectRuleUses();
  const result: GameplayStateSummary[] = [];
  for (const cell of usage.cells.values()) {
    query.allocation?.reserve(
      1024 +
        (cell.reads.length +
          cell.writes.length +
          cell.operations.size +
          cell.related_rules.size) *
          256,
      "draft-state-summary",
    );
    const statement = machineStatement(cell, query.allocation),
      index = query.statements.length;
    query.statements.push(statement);
    result.push({
      space: cell.space,
      address: cell.address,
      semantic_role: null,
      read_refs: cell.reads.map((access) => access.source_ref),
      write_refs: cell.writes.map((access) => access.source_ref),
      operation_point_ids: [...cell.operations.keys()],
      condition_uses: cell.condition_uses,
      related_rules: [...cell.related_rules].map(
        ([rule_summary_index, roles]) => ({
          rule_summary_index,
          roles: [...roles],
        }),
      ),
      meanings:
        meanings.get(gameplayVariableId(cell.space, cell.address)) ?? [],
      statement_indices: [index],
      boundaries: stateBoundaries(cell, query.allocation),
    });
  }
  return result;
}
