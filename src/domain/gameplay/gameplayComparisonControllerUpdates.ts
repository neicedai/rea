import type { GameplayComparisonScenario } from "./gameplayComparison.js";
import { gameplayText } from "./gameplayAllocationCollections.js";
import {
  gameplayContextValuesEqual,
  originalGameplayContextValue,
  type GameplayContextOwner,
} from "./gameplayComparisonContextSource.js";
import {
  nesControllerUpdatesSchema,
  nesControllerUpdatesTraceSchema,
  type NesControllerUpdate,
  type NesControllerUpdatesTrace,
} from "../nesControllerUpdates.js";

type ControllerUpdateContext = {
  rows: NesControllerUpdate[];
  coverage: NesControllerUpdatesTrace;
  trace: Extract<
    GameplayComparisonScenario["report"]["code_trace"],
    { status: "derived" }
  >;
};

function originalUpdateCoverage(
  scenario: GameplayComparisonScenario,
  trace: ControllerUpdateContext["trace"],
  owner: GameplayContextOwner,
) {
  const instructions = originalGameplayContextValue(
    scenario,
    "/code_trace/instructions",
    owner,
  );
  return (
    Array.isArray(instructions) &&
    instructions.length === trace.instructions.length &&
    originalGameplayContextValue(
      scenario,
      "/code_trace/stop/address",
      owner,
    ) === trace.stop.address
  );
}

/** Admit each source interpretation before the schema allocates its own copies. */
function controllerUpdateContext(
  scenario: GameplayComparisonScenario,
  parameter: unknown,
  original: unknown,
  owner: GameplayContextOwner,
): ControllerUpdateContext | null {
  if (
    !Array.isArray(parameter) ||
    scenario.report.code_trace.status !== "derived"
  )
    return null;
  const trace = scenario.report.code_trace;
  if (!originalUpdateCoverage(scenario, trace, owner)) return null;
  owner.allocation?.reserve(
    2048 + parameter.length * 2048,
    "comparison-controller-updates-parse",
  );
  const rows = nesControllerUpdatesSchema.safeParse(parameter);
  if (!rows.success || original === null || typeof original !== "object")
    return null;
  const value = original as Record<string, unknown>;
  if (
    !Array.isArray(value.applied) ||
    !Array.isArray(value.frontier) ||
    value.applied.length + value.frontier.length > rows.data.length
  )
    return null;
  owner.allocation?.reserve(
    2048 + (value.applied.length + value.frontier.length) * 2048,
    "comparison-controller-updates-coverage",
  );
  const parsed = nesControllerUpdatesTraceSchema.safeParse(original);
  if (
    !parsed.success ||
    !gameplayContextValuesEqual(original, trace.controller_updates, owner)
  )
    return null;
  const coverage = parsed.data,
    controllers = scenario.parent.parameters.initial_controllers;
  if (coverage.pending.start + coverage.pending.count !== rows.data.length)
    return null;
  if (
    rows.data.length > 0 &&
    (controllers === null ||
      typeof controllers !== "object" ||
      Array.isArray(controllers) ||
      controllers.model !== "standard-controllers")
  )
    return null;
  return { rows: rows.data, coverage, trace };
}

function originalUpdatePosition(
  scenario: GameplayComparisonScenario,
  instruction: ControllerUpdateContext["trace"]["instructions"][number],
  owner: GameplayContextOwner,
) {
  const original = originalGameplayContextValue(
    scenario,
    `/code_trace/instructions/${instruction.index}`,
    owner,
  );
  if (
    original === null ||
    typeof original !== "object" ||
    Array.isArray(original)
  )
    return false;
  const value = original as Record<string, unknown>;
  return (
    value.index === instruction.index &&
    value.address === instruction.address &&
    "mapper_event_range" in instruction &&
    gameplayContextValuesEqual(
      value.mapper_event_range,
      instruction.mapper_event_range,
      owner,
    )
  );
}

