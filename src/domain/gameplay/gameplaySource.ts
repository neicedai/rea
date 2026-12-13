import type {
  GameplayNode,
  GameplayTransfer,
  GameplayInputBinding,
  GameplayInputLayoutHypothesis,
  GameplayInputStateLink,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import type { GameplayMemoryFlow } from "./gameplayMemoryFlow.js";
import type { GameplayStoreBeforeRead } from "./gameplayStoreBefore.js";
import type { GameplayValueProvenance } from "./gameplayValueProvenance.js";
import type { GameplayInputBitLink } from "./gameplayInputBits.js";
import type { GameplayInputPairLink } from "./gameplayInputPairs.js";
import type { GameplayCallContext } from "./gameplayCallContext.js";
import type { GameplayControlTargetFrontier } from "./gameplayControlTarget.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";

export interface GameplaySource {
  readonly operation?:
    | "discover_nes_code"
    | "discover_snes_code"
    | "trace_nes_code";
  readonly platform: "nes" | "snes";
  readonly artifact: { readonly path: string; readonly sha256: string };
  readonly status: "derived" | "unavailable";
  readonly termination: string | null;
  readonly entries: readonly {
    readonly address: number | null;
    readonly point_id: string | null;
    readonly source_ref: string;
  }[];
  readonly nodes: readonly GameplayNode[];
  readonly transfers: readonly GameplayTransfer[];
  readonly frontier_refs: readonly string[];
  readonly pending_refs: readonly string[];
  readonly limitations: readonly string[];
  readonly input_bindings?: readonly GameplayInputBinding[];
  readonly input_layout_hypotheses?: readonly GameplayInputLayoutHypothesis[];
  readonly memory_flows?: readonly GameplayMemoryFlow[];
  /** Independent hardware consumers do not become CPU operands or continuations. */
  readonly hardware_uses?: readonly GameplayHardwareUse[];
  readonly store_before_reads?: readonly GameplayStoreBeforeRead[];
  readonly value_provenance?: GameplayValueProvenance;
  readonly input_state_links?: readonly GameplayInputStateLink[];
  readonly input_bit_links?: readonly GameplayInputBitLink[];
  readonly input_pair_links?: readonly GameplayInputPairLink[];
  /** Producer-owned unique local continuity; IDs are not primary Evidence references. */
  readonly local_paths?: readonly (readonly string[])[];
  readonly state_change_facts?: readonly GameplayStateChangeFact[];
  readonly call_contexts?: readonly GameplayCallContext[];
  /** Producer-owned execution phase boundaries in this source's point namespace. */
  readonly control_boundary_point_ids?: readonly string[];
  readonly coverage_ownership?: readonly {
    readonly source_ref: string;
    readonly point_ids: readonly string[];
  }[];
  /** Code-entry knowledge grants no exact successor event or annotation reachability. */
  readonly control_target_frontiers?: readonly GameplayControlTargetFrontier[];
}
