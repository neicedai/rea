import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayValueByte,
  GameplayValueByteFact,
  GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";
import type { SnesGameplayPassiveOrigin } from "./snesGameplayFlagOrigins.js";
import { snesGameplayStateRef as stateRef } from "./snesGameplayInputValue.js";

const operators = new Set<GameplayValueRegisterResult["operator"]>([
  "LDA",
  "LDX",
  "LDY",
  "TAX",
  "TAY",
  "TXY",
  "TYX",
  "TXA",
  "TYA",
  "XBA",
]);
export const snesGameplayRegisterResultId = (
  producer: SnesGameplayPassiveOrigin["producer"],
) => `snes-register-result:${producer.index}`;

/** The original passive writer owns its tested result, including XBA's byte NZ
 * result. Sources retain identities; native scalar knowledge never supplies one. */
export function snesGameplayRegisterResult(
  origin: SnesGameplayPassiveOrigin,
  owner: {
    source: (field: SnesRegisterByte) => GameplayValueByte | null;
    result: (field: SnesRegisterByte) => GameplayValueByteFact;
    flags_after: GameplayValueRegisterResult["flags_after"];
    allocation: GameplayAllocation | undefined;
  },
): GameplayValueRegisterResult | null {
  const { producer, target } = origin,
    operator = producer.instruction
      .mnemonic as GameplayValueRegisterResult["operator"];
  if (!operators.has(operator)) return null;
  owner.allocation?.reserve(8192, "snes-value-register-result");
  const reference = stateRef(producer.index),
    low = `${target.register}_low` as SnesRegisterByte,
    common = {
      id: snesGameplayRegisterResultId(producer),
      point_id: `snes-state:${producer.index}`,
      operator,
      register: target.register,
      model: "snes-65c816" as const,
      flags_after: owner.flags_after,
      source_refs: [
        `${reference}/instruction`,
        `${reference}/context`,
        `${reference}/facts_after`,
        ...(operator === "XBA"
          ? []
          : [
              `${reference}/instruction/context_before/${target.register === "a" ? "m" : "x"}`,
            ]),
        owner.flags_after.z.source_ref,
        owner.flags_after.n.source_ref,
      ],
    };
  if (target.width)
    return {
      ...common,
      width_bits: 8,
      sources: [owner.source(low)],
      result: [owner.result(low)],
    };
  const high = `${target.register}_high` as SnesRegisterByte;
  return {
    ...common,
    width_bits: 16,
    sources: [owner.source(low), owner.source(high)],
    result: [owner.result(low), owner.result(high)],
  };
}

export function snesGameplayResultConditionMatches(
  condition: GameplayCondition | null,
  producer: SnesGameplayPassiveOrigin["producer"],
  width: 8 | 16,
): boolean {
  return (
    condition !== null &&
    condition.producer_refs.includes(
      `${stateRef(producer.index)}/instruction`,
    ) &&
    condition.predicate?.width_bits === width &&
    (condition.predicate.kind !== "zero-test" ||
      condition.predicate.operation_width_bits === width)
  );
}
