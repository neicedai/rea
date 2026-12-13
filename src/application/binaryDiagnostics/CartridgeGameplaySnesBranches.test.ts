import { beforeAll, expect, it } from "vitest";

import {
  snesGameplayBranchCartridge,
  snesGameplayBranchGame,
  type SnesGameplayBranchKind,
} from "../../../tests/fixtures/snesGameplayBranchCartridge.js";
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
import { SnesGameplayLocalPath } from "../../domain/gameplay/snesGameplayLocalPath.js";
import { SNES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(
  kind: SnesGameplayBranchKind = "known-not-taken",
  independentRoot = false,
) {
  const fixture = snesGameplayBranchCartridge(kind, independentRoot),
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
const readRef = (index: number) => `/discovery/states/${index}/data_reads/0`;
const writeRef = (index: number) => `/discovery/ram_writes/${index}`;
function at(selected: Scenario, address: number, incoming?: number) {
  const state = selected.graph.states.find(
    (item) =>
      item.status === "decoded" &&
      item.address === address &&
      (incoming === undefined || item.data_reads[0]?.value === incoming),
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing actual SFC state ${address}/${incoming}`);
  return state;
}
function analyze(
  selected: Scenario,
  game = snesGameplayBranchGame(selected.raw, selected.fixture),
) {
  const result = analyzeCartridgeGameplayValidated({
    source: selected.parent,
    games: [game],
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
  };
}
function ruleAt(
  report: CartridgeGameplayReport,
  address: number,
  effect: number,
) {
  const rule = report.conditional_rules.find(
    (item) =>
      item.admission === "followed" &&
      item.branch.address === address &&
      item.effects.some((change) => change.point.address === effect),
  );
  expect(rule).toBeDefined();
  return rule!;
}
function terminalChain(
  report: CartridgeGameplayReport,
  fixture: Scenario["fixture"],
  draft = report.game_drafts[0]!,
) {
  const terminal = ruleAt(
      report,
      fixture.addresses.terminal_branch,
      fixture.addresses.candidate_write,
    ),
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.relation === "state-update-chain" &&
        summary.condition_ref === terminal.edge_ref,
    );
  expect(chain).toBeDefined();
  return chain!;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC branch proof ${reference}`);
      const result = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(result, reference).not.toBeUndefined();
      return result;
    }, raw);
}
function assertCanonical(draft: GameplayDraft, raw: unknown) {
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
      for (const index of part.statement_indices) {
        expect(draft.statements[index]!.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
        expect(draft.statements[index]!.annotation_ids).toEqual(
          expect.arrayContaining(part.annotation_ids),
        );
      }
}
function assertPositive(selected: Scenario, report: CartridgeGameplayReport) {
  const first = at(selected, selected.fixture.addresses.first_increment, 2),
    second = at(selected, selected.fixture.addresses.second_increment, 3),
    followed = selected.graph.edges.find(
      (edge) =>
        edge.from_state ===
          at(selected, selected.fixture.addresses.middle_branch).index &&
        edge.admission === "followed",
    )!,
    physical = first.ram_writes[0]!,
    flow = report.memory_flows.find(
      (item) => item.read_ref === readRef(second.index),
    ),
    input = ruleAt(
      report,
      selected.fixture.addresses.input_branch,
      selected.fixture.addresses.first_increment,
    ),
    middle = ruleAt(
      report,
      selected.fixture.addresses.middle_branch,
      selected.fixture.addresses.second_increment,
    ),
    draft = report.game_drafts[0]!,
    chain = terminalChain(report, selected.fixture);
  expect(flow).toMatchObject({
    address: 0x900,
    space: "snes-wram",
    write_ref: writeRef(physical),
    write_point_id: point(first.index),
    read_ref: readRef(second.index),
    read_point_id: point(second.index),
    qualification: "local-path-last-writer",
  });
  expect(flow!.source_refs).toContain(`/discovery/edges/${followed.index}`);
  for (const reference of flow!.source_refs) resolve(selected.raw, reference);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: `memory-write:${writeRef(physical)}`,
      to: `memory-read:${readRef(second.index)}`,
      kind: "reaching-write",
      at_point_id: point(second.index),
      relation: "local-path-last-writer",
      source_refs: expect.arrayContaining(flow!.source_refs),
    }),
  );
  expect(first.facts_after.ram_version).toBe(second.facts.ram_version);
  expect(second.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x900,
    value: 3,
    write_index: physical,
  });
  expect(selected.graph.ram_writes[physical]!.value).toBe(3);
  expect(selected.graph.ram_writes[second.ram_writes[0]!]!.value).toBe(4);
  for (const state of [first, second])
    expect(chain.state_changes).toContainEqual(
      expect.objectContaining({
        basis: "static-derivation",
        mechanic_node_ids: [`effect:${point(state.index)}`],
      }),
    );
  const descriptions = chain.state_changes.map((part) => part.text).join(" ");
  expect(descriptions).toContain("实际操作前值 $02 → 写入值 $03");
  expect(descriptions).toContain("实际操作前值 $03 → 写入值 $04");
  expect(
    chain.inputs_and_guards.some(
      (part) =>
        part.text.includes("CurrentAction") &&
        part.annotation_ids.includes("action"),
    ),
  ).toBe(true);
  expect(chain.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining([input.edge_ref, middle.edge_ref]),
  );
  expect(
    input.effects
      .filter((change) => change.operation === "increment")
      .map((change) => change.point.id),
  ).toEqual([point(first.index)]);
  expect(
    middle.effects
      .filter((change) => change.operation === "increment")
      .map((change) => change.point.id),
  ).toEqual([point(second.index)]);
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  const hardware = draft.statements.filter(
    (statement) => statement.basis === "hardware-layout-hypothesis",
  );
  expect(hardware.length).toBeGreaterThan(0);
  expect(
    hardware.every(
      (statement) =>
        statement.annotation_ids.length === 0 &&
        statement.verification === "unverified-meaning",
    ),
  ).toBe(true);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
  expect(draft.meaning_verification).toBe("unverified");
  assertCanonical(draft, selected.raw);
}
let positive: Scenario, overwritten: Scenario;
beforeAll(async () => {
  [positive, overwritten] = await Promise.all([
    source(),
    source("same-value-overwrite"),
  ]);
});

