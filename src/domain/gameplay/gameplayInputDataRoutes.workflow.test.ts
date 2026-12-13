import { expect, it, vi } from "vitest";
import * as routesModule from "./gameplayInputDataRoutes.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  gameplayInputDataRouteFixture,
  gameplayInputDataRouteGame,
  type GameplayInputDataRouteKind,
} from "./gameplayInputDataRoutes.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";

const actualProject = routesModule.projectGameplayInputDataRoutes,
  evidence = `ev_${"a".repeat(64)}`;
type Sample = Awaited<ReturnType<typeof gameplayInputDataRouteFixture>>;
type Route = ReturnType<typeof actualProject>[number];
const samples = new Map<GameplayInputDataRouteKind, Promise<Sample>>();
function sample(kind: GameplayInputDataRouteKind) {
  let pending = samples.get(kind);
  if (pending === undefined) {
    pending = gameplayInputDataRouteFixture(kind);
    samples.set(kind, pending);
  }
  return pending;
}
function capture(value: Sample) {
  const plain = projectCartridgeGameplay(value.source, evidence),
    game = gameplayInputDataRouteGame(plain, value.literal),
    spy = vi.spyOn(routesModule, "projectGameplayInputDataRoutes");
  try {
    const report = projectCartridgeGameplay(value.source, evidence, [game]);
    expect(spy).toHaveBeenCalledTimes(1);
    const returned = spy.mock.results[0];
    if (returned?.type !== "return")
      throw new Error("Real input data-route projection did not return");
    return {
      query: spy.mock.calls[0]![0],
      routes: returned.value,
      report,
      game,
    };
  } finally {
    spy.mockRestore();
  }
}
function unchanged(value: Sample) {
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  expect(JSON.stringify(value.source)).toBe(value.sourceSnapshot);
}
function originalProof(
  value: Sample,
  route: Route,
  query: Parameters<typeof actualProject>[0],
) {
  for (const ref of route.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  expect(route.graph.nodes.length).toBeGreaterThan(0);
  expect(route.graph.roots.length).toBeGreaterThan(0);
  for (const node of route.graph.nodes)
    expect(Object.isFrozen(node.origin)).toBe(true);
  const nodes = new Map(route.graph.nodes.map((node) => [node.id, node])),
    reached = new Set(
      route.graph.nodes.flatMap((node) =>
        node.origin.kind === "read" && node.origin.access === route.read
          ? [node.id]
          : [],
      ),
    );
  expect(reached.size).toBeGreaterThan(0);
  for (let pass = 0; pass < nodes.size; pass++)
    for (const edge of route.graph.edges)
      if (reached.has(edge.from)) reached.add(edge.to);
  expect(route.graph.roots.some((root) => reached.has(root.node))).toBe(true);
  for (const edge of route.graph.edges) {
    expect(nodes.has(edge.from)).toBe(true);
    expect(nodes.has(edge.to)).toBe(true);
    if (edge.kind !== "supplier") {
      expect(edge.supplier).toBeNull();
      continue;
    }
    const supplier = edge.supplier,
      from = nodes.get(edge.from)!.origin,
      to = nodes.get(edge.to)!.origin;
    if (supplier === null || from.kind !== "write" || to.kind !== "read")
      throw new Error(
        "Supplier must join the original write and actual read ports",
      );
    expect(query.clues.memory_flows).toContain(supplier.flow);
    expect(
      query.index.effects.get(gameplayEffectId(supplier.effect.point.id)),
    ).toBe(supplier.effect);
    expect(query.index.accesses.get(supplier.flow.read_ref)).toBe(to.access);
    expect(from.write).toBe(supplier.write);
    expect(from.effect).toBe(supplier.effect);
    expect(supplier.flow.read_point_id).toBe(to.access.point_id);
    expect(query.scope.has(to.access.point_id)).toBe(true);
    expect(query.scope.has(from.write.point_id)).toBe(true);
  }
  for (const write of route.writes) {
    const node = nodes.get(write.node)!.origin;
    expect(node).toMatchObject({
      kind: "write",
      effect: write.analysis.effect,
      write: write.output.write,
      write_byte_position: write.output.write_byte_position,
    });
    const fact = write.analysis.effect.write_facts.find(
      (fact) => fact.write_ref === write.output.write.source_ref,
    );
    expect(fact?.certainty).toBe("definite");
    expect(["store", "rmw-result"]).toContain(fact?.phase);
  }
}
function conditionRoutes(current: ReturnType<typeof capture>, value: Sample) {
  return current.routes.filter(
    (route) =>
      route.target.kind === "condition" &&
      route.target.analysis.formula.decision.rule.branch.address ===
        value.literal.addresses.branch,
  );
}

it("connects a real FC input through the exact store and actual reload to its original CMP outlet", async () => {
  const value = await sample("fc-direct-copy"),
    current = capture(value),
    routes = conditionRoutes(current, value);
  expect(routes.length).toBeGreaterThan(0);
  for (const route of routes) {
    expect(route.read.cpu_address).toBe(0x4016);
    expect(route.read.value).toBeNull();
    expect(current.query.index.accesses.get(route.read.source_ref)).toBe(
      route.read,
    );
    expect(current.query.clues.input_candidates).toContain(route.input);
    expect(route.analysis).toBe(
      route.target.kind === "condition" ? route.target.analysis : null,
    );
    expect(route.analysis!.formula.suppliers).toHaveLength(1);
    const supplier = route.analysis!.formula.suppliers[0]!;
    expect(supplier.effect.point.address).toBe(value.literal.addresses.output);
    expect(supplier.write.value).toBeNull();
    expect(supplier.write.bits).toEqual({ known_mask: 241, value: 1 });
    expect(
      route.writes.some((item) => item.output.write === supplier.write),
    ).toBe(true);
    expect(
      route.analysis!.bytes.find((byte) => byte.read === route.read)
        ?.sensitivity,
    ).toMatchObject({
      sensitive_mask: 15,
      insensitive_mask: 240,
      unknown_mask: 0,
    });
    expect(route.graph.edges.length).toBeGreaterThan(0);
    expect(route.candidates).toEqual(current.game.outcomes);
    originalProof(value, route, current.query);
  }
  expect(current.report.game_drafts[0]!.meaning_verification).toBe(
    "unverified",
  );
  unchanged(value);
});

it.each(["sfc-chain", "sfc-chain-and0"] as const)(
  "keeps the saved-vector mathematics separate from the exact condition for %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      routes = conditionRoutes(current, value);
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      expect(route.read.cpu_address).toBe(0x4218);
      const final = route.writes.find(
        (item) =>
          item.analysis.effect.point.address === value.literal.addresses.output,
      );
      expect(final).toBeDefined();
      expect(
        final!.analysis.bytes.find((byte) => byte.read === route.read),
      ).toMatchObject({
        sensitive_mask: 255,
        insensitive_mask: 0,
        unknown_mask: 0,
      });
      expect(
        route.analysis!.bytes.find((byte) => byte.read === route.read)
          ?.sensitivity,
      ).toMatchObject({
        sensitive_mask: kind === "sfc-chain-and0" ? 0 : 255,
        insensitive_mask: kind === "sfc-chain-and0" ? 255 : 0,
        unknown_mask: 0,
      });
      expect(route.analysis!.formula.suppliers).toHaveLength(4);
      originalProof(value, route, current.query);
    }
    unchanged(value);
  },
);

