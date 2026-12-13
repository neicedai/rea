import { expect, it } from "vitest";
import { machineGameplayEffects } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";

import {
  snesGameplayJumpCartridge,
  snesGameplayJumpGame,
  type SnesGameplayJumpKind,
  type SnesGameplayJumpShape,
} from "../../../tests/fixtures/snesGameplayJumpCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../domain/gameplay/cartridgeGameplay.js";
import type { GameplayDraft } from "../../domain/gameplay/gameplayExplanation.js";
import { snesDraftCoverageFixture } from "../../domain/gameplay/gameplayDraftCoverage.fixture.js";
import { SNES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(
  kind: SnesGameplayJumpKind = "BRA",
  shape: SnesGameplayJumpShape = "arms",
) {
  const fixture = snesGameplayJumpCartridge(kind, shape),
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
const stateRef = (index: number) => `/discovery/states/${index}`;
const readRef = (index: number) => `${stateRef(index)}/data_reads/0`;
const writeRef = (index: number) => `/discovery/ram_writes/${index}`;
function at(scenario: Scenario, address: number, value?: number) {
  const state = scenario.graph.states.find(
    (item) =>
      item.status === "decoded" &&
      item.address === address &&
      (value === undefined || item.data_reads[0]?.value === value),
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original SFC jump state ${address}/${value}`);
  return state;
}
function analyze(
  scenario: Scenario,
  selected = snesGameplayJumpGame(scenario.raw, scenario.fixture),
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
function chain(report: CartridgeGameplayReport, edge: string) {
  const result = report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref === edge,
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
        throw new Error(`Invalid original SFC jump proof ${reference}`);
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
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((item) => item.semantic_role === null),
  ).toBe(true);
}
function assertArms(scenario: Scenario, report: CartridgeGameplayReport) {
  const { fixture, graph } = scenario,
    selected = snesGameplayJumpGame(scenario.raw, fixture),
    seed = at(scenario, fixture.addresses.seed),
    draft = report.game_drafts[0]!,
    terminalStates = graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === fixture.addresses.threshold,
    );
  expect(terminalStates).toHaveLength(2);
  expect(
    new Set(terminalStates.map((state) => state.facts.ram_version)).size,
  ).toBe(2);
  for (const [index, arm] of fixture.arms.entries()) {
    const update = at(scenario, arm.update, 2),
      read = at(scenario, fixture.addresses.read, arm.result),
      jump = at(scenario, arm.jump),
      edge = graph.edges.find(
        (item) =>
          item.from_state === jump.index && item.to_state === read.index,
      )!,
      flow = report.memory_flows.find(
        (item) => item.read_ref === readRef(read.index),
      ),
      summary = chain(report, selected.outcomes[index]!.edge_ref),
      inputRule = report.conditional_rules.find(
        (item) =>
          item.admission === "followed" &&
          item.effects.some(
            (effect) => effect.point.id === point(update.index),
          ),
      )!;
    expect(jump.instruction).toMatchObject({
      mnemonic: fixture.kind,
      flow: {
        kind:
          fixture.kind === "BRA" || fixture.kind === "BRL" ? "branch" : "jump",
        targets: [read.address],
        indirect: false,
      },
    });
    expect(edge).toMatchObject({
      kind:
        fixture.kind === "BRA" || fixture.kind === "BRL"
          ? "branch-taken"
          : "jump",
      admission: "followed",
      frame_index: null,
      pointer_index: null,
      stack_reads: [],
    });
    expect(jump.facts_after.ram_version).toBe(read.facts.ram_version);
    expect(flow).toMatchObject({
      write_ref: writeRef(update.ram_writes[0]!),
      write_point_id: point(update.index),
      read_ref: readRef(read.index),
      read_point_id: point(read.index),
      qualification: "local-path-last-writer",
    });
    expect(flow!.source_refs).toEqual(
      expect.arrayContaining([
        `/discovery/edges/${edge.index}`,
        `${stateRef(jump.index)}/instruction`,
        `${stateRef(jump.index)}/facts_after/ram_version`,
        `${stateRef(read.index)}/facts/ram_version`,
      ]),
    );
    expect(read.data_reads[0]).toMatchObject({
      source: "ram",
      value: arm.result,
      write_index: update.ram_writes[0],
    });
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-write:${flow!.write_ref}`,
        to: `memory-read:${flow!.read_ref}`,
        kind: "reaching-write",
        relation: "local-path-last-writer",
        source_refs: expect.arrayContaining(flow!.source_refs),
      }),
    );
    expect(summary.qualification).toBe("local-path-last-writer");
    expect(
      machineGameplayEffects(report, summary.state_changes).map(
        (part) => part.mechanic_node_ids,
      ),
    ).toEqual([
      [`effect:${point(seed.index)}`],
      [`effect:${point(update.index)}`],
    ]);
    const text = summary.state_changes.map((part) => part.text).join(" ");
    expect(text).toContain(`实际操作前值 $02 → 写入值 $0${arm.result}`);
    expect(text).toContain(`Current${arm.id}Counter`);
    expect(text).not.toContain(
      `Current${arm.id === "Raised" ? "Lowered" : "Raised"}Counter`,
    );
    expect(
      summary.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain("CurrentAction");
    expect(
      summary.inputs_and_guards.flatMap((part) => part.source_refs),
    ).toContain(inputRule.edge_ref);
    expect(
      summary.candidate_results.flatMap((part) => part.annotation_ids),
    ).toEqual([selected.outcomes[index]!.id]);
    expect(
      summary.candidate_results.every(
        (part) => part.verification === "unverified-meaning",
      ),
    ).toBe(true);
    for (const reference of flow!.source_refs) resolve(scenario.raw, reference);
  }
  canonical(draft, scenario.raw);
}

