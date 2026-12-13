import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayFormulaByte } from "./gameplayConditionFormulaValues.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

/** Follow original task dependencies, including inputs eliminated from final Boolean support. */
export function gameplayFormulaInputClosure(
  byte: GameplayFormulaByte,
  query: {
    reads: ReadonlySet<GameplayAccess>;
    tasks: readonly GameplayFormulaByte["task"][];
    allocation: GameplayAllocation | undefined;
  },
): readonly GameplayAccess[] {
  const { reads, tasks: originals, allocation } = query;
  if (!originals.includes(byte.task))
    throw new TypeError("Formula input closure requires an original task root");
  allocation?.reserve(
    512 + originals.length * 320,
    "condition-formula-root-inputs",
  );
  const tasks = new Set<GameplayFormulaByte["task"]>(),
    inputs = new Set<GameplayAccess>(),
    queue = [byte.task];
  tasks.add(byte.task);
  for (let position = 0; position < queue.length; position++) {
    const task = queue[position]!;
    if (task.plan.kind === "read" && reads.has(task.plan.access))
      inputs.add(task.plan.access);
    for (const dependency of task.deps)
      if (!tasks.has(dependency.task)) {
        tasks.add(dependency.task);
        queue.push(dependency.task);
      }
  }
  allocation?.reserve(
    128 + inputs.size * 64,
    "condition-formula-root-input-result",
  );
  return [...inputs];
}