it("terminates the old input at STZ overwrite instead of borrowing the later same-cell condition", async () => {
  const value = await sample("sfc-overwrite"),
    current = capture(value);
  expect(conditionRoutes(current, value)).toEqual([]);
  const writes = current.routes.filter(
    (route) => route.target.kind === "write",
  );
  expect(writes.length).toBeGreaterThan(0);
  for (const route of writes) {
    if (route.target.kind !== "write") throw new Error("Missing write target");
    expect(route.read.cpu_address).toBe(0x4218);
    expect(route.target.analysis.effect.point.address).toBe(
      value.literal.addresses.seed,
    );
    expect(route.candidates).toEqual([]);
    originalProof(value, route, current.query);
  }
  unchanged(value);
});

it("keeps both binary checkpoint outlets separate and never borrows their input for the merged decimal store", async () => {
  const value = await sample("sfc-unknown-both"),
    current = capture(value),
    routes = conditionRoutes(current, value),
    original = current.query.input_conditions.filter(
      (analysis) =>
        analysis.formula.decision.rule.branch.address ===
          value.literal.addresses.branch &&
        analysis.bytes.some((byte) => byte.read.cpu_address === 0x4218),
    );
  expect(original).toHaveLength(4);
  expect(routes).toHaveLength(original.length);
  expect(new Set(routes.map((route) => route.analysis)).size).toBe(4);
  for (const route of routes) {
    expect(original).toContain(route.analysis);
    const analysis = route.analysis!,
      assumptions = analysis.formula.functions.assumptions,
      decimal = assumptions.find((item) => item.parameter === "decimal_mode"),
      carry = assumptions.find((item) => item.parameter === "carry_in");
    expect(decimal?.value).toBe(false);
    expect(typeof carry?.value).toBe("boolean");
    expect(route.writes).toHaveLength(1);
    expect(route.writes[0]!.output.write).toBe(
      analysis.formula.suppliers[0]!.write,
    );
    expect(route.candidates).toEqual(
      current.game.outcomes.filter(
        (outcome) =>
          outcome.edge_ref === analysis.formula.decision.rule.edge_ref,
      ),
    );
    for (const link of route.task_links)
      expect(current.query.tasks[link.position]).toBe(link.task);
    originalProof(value, route, current.query);
  }
  expect(routes.flatMap((route) => route.candidates)).toHaveLength(1);
  expect(
    current.query.verification_routes.some(
      (route) =>
        route.task.target.type === "control-meaning" &&
        route.anchors.length === 0 &&
        route.stops.some((stop) => stop.reason === "missing-anchor"),
    ),
  ).toBe(true);
  unchanged(value);
});

