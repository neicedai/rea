import { beforeAll, expect, it } from "vitest";
import { machineGameplayEffects } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";

import {
  snesGameplayJoinCartridge,
  snesGameplayJoinGame,
  type SnesGameplayJoinKind,
} from "../../../tests/fixtures/snesGameplayJoinCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../domain/gameplay/cartridgeGameplay.js";
import type {
  GameplayDraft,
  GameplayGameInput,
} from "../../domain/gameplay/gameplayExplanation.js";
import { snesDraftCoverageFixture } from "../../domain/gameplay/gameplayDraftCoverage.fixture.js";
import { SNES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(
  kind: SnesGameplayJoinKind = "common",
  independentRoot = false,
) {
  const fixture = snesGameplayJoinCartridge(kind, independentRoot),
    { raw } = await snesDraftCoverageFixture(fixture.bytes, fixture.roots, 256),
    artifact = raw.cartridge.artifact,
    parent = createEvidence(
      {
        path: artifact.path,
        sha256: artifact.sha256,
        format: "snes",
        architecture: "65816",
      },
      SNES_CARTRIDGE_PROVIDER,
      {
        operation: "discover_snes_code",
        parameters: { path: artifact.path, ...fixture.request },
        result: raw,
        confidence: "derived",
      },
    );
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  return { fixture, raw, graph: raw.discovery, parent };
}
type Scenario = Awaited<ReturnType<typeof source>>;
const point = (index: number) => `snes-state:${index}`;
const ref = (index: number) => `/discovery/states/${index}`;
const readRef = (index: number) => `${ref(index)}/data_reads/0`;
const writeRef = (index: number) => `/discovery/ram_writes/${index}`;
function at(scenario: Scenario, address: number, version?: number | null) {
  const state = scenario.graph.states.find(
    (item) =>
      item.status === "decoded" &&
      item.address === address &&
      (version === undefined || item.facts.ram_version === version),
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original SFC join state ${address}/${version}`);
  return state;
}
function analyze(
  scenario: Scenario,
  selected = snesGameplayJoinGame(scenario.raw, scenario.fixture),
) {
  const result = analyzeCartridgeGameplayValidated({
    source: scenario.parent,
    games: [selected],
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
  };
}
function chain(report: CartridgeGameplayReport, selected: GameplayGameInput) {
  const result = report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref === selected.outcomes[0]!.edge_ref,
  );
  expect(result).toBeDefined();
  return result!;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC join proof ${reference}`);
      const value = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function canonical(draft: GameplayDraft, raw: unknown) {
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (
      statement.basis === "caller-interpretation" ||
      statement.basis === "hardware-layout-hypothesis"
    )
      expect(statement.verification).toBe("unverified-meaning");
  }
  for (const summary of draft.rule_summaries)
    for (const part of [
      summary.condition,
      ...summary.inputs_and_guards,
      ...summary.state_changes,
      ...summary.candidate_results,
    ])
      for (const index of part.statement_indices)
        expect(draft.statements[index]!.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
}
function assertCommon(
  scenario: Scenario,
  report: CartridgeGameplayReport,
  selected = snesGameplayJoinGame(scenario.raw, scenario.fixture),
) {
  const copy = at(scenario, scenario.fixture.addresses.copy),
    update = at(
      scenario,
      scenario.fixture.addresses.update,
      copy.facts_after.ram_version,
    ),
    draft = report.game_drafts[0]!,
    summary = chain(report, selected),
    flow = report.memory_flows.find(
      (item) => item.read_ref === readRef(update.index),
    )!,
    joins = scenario.graph.states.filter(
      (state) =>
        scenario.graph.edges.filter(
          (edge) =>
            edge.admission === "followed" && edge.to_state === state.index,
        ).length > 1,
    );
  expect(joins.length).toBe(scenario.fixture.kind === "nested" ? 2 : 1);
  expect(flow).toMatchObject({
    write_ref: writeRef(copy.ram_writes[0]!),
    write_point_id: point(copy.index),
    read_ref: readRef(update.index),
    read_point_id: point(update.index),
    qualification: "local-join-last-writer",
  });
  for (const join of joins) {
    const incoming = scenario.graph.edges.filter(
      (edge) => edge.admission === "followed" && edge.to_state === join.index,
    );
    expect(incoming).toHaveLength(2);
    for (const edge of incoming) {
      expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
      expect(scenario.graph.states[edge.from_state]!.address).toBe(
        join.address - 2,
      );
    }
  }
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `memory-write:${flow.write_ref}`,
      to: `memory-read:${flow.read_ref}`,
      kind: "reaching-write",
      relation: "local-join-last-writer",
      source_refs: expect.arrayContaining(flow.source_refs),
    }),
  );
  expect(summary.qualification).toBe("local-join-last-writer");
  expect(
    machineGameplayEffects(report, summary.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual([
    [`effect:${point(copy.index)}`],
    [`effect:${point(update.index)}`],
  ]);
  const inputs = summary.inputs_and_guards.map((part) => part.text).join(" ");
  expect(inputs).toContain("CurrentAction");
  expect(inputs).not.toMatch(/CurrentOtherBit|CurrentWholeByte/u);
  expect(
    summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
  ).toContain("action");
  expect(
    summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
  ).not.toContain("other-bit");
  expect(
    summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
  ).not.toContain("whole-byte");
  expect(summary.inputs_and_guards).toContainEqual(
    expect.objectContaining({
      basis: "hardware-layout-hypothesis",
      verification: "unverified-meaning",
      annotation_ids: [],
      input_layout: {
        access_ref: readRef(0),
        layout: "snes-standard-controller-auto",
        mask: 128,
      },
    }),
  );
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  expect(
    report.conditional_rules.every((rule) =>
      rule.effects.every((effect) => effect.point.id !== point(update.index)),
    ),
  ).toBe(true);
  expect(
    draft.statements.some(
      (statement) =>
        statement.text.includes("本次局部发现保留的全部汇合来路") &&
        statement.source_refs.includes(flow.write_ref) &&
        statement.source_refs.includes(flow.read_ref),
    ),
  ).toBe(true);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
  canonical(draft, scenario.raw);
}
let common: Scenario, conflicting: Scenario;
beforeAll(async () => {
  [common, conflicting] = await Promise.all([source(), source("conflicting")]);
});

it("retains a genuine shared input-copy writer across all canonical join arrivals and recovers its exact caller meaning at a later candidate threshold", () => {
  const selected = snesGameplayJoinGame(common.raw, common.fixture),
    original = JSON.stringify(common.parent),
    { report, evidence } = analyze(common, selected),
    update = at(common, common.fixture.addresses.update);
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    value: null,
    write_index: 0,
  });
  expect(common.graph.ram_writes[0]!.byte_facts).toMatchObject({
    known_mask: 127,
    value: 0,
  });
  expect(common.graph.ram_writes[1]!.byte_facts).toMatchObject({
    known_mask: 127,
    value: 1,
  });
  assertCommon(common, report, selected);
  expect(evidence.evidence_links).toEqual([common.parent.evidence_id]);
  expect(evidence.subject).toEqual(common.parent.subject);
  expect(JSON.stringify(common.parent)).toBe(original);
});