/** Each ordered group belongs to its actual instruction, after any semantic DMA prelude. */
function appliedUpdatesConsistent(
  context: ControllerUpdateContext,
  scenario: GameplayComparisonScenario,
  owner: GameplayContextOwner,
) {
  const { rows, coverage, trace } = context,
    steps = originalGameplayContextValue(
      scenario,
      "/code_trace/mapper_trace/steps",
      owner,
    );
  let groupOffset = 0,
    groupStart = 0;
  for (const [index, application] of coverage.applied.entries()) {
    owner.checkCancelled?.();
    const row = rows[index]!,
      instruction = trace.instructions[application.before_instruction_index];
    groupOffset =
      coverage.applied[index - 1]?.before_instruction_index ===
      application.before_instruction_index
        ? groupOffset + 1
        : 0;
    if (groupOffset === 0) groupStart = application.mapper_event_index;
    if (
      row.before_instruction_index !== application.before_instruction_index ||
      instruction?.index !== application.before_instruction_index ||
      instruction.address !== row.expected_address ||
      !("mapper_event_range" in instruction) ||
      !Array.isArray(steps) ||
      !originalUpdatePosition(scenario, instruction, owner)
    )
      return false;
    const range = instruction.mapper_event_range;
    if (
      !eventRange(range) ||
      range.start > steps.length ||
      range.count > steps.length - range.start ||
      application.mapper_event_index < range.start ||
      application.mapper_event_index >= range.start + range.count ||
      application.mapper_event_index !== groupStart + groupOffset ||
      !gameplayContextValuesEqual(
        { kind: "controller-buttons", port: row.port, buttons: row.buttons },
        originalGameplayContextValue(
          scenario,
          `/code_trace/mapper_trace/steps/${application.mapper_event_index}/event`,
          owner,
        ),
        owner,
      )
    )
      return false;
  }
  return true;
}

