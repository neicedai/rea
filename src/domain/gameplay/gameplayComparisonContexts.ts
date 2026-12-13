import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import type { GameplayComparisonScenario } from "./gameplayComparison.js";
import {
  gameplayContextValuesEqual,
  originalGameplayContextValue,
  type GameplayContextOwner,
} from "./gameplayComparisonContextSource.js";
import { inspectGameplayControllerUpdates } from "./gameplayComparisonControllerUpdates.js";

/** These original producers retain exact initial clones, independently of later normalization. */
const snapshots = [
  { parameter: "initial", reference: "/code_trace/mapper_trace/initial" },
  {
    parameter: "initial_controllers",
    reference: "/code_trace/mapper_trace/controller_trace/initial",
  },
  {
    parameter: "initial_ppu",
    reference: "/code_trace/mapper_trace/ppu_trace/initial",
  },
  {
    parameter: "initial_apu",
    reference: "/code_trace/mapper_trace/apu_trace/initial",
  },
  {
    parameter: "initial_irq",
    reference: "/code_trace/mapper_trace/initial_irq",
  },
  { parameter: "initial_cpu_bus", reference: "/code_trace/cpu_bus/initial" },
  { parameter: "initial_cpu_io", reference: "/code_trace/cpu_bus/io/initial" },
  {
    parameter: "initial_interrupts",
    reference: "/code_trace/interrupts/initial",
  },
  { parameter: "initial_cpu_dma", reference: "/code_trace/cpu_dma/initial" },
] as const;

function inspect(
  scenario: GameplayComparisonScenario,
  side: string,
  boundaries: string[],
  owner: GameplayContextOwner,
) {
  for (const snapshot of snapshots) {
    owner.checkCancelled?.();
    const parameter = Object.hasOwn(
        scenario.parent.parameters,
        snapshot.parameter,
      )
        ? scenario.parent.parameters[snapshot.parameter]
        : undefined,
      original = originalGameplayContextValue(
        scenario,
        snapshot.reference,
        owner,
      );
    if (
      (parameter === undefined || parameter === null) &&
      (original === undefined || original === null)
    )
      continue;
    if (gameplayContextValuesEqual(parameter, original, owner)) continue;
    owner.allocation?.reserve(128, "comparison-context-boundary");
    boundaries.push(
      gameplayText(
        owner.allocation,
        "comparison-context-boundary-text",
      )`${side}原始参数 /${snapshot.parameter} 与保留的原始快照 ${snapshot.reference} 不一致或缺失，模型上下文不能确认为同一来源；未比较初始化后或最终状态。`,
    );
  }
}

/** Qualify only snapshots their original producers retain; no CPU replay is asserted. */
export function gameplayComparisonContextBoundaries(
  left: GameplayComparisonScenario,
  right: GameplayComparisonScenario,
  allocation?: GameplayAllocation,
  checkCancelled?: () => void,
): string[] {
  allocation?.reserve(256, "comparison-context-boundaries");
  const boundaries: string[] = [],
    owner: GameplayContextOwner = { allocation, checkCancelled };
  inspect(left, "左侧", boundaries, owner);
  inspect(right, "右侧", boundaries, owner);
  inspectGameplayControllerUpdates(left, "左侧", boundaries, owner);
  inspectGameplayControllerUpdates(right, "右侧", boundaries, owner);
  return boundaries;
}