it("rejects two different same-value STX physical writers at an otherwise ordinary fallthrough join without reviving the original input meaning", () => {
  const selected = snesGameplayJoinGame(conflicting.raw, conflicting.fixture),
    { report } = analyze(conflicting, selected),
    update = at(conflicting, conflicting.fixture.addresses.update),
    overwrites = conflicting.graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === conflicting.fixture.forks[0]!.overwrite,
    ),
    summary = chain(report, selected);
  expect(overwrites).toHaveLength(2);
  expect(
    conflicting.graph.ram_writes
      .slice(0, 3)
      .map((write) => [
        write.value,
        write.byte_facts?.known_mask,
        write.byte_facts?.value,
      ]),
  ).toEqual([
    [null, 127, 0],
    [null, 127, 0],
    [null, 127, 0],
  ]);
  expect(
    new Set(
      overwrites.map((state) =>
        state.status === "decoded" ? state.ram_writes[0] : null,
      ),
    ).size,
  ).toBe(2);
  expect(
    overwrites.every(
      (state) =>
        state.status === "decoded" &&
        state.facts.ram_version === 0 &&
        state.facts_after.ram_version === 0,
    ),
  ).toBe(true);
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    value: null,
    write_index: 0,
  });
  expect(
    conflicting.graph.edges
      .filter(
        (edge) =>
          edge.to_state === update.index && edge.admission === "followed",
      )
      .map((edge) => edge.kind),
  ).toEqual(["fallthrough", "fallthrough"]);
  expect(
    report.memory_flows.some((flow) => flow.read_ref === readRef(update.index)),
  ).toBe(false);
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(
    summary.inputs_and_guards.flatMap((part) => part.source_refs),
  ).not.toContain(readRef(0));
  expect(
    summary.inputs_and_guards.some((part) =>
      part.annotation_ids.includes("action"),
    ),
  ).toBe(false);
  expect(
    summary.inputs_and_guards.some(
      (part) =>
        part.basis === "hardware-layout-hypothesis" &&
        part.source_refs.includes(readRef(0)),
    ),
  ).toBe(false);
  expect(summary.boundaries).toContain("缺少实际写入到读取的证明");
  canonical(report.game_drafts[0]!, conflicting.raw);
});