/** Attempted rows and the exact remaining range never acquire committed event identities. */
function unappliedUpdatesConsistent(
  { rows, coverage, trace }: ControllerUpdateContext,
  owner: GameplayContextOwner,
) {
  for (const attempted of coverage.frontier) {
    owner.checkCancelled?.();
    const row = rows[attempted.update_index]!;
    if (
      attempted.before_instruction_index !== trace.instructions.length ||
      row.before_instruction_index !== attempted.before_instruction_index ||
      row.expected_address !== trace.stop.address
    )
      return false;
  }
  const next = rows[coverage.pending.start],
    previous = rows[coverage.pending.start - 1];
  return (
    (next === undefined ||
      next.before_instruction_index >= trace.instructions.length) &&
    (next === undefined ||
      previous?.before_instruction_index !== next.before_instruction_index)
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function eventRange(value: unknown): value is { start: number; count: number } {
  return (
    record(value) &&
    typeof value.start === "number" &&
    typeof value.count === "number" &&
    Number.isSafeInteger(value.start) &&
    Number.isSafeInteger(value.count) &&
    value.start >= 0 &&
    value.count >= 0
  );
}

/** Every committed external button event must have one original request owner. */
function committedEventsOwned(
  scenario: GameplayComparisonScenario,
  context: ControllerUpdateContext | null,
  owner: GameplayContextOwner,
) {
  const steps = originalGameplayContextValue(
      scenario,
      "/code_trace/mapper_trace/steps",
      owner,
    ),
    expected = context?.coverage.applied;
  if (steps === undefined) return (expected?.length ?? 0) === 0;
  if (!Array.isArray(steps)) return false;
  let found = 0;
  for (const [index, step] of steps.entries()) {
    owner.checkCancelled?.();
    owner.allocation?.reserve(128, "comparison-controller-events-inventory");
    if (!record(step)) return false;
    // Legacy write-only traces have write steps, with no external event inventory.
    if (!Object.hasOwn(step, "event") && record(step.write)) continue;
    if (!record(step.event)) return false;
    if (step.event.kind !== "controller-buttons") continue;
    if (expected?.[found]?.mapper_event_index !== index) return false;
    found++;
  }
  return found === (expected?.length ?? 0);
}

/** Controller deltas independently prove which failed-instruction rows were attempted. */
function frontierEventBase(
  value: unknown,
  initial: unknown,
  steps: unknown,
): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    typeof initial === "number" &&
    Array.isArray(steps) &&
    value >= initial + steps.length
    ? value
    : null;
}

function frontierOperationsOwned(
  scenario: GameplayComparisonScenario,
  context: ControllerUpdateContext | null,
  owner: GameplayContextOwner,
) {
  const operations = originalGameplayContextValue(
      scenario,
      "/code_trace/mapper_trace/controller_trace/frontier",
      owner,
    ),
    expected = context?.coverage.frontier;
  if (operations === undefined) return (expected?.length ?? 0) === 0;
  if (!Array.isArray(operations)) return false;
  const initial = originalGameplayContextValue(
      scenario,
      "/code_trace/mapper_trace/controller_trace/initial/next_event_index",
      owner,
    ),
    steps = originalGameplayContextValue(
      scenario,
      "/code_trace/mapper_trace/steps",
      owner,
    );
  let found = 0,
    firstEvent: number | null = null;
  for (const operation of operations) {
    owner.checkCancelled?.();
    if (!record(operation)) return false;
    if (operation.kind !== "controller-buttons") continue;
    const attempted = expected?.[found],
      row =
        attempted === undefined
          ? undefined
          : context?.rows[attempted.update_index];
    if (found === 0)
      firstEvent = frontierEventBase(operation.event_index, initial, steps);
    if (
      row === undefined ||
      operation.port !== row.port ||
      firstEvent === null ||
      operation.event_index !== firstEvent + found
    )
      return false;
    found++;
  }
  return found === (expected?.length ?? 0);
}

/** A retained CPU frontier owns its exact attempted event payloads, without committing them. */
function frontierEventsOwned(
  scenario: GameplayComparisonScenario,
  context: ControllerUpdateContext | null,
  owner: GameplayContextOwner,
) {
  const events = originalGameplayContextValue(
      scenario,
      "/code_trace/stop/cpu_bus_frontier/mapper_events",
      owner,
    ),
    expected = context?.coverage.frontier;
  if (events === undefined) return true;
  if (!Array.isArray(events)) return false;
  let found = 0,
    firstEvent = 0;
  for (const [index, event] of events.entries()) {
    owner.checkCancelled?.();
    owner.allocation?.reserve(128, "comparison-controller-frontier-inventory");
    if (!record(event)) return false;
    if (event.kind !== "controller-buttons") continue;
    const attempted = expected?.[found],
      row =
        attempted === undefined
          ? undefined
          : context?.rows[attempted.update_index];
    if (found === 0) firstEvent = index;
    if (
      row === undefined ||
      index !== firstEvent + found ||
      !gameplayContextValuesEqual(
        event,
        { kind: "controller-buttons", port: row.port, buttons: row.buttons },
        owner,
      )
    )
      return false;
    found++;
  }
  return found === (expected?.length ?? 0);
}

function frontierPhasePermitsUpdates(context: ControllerUpdateContext) {
  if (context.coverage.frontier.length === 0) return true;
  const trace = context.trace;
  return (
    ![
      "instruction-budget",
      "controller-update-mismatch",
      "interrupt-uncertain",
    ].includes(trace.stop.reason) &&
    !("cpu_dma" in trace && trace.cpu_dma.frontier !== null) &&
    !("interrupts" in trace && trace.interrupts.frontier !== null)
  );
}

/** Match caller rows to original committed event owners, without replaying CPU feasibility. */
function updatesConsistent(
  scenario: GameplayComparisonScenario,
  owner: GameplayContextOwner,
) {
  const parameter = scenario.parent.parameters.controller_updates,
    original = originalGameplayContextValue(
      scenario,
      "/code_trace/controller_updates",
      owner,
    );
  if (parameter === undefined && original === undefined)
    return (
      committedEventsOwned(scenario, null, owner) &&
      frontierOperationsOwned(scenario, null, owner) &&
      frontierEventsOwned(scenario, null, owner)
    );
  const context = controllerUpdateContext(scenario, parameter, original, owner);
  return (
    context !== null &&
    appliedUpdatesConsistent(context, scenario, owner) &&
    unappliedUpdatesConsistent(context, owner) &&
    committedEventsOwned(scenario, context, owner) &&
    frontierPhasePermitsUpdates(context) &&
    frontierOperationsOwned(scenario, context, owner) &&
    frontierEventsOwned(scenario, context, owner)
  );
}

export function inspectGameplayControllerUpdates(
  scenario: GameplayComparisonScenario,
  side: string,
  boundaries: string[],
  owner: GameplayContextOwner,
) {
  if (updatesConsistent(scenario, owner)) return;
  owner.allocation?.reserve(512, "comparison-controller-updates-boundary");
  boundaries.push(
    gameplayText(
      owner.allocation,
      "comparison-controller-updates-boundary-text",
    )`${side}原始参数 /controller_updates 与保留的输入序列覆盖、指令位置或实际 mapper 事件不一致或缺失，不能确认为同一来源；未重放 CPU 可执行性。`,
  );
}
