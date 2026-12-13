import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import type {
  GameplayComparisonAccessPair,
  GameplayComparisonAssumptions,
  GameplayComparisonPairedEvent,
} from "./gameplayComparison.js";
import type { GameplayDraftReading } from "./gameplayDraftReadings.js";
import type { GameplayExplanationEntry } from "./gameplayExplanationEntries.js";
import type { GameplaySourceInputRoute } from "./gameplaySourceInputRoutes.js";
import type {
  GameplayVerificationRoute,
  GameplayVerificationRouteAnchor,
  GameplayVerificationRouteNode,
} from "./gameplayVerificationRoutes.js";
import {
  GameplayComparisonPlanSources,
  type GameplayComparisonPlanSideInput,
} from "./gameplayComparisonPlanSources.js";

export type GameplayComparisonVerificationPlanGap =
  | "reading-unavailable"
  | "input-unpaired"
  | "input-unqualified"
  | "input-outside-scope"
  | "control-task-missing"
  | "input-anchor-missing"
  | "route-unqualified"
  | "continuation-unavailable"
  | "candidate-missing";
type SelectionFacts = {
  anchors: readonly GameplayVerificationRouteAnchor[];
  entries: readonly GameplayExplanationEntry[];
  event_links: readonly {
    node: GameplayVerificationRouteNode;
    link: GameplayVerificationRouteNode["events"][number];
    entry: GameplayExplanationEntry;
  }[];
};
export type GameplayComparisonVerificationPlanSelection = SelectionFacts &
  (
    | {
        kind: "caller-task";
        task_position: number;
        route: GameplayVerificationRoute;
      }
    | { kind: "source-input"; route: GameplaySourceInputRoute }
  );
export type GameplayComparisonVerificationPlanSide = {
  source_evidence_id: string;
  reading: GameplayDraftReading | null;
  input: GameplayAccess | null;
  selections: readonly GameplayComparisonVerificationPlanSelection[];
  gaps: readonly GameplayComparisonVerificationPlanGap[];
  source_refs: readonly string[];
};
export type GameplayComparisonVerificationPlan = {
  paired_event_index: number;
  access_pair_index: number;
  event: GameplayComparisonPairedEvent;
  access: GameplayComparisonAccessPair;
  mask_known: boolean;
  mask: number | null;
  mask_origin: "source" | "task" | "unknown";
  basis: {
    assumptions: GameplayComparisonAssumptions;
    controlled: boolean;
    difference: "known-different" | "no-known-difference" | "unknown";
    differing_mask: number | null;
  };
  left: GameplayComparisonVerificationPlanSide;
  right: GameplayComparisonVerificationPlanSide;
};
export type GameplayComparisonVerificationPlanQuery = {
  report: {
    paired_events: readonly GameplayComparisonPairedEvent[];
    assumptions: GameplayComparisonAssumptions;
  };
  left: GameplayComparisonPlanSideInput;
  right: GameplayComparisonPlanSideInput;
  allocation?: GameplayAllocation | undefined;
  checkCancelled?: (() => void) | undefined;
};
type Mask = {
  known: boolean;
  value: number | null;
  origin: GameplayComparisonVerificationPlan["mask_origin"];
};
type Owner = Pick<
  GameplayComparisonVerificationPlanQuery,
  "allocation" | "checkCancelled"
>;

function masks(
  left: GameplayComparisonPlanSources,
  right: GameplayComparisonPlanSources,
  access: GameplayComparisonAccessPair,
  owner: Owner,
): Mask[] {
  owner.allocation?.reserve(512, "comparison-plan-masks");
  const result: Mask[] = [],
    seen = new Set<number | null>();
  for (const [source, read] of [
    [left, access.left],
    [right, access.right],
  ] as const)
    for (const task of source.reading?.tasks ?? []) {
      owner.checkCancelled?.();
      const target = task.target;
      if (
        target.type !== "control-meaning" ||
        read === null ||
        target.access_ref !== read.source_ref ||
        seen.has(target.mask)
      )
        continue;
      owner.allocation?.reserve(192, "comparison-plan-mask");
      seen.add(target.mask);
      result.push({ known: true, value: target.mask, origin: "task" });
    }
  for (const [source, read] of [
    [left, access.left],
    [right, access.right],
  ] as const) {
    if (read === null) continue;
    for (const mask of source.sourceMasks(read)) {
      owner.checkCancelled?.();
      if (seen.has(mask)) continue;
      owner.allocation?.reserve(192, "comparison-plan-source-mask");
      seen.add(mask);
      result.push({ known: true, value: mask, origin: "source" });
    }
  }
  if (result.length === 0)
    result.push({ known: false, value: null, origin: "unknown" });
  return result;
}