it("retains both exact SFC updates and the original input guard across a proved not-taken branch without changing effect ownership", () => {
  const original = JSON.stringify(positive.parent),
    { report, evidence } = analyze(positive),
    middle = at(positive, positive.fixture.addresses.middle_branch),
    alternatives = positive.graph.edges.filter(
      (edge) => edge.from_state === middle.index,
    );
  expect(alternatives.map((edge) => [edge.kind, edge.admission])).toEqual([
    ["branch-taken", "excluded"],
    ["branch-not-taken", "followed"],
  ]);
  assertPositive(positive, report);
  expect(evidence.subject).toEqual(positive.parent.subject);
  expect(evidence.evidence_links).toEqual([positive.parent.evidence_id]);
  expect(JSON.stringify(positive.parent)).toBe(original);
});

it("uses the actual known taken branch rather than requiring numerical instruction adjacency", async () => {
  const selected = await source("known-taken"),
    { report } = analyze(selected),
    branch = at(selected, selected.fixture.addresses.middle_branch),
    followed = selected.graph.edges.find(
      (edge) =>
        edge.from_state === branch.index && edge.admission === "followed",
    )!;
  expect(followed.kind).toBe("branch-taken");
  expect(followed.target_address).toBe(
    selected.fixture.addresses.second_increment,
  );
  expect(
    selected.graph.states.some((state) => state.address === branch.address + 2),
  ).toBe(false);
  assertPositive(selected, report);
});

it("retains the original RAM writer on an unknown branch's uniquely reached arm while symbolic paths remain separate", async () => {
  const selected = await source("unknown-branch"),
    { report } = analyze(selected),
    first = at(selected, selected.fixture.addresses.first_increment, 2),
    second = at(selected, selected.fixture.addresses.second_increment, 3),
    branch = at(selected, selected.fixture.addresses.middle_branch),
    chain = terminalChain(report, selected.fixture);
  expect(
    selected.graph.edges.filter(
      (edge) =>
        edge.from_state === branch.index && edge.admission === "followed",
    ),
  ).toHaveLength(2);
  expect(second.data_reads[0]).toMatchObject({
    source: "ram",
    value: 3,
    write_index: first.ram_writes[0],
  });
  const arrival = selected.graph.edges.find(
      (edge) =>
        edge.from_state === branch.index && edge.to_state === second.index,
    )!,
    flow = report.memory_flows.find(
      (item) => item.read_ref === readRef(second.index),
    ),
    symbolic = new SnesGameplayLocalPath(selected.graph);
  expect(flow).toMatchObject({
    write_ref: writeRef(first.ram_writes[0]!),
    write_point_id: point(first.index),
    read_ref: readRef(second.index),
    read_point_id: point(second.index),
    qualification: "local-path-last-writer",
  });
  expect(flow!.source_refs).toContain(`/discovery/edges/${arrival.index}`);
  for (const reference of flow!.source_refs) resolve(selected.raw, reference);
  expect(symbolic.compare(first.index, second.index)).toBeNull();
  expect(symbolic.previous(second.index)).toBeUndefined();
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:${point(first.index)}`),
    ),
  ).toBe(true);
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:${point(second.index)}`),
    ),
  ).toBe(true);
});

