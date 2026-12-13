import type {
  GameplayInputLayoutUse,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayInputLayoutUseMatches } from "./gameplayExplanation.js";
import {
  gameplayGuardPathIdentityMatches,
  type GameplayGuardPathIdentity,
} from "./gameplayGuardContinuation.js";
import {
  gameplayEffectControlIdentityMatches,
  type GameplayEffectControlIdentity,
} from "./gameplayEffectControl.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

export type GameplayRuleSummaryIdentity = {
  input_layout?: GameplayInputLayoutUse | undefined;
  guard_path?: GameplayGuardPathIdentity | undefined;
  effect_control?: GameplayEffectControlIdentity | undefined;
};

/** Structured identities must match the actual canonical owner independently of its proof union. */
export function gameplayRuleSummaryIdentity(
  facts: GameplayRuleSummaryIdentity,
  statement: GameplayStatement,
  context: Pick<GameplayStatement, "basis" | "verification" | "source_refs"> & {
    allocation?: GameplayAllocation | undefined;
  },
) {
  if (
    facts.input_layout !== undefined &&
    (context.basis !== "hardware-layout-hypothesis" ||
      context.verification !== "unverified-meaning" ||
      !context.source_refs.includes(facts.input_layout.access_ref) ||
      !gameplayInputLayoutUseMatches(
        statement.input_layout,
        facts.input_layout,
      ))
  )
    throw new TypeError(
      "Rule summary input_layout is absent from its canonical statement or qualification",
    );
  if (!gameplayGuardPathIdentityMatches(statement.guard_path, facts.guard_path))
    throw new TypeError(
      "Rule summary guard path must match its canonical statement identity",
    );
  if (
    !gameplayEffectControlIdentityMatches(
      statement.effect_control,
      facts.effect_control,
    )
  )
    throw new TypeError(
      "Rule summary effect control must match its canonical statement identity",
    );
  if (facts.effect_control !== undefined)
    context.allocation?.reserve(128, "draft-rule-summary-effect-control");
  if (facts.input_layout !== undefined)
    context.allocation?.reserve(128, "draft-rule-summary-input-layout");
  if (facts.guard_path !== undefined)
    context.allocation?.reserve(128, "draft-rule-summary-guard-path");
  return {
    ...(facts.effect_control === undefined
      ? {}
      : { effect_control: { ...facts.effect_control } }),
    ...(facts.input_layout === undefined
      ? {}
      : { input_layout: { ...facts.input_layout } }),
    ...(facts.guard_path === undefined
      ? {}
      : { guard_path: { ...facts.guard_path } }),
  };
}