function selection(
  source: GameplayComparisonPlanSources,
  route: GameplayVerificationRoute | GameplaySourceInputRoute,
  anchors: GameplayVerificationRouteAnchor[],
  owner: Owner,
): GameplayComparisonVerificationPlanSelection {
  owner.allocation?.reserve(
    768 + route.nodes.length * 192,
    "comparison-plan-selection",
  );
  const entries: GameplayExplanationEntry[] = [],
    event_links: GameplayComparisonVerificationPlanSelection["event_links"][number][] =
      [],
    seen = new Set<GameplayExplanationEntry>();
  for (const node of route.nodes)
    for (const link of node.events) {
      owner.checkCancelled?.();
      const entry = source.entry(link.event);
      if (entry === null) continue;
      owner.allocation?.reserve(256, "comparison-plan-event-link");
      event_links.push({ node, link, entry });
      if (seen.has(entry)) continue;
      seen.add(entry);
      entries.push(entry);
    }
  return {
    ...("task" in route
      ? {
          kind: "caller-task" as const,
          task_position: route.task_position,
          route,
        }
      : { kind: "source-input" as const, route }),
    anchors,
    entries,
    event_links,
  };
}

function routeGaps(
  selections: readonly GameplayComparisonVerificationPlanSelection[],
  gaps: GameplayComparisonVerificationPlanGap[],
) {
  if (
    selections.some((value) =>
      value.route.stops.some((stop) => stop.reason !== "navigation-only"),
    )
  )
    gaps.push("continuation-unavailable");
  if (
    selections.length > 0 &&
    !selections.some((value) => value.route.candidates.length > 0)
  )
    gaps.push("candidate-missing");
}

function routeSelections(
  source: GameplayComparisonPlanSources,
  input: GameplayAccess,
  mask: Mask,
  owner: Owner,
) {
  const reading = source.reading!;
  const selections: GameplayComparisonVerificationPlanSelection[] = [];
  let taskFound = false,
    rejected = false;
  for (const route of reading.routes) {
    owner.checkCancelled?.();
    const target = route.task.target;
    if (
      !mask.known ||
      target.type !== "control-meaning" ||
      target.access_ref !== input.source_ref ||
      target.mask !== mask.value
    )
      continue;
    taskFound = true;
    const anchors = source.anchors(route, input);
    if (anchors === null) {
      rejected = true;
      continue;
    }
    if (anchors.length === 0) continue;
    owner.allocation?.reserve(128, "comparison-plan-route");
    selections.push(selection(source, route, anchors, owner));
  }
  if (selections.length === 0 && mask.known)
    for (const route of reading.source_input_routes) {
      owner.checkCancelled?.();
      if (
        !route.input.mask_known ||
        route.input.mask !== mask.value ||
        route.input.read !== input
      )
        continue;
      const anchors = source.sourceAnchors(route, input);
      if (anchors === null) {
        rejected = true;
        continue;
      }
      if (anchors.length === 0) continue;
      owner.allocation?.reserve(128, "comparison-plan-source-route");
      selections.push(selection(source, route, anchors, owner));
    }
  return { selections, taskFound, rejected };
}

function sidePlan(
  source: GameplayComparisonPlanSources,
  anchor: { input: GameplayAccess | null; instruction: string; mask: Mask },
  owner: Owner,
): GameplayComparisonVerificationPlanSide {
  const { input, instruction, mask } = anchor;
  owner.allocation?.reserve(768, "comparison-plan-side");
  const selections: GameplayComparisonVerificationPlanSelection[] = [],
    gaps: GameplayComparisonVerificationPlanGap[] = [],
    reading = source.reading;
  if (reading === null) gaps.push("reading-unavailable");
  else if (input === null) gaps.push("input-unpaired");
  else if (!source.input(input, instruction)) gaps.push("input-unqualified");
  else if (!reading.query.scope.has(input.point_id))
    gaps.push("input-outside-scope");
  else {
    const found = routeSelections(source, input, mask, owner);
    const { taskFound, rejected } = found;
    for (const value of found.selections) selections.push(value);
    if (!taskFound && selections.length === 0)
      gaps.push("control-task-missing");
    else if (selections.length === 0)
      gaps.push(rejected ? "route-unqualified" : "input-anchor-missing");
    routeGaps(selections, gaps);
  }
  function* refs() {
    if (input !== null && source.input(input, instruction))
      yield input.source_ref;
    for (const value of selections) {
      yield* value.route.source_refs;
      for (const entry of value.entries) yield* entry.source_refs;
    }
  }
  return {
    source_evidence_id: source.side.source_evidence_id,
    reading,
    input,
    selections,
    gaps,
    source_refs: gameplayReferences(
      owner.allocation,
      "comparison-plan-side-proof",
      refs(),
    ),
  };
}

