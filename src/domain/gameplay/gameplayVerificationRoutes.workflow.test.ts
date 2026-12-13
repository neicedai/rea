import { expect, it, vi } from "vitest";
import * as routesModule from "./gameplayVerificationRoutes.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayVerificationRoutesFixture } from "./gameplayVerificationRoutes.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

const actualRoutes = routesModule.projectGameplayVerificationRoutes;
type Sample = Awaited<ReturnType<typeof gameplayVerificationRoutesFixture>>;
function capture(sample: Sample, game: GameplayGameInput = sample.game) {
  // Default spy calls the real production projection; it changes no semantics.
  const spy = vi.spyOn(routesModule, "projectGameplayVerificationReadings");
  try {
    const report = projectCartridgeGameplay(
      sample.source,
      `ev_${"a".repeat(64)}`,
      [game],
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const query = spy.mock.calls[0]![0],
      result = spy.mock.results[0];
    if (result?.type !== "return")
      throw new Error("Real route projection did not return");
    return { report, query, routes: result.value.routes };
  } finally {
    spy.mockRestore();
  }
}
type Current = ReturnType<typeof capture>;
const samples = new Map<string, Promise<Sample>>();
function sample(kind: Parameters<typeof gameplayVerificationRoutesFixture>[0]) {
  const key = kind ?? "sfc-mode";
  let value = samples.get(key);
  if (value === undefined) {
    value = gameplayVerificationRoutesFixture(kind);
    samples.set(key, value);
  }
  return value;
}
function control(current: Current, id = "action") {
  const route = current.routes.find(
    (route) =>
      route.task.target.type === "control-meaning" &&
      route.task.target.annotation_id === id,
  );
  if (route === undefined) throw new Error(`Missing real control task ${id}`);
  return route;
}
function outcome(current: Current, id = "candidate-win") {
  const route = current.routes.find(
    (route) =>
      route.task.target.type === "outcome-meaning" &&
      route.task.target.annotation_id === id,
  );
  if (route === undefined) throw new Error(`Missing real outcome task ${id}`);
  return route;
}
function sameTask(
  routes: ReturnType<typeof actualRoutes>,
  route: Current["routes"][number],
) {
  const result = routes.find((value) => value.task === route.task);
  if (result === undefined) throw new Error("Missing retained original task");
  return result;
}
function unchanged(value: Sample) {
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  expect(JSON.stringify(value.source)).toBe(value.sourceSnapshot);
}

it("captures the real SFC prepared task context and its input-to-mode-to-threshold route with a default pass-through spy", async () => {
  const value = await sample("sfc-mode"),
    current = capture(value),
    route = current.routes.find(
      (route) =>
        route.task.target.type === "control-meaning" &&
        route.task.target.annotation_id === "action",
    );
  expect(route).toBeDefined();
  expect(route!.mode).toBe("input-forward");
  expect(route!.hops.length).toBeGreaterThanOrEqual(2);
  expect(
    route!.anchors.some(
      (anchor) =>
        anchor.input?.mask === 128 && anchor.input.read.cpu_address === 0x4218,
    ),
  ).toBe(true);
  expect(
    route!.nodes.some((node) =>
      node.events.some(
        ({ event }) =>
          event.effect.point.address === value.literal.addresses.increment,
      ),
    ),
  ).toBe(true);
  expect(
    route!.candidates.some(({ outcome }) => outcome.id === "candidate-win"),
  ).toBe(true);
  expect(current.query.tasks).toContain(route!.task);
  expect(current.report.game_drafts[0]!.verification_tasks).toEqual(
    current.query.tasks,
  );
  expect(current.report.game_drafts[0]!.draft_text).toContain("核查路线\n");
  for (const hop of route!.hops) {
    expect(current.query.clues.guard_continuations).toContain(hop.packet);
    expect(current.query.index.rules.get(hop.packet.from_edge_ref)).toBe(
      hop.from,
    );
    expect(current.query.index.rules.get(hop.packet.to_edge_ref)).toBe(hop.to);
  }
  for (const ref of route!.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  expect(actualRoutes(current.query)).toEqual(current.routes);
  unchanged(value);
});

it("retains a real FC conditional JSR corridor through mode, increment and the original candidate edge", async () => {
  const value = await sample("fc-call"),
    current = capture(value),
    route = control(current);
  expect(route.hops.length).toBeGreaterThanOrEqual(2);
  expect(
    route.hops.some((hop) => (hop.packet.call_contexts?.length ?? 0) > 0),
  ).toBe(true);
  expect(
    route.hops.every(
      (hop) => hop.packet.qualification === "conditional-trace-path-order",
    ),
  ).toBe(true);
  expect(
    route.nodes.some((node) =>
      node.events.some(
        ({ event }) =>
          event.effect.point.address === value.literal.addresses.increment,
      ),
    ),
  ).toBe(true);
  expect(route.candidates.map(({ outcome }) => outcome.id)).toEqual([
    "candidate-win",
  ]);
  const input = route.anchors.find(
    (anchor) => anchor.input?.read.cpu_address === 0x4016,
  );
  expect(input?.rule.condition.outcome_basis).toBe("caller-branch-choice");
  expect(
    route.nodes.some((node) =>
      node.decisions.some(
        (decision) =>
          decision.native.kind !== "unavailable" &&
          decision.native.native.value === null,
      ),
    ),
  ).toBe(true);
  for (const ref of route.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  unchanged(value);
});

it("walks backward from each exact caller outcome without granting the other annotation or changing original event roles", async () => {
  const value = await sample("sfc-mode"),
    current = capture(value),
    win = outcome(current),
    progress = outcome(current, "candidate-progress");
  for (const [route, id] of [
    [win, "candidate-win"],
    [progress, "candidate-progress"],
  ] as const) {
    expect(route.mode).toBe("target-ancestors");
    expect(route.hops.length).toBeGreaterThanOrEqual(2);
    expect(route.candidates.map(({ outcome }) => outcome.id)).toEqual([id]);
    expect(
      route.anchors.every(
        (anchor) =>
          anchor.rule.edge_ref === route.candidates[0]!.outcome.edge_ref,
      ),
    ).toBe(true);
    for (const node of route.nodes)
      for (const entry of node.events)
        expect(entry.event.routes).toContain(entry.route);
  }
  const forward = control(current),
    candidateStatements = new Set(
      current.query.views.flatMap((view) =>
        view.query.owner.candidate_results.map((part) => part.statement),
      ),
    ),
    statement_indices = forward.task.statement_indices.filter(
      (position) =>
        !candidateStatements.has(current.query.statements[position]!),
    ),
    task = {
      ...forward.task,
      statement_indices,
      source_refs: [
        ...new Set(
          statement_indices.flatMap(
            (position) => current.query.statements[position]!.source_refs,
          ),
        ),
      ],
    },
    narrowed = actualRoutes({ ...current.query, tasks: [task] })[0]!;
  // Explicitly narrow only this derived task's support; canonical terminal owner support remains.
  expect(statement_indices.length).toBeLessThan(
    forward.task.statement_indices.length,
  );
  expect(narrowed.anchors.length).toBeGreaterThan(0);
  expect(
    narrowed.candidates.some(({ outcome }) => outcome.id === "candidate-win"),
  ).toBe(true);
  expect(
    forward.candidates.some(({ outcome }) => outcome.id === "candidate-win"),
  ).toBe(true);
  unchanged(value);
});

it("keeps exact whole-read and mask255 control hypotheses separate, and does not use historical or association roles as input anchors", async () => {
  const value = await sample("sfc-whole"),
    current = capture(value),
    whole = control(current, "whole"),
    ff = control(current, "ff");
  expect(whole.anchors.length).toBeGreaterThan(0);
  expect(
    whole.anchors.every(
      (anchor) => anchor.input?.mask === null && anchor.input.mask_known,
    ),
  ).toBe(true);
  expect(whole.hops.length).toBeGreaterThanOrEqual(2);
  expect(ff.anchors).toEqual([]);
  expect(ff.hops).toEqual([]);
  expect(ff.stops).toContainEqual({ rule: null, reason: "missing-anchor" });
  const masked = capture(await sample("sfc-mode"));
  for (const id of ["other-mask", "whole"]) {
    const route = control(masked, id);
    expect(route.anchors).toEqual([]);
    expect(route.candidates).toEqual([]);
  }
  unchanged(value);
});

it("stops a forward route at a missing derived middle certificate without borrowing its terminal candidate", async () => {
  const value = await sample("sfc-mode"),
    current = capture(value),
    original = control(current),
    middle = original.hops.find((hop) =>
      original.hops.some((before) => before.to === hop.from),
    );
  expect(middle).toBeDefined();
  const index = current.query.index.guard_continuations;
  if (!(index instanceof Map))
    throw new Error("Expected the real derived continuation index");
  const prior = index.get(middle!.from.edge_ref);
  index.delete(middle!.from.edge_ref);
  try {
    const route = sameTask(actualRoutes(current.query), original);
    expect(route.hops.some((hop) => hop.packet === middle!.packet)).toBe(false);
    expect(route.hops.length).toBeGreaterThan(0);
    expect(route.candidates).toEqual([]);
    expect(
      route.stops.some((stop) => stop.reason === "missing-continuation"),
    ).toBe(true);
  } finally {
    if (prior !== undefined) index.set(middle!.from.edge_ref, prior);
  }
  expect(actualRoutes(current.query)).toEqual(current.routes);
  unchanged(value);
});

it("does not borrow a prepared view under a different scope, labels, or source identity", async () => {
  const value = await sample("sfc-mode"),
    current = capture(value),
    original = control(current),
    scope = new Set(current.query.scope);
  const middle = original.hops[0]!.packet.corridor_point_ids[0];
  expect(middle).toBeDefined();
  scope.delete(middle!);
  for (const query of [
    { ...current.query, scope },
    { ...current.query, labels: { ...current.query.labels } },
  ]) {
    const route = sameTask(actualRoutes(query), original);
    expect(route.anchors).toEqual([]);
    expect(route.candidates).toEqual([]);
    expect(route.nodes.every((node) => node.views.length === 0)).toBe(true);
  }
  const source = current.query.clues.source;
  if (source === undefined) throw new Error("Missing original source identity");
  const route = sameTask(
    actualRoutes({
      ...current.query,
      clues: { ...current.query.clues, source: { ...source } },
    }),
    original,
  );
  expect(route.hops).toEqual([]);
  expect(route.stops.some((stop) => stop.reason === "qualification")).toBe(
    true,
  );
  unchanged(value);
});

it("fails closed on malformed task support while preserving navigation-only tasks", async () => {
  const current = capture(await sample("sfc-mode")),
    original = control(current),
    malformed = {
      ...original.task,
      statement_indices: [current.query.statements.length],
    },
    routes = actualRoutes({ ...current.query, tasks: [malformed] });
  expect(routes[0]!.anchors).toEqual([]);
  expect(routes[0]!.hops).toEqual([]);
  expect(routes[0]!.candidates).toEqual([]);
  expect(routes[0]!.stops).toContainEqual({
    rule: null,
    reason: "invalid-task",
  });
  const navigation = current.routes.filter(
    (route) => route.mode === "navigation",
  );
  expect(navigation.length).toBeGreaterThan(0);
  expect(
    navigation.every(
      (route) =>
        route.hops.length === 0 &&
        route.candidates.length === 0 &&
        route.stops.some((stop) => stop.reason === "navigation-only"),
    ),
  ).toBe(true);
});

it("cuts a deliberately constructed private-context return cycle in reverse traversal while preserving the original forward chain and a diamond", async () => {
  // This mutates the captured derived context only; it is not claimed as a native path certificate.
  const value = await sample("sfc-mode"),
    current = capture(value),
    original = outcome(current),
    first = original.hops[0]!,
    second = original.hops.find((hop) => hop.from === first.to);
  expect(second).toBeDefined();
  const start = first.from,
    terminal = second!.to,
    index = current.query.index.guard_continuations;
  if (!(index instanceof Map))
    throw new Error("Expected the original derived index");
  const make = (
      from: typeof start,
      to: typeof start,
    ): GameplayGuardContinuation => ({
      ...first.packet,
      from_edge_ref: from.edge_ref,
      to_edge_ref: to.edge_ref,
      corridor_point_ids: [],
      transfer_refs: [from.edge_ref],
      source_refs: [
        ...new Set([...first.packet.source_refs, from.edge_ref, to.edge_ref]),
      ],
    }),
    cycle = make(terminal, start),
    diamond = make(start, terminal),
    priorStart = index.get(start.edge_ref),
    priorTerminal = index.get(terminal.edge_ref),
    packets = current.query.clues.guard_continuations ?? [];
  index.set(start.edge_ref, [...(priorStart ?? []), diamond]);
  index.set(terminal.edge_ref, [...(priorTerminal ?? []), cycle]);
  try {
    const route = sameTask(
      actualRoutes({
        ...current.query,
        clues: {
          ...current.query.clues,
          guard_continuations: [...packets, diamond, cycle],
        },
      }),
      original,
    );
    expect(route.hops.some((hop) => hop.packet === first.packet)).toBe(true);
    expect(route.hops.some((hop) => hop.packet === second!.packet)).toBe(true);
    expect(route.hops.some((hop) => hop.packet === diamond)).toBe(true);
    expect(route.hops.some((hop) => hop.packet === cycle)).toBe(false);
    expect(
      route.stops.some(
        (stop) => stop.reason === "cycle" && stop.packet === cycle,
      ),
    ).toBe(true);
    expect(new Set(route.nodes.map((node) => node.rule)).size).toBe(
      route.nodes.length,
    );
  } finally {
    if (priorStart === undefined) index.delete(start.edge_ref);
    else index.set(start.edge_ref, priorStart);
    if (priorTerminal === undefined) index.delete(terminal.edge_ref);
    else index.set(terminal.edge_ref, priorTerminal);
  }
  unchanged(value);
});

it("keeps same-PC cloned events distinct and admits capacity before building route output", async () => {
  const value = await sample("sfc-clones"),
    current = capture(value),
    canonical = [...current.query.index.effects.values()],
    duplicates = canonical.filter((effect) =>
      canonical.some(
        (other) =>
          other !== effect && other.point.address === effect.point.address,
      ),
    );
  expect(duplicates.length).toBeGreaterThan(1);
  for (const route of current.routes)
    for (const node of route.nodes)
      for (const { event } of node.events)
        expect(canonical).toContain(event.effect);
  const blocked = new Error("route capacity"),
    phases: string[] = [],
    allocation: GameplayAllocation = {
      reserve(_bytes, phase) {
        phases.push(phase);
        if (phase === "verification-routes") throw blocked;
      },
    };
  expect(() => actualRoutes({ ...current.query, allocation })).toThrow(blocked);
  expect(phases).toEqual(["verification-routes"]);
  expect(() =>
    actualRoutes({
      ...current.query,
      labels: { ...current.query.labels, allocation },
    }),
  ).toThrow(blocked);
  unchanged(value);
});
