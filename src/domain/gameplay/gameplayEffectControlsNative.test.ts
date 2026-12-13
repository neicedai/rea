import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { adaptNesGameplaySource } from "./nesGameplaySource.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import {
  gameplayEffectControlProgram,
  gameplayEffectControlsNativeFixture,
} from "./gameplayEffectControlsNative.fixture.js";

type Fixture = Awaited<ReturnType<typeof gameplayEffectControlsNativeFixture>>;
function assertRawReference(raw: unknown, reference: string) {
  let value = raw;
  for (const key of reference.slice(1).split("/"))
    value = Reflect.get(value as object, key);
  expect(value, reference).not.toBeUndefined();
}
function followTo(source: GameplaySource, start: string, address: number) {
  const seen = new Set<string>();
  let id = start;
  while (!seen.has(id)) {
    seen.add(id);
    const node = source.nodes.find((item) => item.point.id === id)!;
    if (node.point.address === address) return id;
    const edges = source.transfers.filter(
      (edge) => edge.from === id && edge.admission === "followed",
    );
    expect(edges).toHaveLength(1);
    if (edges[0]!.to === null)
      throw new Error("Missing original literal successor");
    id = edges[0]!.to;
  }
  throw new Error("Literal witness did not reach its named instruction");
}
function assertOriginalProof(fixture: Fixture) {
  const { source, clues } = fixture;
  expect(fixture.raw).toEqual(fixture.originalRaw);
  expect(source).toEqual(fixture.originalSource);
  expect(clues.state_changes).toEqual(fixture.originalEffects);
  const pairs = new Set<string>();
  for (const control of clues.guard_effect_controls ?? []) {
    const pair = `${control.guard_edge_ref}:${control.effect_point_id}`;
    expect(pairs.has(pair)).toBe(false);
    pairs.add(pair);
    let previous: string | undefined;
    for (const [
      position,
      reference,
    ] of control.witness_transfer_refs.entries()) {
      const edge = source.transfers.find(
        (item) => item.source_ref === reference,
      )!;
      expect(edge.admission).toBe("followed");
      expect(edge.to).toBe(control.witness_point_ids[position]);
      if (previous !== undefined) expect(edge.from).toBe(previous);
      previous = edge.to!;
    }
    expect(previous).toBe(control.effect_point_id);
    for (const reference of control.source_refs)
      assertRawReference(fixture.raw, reference);
  }
  for (const frontier of source.control_target_frontiers ?? [])
    for (const reference of frontier.source_refs)
      assertRawReference(fixture.raw, reference);
}

it("proves original SFC input/RAM-mode gates and keeps every shared-store event only under the outer guard", async () => {
  const fixture = await gameplayEffectControlsNativeFixture("snes"),
    { source, clues, addresses } = fixture,
    outer = followTo(source, source.entries[0]!.point_id!, addresses.outer!),
    selected = source.transfers.find(
      (edge) => edge.from === outer && edge.kind === "branch-not-taken",
    )!,
    inner = followTo(source, selected.to!, addresses.inner!),
    updateEdge = source.transfers.find(
      (edge) => edge.from === inner && edge.kind === "branch-not-taken",
    )!,
    skipEdge = source.transfers.find(
      (edge) => edge.from === inner && edge.kind === "branch-taken",
    )!,
    increment = followTo(source, updateEdge.to!, addresses.increment!),
    stores = [
      followTo(source, increment, addresses.sharedStore!),
      followTo(source, skipEdge.to!, addresses.sharedStore!),
    ],
    controls = clues.guard_effect_controls!;
  expect(selected.admission).toBe("followed");
  expect(stores[0]).not.toBe(stores[1]);
  expect(controls).toContainEqual(
    expect.objectContaining({
      guard_edge_ref: updateEdge.source_ref,
      effect_point_id: increment,
    }),
  );
  const outerEffects = controls
    .filter((control) => control.guard_edge_ref === selected.source_ref)
    .map((control) => control.effect_point_id);
  expect(outerEffects).toHaveLength(1 + stores.length);
  expect(outerEffects).toEqual(expect.arrayContaining([increment, ...stores]));
  for (const control of controls) {
    const guard = source.transfers.find(
        (edge) => edge.source_ref === control.guard_edge_ref,
      )!,
      guardPoint = source.nodes.find(
        (node) => node.point.id === guard.from,
      )!.point,
      effect = source.nodes.find(
        (node) => node.point.id === control.effect_point_id,
      )!.point;
    expect([addresses.outer, addresses.inner]).toContain(guardPoint.address);
    if (guardPoint.address === addresses.inner)
      expect(effect.address).toBe(addresses.increment);
    else
      expect([addresses.increment, addresses.sharedStore]).toContain(
        effect.address,
      );
  }
  expect(
    source.transfers.some(
      (edge) => edge.kind === "jump" && edge.target_address === addresses.input,
    ),
  ).toBe(true);
  assertOriginalProof(fixture);
});

