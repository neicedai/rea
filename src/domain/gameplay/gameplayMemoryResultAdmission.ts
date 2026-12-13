import type {
  GameplayEffect,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayMemoryFlag,
  gameplayMemoryResultEffect,
  gameplayMemoryResultOperator,
  gameplayMemoryResultWriteRefs,
} from "./gameplayMemoryResult.js";

function qualified(source: GameplaySource) {
  return source.platform === "nes" && source.operation === "trace_nes_code"
    ? "conditional-trace-memory-result"
    : source.platform === "snes" && source.operation === "discover_snes_code"
      ? "local-discovery-memory-result"
      : null;
}
function nativeWritePhases(source: GameplaySource, effect: GameplayEffect) {
  const writes = effect.write_facts;
  return source.platform === "nes"
    ? writes.length === 2 &&
        writes[0]!.phase === "rmw-dummy" &&
        writes[1]!.phase === "rmw-result"
    : writes.length === (effect.width_bits ?? 0) / 8 &&
        writes.every((write) => write.phase === "rmw-result");
}
export function validateGameplayMemoryFlags(
  source: GameplaySource,
  effect: GameplayEffect,
) {
  const flags = effect.flags_after;
  if (flags === undefined) return;
  const mnemonic = effect.point.mnemonic;
  if (
    qualified(source) === null ||
    effect.point.kind !== "instruction" ||
    !gameplayMemoryResultOperator(mnemonic) ||
    !nativeWritePhases(source, effect) ||
    (source.platform === "nes" && effect.width_bits !== 8) ||
    gameplayMemoryResultWriteRefs(
      effect.operand_reads,
      effect.write_facts,
      effect.width_bits,
    ) === null
  )
    throw new TypeError(
      `Inconsistent original memory flags ${effect.point.id}`,
    );
  const carry = mnemonic !== "INC" && mnemonic !== "DEC";
  if ("c" in flags !== carry)
    throw new TypeError(
      `Inconsistent original memory flag set ${effect.point.id}`,
    );
  for (const [flag, fact] of Object.entries(flags)) {
    const suffix =
      source.platform === "nes"
        ? `cpu_after/${flag}`
        : flag === "c"
          ? "instruction/context_after/c"
          : `facts_after/condition_flags/${flag === "z" ? "zero" : "negative"}`;
    if (
      fact.source_ref !== `${effect.point.analysis_ref}/${suffix}` ||
      !effect.source_refs.includes(fact.source_ref)
    )
      throw new TypeError(
        `Inconsistent original memory flag reference ${effect.point.id}`,
      );
  }
}
function validPredicate(transfer: GameplayTransfer, effect: GameplayEffect) {
  const condition = transfer.condition!,
    predicate = condition.predicate,
    width = effect.width_bits;
  if (condition.flag === "z")
    return (
      predicate?.kind === "zero-test" &&
      predicate.expression === "result" &&
      predicate.mask === null &&
      predicate.width_bits === width &&
      predicate.operation_width_bits === width &&
      predicate.equals_zero === condition.value
    );
  if (condition.flag === "n")
    return (
      predicate?.kind === "bit-test" &&
      predicate.expression === "result" &&
      predicate.width_bits === width &&
      width !== null &&
      predicate.bit_index === width - 1 &&
      predicate.is_set === condition.value
    );
  return (
    condition.flag === "c" &&
    predicate?.kind === "shift-carry" &&
    predicate.width_bits === width &&
    predicate.operator === effect.point.mnemonic &&
    predicate.is_set === condition.value
  );
}
/** Authenticate explicit result uses before graph and draft consumers select them. */
export function admitGameplayMemoryResults(
  source: GameplaySource,
  effects: ReadonlyMap<string, GameplayEffect>,
  allocation?: GameplayAllocation,
): void {
  allocation?.reserve(
    512 + source.transfers.length * 192,
    "gameplay-memory-result-admission",
  );
  for (const transfer of source.transfers) {
    const condition = transfer.condition,
      result = condition?.memory_result;
    if (result === undefined || condition === null) continue;
    const effect = gameplayMemoryResultEffect(result, condition.flag, effects),
      owner = effect?.point,
      native = gameplayMemoryFlag(effect?.flags_after, condition.flag);
    allocation?.reserve(
      1024 + result.source_refs.length * 128,
      "gameplay-memory-result-admission-proof",
    );
    if (
      effect === null ||
      owner === undefined ||
      native === undefined ||
      result.qualification !== qualified(source) ||
      !["branch-taken", "branch-not-taken"].includes(transfer.kind) ||
      !condition.producer_refs.some(
        (ref) => ref === owner.analysis_ref || ref === owner.instruction_ref,
      ) ||
      !condition.predicate_refs.includes(native.source_ref) ||
      !validPredicate(transfer, effect)
    )
      throw new TypeError(
        `Inconsistent original memory result condition ${transfer.from}`,
      );
    if (
      transfer.admission === "followed" &&
      native.value !== null &&
      native.value !== condition.value
    )
      throw new TypeError(
        `Conflicting original memory result outcome ${transfer.from}`,
      );
  }
}