function basis(
  query: GameplayComparisonVerificationPlanQuery,
  access: GameplayComparisonAccessPair,
  mask: Mask,
  sides: {
    left: GameplayComparisonVerificationPlanSide;
    right: GameplayComparisonVerificationPlanSide;
  },
): GameplayComparisonVerificationPlan["basis"] {
  const { left, right } = sides;
  const assumptions = query.report.assumptions,
    controlled =
      assumptions.basis === "controller-buttons-only" &&
      assumptions.model_identity === "same" &&
      assumptions.parameters_complete.left &&
      assumptions.parameters_complete.right &&
      access.relation === "same-target" &&
      left.input !== null &&
      right.input !== null &&
      !left.gaps.includes("input-unqualified") &&
      !right.gaps.includes("input-unqualified") &&
      query.left.index.scenario.source.artifact.sha256 ===
        query.right.index.scenario.source.artifact.sha256,
    differing =
      mask.known && access.differing_known_mask !== null
        ? access.differing_known_mask & (mask.value ?? 255)
        : null;
  return {
    assumptions,
    controlled,
    difference:
      differing === null
        ? "unknown"
        : differing === 0
          ? "no-known-difference"
          : "known-different",
    differing_mask: differing,
  };
}

function maskOrigin(
  mask: Mask,
  left: GameplayComparisonVerificationPlanSide,
  right: GameplayComparisonVerificationPlanSide,
): GameplayComparisonVerificationPlan["mask_origin"] {
  if (
    left.selections.some((value) => value.kind === "caller-task") ||
    right.selections.some((value) => value.kind === "caller-task")
  )
    return "task";
  return left.selections.some((value) => value.kind === "source-input") ||
    right.selections.some((value) => value.kind === "source-input")
    ? "source"
    : mask.origin;
}

/** Each suffix remains inside its original side's prepared execution route; no tail events are paired. */
export function projectGameplayComparisonVerificationPlans(
  query: GameplayComparisonVerificationPlanQuery,
): readonly GameplayComparisonVerificationPlan[] {
  query.checkCancelled?.();
  const left = new GameplayComparisonPlanSources(query.left, query),
    right = new GameplayComparisonPlanSources(query.right, query),
    owner = {
      allocation: query.allocation ?? left.allocation ?? right.allocation,
      checkCancelled: query.checkCancelled,
    };
  owner.allocation?.reserve(1024, "comparison-verification-plans");
  owner.allocation?.reserve(
    512 +
      (query.left.comparison.paired_event_indices.length +
        query.right.comparison.paired_event_indices.length) *
        96,
    "comparison-plan-game-paired-events",
  );
  const leftEvents = new Set(query.left.comparison.paired_event_indices),
    rightEvents = new Set(query.right.comparison.paired_event_indices),
    result: GameplayComparisonVerificationPlan[] = [];
  for (const [
    paired_event_index,
    event,
  ] of query.report.paired_events.entries()) {
    query.checkCancelled?.();
    if (
      !leftEvents.has(paired_event_index) &&
      !rightEvents.has(paired_event_index)
    )
      continue;
    for (const [access_pair_index, access] of event.accesses.entries()) {
      query.checkCancelled?.();
      if (
        !left.input(access.left, event.left_ref) &&
        !right.input(access.right, event.right_ref)
      )
        continue;
      for (const mask of masks(left, right, access, owner)) {
        query.checkCancelled?.();
        owner.allocation?.reserve(1024, "comparison-verification-plan");
        const l = sidePlan(
            left,
            { input: access.left, instruction: event.left_ref, mask },
            owner,
          ),
          r = sidePlan(
            right,
            { input: access.right, instruction: event.right_ref, mask },
            owner,
          );
        result.push({
          paired_event_index,
          access_pair_index,
          event,
          access,
          mask_known: mask.known,
          mask: mask.value,
          mask_origin: maskOrigin(mask, l, r),
          basis: basis(query, access, mask, { left: l, right: r }),
          left: l,
          right: r,
        });
      }
    }
  }
  return result;
}
