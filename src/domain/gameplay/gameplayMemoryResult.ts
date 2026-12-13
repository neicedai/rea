import type {
  GameplayCondition,
  GameplayEffect,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import type {
  GameplayMemoryFlags,
  GameplayMemoryResult,
} from "./gameplayMemoryFlags.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";

const shifts = new Set(["ASL", "LSR", "ROL", "ROR"]);
export function gameplayMemoryResultOperator(mnemonic: string | null): boolean {
  return (
    mnemonic === "INC" ||
    mnemonic === "DEC" ||
    (mnemonic !== null && shifts.has(mnemonic))
  );
}
type WriteFact = GameplayStateChangeFact["writes"][number];
export function gameplayMemoryResultWriteRefs(
  operands: GameplayStateChangeFact["operand_reads"],
  writes: readonly WriteFact[],
  width: 8 | 16 | null,
): GameplayMemoryResult["result_write_refs"] | null {
  if (
    width === null ||
    writes.length > (width / 8) * 2 ||
    operands === null ||
    operands.length !== width / 8 ||
    operands.some((read, i) => read.byte_position !== i)
  )
    return null;
  if (
    writes.some(
      (write) =>
        write.certainty !== "definite" ||
        (write.phase !== "rmw-result" && write.phase !== "rmw-dummy"),
    )
  )
    return null;
  const results = writes
    .filter((write) => write.phase === "rmw-result")
    .sort((a, b) => (a.byte_position ?? -1) - (b.byte_position ?? -1));
  if (
    results.length !== width / 8 ||
    results.some((write, i) => write.byte_position !== i)
  )
    return null;
  if (new Set(results.map((write) => write.write_ref)).size !== results.length)
    return null;
  return width === 8
    ? [results[0]!.write_ref]
    : [results[0]!.write_ref, results[1]!.write_ref];
}
export function captureGameplayMemoryFlags(
  query: {
    fact: GameplayStateChangeFact;
    mnemonic: string;
    width_bits: 8 | 16 | null;
    native: {
      c: GameplayMemoryFlags["z"];
      z: GameplayMemoryFlags["z"];
      n: GameplayMemoryFlags["n"];
    };
  },
  allocation?: GameplayAllocation,
): GameplayMemoryFlags | undefined {
  if (
    !gameplayMemoryResultOperator(query.mnemonic) ||
    gameplayMemoryResultWriteRefs(
      query.fact.operand_reads,
      query.fact.writes,
      query.width_bits,
    ) === null
  )
    return undefined;
  allocation?.reserve(1536, "gameplay-memory-result-flags");
  return shifts.has(query.mnemonic)
    ? { c: query.native.c, z: query.native.z, n: query.native.n }
    : { z: query.native.z, n: query.native.n };
}
export function gameplayMemoryFlag(
  flags: GameplayMemoryFlags | undefined,
  flag: GameplayCondition["flag"],
) {
  if (flags === undefined || flag === "v") return undefined;
  return flag === "c" ? ("c" in flags ? flags.c : undefined) : flags[flag];
}
/** Bind only the exact complete result of an already captured physical event. */
export function gameplayMemoryResult(
  fact: GameplayStateChangeFact,
  query: {
    width_bits: 8 | 16 | null;
    flag: GameplayCondition["flag"];
    qualification: GameplayMemoryResult["qualification"];
    source_refs: readonly string[];
  },
  allocation?: GameplayAllocation,
): GameplayMemoryResult | null {
  const native = gameplayMemoryFlag(fact.flags_after, query.flag),
    refs = gameplayMemoryResultWriteRefs(
      fact.operand_reads,
      fact.writes,
      query.width_bits,
    );
  if (native === undefined || refs === null) return null;
  allocation?.reserve(
    1024 + query.source_refs.length * 128,
    "gameplay-memory-result-binding",
  );
  return {
    qualification: query.qualification,
    effect_point_id: fact.point_id,
    result_write_refs: refs,
    source_refs: gameplayReferences(
      allocation,
      "gameplay-memory-result-binding-proof",
      fact.source_refs,
      query.source_refs,
      [native.source_ref],
    ),
  };
}
/** Resolve an admitted packet through original event identity, never address or value. */
export function gameplayMemoryResultEffect(
  result: GameplayMemoryResult,
  flag: GameplayCondition["flag"],
  effects: ReadonlyMap<string, GameplayEffect>,
): GameplayEffect | null {
  const effect = effects.get(result.effect_point_id);
  if (
    effect === undefined ||
    !gameplayMemoryResultOperator(effect.point.mnemonic)
  )
    return null;
  const refs = gameplayMemoryResultWriteRefs(
      effect.operand_reads,
      effect.write_facts,
      effect.width_bits,
    ),
    native = gameplayMemoryFlag(effect.flags_after, flag);
  return refs !== null &&
    native !== undefined &&
    result.source_refs.includes(native.source_ref) &&
    refs.length === result.result_write_refs.length &&
    refs.every((ref, i) => ref === result.result_write_refs[i])
    ? effect
    : null;
}
