import { expect, it } from "vitest";
import { snesGameplayStatusValueFixture as fixture } from "./snesGameplayStatusValue.fixture.js";
import { gameplayComparisonStatePredicate } from "./gameplayComparisonStatePredicate.js";
import { gameplayComparisonStateTransitions } from "./gameplayComparisonStateTransition.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";

type Sample = Awaited<ReturnType<typeof fixture>>;
function observed(sample: Sample) {
  const state = sample.queries.flatMap((query) => {
    const predicate = gameplayComparisonStatePredicate(query);
    return predicate === null ? [] : [predicate];
  });
  const transitions = sample.queries.flatMap((query) =>
    gameplayComparisonStateTransitions(query),
  );
  for (const ref of [
    ...state.flatMap((value) => value.source_refs),
    ...transitions.flatMap((value) => value.source_refs),
  ])
    expect(resolve(sample.raw, ref)).toBeDefined();
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  return { state, transitions };
}

it.each(["after-extension", "initial-extension", "hidden-high"] as const)(
  "retains actual low read and original hidden high literal across REP/SEP for %s",
  async (kind) => {
    const sample = await fixture(kind),
      result = observed(sample),
      comparison = sample.report.value_provenance!.comparisons![0]!,
      high = sample.literal.expected_high;
    expect(comparison.before.map((fact) => fact.value)).toEqual([2, high]);
    expect(sample.report.comparison_memory_sources).toHaveLength(1);
    expect(result.state.length).toBeGreaterThan(0);
    expect(result.state[0]!.lhs.kind).toBe("byte-tuple");
    if (result.state[0]!.lhs.kind !== "byte-tuple")
      throw new Error("Missing physical A byte sources");
    const [low, hidden] = result.state[0]!.lhs.bytes;
    expect(low.kind).toBe("ram");
    expect(hidden).toMatchObject({ kind: "constant", value: high });
    if (low.kind !== "ram" || hidden.kind !== "constant")
      throw new Error("Missing original read/literal");
    expect(low.read.address).toBe(0x900);
    expect(low.read.point_id).toBe(
      sample.report.points.find(
        (point) => point.address === sample.literal.addresses.reload,
      )!.id,
    );
    const nodes = new Map(
      sample.report.value_provenance!.nodes.map((node) => [node.id, node]),
    );
    const literal = nodes.get(hidden.path.at(-1)!.node_id)!;
    expect(literal).toMatchObject({ kind: "constant", value: high });
    expect(literal.source_refs).toContain(
      `${sample.report.points.find((point) => point.address === sample.literal.addresses.highLiteral)!.instruction_ref}/source_bytes/2`,
    );
    expect(result.transitions[0]).toMatchObject({
      before_input_value: 1 + high * 256,
      after_input_value: 2 + high * 256,
      before_satisfies: false,
      after_satisfies: true,
    });
    expect(sample.report.game_drafts[0]!.draft_text).toContain("变量条件：");
    expect(sample.report.game_drafts[0]!.draft_text).toContain("条件代入：");
    expect(sample.report.input_state_links).toEqual([]);
    expect(sample.report.input_result_links).toEqual([]);
    expect(sample.report.input_bit_links).toEqual([]);
    expect(sample.report.input_pair_links).toEqual([]);
  },
);

it("does not turn a known opaque high scalar into a literal source or restore cleared X/Y index highs", async () => {
  const opaque = await fixture("opaque-high"),
    narrowed = await fixture("xy-narrow"),
    initial = await fixture("unknown-high");
  expect(
    opaque.report.value_provenance!.comparisons![0]!.before.map(
      (fact) => fact.value,
    ),
  ).toEqual([2, 0x1f]);
  expect(opaque.report.comparison_memory_sources).toHaveLength(1);
  expect(observed(opaque)).toMatchObject({ state: [], transitions: [] });
  expect(
    initial.report.value_provenance!.comparisons![0]!.before.map(
      (fact) => fact.value,
    ),
  ).toEqual([2, null]);
  expect(initial.report.comparison_memory_sources).toHaveLength(1);
  expect(observed(initial)).toMatchObject({ state: [], transitions: [] });
  if (
    !("discovery" in narrowed.raw) ||
    narrowed.raw.discovery.status !== "derived"
  )
    throw new Error("Missing native index states");
  const states = narrowed.raw.discovery.states.filter(
      (state) => state.status === "decoded",
    ),
    load = states.find((state) => state.instruction.mnemonic === "LDX")!,
    clear = states.find(
      (state) => state.address === narrowed.literal.addresses.narrowIndex,
    )!;
  expect(load.facts_after.x_value).toBe(0x8001);
  expect(clear.facts_after.x_value).toBe(1);
  expect(
    narrowed.report.value_provenance!.comparisons![0]!.before.map(
      (fact) => fact.value,
    ),
  ).toEqual([1, 0]);
  expect(observed(narrowed)).toMatchObject({ state: [], transitions: [] });
});

it("cannot carry pre-call or original value-frontier identity through a later status instruction", async () => {
  const called = await fixture("call-boundary");
  expect(called.report.points.some((point) => point.mnemonic === "JSR")).toBe(
    true,
  );
  expect(called.report.points.some((point) => point.mnemonic === "RTS")).toBe(
    true,
  );
  expect(observed(called)).toMatchObject({ state: [], transitions: [] });
  const sample = await fixture("initial-extension");
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing native status states");
  const raw = structuredClone(sample.raw),
    graph = raw.discovery;
  if (graph.status !== "derived")
    throw new Error("Missing cloned native graph");
  const boundary = graph.states.find(
    (state) => state.address === sample.literal.addresses.wide,
  )!;
  graph.frontiers.push({
    state_index: boundary.index,
    address: boundary.address,
    reason: "dma-context",
    message: "Original staged value boundary",
    source_bytes: [],
  });
  const cut = adaptSnesGameplaySource(raw),
    report = projectCartridgeGameplay(cut, `ev_${"a".repeat(64)}`),
    values = cut.value_provenance!,
    nodes = new Map(values.nodes.map((node) => [node.id, node])),
    pending = [...values.comparisons![0]!.left];
  while (pending.length > 0) {
    const value = pending.pop()!,
      node = nodes.get(value.node_id)!;
    expect(["read", "constant"]).not.toContain(node.kind);
    pending.push(...gameplayValueByteInputs(node, value.byte_position));
  }
  expect(report.comparison_memory_sources).toBeUndefined();
  expect(report.game_drafts[0]!.draft_text).not.toMatch(
    /变量条件：|条件代入：/u,
  );
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
});