it("uses selected XBA output bytes rather than the whole word task's ancestry", async () => {
  const value = await sample("sfc-word-xba"),
    current = capture(value),
    writes = current.routes.filter((route) => route.target.kind === "write");
  expect(current.report.conditional_rules).toEqual([]);
  for (const [address, expected] of [
    [0x4218, [0, 1]],
    [0x4219, [0]],
  ] as const) {
    const selected = writes.filter(
      (route) => route.read.cpu_address === address,
    );
    expect(
      selected
        .map((route) =>
          route.target.kind === "write"
            ? route.target.output.write_byte_position
            : null,
        )
        .sort(),
    ).toEqual(expected);
    for (const route of selected) {
      expect(route.candidates).toEqual([]);
      originalProof(value, route, current.query);
    }
  }
  unchanged(value);
});

it("keeps a known FC partial sample formal in a write-only route without inventing an outlet", async () => {
  const value = await sample("fc-known-copy"),
    current = capture(value);
  expect(current.report.conditional_rules).toEqual([]);
  expect(current.routes).toHaveLength(1);
  const route = current.routes[0]!;
  expect(route.target.kind).toBe("write");
  expect(route.candidates).toEqual([]);
  expect(route.analysis).toBeNull();
  expect(route.read.value).toBeNull();
  expect(route.read.bits).toMatchObject({ known_mask: 1, value: 1 });
  const byte = route.writes[0]!.analysis.bytes.find(
    (byte) => byte.read === route.read,
  )!;
  expect(byte).toMatchObject({
    sensitive_mask: 1,
    insensitive_mask: 254,
    unknown_mask: 0,
  });
  originalProof(value, route, current.query);
  unchanged(value);
});

