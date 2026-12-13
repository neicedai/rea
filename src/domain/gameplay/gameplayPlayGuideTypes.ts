import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
  GameplayInputStateLink,
  GameplayInputResultLink,
  GameplayInputBitLink,
  GameplayInputPairLink,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type { PendingGameplayRuleSummary } from "./gameplayRuleSummaries.js";
import type {
  GameplayValueComparison,
  GameplayValueNode,
  GameplayAddressSelection,
  GameplayValueRegisterResult,
  GameplayValueCondition,
  GameplayValueStore,
  GameplayValueProvenance,
  GameplayMemoryRegisterOperand,
  GameplayValueMemoryTest,
} from "./gameplayValueProvenance.js";
import type { GameplayComparisonMemorySource } from "./gameplayComparisonMemorySource.js";
import type { GameplayComparisonStoredResult } from "./gameplayComparisonStoredResult.js";
import type { GameplayComparisonStoredDependency } from "./gameplayComparisonStoredDependency.js";
import type { GameplayMemoryFlow } from "./gameplayMemoryFlow.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";

export type GameplayStoredComparisonAssociation =
  | { kind: "identity"; packet: GameplayComparisonStoredResult }
  | { kind: "dependency"; packet: GameplayComparisonStoredDependency };

/** A read-only rendering context, not a second serialized account of a mechanic. */
export type GameplayPlayGuideQuery = {
  clues: Pick<
    CartridgeGameplayReport,
    | "state_changes"
    | "memory_accesses"
    | "input_candidates"
    | "conditional_rules"
    | "value_provenance"
    | "control_target_frontiers"
    | "comparison_memory_sources"
    | "comparison_stored_results"
    | "comparison_stored_dependencies"
    | "store_before_reads"
    | "hardware_uses"
  > & {
    memory_flows?: readonly GameplayMemoryFlow[];
    source?: CartridgeGameplayReport["source"];
    guard_continuations?: readonly GameplayGuardContinuation[];
    input_state_links?: readonly GameplayInputStateLink[];
    input_result_links?: readonly GameplayInputResultLink[];
    input_bit_links?: readonly GameplayInputBitLink[];
    input_pair_links?: readonly GameplayInputPairLink[];
  };
  owners: readonly PendingGameplayRuleSummary[];
  statements: readonly GameplayStatement[];
  game: GameplayGameInput | undefined;
  scope: ReadonlySet<string>;
  labels: Labels;
  allocation?: GameplayAllocation | undefined;
};
export type GameplayPlayGuideIndex = {
  source?: CartridgeGameplayReport["source"];
  hardware_uses?: CartridgeGameplayReport["hardware_uses"];
  hardware_use_writers?: ReadonlyMap<string, readonly GameplayHardwareUse[]>;
  guard_continuations?: ReadonlyMap<
    string,
    readonly GameplayGuardContinuation[]
  >;
  inputs: ReadonlyMap<
    string,
    CartridgeGameplayReport["input_candidates"][number]
  >;
  rules: ReadonlyMap<
    string,
    CartridgeGameplayReport["conditional_rules"][number]
  >;
  accesses: ReadonlyMap<string, GameplayAccess>;
  effects: ReadonlyMap<string, GameplayEffect>;
  values: ReadonlyMap<string, GameplayValueNode>;
  comparisons: ReadonlyMap<string, GameplayValueComparison>;
  register_results: ReadonlyMap<string, GameplayValueRegisterResult>;
  address_selections: ReadonlyMap<string, GameplayAddressSelection>;
  memory_flows?: ReadonlyMap<string, readonly GameplayMemoryFlow[]>;
  /** Complete original proofs retain cuts whose writer is outside the selected scope. */
  memory_flow_proofs?: readonly GameplayMemoryFlow[];
  value_stores?: ReadonlyMap<string, readonly GameplayValueStore[]>;
  memory_register_operands?: ReadonlyMap<
    string,
    readonly GameplayMemoryRegisterOperand[]
  >;
  value_qualification?: GameplayValueProvenance["qualification"];
  memory_tests?: ReadonlyMap<string, GameplayValueMemoryTest>;
  value_conditions?: ReadonlyMap<
    string,
    ReadonlyMap<GameplayValueCondition["flag"], GameplayValueCondition>
  >;
  comparison_memory_sources?: ReadonlyMap<
    string,
    ReadonlyMap<string, readonly GameplayComparisonMemorySource[]>
  >;
  stored_comparisons?: ReadonlyMap<
    string,
    readonly GameplayStoredComparisonAssociation[]
  >;
};
export type GameplayPlayGuideOwnerQuery = Pick<
  GameplayPlayGuideQuery,
  "scope" | "labels" | "allocation"
> & {
  owner: PendingGameplayRuleSummary;
  index: GameplayPlayGuideIndex;
  control_target_frontiers?:
    | GameplayPlayGuideQuery["clues"]["control_target_frontiers"]
    | undefined;
};
