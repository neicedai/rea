import type { Evidence } from "../evidence.js";
import type { JsonValue } from "../jsonValue.js";
import { traceNesCodeInputSchema } from "../nesCodeTrace.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import type {
  GameplayComparisonAssumptions,
  GameplayComparisonScenario,
} from "./gameplayComparison.js";
import { gameplayComparisonContextBoundaries } from "./gameplayComparisonContexts.js";

type Owner = {
  allocation: GameplayAllocation | undefined;
  checkCancelled: (() => void) | undefined;
};
type Difference = GameplayComparisonAssumptions["differences"][number];
type Pair = {
  path: string;
  left: JsonValue | undefined;
  right: JsonValue | undefined;
};
const isRecord = (
  value: JsonValue | undefined,
): value is Record<string, JsonValue> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Admit input copies and their native schema bookkeeping before parsing. */
function admitParameters(value: JsonValue, owner: Owner) {
  owner.allocation?.reserve(256, "comparison-assumptions-parse");
  const pending = [value];
  while (pending.length > 0) {
    owner.checkCancelled?.();
    const current = pending.pop()!;
    owner.allocation?.reserve(
      512 + (typeof current === "string" ? current.length * 4 : 0),
      "comparison-assumptions-parse",
    );
    if (current === null || typeof current !== "object") continue;
    for (const key in current) {
      if (!Object.hasOwn(current, key)) continue;
      owner.allocation?.reserve(
        256 + key.length * 4,
        "comparison-assumptions-parse",
      );
      pending.push((current as Record<string, JsonValue>)[key]!);
    }
  }
}

/** A parser-supplied default never counts as a fact present in the source. */
function retainsParsedKeys(raw: JsonValue, parsed: JsonValue, owner: Owner) {
  owner.allocation?.reserve(256, "comparison-assumptions-completeness");
  const pending = [{ raw, parsed }];
  while (pending.length > 0) {
    owner.checkCancelled?.();
    const current = pending.pop()!;
    if (current.parsed === null || typeof current.parsed !== "object") continue;
    if (current.raw === null || typeof current.raw !== "object") return false;
    for (const key in current.parsed) {
      if (!Object.hasOwn(current.parsed, key)) continue;
      if (!Object.hasOwn(current.raw, key)) return false;
      owner.allocation?.reserve(128, "comparison-assumptions-completeness");
      pending.push({
        raw: (current.raw as Record<string, JsonValue>)[key]!,
        parsed: (current.parsed as Record<string, JsonValue>)[key]!,
      });
    }
  }
  return true;
}
function parametersComplete(parameters: Evidence["parameters"], owner: Owner) {
  admitParameters(parameters, owner);
  owner.checkCancelled?.();
  const parsed = traceNesCodeInputSchema.safeParse(parameters);
  return parsed.success && retainsParsedKeys(parameters, parsed.data, owner);
}