it("retains the same physical input writer through two real canonical joins without enumerating their path combinations", async () => {
  const nested = await source("nested"),
    { report } = analyze(nested);
  assertCommon(nested, report);
  expect(
    nested.graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === nested.fixture.addresses.update,
    ),
  ).toHaveLength(1);
});

it("keeps a cold independent root at the same INC address distinct from the joined original input history", async () => {
  const selected = await source("common", true),
    { report } = analyze(selected),
    copy = at(selected, selected.fixture.addresses.copy),
    update = at(
      selected,
      selected.fixture.addresses.update,
      copy.facts_after.ram_version,
    ),
    cold = selected.graph.states[selected.graph.roots[1]!.state_index]!;
  expect(cold.address).toBe(update.address);
  expect(cold.index).not.toBe(update.index);
  expect(cold.facts.ram_version).toBeNull();
  expect(
    report.memory_flows.some((flow) => flow.read_ref === readRef(cold.index)),
  ).toBe(false);
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_point_id: point(copy.index),
      read_point_id: point(update.index),
      qualification: "local-join-last-writer",
    }),
  );
  expect(report.game_drafts[0]!.scope_point_ids).not.toContain(
    point(cold.index),
  );
});

it("keeps original joined flows but omits pre-scope input and seed meanings when the caller starts at the shared INC", () => {
  const selected = snesGameplayJoinGame(common.raw, common.fixture),
    update = at(common, common.fixture.addresses.update);
  selected.entry_point_ids = [point(update.index)];
  selected.controls = [];
  selected.variables = selected.variables.filter(
    (variable) => variable.id === "updated",
  );
  const { report } = analyze(common, selected),
    draft = report.game_drafts[0]!,
    summary = chain(report, selected);
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      read_ref: readRef(update.index),
      qualification: "local-join-last-writer",
    }),
  );
  expect(
    machineGameplayEffects(report, summary.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual([[`effect:${point(update.index)}`]]);
  expect(
    summary.inputs_and_guards.some((part) =>
      part.annotation_ids.includes("action"),
    ),
  ).toBe(false);
  expect(draft.draft_text).not.toMatch(/CurrentAction|CurrentSeed/u);
  expect(summary.boundaries).toContain("上游来源超出此游戏草稿范围");
  expect(summary.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, common.raw);
});
