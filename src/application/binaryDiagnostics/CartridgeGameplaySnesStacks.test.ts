import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { machineGameplayEffects } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";

import {
  snesGameplayStackCartridge,
  snesGameplayStackGame,
  type SnesGameplayStackKind,
} from "../../../tests/fixtures/snesGameplayStackCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import type { GameplayDraft } from "../../domain/gameplay/gameplayExplanation.js";
import { adaptSnesGameplaySource } from "../../domain/gameplay/snesGameplaySource.js";
import { err, ok } from "../../domain/result.js";
import { parseSnesRom } from "../../domain/snes.js";
import {
  discoverSnesCodeInputSchema,
  snesCodeDiscoveryReportSchema,
} from "../../domain/snesCodeDiscovery.js";
import { discoverSnesCode } from "../../domain/snesCodeDiscoveryDerivation.js";
import { mapSnesCpuAddress } from "../../domain/snesMapper.js";
import { SNES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(kind: SnesGameplayStackKind = "nested") {
  const fixture = snesGameplayStackCartridge(kind),
    parsed = parseSnesRom(fixture.bytes);
  discoverSnesCodeInputSchema.parse({
    path: `/synthetic/${kind}-stacks.sfc`,
    ...fixture.request,
  });
  if (!parsed.ok) throw new Error(parsed.error);
  const discovered = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: fixture.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside literal stack cartridge");
      },
      [fixture.discoveryRoot],
      { maxWorkItems: fixture.request.max_work_items },
    ),
    raw = snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact: {
          path: `/synthetic/${kind}-stacks.sfc`,
          bytes: fixture.bytes.length,
          sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
        },
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: [
          "Authored conditional CPU program; no physical game action observed.",
        ],
      },
      discovery: { ...discovered, status: "derived" },
    });
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const artifact = raw.cartridge.artifact,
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
  return {
    fixture,
    raw,
    graph: raw.discovery,
    projected: adaptSnesGameplaySource(raw),
    parent,
  };
}
type Scenario = Awaited<ReturnType<typeof source>>;
const point = (index: number) => `snes-state:${index}`;
function at(scenario: Scenario, address: number) {
  const state = scenario.graph.states.find(
    (item) => item.status === "decoded" && item.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original SFC stack instruction ${address}`);
  return state;
}
function analyze(
  scenario: Scenario,
  games = [snesGameplayStackGame(scenario.raw, scenario.fixture)],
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
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((parent, token) => {
      if (parent === null || typeof parent !== "object")
        throw new Error(`Invalid original stack proof ${reference}`);
      const value = Reflect.get(
        parent,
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
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
}
function flowTo(
  scenario: Scenario,
  state: ReturnType<typeof at>,
  address = 0x900,
) {
  return scenario.projected.memory_flows?.find(
    (flow) =>
      flow.read_point_id === point(state.index) && flow.address === address,
  );
}
function stackProof(scenario: Scenario, references: readonly string[]) {
  const stacks = scenario.graph.states.filter(
    (state) =>
      state.status === "decoded" &&
      ["PHP", "PHB", "PHA", "PLA", "PLB", "PLP"].includes(
        state.instruction.mnemonic,
      ),
  );
  expect(stacks.length).toBeGreaterThan(0);
  for (const state of stacks) {
    expect(references).toContain(
      `/discovery/states/${state.index}/instruction`,
    );
    const node = scenario.projected.nodes.find(
      (item) => item.point.id === point(state.index),
    )!;
    expect(node.accesses.every((access) => access.purpose === "stack")).toBe(
      true,
    );
    expect(
      (scenario.projected.state_change_facts ?? []).some(
        (effect) => effect.point_id === point(state.index),
      ),
    ).toBe(false);
  }
}

it.each<SnesGameplayStackKind>(["jsr", "jsl", "nested"])(
  "connects the real %s helper's saved registers, exact updates and returned threshold without treating stack restoration as input meaning",
  async (kind) => {
    const scenario = await source(kind),
      game = snesGameplayStackGame(scenario.raw, scenario.fixture),
      original = JSON.stringify(scenario.parent),
      { report, evidence } = analyze(scenario, [game]),
      updates = scenario.fixture.updates.map((update) =>
        at(scenario, update.address),
      ),
      guard = report.conditional_rules.find(
        (rule) =>
          rule.branch.address === scenario.fixture.addresses.branch &&
          rule.outcome === "branch-not-taken",
      )!,
      draft = report.game_drafts[0]!,
      summary = draft.rule_summaries.find(
        (item) =>
          item.relation === "state-update-chain" &&
          item.condition_ref === game.outcomes[0]!.edge_ref,
      )!,
      packets = guard.region.call_contexts!;
    expect(
      guard.effects.map((effect) => [
        effect.point.id,
        effect.operation,
        effect.writes[0]!.value,
      ]),
    ).toEqual(
      updates.map((state, index) => [
        point(state.index),
        kind === "jsl" || index === 1 ? "decrement" : "increment",
        index === 1 ? 2 : kind === "jsl" ? 1 : 3,
      ]),
    );
    expect(
      packets.map((packet) =>
        packet.qualification === "local-discovery-call-return"
          ? packet.call_kind
          : "NES",
      ),
    ).toEqual(
      kind === "nested" ? ["JSR", "JSL"] : [kind === "jsl" ? "JSL" : "JSR"],
    );
    for (const packet of packets) {
      expect(packet.qualification).toBe("local-discovery-call-return");
      if (packet.qualification !== "local-discovery-call-return")
        throw new Error("Missing original SFC call context");
      expect(packet.traversed_return_edge_ref).toBe(
        packet.returns[0]!.return_edge_ref,
      );
    }
    const machine = machineGameplayEffects(report, summary.state_changes);
    expect(machine.map((part) => part.mechanic_node_ids)).toEqual(
      [at(scenario, scenario.fixture.addresses.seed), ...updates].map(
        (state) => [`effect:${point(state.index)}`],
      ),
    );
    expect(summary.qualification).toBe("local-path-last-writer");
    expect(
      summary.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain("CurrentAction");
    expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
      kind === "nested" ? "CurrentInnerFall" : "CurrentUpdate",
    );
    expect(summary.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        verification: "unverified-meaning",
      }),
    );
    const returned = scenario.graph.edges.find(
        (edge) =>
          edge.kind === "return" &&
          scenario.graph.states[edge.from_state]?.address ===
            scenario.fixture.addresses.candidate_return,
      )!,
      read = scenario.graph.states[returned.to_state!]!;
    if (read.status !== "decoded")
      throw new Error("Missing original helper continuation");
    expect(read.data_reads[0]!.value).toBe(scenario.fixture.result);
    const flows = [
      flowTo(scenario, updates[0]!)!,
      ...updates.slice(1).map((state) => flowTo(scenario, state)!),
      flowTo(scenario, read)!,
    ];
    expect(flows.every(Boolean)).toBe(true);
    expect(flows.map((flow) => flow.write_point_id)).toEqual([
      point(at(scenario, scenario.fixture.addresses.seed).index),
      ...updates.map((state) => point(state.index)),
    ]);
    stackProof(
      scenario,
      flows.flatMap((flow) => flow.source_refs),
    );
    for (const flow of flows)
      for (const reference of flow.source_refs)
        resolve(scenario.raw, reference);
    expect(scenario.projected.input_state_links ?? []).toEqual([]);
    expect(
      scenario.projected.local_paths!.some(
        (path) =>
          path.includes(point(updates[0]!.index)) &&
          path.includes(point(read.index)),
      ),
    ).toBe(false);
    for (const state of draft.state_summaries)
      expect(state.address).toBeLessThan(0x1f00);
    canonical(draft, scenario.raw);
    expect(JSON.stringify(scenario.parent)).toBe(original);
    expect(evidence.evidence_links).toEqual([scenario.parent.evidence_id]);
  },
);

it("kills an old same-value data writer with the new PHA identity while the independent counter remains connected across PHA and PLA", async () => {
  const scenario = await source("same-value-alias"),
    { report } = analyze(scenario),
    pushed = at(scenario, scenario.fixture.addresses.push),
    aliasSeed = at(scenario, scenario.fixture.addresses.alias_seed!),
    seed = at(scenario, scenario.fixture.addresses.seed),
    pushWrite = scenario.graph.ram_writes[pushed.ram_writes[0]!]!,
    counterRead = at(scenario, scenario.fixture.addresses.read),
    flow = flowTo(scenario, counterRead)!;
  expect(pushed.facts.ram_version).toBe(pushed.facts_after.ram_version);
  expect(pushWrite).toMatchObject({
    ram_offset: 0x1ff0,
    value: 128,
    source: { kind: "stack" },
  });
  expect(pushed.ram_writes[0]).not.toBe(aliasSeed.ram_writes[0]);
  for (const address of scenario.fixture.addresses.alias_reads) {
    const read = at(scenario, address);
    expect(read.data_reads[0]).toMatchObject({
      source: "ram",
      value: 128,
      write_index: aliasSeed.ram_writes[0],
    });
    expect(flowTo(scenario, read, 0x1ff0)).toBeUndefined();
  }
  expect(flow).toMatchObject({
    write_point_id: point(seed.index),
    write_ref: `/discovery/ram_writes/${seed.ram_writes[0]}`,
    qualification: "local-path-last-writer",
  });
  expect(flow.source_refs).toContain(
    `/discovery/ram_writes/${pushWrite.index}`,
  );
  expect(
    report.game_drafts[0]!.rule_summaries.filter(
      (summary) =>
        summary.condition_ref ===
        snesGameplayStackGame(scenario.raw, scenario.fixture).outcomes[0]!
          .edge_ref,
    )
      .flatMap((summary) => summary.state_changes)
      .map((part) => part.text)
      .join(" "),
  ).not.toContain("CurrentOldAlias");
  expect(
    report.state_changes.some(
      (effect) => effect.point.id === point(pushed.index),
    ),
  ).toBe(false);
  stackProof(scenario, flow.source_refs);
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("uses the original partial-SP write footprint to retain a disjoint counter and invalidate only the overlapping saved cell", async () => {
  const scenario = await source("partial-sp"),
    { report } = analyze(scenario),
    pushed = at(scenario, scenario.fixture.addresses.push),
    overlapping = at(scenario, scenario.fixture.addresses.other_read!),
    counter = at(scenario, scenario.fixture.addresses.read),
    flow = flowTo(scenario, counter)!;
  expect(pushed.facts.sp_value).toBeNull();
  expect(pushed.facts.sp_bits).toMatchObject({
    known_mask: 0xe0ff,
    value: 0xf0,
  });
  expect(pushed.ram_writes).toEqual([]);
  expect(pushed.ram_invalidations).toContainEqual(
    expect.objectContaining({
      known_mask: 0x1e0ff,
      value: 0xf0,
      write_position: 0,
    }),
  );
  expect(overlapping.data_reads[0]).toMatchObject({
    ram_offset: 0x9f0,
    value: null,
    write_index: null,
  });
  expect(flowTo(scenario, overlapping, 0x9f0)).toBeUndefined();
  expect(flow.write_point_id).toBe(
    point(at(scenario, scenario.fixture.addresses.seed).index),
  );
  expect(flow.source_refs).toContain(
    `/discovery/states/${pushed.index}/ram_invalidations/0`,
  );
  expect(report.input_state_links).toEqual([]);
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("keeps fully unknown native-SP stack effects opaque instead of reviving the old counter writer", async () => {
  const scenario = await source("unknown-sp"),
    { report } = analyze(scenario),
    pushed = at(scenario, scenario.fixture.addresses.push),
    read = at(scenario, scenario.fixture.addresses.read);
  expect(pushed.facts.sp_value).toBeNull();
  expect(pushed.ram_invalidations).toContainEqual(
    expect.objectContaining({ start: 0, end: 0x20000, write_position: 0 }),
  );
  expect(read.data_reads[0]).toMatchObject({ value: null, write_index: null });
  expect(flowTo(scenario, read)).toBeUndefined();
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("does not turn a real staged PHA-to-MDMA execution phase into ordinary decoded stack continuity", async () => {
  const scenario = await source("staged-dma"),
    { report } = analyze(scenario),
    read = at(scenario, scenario.fixture.addresses.read);
  expect(
    scenario.graph.states.some((state) => state.status === "stack-step"),
  ).toBe(true);
  expect(
    scenario.graph.states.some((state) => state.status === "dma-unresolved"),
  ).toBe(true);
  expect(scenario.graph.frontiers).toContainEqual(
    expect.objectContaining({ reason: "dma-context" }),
  );
  expect(flowTo(scenario, read)).toBeUndefined();
  expect(
    report.state_changes.some((effect) => effect.operation === "increment"),
  ).toBe(false);
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("retains the counter across a completely decoded WRAM-port PLA while its port read remains a stack access", async () => {
  const scenario = await source("device-pull"),
    { report } = analyze(scenario),
    pull = at(scenario, scenario.fixture.addresses.pull),
    read = at(scenario, scenario.fixture.addresses.read),
    flow = flowTo(scenario, read)!;
  expect(scenario.graph.frontiers).toEqual([]);
  expect(pull.data_reads[0]).toMatchObject({
    cpu_address: 0x2180,
    source: "wram-port",
    ram_offset: 0x900,
    value: 2,
  });
  expect(flowTo(scenario, pull)).toBeUndefined();
  expect(flow.write_point_id).toBe(
    point(at(scenario, scenario.fixture.addresses.seed).index),
  );
  expect(flow.source_refs).toEqual(
    expect.arrayContaining([
      `/discovery/states/${pull.index}/data_reads/0`,
      `/discovery/states/${pull.index}/instruction`,
      `/discovery/states/${pull.index}/effects`,
    ]),
  );
  expect(
    scenario.projected.nodes.find(
      (node) => node.point.id === point(pull.index),
    )!.accesses,
  ).toContainEqual(
    expect.objectContaining({
      purpose: "stack",
      cpu_address: 0x2180,
      address: 0x900,
    }),
  );
  expect(
    report.game_drafts[0]!.state_summaries.find(
      (state) => state.address === 0x900,
    )!.read_refs,
  ).not.toContain(`/discovery/states/${pull.index}/data_reads/0`);
  canonical(report.game_drafts[0]!, scenario.raw);
});

it("keeps the returned scope from borrowing earlier input, restored register labels or helper updates", async () => {
  const scenario = await source("nested"),
    full = snesGameplayStackGame(scenario.raw, scenario.fixture),
    scoped = structuredClone(full),
    returned = scenario.graph.edges.find(
      (edge) =>
        edge.kind === "return" &&
        scenario.graph.states[edge.from_state]?.address ===
          scenario.fixture.addresses.candidate_return,
    )!;
  scoped.id = "after-return";
  scoped.entry_point_ids = [point(returned.to_state!)];
  scoped.controls = [];
  scoped.variables = [];
  const { report } = analyze(scenario, [full, scoped]),
    draft = report.game_drafts[1]!;
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(true);
  expect(
    draft.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  expect(draft.draft_text).not.toMatch(
    /CurrentAction|CurrentSeed|CurrentOuterRise|CurrentInnerFall/u,
  );
  expect(draft.statements).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, scenario.raw);
});
