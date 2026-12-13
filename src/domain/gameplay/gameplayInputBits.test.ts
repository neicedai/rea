import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayMechanicGraphSchema } from "./gameplayExplanation.js";
import { gameplayInputBitConditionStatements } from "./gameplayInputBitStatements.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { nesGameplaySerialInputFixture } from "./nesGameplaySerialInput.fixture.js";
import { gameplayInputBits } from "./gameplayInputBits.js";

const evidence = `ev_${"c".repeat(64)}`;
const project = (source: GameplaySource) =>
  projectCartridgeGameplay(source, evidence);

it("rejects malformed bit coordinates, conflicting destination owners and nonphysical result anchors", async () => {
  const { source } = await nesGameplaySerialInputFixture(),
    original = source.input_bit_links![0]!,
    report = project(source),
    accesses = new Map(
      report.memory_accesses.map((access) => [access.source_ref, access]),
    );
  expect(
    gameplayInputBits(source, accesses, report.input_candidates, {
      effects: report.state_changes,
    }),
  ).toEqual(report.input_bit_links);
  for (const patch of [
    { source_bit: 8 },
    { target_bit: -1 },
    { address: 2048 },
    { input_point_id: original.write_point_id },
    { write_point_id: original.input_point_id },
    { source_refs: [original.input_ref] },
    { write_ref: original.write_ref.replace(/writes\/1$/u, "writes/0") },
  ]) {
    expect(() =>
      project({ ...source, input_bit_links: [{ ...original, ...patch }] }),
    ).toThrow(/input-bit link/u);
  }
  expect(() =>
    project({ ...source, input_bit_links: [original, original] }),
  ).toThrow(/input-bit link/u);
  const wrongNamespace: GameplaySource = {
    ...source,
    operation: "discover_nes_code",
    input_bindings: [],
    memory_flows: [],
  };
  expect(() => project(wrongNamespace)).toThrow(/original memory flags/u);
  expect(() =>
    gameplayInputBits(wrongNamespace, accesses, report.input_candidates, {
      effects: report.state_changes,
    }),
  ).toThrow(/original conditional NES trace/u);
  const uncertain = source.state_change_facts!.map((fact) => ({
    ...fact,
    writes: fact.writes.map((write) =>
      write.write_ref === original.write_ref
        ? { ...write, certainty: "possible" as const }
        : write,
    ),
  }));
  expect(() => project({ ...source, state_change_facts: uncertain })).toThrow(
    /original memory flags/u,
  );
  const effects = report.state_changes.map((effect) => ({
    ...effect,
    write_facts: effect.write_facts.map((fact) =>
      fact.write_ref === original.write_ref
        ? { ...fact, certainty: "possible" as const }
        : fact,
    ),
  }));
  expect(() =>
    gameplayInputBits(source, accesses, report.input_candidates, { effects }),
  ).toThrow(/input-bit link/u);
});

it("requires both explicit bit coordinates in graph contracts without altering earlier link shapes", async () => {
  const report = project((await nesGameplaySerialInputFixture()).source),
    graph = structuredClone(report.mechanic_graph),
    bit = graph.links.find((link) => link.kind === "input-bit-write")!;
  expect(gameplayMechanicGraphSchema.safeParse(graph).success).toBe(true);
  const missing = { ...bit } as Partial<typeof bit>;
  delete missing.bit_mapping;
  expect(
    gameplayMechanicGraphSchema.safeParse({ ...graph, links: [missing] })
      .success,
  ).toBe(false);
  expect(
    gameplayMechanicGraphSchema.safeParse({
      ...graph,
      links: [{ ...bit, kind: "input-state-write" }],
    }).success,
  ).toBe(false);
  expect(
    gameplayMechanicGraphSchema.safeParse({
      ...graph,
      links: [{ ...bit, bit_mapping: { source_bit: 0, target_bit: 8 } }],
    }).success,
  ).toBe(false);
});

it("keeps narrowed packed-bit relationships within their actual input, writer, read and condition scope", async () => {
  const fixture = await nesGameplaySerialInputFixture(),
    report = project(fixture.source),
    rule = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    )!,
    index = new GameplayCausalIndex(report),
    query = {
      rule,
      flows: index.conditionFlows(rule),
      links: index.bitLinks,
      accesses: index.accesses,
      labels: labelIndex(undefined, new Map()),
      scope: new Set(report.points.map((point) => point.id)),
    },
    admitted = gameplayInputBitConditionStatements(query);
  expect(admitted).toHaveLength(1);
  const input = report.input_candidates[0]!,
    flow = query.flows[0]!;
  expect(admitted[0]!.input_refs).toEqual([input.access_ref]);
  for (const point of [
    input.point_id,
    flow.write_point_id,
    flow.read_point_id,
    rule.branch.id,
  ]) {
    const scope = new Set(query.scope);
    scope.delete(point);
    expect(gameplayInputBitConditionStatements({ ...query, scope })).toEqual(
      [],
    );
  }
  expect(
    gameplayInputBitConditionStatements({
      ...query,
      flows: [{ ...flow, read_ref: report.input_candidates[1]!.access_ref }],
    }),
  ).toEqual([]);
  expect(
    gameplayInputBitConditionStatements({
      ...query,
      rule: { ...rule, admission: "unresolved" },
    }),
  ).toEqual([]);
});
