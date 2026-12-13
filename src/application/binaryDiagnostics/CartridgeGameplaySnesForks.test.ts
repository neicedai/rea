import { beforeAll, expect, it } from "vitest";
import { machineGameplayEffects } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";

import {
  snesGameplayForkCartridge,
  snesGameplayForkGame,
  type SnesGameplayForkKind,
} from "../../../tests/fixtures/snesGameplayForkCartridge.js";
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
  kind: SnesGameplayForkKind = "fork",
  independentRoot = false,
) {
  const fixture = snesGameplayForkCartridge(kind, independentRoot),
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
function at(scenario: Scenario, address: number, operand?: number) {
  const state = scenario.graph.states.find(
    (item) =>
      item.status === "decoded" &&
      item.address === address &&
      (operand === undefined || item.data_reads[0]?.value === operand),
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing actual fork state ${address}/${operand}`);
  return state;
}
function analyze(
  scenario: Scenario,
  games = [snesGameplayForkGame(scenario.raw, scenario.fixture)],
) {
  const result = analyzeCartridgeGameplayValidated({
    source: scenario.parent,
    games,
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
  };
}
function chainFor(
  report: CartridgeGameplayReport,
  game: GameplayGameInput,
  position: number,
  draft = report.game_drafts[0]!,
) {
  const selected = draft.rule_summaries.find(
    (summary) =>
      summary.relation === "state-update-chain" &&
      summary.condition_ref === game.outcomes[position]!.edge_ref,
  );
  expect(selected).toBeDefined();
  return selected!;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC fork proof ${reference}`);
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
function assertLeaves(
  scenario: Scenario,
  report: CartridgeGameplayReport,
  game = snesGameplayForkGame(scenario.raw, scenario.fixture),
) {
  const initial = at(scenario, scenario.fixture.addresses.initial_write),
    initialRef = writeRef(initial.ram_writes[0]!),
    draft = report.game_drafts[0]!;
  for (const [position, leaf] of scenario.fixture.leaves.entries()) {
    const update = at(scenario, leaf.update, 2),
      read = at(scenario, leaf.read, leaf.result),
      incoming = scenario.graph.edges.find(
        (edge) =>
          edge.to_state === update.index && edge.admission === "followed",
      )!,
      flow = report.memory_flows.find(
        (item) => item.read_ref === readRef(update.index),
      ),
      own = writeRef(update.ram_writes[0]!),
      chain = chainFor(report, game, position),
      rule = report.conditional_rules.find(
        (item) =>
          item.admission === "followed" &&
          item.effects.some(
            (effect) => effect.point.id === point(update.index),
          ),
      )!;
    expect(flow).toMatchObject({
      address: 0x900,
      qualification: "local-path-last-writer",
      write_ref: initialRef,
      write_point_id: point(initial.index),
      read_ref: readRef(update.index),
      read_point_id: point(update.index),
    });
    expect(flow!.source_refs).toContain(`/discovery/edges/${incoming.index}`);
    expect(update.data_reads[0]).toMatchObject({
      source: "ram",
      ram_offset: 0x900,
      value: 2,
      write_index: initial.ram_writes[0],
    });
    expect(report.memory_flows).toContainEqual(
      expect.objectContaining({
        write_ref: own,
        read_ref: readRef(read.index),
      }),
    );
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        from: `memory-write:${initialRef}`,
        to: `memory-read:${readRef(update.index)}`,
        kind: "reaching-write",
        source_refs: expect.arrayContaining(flow!.source_refs),
      }),
    );
    expect(
      machineGameplayEffects(report, chain.state_changes).map(
        (part) => part.mechanic_node_ids,
      ),
    ).toEqual([
      [`effect:${point(initial.index)}`],
      [`effect:${point(update.index)}`],
    ]);
    expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
      `实际操作前值 $02 → 写入值 $0${leaf.result}`,
    );
    expect(chain.state_changes.map((part) => part.text).join(" ")).toContain(
      `Current${leaf.id}Counter`,
    );
    for (const other of scenario.fixture.leaves.filter(
      (item) => item.id !== leaf.id,
    ))
      expect(
        chain.state_changes.map((part) => part.text).join(" "),
      ).not.toContain(`Current${other.id}Counter`);
    expect(
      chain.inputs_and_guards.flatMap((part) => part.source_refs),
    ).toContain(rule.edge_ref);
    expect(
      chain.candidate_results.flatMap((part) => part.annotation_ids),
    ).toEqual([game.outcomes[position]!.id]);
    expect(draft.statements).toContainEqual(
      expect.objectContaining({
        mechanic_node_ids: expect.arrayContaining([
          `memory-write:${initialRef}`,
          `memory-read:${readRef(update.index)}`,
          `effect:${point(update.index)}`,
        ]),
        source_refs: expect.arrayContaining([
          initialRef,
          readRef(update.index),
          own,
        ]),
      }),
    );
    for (const reference of flow!.source_refs) resolve(scenario.raw, reference);
  }
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  canonical(draft, scenario.raw);
}
let fork: Scenario, diamond: Scenario;
beforeAll(async () => {
  [fork, diamond] = await Promise.all([source(), source("same-value-diamond")]);
});

