import type { GameplayNode, GameplayTransfer } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { validateGameplayValueFlags } from "./gameplayValueFlagAdmission.js";
import type {
  GameplayValueCondition,
  GameplayValueNode,
  GameplayValueProvenance,
  GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";

type ResultCondition = Extract<
  GameplayValueCondition,
  { register_result_id: string }
>;
const nesOperators = new Set([
  "LDA",
  "LDX",
  "LDY",
  "TAX",
  "TAY",
  "TXA",
  "TYA",
  "TSX",
]);
const snesOperators = new Set([
  "LDA",
  "LDX",
  "LDY",
  "TAX",
  "TAY",
  "TXA",
  "TYA",
  "TXY",
  "TYX",
  "XBA",
]);
function owns(refs: readonly string[], point: GameplayNode["point"]) {
  return refs.some(
    (ref) =>
      ref === point.instruction_ref ||
      ref === point.analysis_ref ||
      ref.startsWith(`${point.analysis_ref}/`),
  );
}
function resultRegister(operator: GameplayValueRegisterResult["operator"]) {
  if (["LDX", "TAX", "TYX", "TSX"].includes(operator)) return "x";
  if (["LDY", "TAY", "TXY"].includes(operator)) return "y";
  return "a";
}
function validateResult(
  result: GameplayValueRegisterResult,
  points: ReadonlyMap<string, GameplayNode>,
  nes: boolean,
) {
  const owner = points.get(result.point_id);
  if (
    owner?.point.kind !== "instruction" ||
    owner.point.mnemonic !== result.operator ||
    result.register !== resultRegister(result.operator) ||
    (result.model === "nes-2a03") !== nes ||
    !(nes ? nesOperators : snesOperators).has(result.operator) ||
    (nes && result.width_bits !== 8) ||
    (result.operator === "XBA" && result.width_bits !== 8) ||
    (owner.width_bits !== null && owner.width_bits !== result.width_bits) ||
    owner.accesses.some(
      (access) => access.kind === "write" && access.purpose === "data",
    ) ||
    !owns(result.source_refs, owner.point)
  )
    throw new TypeError(`Inconsistent original register result ${result.id}`);
  validateGameplayValueFlags(result, owner, nes);
}

/** Load and transfer results retain their own flag writer and nullable byte identities. */
export function admitGameplayRegisterResults(
  value: GameplayValueProvenance,
  index: {
    points: ReadonlyMap<string, GameplayNode>;
    nodes: ReadonlyMap<string, GameplayValueNode>;
    nes: boolean;
  },
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    512 + (value.register_results?.length ?? 0) * 384,
    "gameplay-register-result-index",
  );
  const results = new Map<string, GameplayValueRegisterResult>(),
    points = new Set<string>();
  for (const result of value.register_results ?? []) {
    if (results.has(result.id) || points.has(result.point_id))
      throw new TypeError(`Duplicate original register result ${result.id}`);
    validateResult(result, index.points, index.nes);
    for (const source of result.sources) {
      if (source === null) continue;
      const node = index.nodes.get(source.node_id);
      if (node === undefined || source.byte_position >= node.width_bits / 8)
        throw new TypeError(
          `Missing original register-result byte ${source.node_id}`,
        );
    }
    results.set(result.id, result);
    points.add(result.point_id);
  }
  return results;
}

function predicate(
  transfer: GameplayTransfer,
  result: GameplayValueRegisterResult,
) {
  const condition = transfer.condition!,
    value = condition.predicate;
  if (condition.flag === "z")
    return (
      value?.kind === "zero-test" &&
      value.width_bits === result.width_bits &&
      value.operation_width_bits === result.width_bits &&
      value.expression !== "masked-operand" &&
      value.equals_zero === condition.value
    );
  return (
    condition.flag === "n" &&
    value?.kind === "bit-test" &&
    value.width_bits === result.width_bits &&
    value.expression === "result" &&
    value.bit_index === result.width_bits - 1 &&
    value.is_set === condition.value
  );
}
export function validateGameplayRegisterResultCondition(
  root: ResultCondition,
  index: {
    points: ReadonlyMap<string, GameplayNode>;
    registerResults: ReadonlyMap<string, GameplayValueRegisterResult>;
    branches: ReadonlyMap<string, readonly GameplayTransfer[]>;
  },
) {
  const result = index.registerResults.get(root.register_result_id),
    branch = index.points.get(root.point_id),
    owner =
      result === undefined ? undefined : index.points.get(result.point_id),
    transfers = index.branches.get(`${root.point_id}:${root.flag}`),
    native = result?.flags_after[root.flag];
  if (
    result === undefined ||
    branch?.point.kind !== "instruction" ||
    owner === undefined ||
    transfers === undefined ||
    native === undefined ||
    !owns(root.source_refs, branch.point) ||
    !root.source_refs.includes(native.source_ref)
  )
    throw new TypeError(
      `Inconsistent original register-result condition ${root.point_id}`,
    );
  for (const transfer of transfers) {
    if (
      !transfer.condition!.producer_refs.some(
        (ref) =>
          ref === owner.point.instruction_ref ||
          ref === owner.point.analysis_ref,
      ) ||
      !predicate(transfer, result)
    )
      throw new TypeError(
        `Inconsistent original register-result predicate ${root.point_id}`,
      );
    if (
      transfer.admission === "followed" &&
      native.value !== null &&
      native.value !== transfer.condition!.value
    )
      throw new TypeError(
        `Conflicting original register-result outcome ${root.point_id}`,
      );
  }
}
