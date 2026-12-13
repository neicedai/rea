import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type {
  GameplayValueNode,
  GameplayValueFlagOperation,
} from "./gameplayValueProvenance.js";
import type { GameplayInputDataClue } from "./gameplayInputDataClues.js";
import type {
  GameplayConditionFormulaReason,
  GameplayFormulaWriter,
} from "./gameplayConditionFormulaSuppliers.js";

export type GameplayFormulaByte = {
  task: GameplayFormulaTask;
  position: 0 | 1;
};
type OperationOperands = {
  left: GameplayFormulaByte[];
  right: GameplayFormulaByte[];
  inputs: GameplayFormulaByte[];
};
export type GameplayFormulaPlan =
  | { kind: "unknown"; reason: GameplayConditionFormulaReason }
  | { kind: "constant"; value: number }
  | { kind: "read"; access: GameplayAccess }
  | { kind: "value"; source: GameplayValueNode }
  | { kind: "writer"; writer: GameplayFormulaWriter }
  | { kind: "alias"; input: GameplayFormulaByte }
  | ({
      kind: "operation";
      source: GameplayValueFlagOperation;
    } & OperationOperands)
  | {
      kind: "memory";
      effect: GameplayEffect;
      inputs: GameplayFormulaByte[];
      register_inputs: GameplayFormulaByte[];
    }
  | {
      kind: "register";
      effect: GameplayEffect;
      position: 0 | 1;
      base: GameplayFormulaByte | null;
      reads: readonly {
        input: GameplayEffect["register_inputs"][number];
        byte: GameplayFormulaByte;
      }[];
    }
  | {
      kind: "certificates";
      certificates: readonly GameplayInputDataClue[];
      reads: ReadonlyMap<GameplayAccess, GameplayFormulaByte>;
      base: GameplayFormulaByte | null;
    };
export type GameplayFormulaOrigin = Readonly<
  | { kind: "value"; node: GameplayValueNode }
  | { kind: "read"; access: GameplayAccess }
  | {
      kind: "write";
      effect: GameplayEffect;
      write: GameplayAccess;
      write_byte_position: 0 | 1;
    }
  | { kind: "memory"; effect: GameplayEffect }
  | { kind: "register"; effect: GameplayEffect; byte_position: 0 | 1 }
  | { kind: "unknown"; reason: GameplayConditionFormulaReason }
>;
export type GameplayFormulaTask = {
  readonly origin: GameplayFormulaOrigin;
  width: 8 | 16;
  plan: GameplayFormulaPlan;
  deps: GameplayFormulaByte[];
  bits: readonly number[] | null;
  source_refs: readonly string[];
};

/** Capture immutable evidence identity before expansion replaces a read/writer with an alias. */
export function gameplayFormulaTaskOrigin(
  plan: GameplayFormulaPlan,
): GameplayFormulaOrigin {
  let origin: GameplayFormulaOrigin;
  if (plan.kind === "value") origin = { kind: "value", node: plan.source };
  else if (plan.kind === "read") origin = { kind: "read", access: plan.access };
  else if (plan.kind === "writer")
    origin = {
      kind: "write",
      effect: plan.writer.effect,
      write: plan.writer.write,
      write_byte_position: plan.writer.position,
    };
  else if (plan.kind === "memory")
    origin = { kind: "memory", effect: plan.effect };
  else if (plan.kind === "register")
    origin = {
      kind: "register",
      effect: plan.effect,
      byte_position: plan.position,
    };
  else
    origin = {
      kind: "unknown",
      reason: plan.kind === "unknown" ? plan.reason : "invalid-root",
    };
  return Object.freeze(origin);
}