it.each(["bra", "brl"] as const)(
  "normalizes native unconditional %s as jump before a shared polling loop",
  async (kind) => {
    const fixture = await gameplayEffectControlsNativeFixture("snes", kind),
      { source, clues, addresses } = fixture;
    expect(
      clues.guard_effect_controls?.some(
        (control) =>
          source.nodes.find(
            (node) => node.point.id === control.effect_point_id,
          )!.point.address === addresses.increment,
      ),
    ).toBe(true);
    if (
      !("discovery" in fixture.raw) ||
      fixture.raw.discovery.status !== "derived"
    )
      throw new Error("Missing native SFC source");
    const state = fixture.raw.discovery.states.find(
      (item) => item.address === addresses.jump,
    )!;
    if (state.status !== "decoded")
      throw new Error("Missing unconditional branch");
    expect(state.instruction.flow).toMatchObject({
      kind: "branch",
      indirect: false,
    });
    expect(state.instruction.flow.targets).toHaveLength(1);
    const original = fixture.raw.discovery.edges.find(
      (edge) => edge.from_state === state.index,
    )!;
    expect(original.kind).toBe("branch-taken");
    expect(
      source.transfers.find(
        (edge) => edge.source_ref === `/discovery/edges/${original.index}`,
      ),
    ).toMatchObject({
      kind: "jump",
      target_address: original.target_address,
      admission: original.admission,
      condition: null,
    });
    assertOriginalProof(fixture);
  },
);

it("does not gate cloned shared ROM effects after genuinely different RAM histories", async () => {
  const fixture = await gameplayEffectControlsNativeFixture("snes", "clones"),
    { source, clues, addresses } = fixture,
    clones = source.nodes.filter(
      (node) => node.point.address === addresses.joined,
    );
  expect(clones.length).toBeGreaterThan(1);
  expect(new Set(clones.map((node) => node.point.id)).size).toBe(clones.length);
  for (const control of clues.guard_effect_controls ?? [])
    expect([addresses.joined, addresses.sharedStore]).not.toContain(
      source.nodes.find((node) => node.point.id === control.effect_point_id)!
        .point.address,
    );
  expect(
    source.nodes
      .filter((node) =>
        [addresses.leftStore, addresses.rightStore].includes(
          node.point.address,
        ),
      )
      .flatMap((node) => node.accesses)
      .filter((access) => access.kind === "write")
      .map((access) => access.value),
  ).toEqual(expect.arrayContaining([1, 2]));
  assertOriginalProof(fixture);
});

it.each(["unknown-sibling", "prefix-cycle", "bypass", "same-target"] as const)(
  "keeps %s outside complete exclusive reachability proof",
  async (kind) => {
    const fixture = await gameplayEffectControlsNativeFixture("snes", kind);
    expect(fixture.clues.guard_effect_controls).toBeUndefined();
    if (kind === "unknown-sibling")
      expect(
        fixture.source.transfers.some(
          (edge) => edge.admission === "unresolved",
        ),
      ).toBe(true);
    if (kind === "same-target") {
      const branch = followTo(
          fixture.source,
          fixture.source.entries[0]!.point_id!,
          fixture.addresses.outer!,
        ),
        edges = fixture.source.transfers.filter((edge) => edge.from === branch);
      expect(edges.map((edge) => edge.kind).sort()).toEqual([
        "branch-not-taken",
        "branch-taken",
      ]);
      expect(edges.map((edge) => edge.target_address)).toEqual([
        fixture.addresses.joined,
        fixture.addresses.joined,
      ]);
    }
    assertOriginalProof(fixture);
  },
);

