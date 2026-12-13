import type { GameplayNode } from "./cartridgeGameplay.js";
import type {
  GameplayValueComparison,
  GameplayValueFlagOperation,
  GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";

/** Native flag facts belong to their original writer, independently of branch choice. */
export function validateGameplayValueFlags(
  node:
    | GameplayValueFlagOperation
    | GameplayValueComparison
    | GameplayValueRegisterResult,
  owner: GameplayNode,
  nes = "model" in node && node.model === "nes-2a03",
) {
  if (node.flags_after === undefined) return;
  if ("kind" in node && node.kind === "unary") {
    const shift = ["ASL", "LSR", "ROL", "ROR"].includes(node.operator);
    if ("c" in node.flags_after !== shift)
      throw new TypeError(`Inconsistent original operation flags ${node.id}`);
  }
  for (const [flag, fact] of Object.entries(node.flags_after)) {
    const member =
        flag === "z" ? "zero" : flag === "n" ? "negative" : "overflow",
      suffix = nes
        ? `cpu_after/${flag}`
        : flag === "c"
          ? "instruction/context_after/c"
          : `facts_after/condition_flags/${member}`;
    if (fact.source_ref !== `${owner.point.analysis_ref}/${suffix}`)
      throw new TypeError(`Inconsistent original operation flag ${node.id}`);
  }
}