function pointer(path: string, key: string, owner: Owner) {
  let tildes = 0,
    slashes = 0;
  for (const character of key) {
    owner.checkCancelled?.();
    if (character === "~") tildes++;
    if (character === "/") slashes++;
  }
  const firstLength = key.length + tildes,
    escapedLength = firstLength + slashes;
  owner.allocation?.checkString?.(
    escapedLength,
    "comparison-assumptions-pointer",
  );
  owner.allocation?.reserve(
    128 + (firstLength + escapedLength) * 2,
    "comparison-assumptions-pointer",
  );
  const escaped = key.replaceAll("~", "~0").replaceAll("/", "~1");
  return gameplayText(
    owner.allocation,
    "comparison-assumptions-pointer",
  )`${path}/${escaped}`;
}
function keys(
  left: Record<string, JsonValue>,
  right: Record<string, JsonValue>,
  owner: Owner,
) {
  owner.allocation?.reserve(256, "comparison-assumptions-keys");
  const seen = new Set<string>();
  for (const value of [left, right])
    for (const key in value) {
      owner.checkCancelled?.();
      if (!Object.hasOwn(value, key) || seen.has(key)) continue;
      owner.allocation?.reserve(
        128 + key.length * 2,
        "comparison-assumptions-key",
      );
      seen.add(key);
    }
  owner.allocation?.reserve(
    128 + seen.size * 64,
    "comparison-assumptions-key-order",
  );
  return [...seen].sort();
}
function appendChildren(pair: Pair, pending: Pair[], owner: Owner): boolean {
  if (Array.isArray(pair.left) && Array.isArray(pair.right)) {
    for (
      let index = Math.max(pair.left.length, pair.right.length) - 1;
      index >= 0;
      index--
    ) {
      owner.checkCancelled?.();
      owner.allocation?.reserve(192, "comparison-assumptions-walk");
      pending.push({
        path: pointer(pair.path, String(index), owner),
        left: pair.left[index],
        right: pair.right[index],
      });
    }
    return true;
  }
  if (!isRecord(pair.left) || !isRecord(pair.right)) return false;
  const members = keys(pair.left, pair.right, owner);
  for (let index = members.length - 1; index >= 0; index--) {
    owner.checkCancelled?.();
    const key = members[index]!;
    owner.allocation?.reserve(192, "comparison-assumptions-walk");
    pending.push({
      path: pointer(pair.path, key, owner),
      left: Object.hasOwn(pair.left, key) ? pair.left[key] : undefined,
      right: Object.hasOwn(pair.right, key) ? pair.right[key] : undefined,
    });
  }
  return true;
}
function parameterDifferences(left: JsonValue, right: JsonValue, owner: Owner) {
  owner.allocation?.reserve(512, "comparison-assumptions-walk");
  const pending: Pair[] = [{ path: "", left, right }],
    result: Difference[] = [];
  while (pending.length > 0) {
    owner.checkCancelled?.();
    const pair = pending.pop()!;
    if (pair.left === pair.right || appendChildren(pair, pending, owner))
      continue;
    owner.allocation?.reserve(512, "comparison-assumptions-difference");
    result.push({
      path: pair.path,
      left:
        pair.left === undefined
          ? { present: false }
          : { present: true, value: pair.left },
      right:
        pair.right === undefined
          ? { present: false }
          : { present: true, value: pair.right },
    });
  }
  return result;
}
function modelIdentity(left: Evidence, right: Evidence) {
  if (left.provider.version === null || right.provider.version === null)
    return "unknown";
  return left.provider.id === right.provider.id &&
    left.provider.version === right.provider.version
    ? "same"
    : "different";
}
function scalarButtonDifference(difference: Difference) {
  return (
    (difference.path === "/initial_controllers/buttons/0" ||
      difference.path === "/initial_controllers/buttons/1") &&
    difference.left.present &&
    difference.right.present &&
    (difference.left.value === null ||
      typeof difference.left.value === "number") &&
    (difference.right.value === null ||
      typeof difference.right.value === "number")
  );
}
function scheduledButtonDifference(difference: Difference) {
  return (
    /^\/controller_updates\/(?:0|[1-9]\d*)\/buttons(?:\/(?:mask|value))?$/u.test(
      difference.path,
    ) &&
    difference.left.present &&
    difference.right.present
  );
}
function basis(
  differences: readonly Difference[],
  model: GameplayComparisonAssumptions["model_identity"],
  complete: { left: boolean; right: boolean },
): GameplayComparisonAssumptions["basis"] {
  if (!complete.left || !complete.right || model === "unknown")
    return "unknown";
  if (model === "different") return "mixed-assumptions";
  let meaningful = false,
    buttonsOnly = true;
  for (const difference of differences) {
    if (difference.path === "/path" || difference.path === "/max_file_bytes")
      continue;
    meaningful = true;
    buttonsOnly &&=
      scalarButtonDifference(difference) ||
      scheduledButtonDifference(difference);
  }
  return !meaningful
    ? "same-assumptions"
    : buttonsOnly
      ? "controller-buttons-only"
      : "mixed-assumptions";
}

/** Compare retained caller assumptions without filling omissions or acquiring another ROM. */
export function gameplayComparisonAssumptions(
  left: GameplayComparisonScenario,
  right: GameplayComparisonScenario,
  allocation?: GameplayAllocation,
  checkCancelled?: () => void,
): GameplayComparisonAssumptions {
  const owner: Owner = { allocation, checkCancelled };
  checkCancelled?.();
  allocation?.reserve(1024, "comparison-assumptions");
  const leftParent = left.parent,
    rightParent = right.parent;
  const parameters_complete = {
      left: parametersComplete(leftParent.parameters, owner),
      right: parametersComplete(rightParent.parameters, owner),
    },
    model_identity = modelIdentity(leftParent, rightParent),
    differences = parameterDifferences(
      leftParent.parameters,
      rightParent.parameters,
      owner,
    ),
    contexts = gameplayComparisonContextBoundaries(
      left,
      right,
      allocation,
      checkCancelled,
    ),
    boundaries = [
      "参数差异保留原始字段及缺省状态；未记录的默认值不作为已给定事实。",
      "路径与文件读取上限属于获取参数；在已验证同一 ROM 摘要的前提下，不单独改变模型假设分类。",
      "控制器数值属于调用者给定的条件，不证明物理按键操作、输入时间或游戏含义。",
    ];
  if (!parameters_complete.left || !parameters_complete.right)
    boundaries.push(
      "至少一侧未保留完整且有效的追踪参数，不能确认两侧模型条件相同。",
    );
  if (model_identity !== "same")
    boundaries.push(
      "提供方标识与已知版本未完全一致，不能把差异单独归于控制器数值。",
    );
  allocation?.reserve(
    128 + contexts.length * 64,
    "comparison-assumptions-context-boundaries",
  );
  boundaries.push(...contexts);
  return {
    basis:
      contexts.length > 0
        ? "unknown"
        : basis(differences, model_identity, parameters_complete),
    model_identity,
    parameters_complete,
    differences,
    boundaries,
  };
}