it("does not borrow prepared formulas across scope, index, label or source owners and admits allocation before new graph storage", async () => {
  const value = await sample("fc-direct-copy"),
    current = capture(value),
    query = current.query,
    scope = new Set(query.scope);
  const supplier = conditionRoutes(current, value)[0]!.analysis!.formula
    .suppliers[0]!;
  scope.delete(supplier.write.point_id);
  expect(actualProject({ ...query, scope })).toEqual([]);
  expect(actualProject({ ...query, labels: { ...query.labels } })).toEqual([]);
  expect(actualProject({ ...query, index: { ...query.index } })).toEqual([]);
  const source = query.clues.source;
  if (source === undefined) throw new Error("Missing original source owner");
  expect(
    actualProject({
      ...query,
      clues: { ...query.clues, source: { ...source } },
    }),
  ).toEqual([]);
  const flows = query.clues.memory_flows ?? [],
    missing = actualProject({
      ...query,
      clues: {
        ...query.clues,
        memory_flows: flows.filter((flow) => flow !== supplier.flow),
      },
    }),
    ambiguous = actualProject({
      ...query,
      clues: { ...query.clues, memory_flows: [...flows, supplier.flow] },
    });
  for (const routes of [missing, ambiguous]) {
    expect(routes.some((route) => route.target.kind === "condition")).toBe(
      false,
    );
    expect(routes.some((route) => route.target.kind === "write")).toBe(true);
  }
  const marker = new Error("native-data-route-capacity"),
    allocation = {
      reserve() {
        throw marker;
      },
    };
  expect(() => actualProject({ ...query, allocation })).toThrow(marker);
  unchanged(value);
});

it("does not mediate a register flag through an unrelated earlier store sharing the same input read", async () => {
  const value = await sample("fc-register-flag"),
    current = capture(value),
    conditions = conditionRoutes(current, value);
  expect(conditions).toHaveLength(1);
  const route = conditions[0]!,
    analysis = route.analysis!;
  expect(analysis.formula.decision.native.kind).toBe("operation");
  expect(analysis.formula.decision.rule.condition.flag).toBe("c");
  expect(analysis.formula.suppliers).toEqual([]);
  expect(route.writes).toEqual([]);
  expect(
    route.graph.edges.some(
      (edge) => edge.kind === "supplier" || edge.kind === "write-source",
    ),
  ).toBe(false);
  expect(route.graph.nodes.some((node) => node.origin.kind === "write")).toBe(
    false,
  );
  expect(
    route.graph.nodes
      .filter((node) => node.origin.kind === "read")
      .map((node) => (node.origin.kind === "read" ? node.origin.access : null)),
  ).toEqual([route.read]);
  expect(
    analysis.bytes.find((byte) => byte.read === route.read)?.sensitivity,
  ).toMatchObject({
    sensitive_mask: 128,
    insensitive_mask: 127,
    unknown_mask: 0,
  });
  for (const root of route.graph.roots) {
    const node = route.graph.nodes.find((node) => node.id === root.node)!;
    if (
      node.origin.kind !== "flag-producer" ||
      node.origin.producer.kind !== "value"
    )
      throw new Error("Missing original register-operation flag owner");
    const operation = node.origin.producer.node;
    expect(node.byte_position).toBeNull();
    expect(node.origin.flag).toBe("c");
    expect(operation).toMatchObject({
      kind: "unary",
      operator: "ASL",
      register: "a",
    });
    expect(current.query.index.values.get(gameplayValueId(operation.id))).toBe(
      operation,
    );
    expect(
      current.report.points.find((point) => point.id === operation.point_id)
        ?.address,
    ).toBe(value.literal.addresses.operation);
  }
  const stores = current.routes.filter(
    (candidate) => candidate.target.kind === "write",
  );
  expect(stores).toHaveLength(1);
  expect(stores[0]!.read).toBe(route.read);
  expect(stores[0]!.writes).toHaveLength(1);
  expect(stores[0]!.writes[0]!.analysis.effect.point.address).toBe(
    value.literal.addresses.output,
  );
  expect(stores[0]!.candidates).toEqual([]);
  expect(route.candidates).toEqual(current.game.outcomes);
  originalProof(value, route, current.query);
  originalProof(value, stores[0]!, current.query);
  unchanged(value);
});