it("authenticates available/unavailable NES discovery without guessing ambiguous successor analyses", async () => {
  const fixture = await gameplayEffectControlsNativeFixture("nes");
  expect(fixture.source.operation).toBe("discover_nes_code");
  expect(
    fixture.source.transfers.some(
      (edge) =>
        edge.admission === "unresolved" &&
        edge.unresolved_reason?.includes("multiple examined analyses"),
    ),
  ).toBe(true);
  for (const packet of fixture.source.control_target_frontiers ?? []) {
    const edge = fixture.source.transfers.find(
      (item) => item.source_ref === packet.edge_ref,
    )!;
    expect(edge).toMatchObject({ to: null, admission: "unresolved" });
    expect(edge.unresolved_reason).toContain("multiple examined analyses");
    expect(packet.candidate_point_ids.length).toBeGreaterThan(1);
    for (const id of packet.candidate_point_ids) {
      const point = fixture.source.nodes.find(
        (node) => node.point.id === id,
      )!.point;
      expect(point.address).toBe(packet.cpu_address);
      expect(point.file_offsets).toEqual(packet.file_offsets);
    }
  }
  if (!("code_discovery" in fixture.raw))
    throw new Error("Missing native NES discovery");
  const graph = fixture.raw.code_discovery;
  if (graph.status !== "derived") throw new Error("Missing native NES graph");
  for (const packet of fixture.source.control_target_frontiers ?? []) {
    const edge = graph.edges.find(
      (item) => `/code_discovery/edges/${item.index}` === packet.edge_ref,
    )!;
    expect(edge.resolution).toBe("resolved");
    const candidates = graph.analyses.filter((analysis) => {
      const node = graph.nodes[analysis.node_index]!;
      return (
        node.context_index === edge.target_context_index &&
        node.invocation_index === edge.target_invocation_index &&
        analysis.partition_index === edge.target_partition_index &&
        node.address === edge.target_address
      );
    });
    expect(packet.candidate_point_ids).toEqual(
      candidates.map((analysis) => `nes-analysis:${analysis.index}`),
    );
  }
  const unavailable = adaptNesGameplaySource({
    ...fixture.raw,
    code_discovery: {
      status: "unsupported",
      reason: "Authored unsupported board",
    },
  });
  expect(unavailable).toMatchObject({
    operation: "discover_nes_code",
    status: "unavailable",
    nodes: [],
    transfers: [],
  });
  assertOriginalProof(fixture);
});

it("closes an ordinary NES if/else at its exact original shared event", async () => {
  const fixture = await gameplayEffectControlsNativeFixture("nes", "nes-join"),
    { source, clues, addresses } = fixture,
    outer = followTo(source, source.entries[0]!.point_id!, addresses.outer!),
    guard = source.transfers.find(
      (edge) => edge.from === outer && edge.kind === "branch-not-taken",
    )!,
    increment = followTo(source, guard.to!, addresses.increment!);
  expect(source.control_target_frontiers).toBeUndefined();
  const packet = clues.guard_effect_controls?.find(
    (control) =>
      control.guard_edge_ref === guard.source_ref &&
      control.effect_point_id === increment,
  );
  expect(packet).toBeDefined();
  expect(packet!.boundary_point_ids.length).toBeGreaterThan(0);
  expect(packet!.boundary_transfer_refs).toEqual([]);
  expect(
    packet!.boundary_point_ids.every(
      (id) =>
        source.nodes.find((node) => node.point.id === id)!.point.address ===
        addresses.outside,
    ),
  ).toBe(true);
  assertOriginalProof(fixture);
});