it("chooses a later same-value physical overwrite despite an older numeric witness and stops historical update attribution there", () => {
  const { report } = analyze(overwritten),
    first = at(overwritten, overwritten.fixture.addresses.first_increment, 2),
    second = at(overwritten, overwritten.fixture.addresses.second_increment, 3),
    latest = at(overwritten, overwritten.fixture.addresses.overwrite!),
    chain = terminalChain(report, overwritten.fixture),
    flow = report.memory_flows.find(
      (item) => item.read_ref === readRef(second.index),
    )!;
  expect(second.data_reads[0]).toMatchObject({
    source: "ram",
    value: 3,
    write_index: first.ram_writes[0],
  });
  expect(latest.ram_writes[0]).not.toBe(first.ram_writes[0]);
  expect(overwritten.graph.ram_writes[latest.ram_writes[0]!]!.value).toBe(3);
  expect(flow).toMatchObject({
    write_ref: writeRef(latest.ram_writes[0]!),
    write_point_id: point(latest.index),
    read_point_id: point(second.index),
  });
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:${point(first.index)}`),
    ),
  ).toBe(false);
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:${point(second.index)}`),
    ),
  ).toBe(true);
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  assertCanonical(report.game_drafts[0]!, overwritten.raw);
});

it("keeps independent roots at the same second-update address from borrowing the original root's physical writer or caller state meaning", async () => {
  const selected = await source("known-not-taken", true),
    first = at(selected, selected.fixture.addresses.first_increment, 2),
    second = at(selected, selected.fixture.addresses.second_increment, 3),
    root = selected.graph.states[selected.graph.roots[1]!.state_index]!;
  expect(root.address).toBe(second.address);
  expect(root.index).not.toBe(second.index);
  const main = snesGameplayBranchGame(selected.raw, selected.fixture),
    independent: GameplayGameInput = {
      id: "independent",
      title: "Independent caller root",
      entry_point_ids: [point(root.index)],
      objective: null,
      controls: [],
      outcomes: [],
      variables: [
        {
          id: "counter",
          space: "snes-wram",
          address: 0x900,
          at_point_ids: [point(root.index)],
          label: "IndependentCounter",
          description: "Separate root meaning only",
        },
      ],
    },
    result = analyzeCartridgeGameplayValidated({
      source: selected.parent,
      games: [main, independent],
    });
  if (!result.ok) throw result.error;
  const report = cartridgeGameplayReportSchema.parse(
      result.value.normalized_result,
    ),
    draft = report.game_drafts[1]!;
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_point_id: point(first.index),
      read_point_id: point(second.index),
    }),
  );
  expect(
    report.memory_flows.some(
      (flow) => flow.read_point_id === point(root.index),
    ),
  ).toBe(false);
  expect(draft.scope_point_ids).not.toContain(point(first.index));
  expect(draft.draft_text).not.toContain("CurrentCounter");
  expect(draft.draft_text).not.toContain("CurrentAction");
  expect(report.game_drafts[0]!.draft_text).not.toContain("IndependentCounter");
  assertCanonical(draft, selected.raw);
});

it("retains original global flows but excludes earlier updates and input meanings from a draft entered at the second update", () => {
  const selected = snesGameplayBranchGame(positive.raw, positive.fixture),
    second = at(positive, positive.fixture.addresses.second_increment, 3),
    first = at(positive, positive.fixture.addresses.first_increment, 2);
  selected.entry_point_ids = [point(second.index)];
  selected.controls = [];
  selected.variables[0]!.at_point_ids = [point(second.index)];
  const { report } = analyze(positive, selected),
    chain = terminalChain(report, positive.fixture),
    draft = report.game_drafts[0]!;
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_point_id: point(first.index),
      read_point_id: point(second.index),
    }),
  );
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:${point(first.index)}`),
    ),
  ).toBe(false);
  expect(
    chain.state_changes.some((part) =>
      part.mechanic_node_ids.includes(`effect:${point(second.index)}`),
    ),
  ).toBe(true);
  expect(draft.draft_text).not.toContain("CurrentAction");
  expect(chain.boundaries).toContain("上游来源超出此游戏草稿范围");
  assertCanonical(draft, positive.raw);
});
