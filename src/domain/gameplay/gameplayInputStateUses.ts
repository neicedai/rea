import type {
  CartridgeGameplayReport,
  GameplayAccess,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import type { GameplayExplanationEntryQuery } from "./gameplayExplanationEntries.js";
import type {
  GameplayStateUseClue,
  GameplayStateUseOutput,
} from "./gameplayStateUseClues.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import type {
  GameplayWriteOutput,
  GameplayWriteOutputByte,
} from "./gameplayWriteOutput.js";
import {
  GameplayInputStateUseContext,
  type GameplayInputStateUseBackground,
  type GameplayInputStateUseConditionEndpoint,
} from "./gameplayInputStateUseContext.js";
import { gameplayFormulaTraceMatches } from "./gameplayFormulaTrace.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayHardwareUsesForEvent } from "./gameplayHardwareUseViews.js";
import type { GameplayHardwareUse } from "./gameplayHardwareUses.js";
import type { GameplayStateBehaviorEvent } from "./gameplayStateBehaviors.js";

export type GameplayInputStateUseQuery = GameplayExplanationEntryQuery & {
  state_use_clues: readonly GameplayStateUseClue[];
};
export type GameplayInputStateUseBase = {
  context: Pick<GameplayExplanationEntryQuery, "index" | "scope" | "labels">;
  use: GameplayStateUseClue;
  read: GameplayAccess;
  input: CartridgeGameplayReport["input_candidates"][number];
  status: "unverified-game-meaning";
  source_refs: readonly string[];
};
export type GameplayInputStateUseCell =
  GameplayWriteOutput["bytes"][number]["outputs"][number];
export type GameplayInputStateUseLink = {
  route: GameplayInputDataRoute;
  write: GameplayInputDataRoute["writes"][number];
};
export type GameplayInputStateUseDataEffect = GameplayInputStateUseBase & {
  kind: "data-effect";
  write: GameplayStateUseOutput;
  analysis: GameplayWriteOutput;
  output: GameplayWriteOutputByte;
  cell: GameplayInputStateUseCell;
  bits: readonly GameplayInputStateUseCell["bits"][number][];
  consumer_mask: number;
  consumption:
    | "device-bits"
    | "bus-byte"
    | "saved-byte"
    | "updated-tested-bits";
  sensitive_mask: number;
  insensitive_mask: number;
  unknown_mask: number;
  assumptions: GameplayWriteOutput["functions"]["assumptions"];
  routes: readonly GameplayInputDataRoute[];
  links: readonly GameplayInputStateUseLink[];
  conditions: readonly GameplayInputStateUseConditionEndpoint[];
};
export type GameplayInputStateUse =
  | GameplayInputStateUseDataEffect
  | GameplayInputStateUseBackground;
type Group = {
  analysis: GameplayWriteOutput;
  output: GameplayWriteOutputByte;
  read: GameplayAccess;
  input: GameplayInputDataRoute["input"];
  cell: GameplayInputStateUseCell;
  routes: GameplayInputDataRoute[];
  links: GameplayInputStateUseLink[];
  seen: Map<
    GameplayInputDataRoute,
    Set<GameplayInputDataRoute["writes"][number]>
  >;
};
type Consumer = Pick<
  GameplayInputStateUseDataEffect,
  "consumer_mask" | "consumption"
>;

function consumer(
  use: GameplayStateUseClue,
  output: GameplayStateUseOutput,
): Consumer | null {
  if (use.kind === "step-literal-test")
    return { consumer_mask: 255, consumption: "saved-byte" };
  if (use.kind === "bit-update-and-test")
    return use.mask === 0 || use.write.source_ref !== output.write.source_ref
      ? null
      : { consumer_mask: use.mask, consumption: "updated-tested-bits" };
  const { source_writer: writer, destination } = use.use;
  if (
    writer === null ||
    writer.write_ref !== output.write.source_ref ||
    (writer.write_byte_position !== null &&
      writer.write_byte_position !== output.slot) ||
    destination.status !== "written"
  )
    return null;
  if (destination.kind === "snes-bbus")
    return { consumer_mask: 255, consumption: "bus-byte" };
  return destination.destination_mask === null
    ? null
    : {
        consumer_mask: destination.destination_mask,
        consumption: "device-bits",
      };
}

/** Project a vector by selecting original bit results, never by OR-ing the output functions. */
function projection(
  cell: GameplayInputStateUseCell,
  mask: number,
  query: GameplayInputStateUseQuery,
) {
  query.allocation?.reserve(
    512 + cell.bits.length * 128,
    "input-state-use-bit-selection",
  );
  const bits: GameplayInputStateUseCell["bits"][number][] = [];
  let selected = 0,
    sensitive_mask = 0,
    insensitive_mask = 255;
  for (const bit of cell.bits) {
    if (!Number.isSafeInteger(bit.bit) || bit.bit < 0 || bit.bit > 7)
      return null;
    const flag = 1 << bit.bit;
    if ((mask & flag) === 0) continue;
    if ((selected & flag) !== 0) return null;
    selected |= flag;
    bits.push(bit);
    sensitive_mask |= bit.sensitivity.sensitive_mask;
    insensitive_mask &= bit.sensitivity.insensitive_mask;
  }
  if (selected !== mask || selected === 0) return null;
  return {
    bits,
    sensitive_mask,
    insensitive_mask,
    unknown_mask: 255 & ~(sensitive_mask | insensitive_mask),
  };
}