it.each<SnesGameplayJumpKind>(["BRA", "BRL", "JMP", "JML"])(
  "keeps exact conditional INC/DEC writers, caller meanings and separate terminal candidates through real %s transfers",
  async (kind) => {
    const scenario = await source(kind),
      original = JSON.stringify(scenario.parent),
      { evidence, report } = analyze(scenario);
    assertArms(scenario, report);
    if (kind === "BRL")
      expect(
        scenario.fixture.addresses.read - scenario.fixture.arms[0]!.jump,
      ).toBeGreaterThan(127);
    if (kind === "JML")
      expect(scenario.fixture.addresses.read >>> 16).toBe(0x81);
    expect(evidence.evidence_links).toEqual([scenario.parent.evidence_id]);
    expect(evidence.subject).toEqual(scenario.parent.subject);
    expect(JSON.stringify(scenario.parent)).toBe(original);
  },
);

it("retains one physical input copy across a genuine canonical join whose alternative corridor contains BRA", async () => {
  const scenario = await source("BRA", "common"),
    { report } = analyze(scenario),
    update = at(scenario, scenario.fixture.arms[0]!.update),
    jump = at(scenario, scenario.fixture.arms[0]!.jump),
    seed = at(scenario, scenario.fixture.addresses.seed),
    incoming = scenario.graph.edges.filter(
      (edge) => edge.admission === "followed" && edge.to_state === update.index,
    ),
    jumpEdge = scenario.graph.edges.find(
      (edge) => edge.from_state === jump.index,
    )!,
    flow = report.memory_flows.find(
      (item) => item.read_ref === readRef(update.index),
    )!,
    game = snesGameplayJumpGame(scenario.raw, scenario.fixture),
    summary = chain(report, game.outcomes[0]!.edge_ref);
  expect(incoming).toHaveLength(2);
  expect(new Set(incoming.map((edge) => edge.from_state)).size).toBe(2);
  expect(flow).toMatchObject({
    write_ref: writeRef(seed.ram_writes[0]!),
    qualification: "local-join-last-writer",
  });
  expect(flow.source_refs).toEqual(
    expect.arrayContaining([
      `/discovery/edges/${jumpEdge.index}`,
      `${stateRef(jump.index)}/instruction`,
      ...incoming.map((edge) => `/discovery/edges/${edge.index}`),
    ]),
  );
  expect(summary.qualification).toBe("local-join-last-writer");
  expect(summary.inputs_and_guards).toContainEqual(
    expect.objectContaining({
      annotation_ids: expect.arrayContaining(["action"]),
      verification: "unverified-meaning",
    }),
  );
  expect(summary.inputs_and_guards).toContainEqual(
    expect.objectContaining({
      basis: "hardware-layout-hypothesis",
      input_layout: {
        access_ref: readRef(0),
        layout: "snes-standard-controller-auto",
        mask: 128,
      },
    }),
  );
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("does not equate distinct same-value physical STX writers when a BRA arm reaches the canonical join", async () => {
  const scenario = await source("BRA", "conflicting"),
    { report } = analyze(scenario),
    update = at(scenario, scenario.fixture.arms[0]!.update),
    overwrites = scenario.graph.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === scenario.fixture.addresses.overwrite,
    ),
    game = snesGameplayJumpGame(scenario.raw, scenario.fixture),
    summary = chain(report, game.outcomes[0]!.edge_ref);
  expect(overwrites).toHaveLength(2);
  expect(
    new Set(
      overwrites.flatMap((state) =>
        state.status === "decoded" ? state.ram_writes : [],
      ),
    ).size,
  ).toBe(2);
  expect(
    scenario.graph.ram_writes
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
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    value: null,
    write_index: 0,
  });
  expect(
    report.memory_flows.some((flow) => flow.read_ref === readRef(update.index)),
  ).toBe(false);
  expect(summary.qualification).toBe("local-path-last-writer");
  expect(summary.boundaries).toContain("缺少实际写入到读取的证明");
  expect(
    summary.inputs_and_guards.some(
      (part) =>
        part.annotation_ids.includes("action") ||
        part.basis === "hardware-layout-hypothesis",
    ),
  ).toBe(false);
  expect(
    summary.state_changes.map((part) => part.text).join(" "),
  ).not.toContain("CurrentSeed");
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("keeps a resolved indirect jump as a physical gameplay continuity barrier even with a known RAM value", async () => {
  const scenario = await source("JMP-indirect"),
    { report } = analyze(scenario),
    game = snesGameplayJumpGame(scenario.raw, scenario.fixture),
    draft = report.game_drafts[0]!;
  for (const [index, arm] of scenario.fixture.arms.entries()) {
    const read = at(scenario, scenario.fixture.addresses.read, arm.result),
      update = at(scenario, arm.update, 2);
    expect(read.data_reads[0]).toMatchObject({
      source: "ram",
      value: arm.result,
      write_index: update.ram_writes[0],
    });
    expect(
      report.memory_flows.some((flow) => flow.read_ref === readRef(read.index)),
    ).toBe(false);
    expect(
      draft.rule_summaries.some(
        (summary) =>
          summary.relation === "state-update-chain" &&
          summary.condition_ref === game.outcomes[index]!.edge_ref,
      ),
    ).toBe(false);
    expect(draft.statements).toContainEqual(
      expect.objectContaining({
        annotation_ids: [game.outcomes[index]!.id],
        verification: "unverified-meaning",
      }),
    );
  }
  expect(scenario.graph.indirect_pointers).toHaveLength(2);
  expect(
    scenario.graph.edges
      .filter((edge) => edge.kind === "jump" && edge.admission === "followed")
      .every((edge) => edge.pointer_index !== null),
  ).toBe(true);
  canonical(draft, scenario.raw);
});

it("keeps each input-guarded arm's writer and same-address helper frame distinct through its matched return", async () => {
  const scenario = await source("JSR-return"),
    { report } = analyze(scenario),
    game = snesGameplayJumpGame(scenario.raw, scenario.fixture),
    draft = report.game_drafts[0]!,
    returns = scenario.graph.edges.filter(
      (edge) => edge.kind === "return" && edge.admission === "followed",
    );
  expect(returns).toHaveLength(2);
  expect(scenario.graph.call_frames).toHaveLength(2);
  for (const [index, arm] of scenario.fixture.arms.entries()) {
    const update = at(scenario, arm.update, 2),
      call = at(scenario, arm.jump),
      read = at(scenario, scenario.fixture.addresses.read, arm.result),
      frame = scenario.graph.call_frames[call.facts_after.frame_index!]!,
      returned = returns.find((edge) => edge.frame_index === frame.index)!,
      sibling = returns.find((edge) => edge !== returned)!,
      flow = report.memory_flows.find(
        (item) => item.read_ref === readRef(read.index),
      )!,
      summary = chain(report, game.outcomes[index]!.edge_ref);
    expect(frame.call_state).toBe(call.index);
    expect(returned.target_address).toBe(call.instruction.next_address);
    expect(flow.write_ref).toBe(writeRef(update.ram_writes[0]!));
    expect(flow.source_refs).toContain(`/discovery/call_frames/${frame.index}`);
    expect(flow.source_refs).toContain(`/discovery/edges/${returned.index}`);
    expect(flow.source_refs).not.toContain(`/discovery/edges/${sibling.index}`);
    expect(summary.qualification).toBe("local-path-last-writer");
    expect(summary.state_changes).toContainEqual(
      expect.objectContaining({
        mechanic_node_ids: expect.arrayContaining([
          `effect:${point(update.index)}`,
        ]),
      }),
    );
    expect(summary.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: [game.outcomes[index]!.id],
        verification: "unverified-meaning",
      }),
    );
    expect(
      summary.inputs_and_guards.some((part) =>
        part.annotation_ids.includes("action"),
      ),
    ).toBe(true);
  }
  canonical(draft, scenario.raw);
});

it("keeps global direct-jump proof but excludes pre-scope input, update meanings and the other same-address threshold candidate", async () => {
  const scenario = await source("JML"),
    selected = snesGameplayJumpGame(scenario.raw, scenario.fixture),
    arm = scenario.fixture.arms[0]!,
    read = at(scenario, scenario.fixture.addresses.read, arm.result),
    update = at(scenario, arm.update, 2);
  selected.entry_point_ids = [point(read.index)];
  selected.controls = [];
  selected.variables = [];
  selected.outcomes = [selected.outcomes[0]!];
  const { report } = analyze(scenario, selected),
    draft = report.game_drafts[0]!;
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_point_id: point(update.index),
      read_ref: readRef(read.index),
    }),
  );
  expect(draft.scope_point_ids).not.toContain(point(update.index));
  expect(draft.draft_text).not.toMatch(
    /CurrentAction|CurrentSeed|CurrentRaisedCounter|CurrentLowered/u,
  );
  expect(
    draft.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  expect(draft.statements).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["Raised-candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, scenario.raw);
});