it("inherits one actual common initializer into both unknown-condition arms while updates, caller labels and terminal candidates remain separate", () => {
  const original = JSON.stringify(fork.parent),
    game = snesGameplayForkGame(fork.raw, fork.fixture),
    { report, evidence } = analyze(fork, [game]),
    branch = at(fork, fork.fixture.addresses.branch),
    alternatives = fork.graph.edges.filter(
      (edge) => edge.from_state === branch.index,
    );
  expect(alternatives.map((edge) => [edge.kind, edge.admission])).toEqual([
    ["branch-taken", "followed"],
    ["branch-not-taken", "followed"],
  ]);
  expect(
    fork.graph.ram_writes.map((write) => [write.ram_offset, write.value]),
  ).toEqual([
    [0x900, 2],
    [0x900, 1],
    [0x900, 3],
    [0x903, 1],
    [0x902, 1],
  ]);
  assertLeaves(fork, report, game);
  expect(evidence.subject).toEqual(fork.parent.subject);
  expect(evidence.evidence_links).toEqual([fork.parent.evidence_id]);
  expect(JSON.stringify(fork.parent)).toBe(original);
});

it("cuts a real canonical diamond join with different same-value physical sibling writers despite their shared numeric witness and RAM version", () => {
  const { report } = analyze(diamond),
    left = at(diamond, diamond.fixture.addresses.left_overwrite!),
    right = at(diamond, diamond.fixture.addresses.right_overwrite!),
    join = at(diamond, diamond.fixture.addresses.join!),
    update = at(diamond, diamond.fixture.leaves[0]!.update, 3),
    game = snesGameplayForkGame(diamond.raw, diamond.fixture),
    chain = chainFor(report, game, 0);
  expect(left.ram_writes[0]).not.toBe(right.ram_writes[0]);
  expect(
    [left, right].map((state) => [
      state.facts.ram_version,
      state.facts_after.ram_version,
      diamond.graph.ram_writes[state.ram_writes[0]!]!.value,
    ]),
  ).toEqual([
    [0, 0, 3],
    [0, 0, 3],
  ]);
  expect(
    diamond.graph.edges.filter(
      (edge) => edge.to_state === join.index && edge.admission === "followed",
    ),
  ).toHaveLength(2);
  expect(update.data_reads[0]).toMatchObject({
    source: "ram",
    value: 3,
    write_index: 0,
  });
  expect(
    report.memory_flows.some((flow) => flow.read_ref === readRef(update.index)),
  ).toBe(false);
  expect(chain.boundaries).toContain("缺少实际写入到读取的证明");
  expect(
    machineGameplayEffects(report, chain.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual([[`effect:${point(update.index)}`]]);
  canonical(report.game_drafts[0]!, diamond.raw);
});

it("rolls back nested fork ledgers so equal-valued cousin INC results never become each other's operand writers", async () => {
  const nested = await source("nested"),
    { report } = analyze(nested);
  expect(nested.fixture.leaves.map((leaf) => leaf.result)).toEqual([3, 1, 3]);
  assertLeaves(nested, report);
  for (const leaf of nested.fixture.leaves) {
    const state = at(nested, leaf.update, 2),
      flow = report.memory_flows.find(
        (item) => item.read_ref === readRef(state.index),
      )!;
    expect(flow.write_ref).toBe("/discovery/ram_writes/0");
    expect(flow.write_point_id).not.toBe(point(state.index));
  }
});

it("does not inherit a common caller-root writer into an independent root at the same RMW address", async () => {
  const selected = await source("fork", true),
    { report } = analyze(selected),
    root = selected.graph.states[selected.graph.roots[1]!.state_index]!,
    own = at(selected, selected.fixture.leaves[0]!.update, 2);
  expect(root.address).toBe(own.address);
  expect(root.index).not.toBe(own.index);
  expect(
    report.memory_flows.some((flow) => flow.read_ref === readRef(root.index)),
  ).toBe(false);
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: writeRef(
        at(selected, selected.fixture.addresses.initial_write).ram_writes[0]!,
      ),
      read_ref: readRef(own.index),
    }),
  );
  expect(report.game_drafts[0]!.scope_point_ids).not.toContain(
    point(root.index),
  );
  canonical(report.game_drafts[0]!, selected.raw);
});

it("keeps global fork proofs while per-arm drafts exclude the pre-scope initializer, input meaning and sibling candidate", () => {
  const full = snesGameplayForkGame(fork.raw, fork.fixture),
    games: GameplayGameInput[] = fork.fixture.leaves.map((leaf, index) => ({
      id: `${leaf.id}-arm`,
      title: `${leaf.id} caller scope`,
      entry_point_ids: [point(at(fork, leaf.update, 2).index)],
      objective: null,
      controls: [],
      variables: [
        {
          id: "counter",
          space: "snes-wram",
          address: 0x900,
          at_point_ids: [point(at(fork, leaf.update, 2).index)],
          label: `${leaf.id}OnlyCounter`,
          description: "Exact arm only",
        },
      ],
      outcomes: [{ ...full.outcomes[index]!, id: "candidate" }],
    })),
    { report } = analyze(fork, games);
  for (const [index, leaf] of fork.fixture.leaves.entries()) {
    const update = at(fork, leaf.update, 2),
      draft = report.game_drafts[index]!,
      chain = chainFor(report, games[index]!, 0, draft);
    expect(report.memory_flows).toContainEqual(
      expect.objectContaining({
        write_ref: "/discovery/ram_writes/0",
        read_ref: readRef(update.index),
      }),
    );
    expect(chain.boundaries).toContain("上游来源超出此游戏草稿范围");
    expect(draft.draft_text).not.toContain("CurrentAction");
    expect(draft.draft_text).toContain(`${leaf.id}OnlyCounter`);
    for (const other of fork.fixture.leaves.filter(
      (item) => item.id !== leaf.id,
    )) {
      expect(draft.draft_text).not.toContain(`${other.id}OnlyCounter`);
      expect(draft.draft_text).not.toContain(`Current${other.id}Threshold`);
    }
    expect(
      chain.candidate_results.flatMap((part) => part.annotation_ids),
    ).toEqual(["candidate"]);
    canonical(draft, fork.raw);
  }
});