class InputStateUses {
  readonly query: GameplayInputStateUseQuery;
  private readonly context: GameplayInputStateUseContext;
  private readonly outputs: Map<
    GameplayEffect,
    Map<string, Map<0 | 1, Set<GameplayWriteOutputByte>>>
  >;
  private readonly groups: Map<
    GameplayWriteOutputByte,
    Map<GameplayAccess, Group>
  >;
  private readonly hardware: Map<
    GameplayStateBehaviorEvent,
    ReadonlySet<GameplayHardwareUse>
  >;
  constructor(original: GameplayInputStateUseQuery) {
    const allocation = original.allocation ?? original.labels.allocation;
    allocation?.reserve(
      2048 + original.input_data_routes.length * 384,
      "input-state-uses",
    );
    this.query = { ...original, allocation };
    this.outputs = new Map();
    this.groups = new Map();
    this.hardware = new Map();
    this.context = new GameplayInputStateUseContext(this.query);
    for (const route of original.input_data_routes) {
      if (!this.context.matches(route)) continue;
      for (const write of route.writes) this.add(route, write);
    }
  }
  private originalOutput(write: GameplayInputDataRoute["writes"][number]) {
    const { analysis, output } = write,
      q = this.query;
    q.allocation?.reserve(
      128 +
        analysis.effect.point.id.length * 2 +
        output.write.source_ref.length * 2,
      "input-state-use-effect-key",
    );
    return (
      analysis.context.index === q.index &&
      analysis.context.scope === q.scope &&
      analysis.context.labels === q.labels &&
      q.scope.has(analysis.effect.point.id) &&
      q.index.effects.get(gameplayEffectId(analysis.effect.point.id)) ===
        analysis.effect &&
      q.clues.state_changes.includes(analysis.effect) &&
      analysis.outputs.includes(output) &&
      q.index.accesses.get(output.write.source_ref) === output.write &&
      q.scope.has(output.write.point_id) &&
      gameplayFormulaTraceMatches(analysis.trace, q)
    );
  }
  private add(
    route: GameplayInputDataRoute,
    write: GameplayInputDataRoute["writes"][number],
  ) {
    if (!this.originalOutput(write)) return;
    const { analysis, output } = write;
    let readers = this.groups.get(output),
      group = readers?.get(route.read);
    if (group === undefined) {
      const cell = analysis.bytes
        .find((row) => row.read === route.read)
        ?.outputs.find((row) => row.output === output);
      if (cell === undefined || !output.inputs.includes(route.read)) return;
      this.query.allocation?.reserve(
        1536 + output.write.source_ref.length * 2,
        "input-state-use-matrix-owner",
      );
      group = {
        analysis,
        output,
        read: route.read,
        input: route.input,
        cell,
        routes: [],
        links: [],
        seen: new Map(),
      };
      readers ??= new Map();
      readers.set(route.read, group);
      this.groups.set(output, readers);
      const writes = this.outputs.get(analysis.effect) ?? new Map(),
        slots = writes.get(output.write.source_ref) ?? new Map(),
        versions = slots.get(output.write_byte_position) ?? new Set();
      versions.add(output);
      slots.set(output.write_byte_position, versions);
      writes.set(output.write.source_ref, slots);
      this.outputs.set(analysis.effect, writes);
    }
    let originals = group.seen.get(route);
    if (originals?.has(write)) return;
    this.query.allocation?.reserve(384, "input-state-use-route-support");
    if (originals === undefined) {
      originals = new Set();
      group.seen.set(route, originals);
      group.routes.push(route);
    }
    originals.add(write);
    group.links.push({ route, write });
  }
  private originalUse(use: GameplayStateUseClue) {
    const q = this.query,
      { entry } = use,
      effect = entry.event.effect;
    q.allocation?.reserve(
      128 + effect.point.id.length * 2,
      "input-state-use-version-key",
    );
    const original =
      use.context.index === q.index &&
      use.context.scope === q.scope &&
      use.context.labels === q.labels &&
      entry.context.index === q.index &&
      entry.context.scope === q.scope &&
      entry.context.labels === q.labels &&
      q.clues.source !== undefined &&
      q.clues.source === q.index.source &&
      q.behaviors.events.includes(entry.event) &&
      q.scope.has(effect.point.id) &&
      q.index.effects.get(gameplayEffectId(effect.point.id)) === effect &&
      use.outputs.every((part) => entry.event.writes.includes(part));
    return original && this.consumerUse(use);
  }
  private consumerUse(use: GameplayStateUseClue) {
    if (use.kind === "hardware-field-source") return this.hardwareUse(use);
    const q = this.query,
      condition = use.condition,
      rule = condition.rule;
    q.allocation?.reserve(
      256 + rule.edge_ref.length * 2 + condition.reads.length * 64,
      "input-state-use-consumer-scope",
    );
    if (
      !use.entry.conditions.includes(condition) ||
      q.index.rules.get(rule.edge_ref) !== rule ||
      rule.admission !== "followed" ||
      !q.scope.has(rule.branch.id)
    )
      return false;
    if (use.kind === "step-literal-test")
      return (
        q.scope.has(use.state.comparison.point_id) &&
        condition.reads.every((read) => q.scope.has(read.point_id))
      );
    return (
      q.scope.has(use.read.point_id) &&
      (condition.kind !== "flow-card" ||
        condition.evidence.kind !== "memory-test-read" ||
        q.scope.has(condition.evidence.test.point_id))
    );
  }
  private hardwareUse(
    use: Extract<GameplayStateUseClue, { kind: "hardware-field-source" }>,
  ) {
    const event = use.entry.event;
    if (!use.entry.hardware_uses?.includes(use.use)) return false;
    let current = this.hardware.get(event);
    if (current === undefined) {
      const uses = gameplayHardwareUsesForEvent(event, this.query);
      this.query.allocation?.reserve(
        256 + uses.length * 128,
        "input-state-use-hardware-members",
      );
      current = new Set(uses);
      this.hardware.set(event, current);
    }
    return current.has(use.use);
  }
  private data(
    use: GameplayStateUseClue,
    write: GameplayStateUseOutput,
    group: Group,
  ): GameplayInputStateUseDataEffect | null {
    const target = consumer(use, write);
    if (target === null) return null;
    const selected = projection(group.cell, target.consumer_mask, this.query);
    if (selected === null) return null;
    const q = this.query;
    q.allocation?.reserve(1280, "input-state-use-data-effect");
    const conditions = this.context.conditions(use, group.read, group.routes, {
      analysis: group.analysis,
      output: group.output,
    });
    return {
      context: { index: q.index, scope: q.scope, labels: q.labels },
      use,
      read: group.read,
      input: group.input,
      status: "unverified-game-meaning",
      kind: "data-effect",
      write,
      analysis: group.analysis,
      output: group.output,
      cell: group.cell,
      ...selected,
      ...target,
      assumptions: group.analysis.functions.assumptions,
      routes: group.routes,
      links: group.links,
      conditions,
      source_refs: gameplayReferences(
        q.allocation,
        "input-state-use-proof",
        use.source_refs,
        group.analysis.source_refs,
        [group.read.source_ref, group.output.write.source_ref],
        gameplayReferenceValues(group.routes, (route) => route.source_refs),
        gameplayReferenceValues(
          conditions,
          (condition) => condition.source_refs,
        ),
      ),
    };
  }
  private outputData(
    use: GameplayStateUseClue,
    write: GameplayStateUseOutput,
  ): GameplayInputStateUseDataEffect[] {
    this.query.allocation?.reserve(256, "input-state-use-output-results");
    const result: GameplayInputStateUseDataEffect[] = [];
    if (write.slot === null) return result;
    for (const output of this.outputs
      .get(use.entry.event.effect)
      ?.get(write.write.source_ref)
      ?.get(write.slot) ?? [])
      for (const group of this.groups.get(output)?.values() ?? []) {
        const value = this.data(use, write, group);
        if (value !== null) result.push(value);
      }
    return result;
  }
  project(): readonly GameplayInputStateUse[] {
    const q = this.query;
    q.allocation?.reserve(
      512 + q.state_use_clues.length * 128,
      "input-state-use-results",
    );
    const result: GameplayInputStateUse[] = [],
      seen = new Set<GameplayStateUseClue>();
    for (const use of q.state_use_clues) {
      if (seen.has(use) || !this.originalUse(use)) continue;
      q.allocation?.reserve(128, "input-state-use-original");
      seen.add(use);
      for (const background of this.context.backgrounds(use))
        result.push(background);
      for (const write of use.outputs)
        for (const value of this.outputData(use, write)) result.push(value);
    }
    return result;
  }
}

/** Consume prepared exact-byte mathematical results and keep occurrence backgrounds independent. */
export function projectGameplayInputStateUses(
  query: GameplayInputStateUseQuery,
): readonly GameplayInputStateUse[] {
  if (query.state_use_clues.length === 0) {
    (query.allocation ?? query.labels.allocation)?.reserve(
      128,
      "input-state-uses",
    );
    return [];
  }
  return new InputStateUses(query).project();
}