it("refuses target-index capacity before indexing even when native NES needs no code certificate", async () => {
  const fixture = await gameplayEffectControlsNativeFixture("nes", "nes-join"),
    raw = fixture.raw,
    snapshot = structuredClone(raw),
    budget = 1024,
    reservations: number[] = [];
  if (!("code_discovery" in raw)) throw new Error("Missing native NES source");
  expect(fixture.source.control_target_frontiers).toBeUndefined();
  expect(() =>
    adaptNesGameplaySource(raw, {
      reserve(bytes, phase) {
        if (phase !== "nes-gameplay-code-targets") return;
        reservations.push(bytes);
        if (bytes > budget)
          throw new Error("Authored target-index capacity exceeded");
      },
    }),
  ).toThrow("Authored target-index capacity exceeded");
  expect(reservations).toHaveLength(1);
  expect(reservations[0]).toBeGreaterThan(budget);
  expect(fixture.raw).toEqual(snapshot);
  expect(fixture.source).toEqual(fixture.originalSource);
});

it("cuts ambiguous NES ROM-code entry without merging different RAM histories or choosing an event", async () => {
  const fixture = await gameplayEffectControlsNativeFixture(
      "nes",
      "nes-frontier",
    ),
    { source, clues, addresses } = fixture,
    outer = followTo(source, source.entries[0]!.point_id!, addresses.outer!),
    guard = source.transfers.find(
      (edge) => edge.from === outer && edge.kind === "branch-not-taken",
    )!,
    store = followTo(source, guard.to!, addresses.leftStore!);
  expect(
    source.control_target_frontiers?.some(
      (packet) => packet.cpu_address === addresses.outside,
    ),
  ).toBe(true);
  const packet = clues.guard_effect_controls?.find(
    (control) =>
      control.guard_edge_ref === guard.source_ref &&
      control.effect_point_id === store,
  );
  expect(packet).toBeDefined();
  expect(packet!.boundary_point_ids).toEqual([]);
  expect(packet!.boundary_transfer_refs.length).toBeGreaterThan(0);
  for (const ref of packet!.boundary_transfer_refs) {
    const frontier = source.control_target_frontiers!.find(
      (item) => item.edge_ref === ref,
    )!;
    expect(frontier.cpu_address).toBe(addresses.outside);
    expect(
      frontier.candidate_point_ids.some((id) =>
        packet!.region_point_ids.includes(id),
      ),
    ).toBe(false);
  }
  for (const frontier of source.control_target_frontiers ?? []) {
    const edge = source.transfers.find(
      (item) => item.source_ref === frontier.edge_ref,
    )!;
    expect(edge.to).toBeNull();
    expect(edge.admission).toBe("unresolved");
    expect(packet!.witness_transfer_refs).not.toContain(frontier.edge_ref);
  }
  expect(
    source.nodes.filter((node) => node.point.address === addresses.outside)
      .length,
  ).toBeGreaterThan(1);
  for (const control of clues.guard_effect_controls ?? [])
    expect(
      source.nodes.find((node) => node.point.id === control.effect_point_id)!
        .point.address,
    ).not.toBe(addresses.outside);
  expect(
    source.nodes
      .filter((node) =>
        [addresses.leftStore, addresses.rightStore].includes(
          node.point.address,
        ),
      )
      .flatMap((node) => node.accesses)
      .filter((access) => access.kind === "write")
      .map((access) => access.value),
  ).toEqual(expect.arrayContaining([1, 2]));
  assertOriginalProof(fixture);
});

it("does not certify an alternative from a single native NES conditional trace", async () => {
  const { program } = gameplayEffectControlProgram("nes"),
    fixture = await nesStateChangeFixture(program, "trace"),
    snapshot = structuredClone(fixture.raw),
    sourceSnapshot = structuredClone(fixture.source),
    effects = [...gameplayStateChanges(fixture.source).values()],
    clues = projectCartridgeGameplayClues(fixture.source);
  expect(fixture.source.operation).toBe("trace_nes_code");
  expect(clues.guard_effect_controls).toBeUndefined();
  expect(clues.state_changes).toEqual(effects);
  expect(fixture.raw).toEqual(snapshot);
  expect(fixture.source).toEqual(sourceSnapshot);
});
