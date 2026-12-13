import { expect, it } from "vitest";
import { machineGameplayEffects } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";

import {
  snesGameplayCallCartridge,
  snesGameplayCallGame,
  type SnesGameplayCallKind,
} from "../../../tests/fixtures/snesGameplayCallCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import type { GameplayDraft } from "../../domain/gameplay/gameplayExplanation.js";
import { snesDraftCoverageFixture } from "../../domain/gameplay/gameplayDraftCoverage.fixture.js";
import { SNES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(kind: SnesGameplayCallKind = "jsr", maxWorkItems = 256) {
  const fixture = snesGameplayCallCartridge(kind),
    { raw } = await snesDraftCoverageFixture(
      fixture.bytes,
      fixture.roots,
      maxWorkItems,
    ),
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
        parameters: {
          path: artifact.path,
          ...fixture.request,
          max_work_items: maxWorkItems,
        },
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
function at(scenario: Scenario, address: number) {
  const state = scenario.graph.states.find(
    (item) => item.status === "decoded" && item.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing original SFC call state ${address}`);
  return state;
}
function analyze(
  scenario: Scenario,
  selected = snesGameplayCallGame(scenario.raw, scenario.fixture),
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
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original SFC call proof ${reference}`);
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
function assertMatchedFrames(
  scenario: Scenario,
  references: ReadonlySet<string>,
) {
  const graph = scenario.graph;
  expect(graph.call_frames).toHaveLength(
    scenario.fixture.kind === "nested" ? 2 : 1,
  );
  for (const frame of graph.call_frames) {
    const call = graph.states[frame.call_state],
      returnedEdge = graph.edges.find(
        (edge) =>
          edge.kind === "return" &&
          edge.admission === "followed" &&
          edge.frame_index === frame.index,
      )!;
    if (call?.status !== "decoded")
      throw new Error("Missing original decoded call");
    const returned = graph.states[returnedEdge.from_state];
    if (returned?.status !== "decoded")
      throw new Error("Missing original decoded return");
    expect(frame.model).toBe("physical-wram");
    expect(returnedEdge.target_address).toBe(frame.return_address);
    expect(returnedEdge.stack_reads).toEqual(
      [...frame.stack_indices].reverse(),
    );
    expect(references.has(`/discovery/call_frames/${frame.index}`)).toBe(true);
    expect(references.has(`/discovery/edges/${returnedEdge.index}`)).toBe(true);
    expect(references.has(`${stateRef(call.index)}/instruction`)).toBe(true);
    for (const [position, stackIndex] of returnedEdge.stack_reads.entries()) {
      const stack = graph.stack_bytes[stackIndex]!,
        write = graph.ram_writes.find(
          (item) =>
            item.source.kind === "stack" &&
            item.source.stack_index === stackIndex,
        )!;
      expect(stack).toMatchObject({
        origin_state: call.index,
        frame_index: frame.index,
      });
      expect(returned.data_reads[position]).toMatchObject({
        source: "ram",
        cpu_address: stack.physical_address,
        value: stack.value,
        write_index: write.index,
      });
      expect(references.has(`/discovery/stack_bytes/${stackIndex}`)).toBe(true);
      expect(references.has(writeRef(write.index))).toBe(true);
      expect(
        references.has(`${stateRef(returned.index)}/data_reads/${position}`),
      ).toBe(true);
    }
  }
}

it.each<SnesGameplayCallKind>(["jsr", "jsl", "nested"])(
  "recovers the exact input-copy, callee updates and caller candidate through original %s physical call/return frames",
  async (kind) => {
    const scenario = await source(kind),
      selected = snesGameplayCallGame(scenario.raw, scenario.fixture),
      original = JSON.stringify(scenario.parent),
      { report, evidence } = analyze(scenario, selected),
      draft = report.game_drafts[0]!,
      copy = at(scenario, scenario.fixture.addresses.copy),
      updates = scenario.fixture.updates.map((address) =>
        at(scenario, address),
      ),
      read = at(scenario, scenario.fixture.addresses.read),
      stages = [copy, ...updates, read],
      flowRefs = new Set<string>();
    for (let index = 1; index < stages.length; index++) {
      const writer = stages[index - 1]!,
        reader = stages[index]!,
        flow = report.memory_flows.find(
          (item) => item.read_ref === readRef(reader.index),
        )!;
      expect(flow).toMatchObject({
        write_ref: writeRef(writer.ram_writes[0]!),
        write_point_id: point(writer.index),
        read_point_id: point(reader.index),
        qualification: "local-path-last-writer",
      });
      expect(reader.data_reads[0]).toMatchObject({
        source: "ram",
        ram_offset: 0x900,
        write_index: writer.ram_writes[0],
      });
      expect(report.mechanic_graph.links).toContainEqual(
        expect.objectContaining({
          from: `memory-write:${flow.write_ref}`,
          to: `memory-read:${flow.read_ref}`,
          kind: "reaching-write",
          source_refs: expect.arrayContaining(flow.source_refs),
        }),
      );
      for (const reference of flow.source_refs) {
        flowRefs.add(reference);
        resolve(scenario.raw, reference);
      }
    }
    assertMatchedFrames(scenario, flowRefs);
    const summary = draft.rule_summaries.find(
      (item) =>
        item.relation === "state-update-chain" &&
        item.condition_ref === selected.outcomes[0]!.edge_ref,
    )!;
    expect(summary.qualification).toBe("local-path-last-writer");
    expect(
      machineGameplayEffects(report, summary.state_changes).map(
        (part) => part.mechanic_node_ids,
      ),
    ).toEqual(
      [copy, ...updates].map((state) => [`effect:${point(state.index)}`]),
    );
    const comparison = report.value_provenance!.comparisons![0]!,
      comparisonNode = report.mechanic_graph.nodes.find(
        (node) =>
          node.kind === "comparison" && node.point_id === comparison.point_id,
      )!;
    expect(comparisonNode).toBeDefined();
    expect(summary.state_changes).toContainEqual(
      expect.objectContaining({
        basis: "static-derivation",
        mechanic_node_ids: [comparisonNode.id],
      }),
    );
    const stateText = summary.state_changes.map((part) => part.text).join(" ");
    expect(stateText).toContain("CurrentInputCopy");
    for (const [index] of updates.entries())
      expect(stateText).toContain(`CurrentCallee${index}Counter`);
    expect(
      summary.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain("CurrentAction");
    expect(summary.inputs_and_guards).toContainEqual(
      expect.objectContaining({
        basis: "hardware-layout-hypothesis",
        verification: "unverified-meaning",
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
      report.state_changes.some((change) =>
        ["JSR", "JSL", "RTS", "RTL"].includes(change.point.mnemonic ?? ""),
      ),
    ).toBe(false);
    if (kind === "jsl") {
      expect(updates[0]!.address >>> 16).toBe(0x81);
      expect(read.address >>> 16).toBe(0x80);
    }
    if (kind === "nested")
      expect(scenario.graph.call_frames[1]!.parent_frame).toBe(0);
    canonical(draft, scenario.raw);
    expect(evidence.subject).toEqual(scenario.parent.subject);
    expect(evidence.evidence_links).toEqual([scenario.parent.evidence_id]);
    expect(JSON.stringify(scenario.parent)).toBe(original);
  },
);

it.each<SnesGameplayCallKind>([
  "same-value-return-overwrite",
  "constructed-return",
])(
  "does not grant caller continuation to %s even when RTS reaches the same nominal address and original counter value",
  async (kind) => {
    const scenario = await source(kind),
      { report } = analyze(scenario),
      read = at(scenario, scenario.fixture.addresses.read),
      update = at(scenario, scenario.fixture.updates[0]!),
      returned = scenario.graph.edges.find((edge) => edge.kind === "return")!,
      frame = scenario.graph.call_frames[0]!,
      draft = report.game_drafts[0]!;
    expect(returned).toMatchObject({
      admission: "followed",
      target_address: frame.return_address,
      frame_index: null,
    });
    expect(scenario.graph.frontiers).toContainEqual(
      expect.objectContaining({
        state_index: frame.call_state,
        reason: "call-return-context",
      }),
    );
    expect(read.data_reads[0]).toMatchObject({
      source: "ram",
      write_index: update.ram_writes[0],
    });
    if (kind === "same-value-return-overwrite") {
      expect(returned.stack_reads).toEqual([]);
      const returnState = scenario.graph.states[returned.from_state];
      if (returnState?.status !== "decoded")
        throw new Error("Missing overwritten original return");
      expect(returnState.data_reads[0]).toMatchObject({
        source: "ram",
        value: 10,
        write_index: 2,
      });
      expect(scenario.graph.ram_writes[2]).toMatchObject({
        value: 10,
        source: { kind: "stack", stack_index: 1 },
      });
      expect(
        scenario.graph.ram_writes.some(
          (write) =>
            write.state_index !== frame.call_state &&
            write.ram_offset === 0x1fef &&
            write.value === 10,
        ),
      ).toBe(true);
    } else
      expect(returned.stack_reads).not.toEqual(
        [...frame.stack_indices].reverse(),
      );
    expect(
      report.memory_flows.some((flow) => flow.read_ref === readRef(read.index)),
    ).toBe(false);
    expect(
      draft.rule_summaries.some(
        (summary) => summary.relation === "state-update-chain",
      ),
    ).toBe(false);
    expect(draft.statements).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        verification: "unverified-meaning",
      }),
    );
    canonical(draft, scenario.raw);
  },
);

it("retains original cross-bank call proof globally while an after-return scope excludes the old input and callee meanings", async () => {
  const scenario = await source("jsl"),
    selected = snesGameplayCallGame(scenario.raw, scenario.fixture),
    read = at(scenario, scenario.fixture.addresses.read),
    update = at(scenario, scenario.fixture.updates[0]!);
  selected.entry_point_ids = [point(read.index)];
  selected.controls = [];
  selected.variables = [];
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
    /CurrentAction|CurrentInputCopy|CurrentCallee/u,
  );
  expect(
    draft.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  expect(draft.statements).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  canonical(draft, scenario.raw);
});

it.each([5, 6])(
  "keeps partial call/return facts at work budget %s without inventing a decoded continuation or terminal gameplay chain",
  async (budget) => {
    const scenario = await source("jsr", budget),
      result = analyzeCartridgeGameplayValidated({ source: scenario.parent });
    if (!result.ok) throw result.error;
    const report = cartridgeGameplayReportSchema.parse(
        result.value.normalized_result,
      ),
      update = at(scenario, scenario.fixture.updates[0]!);
    expect(report.state_changes).toContainEqual(
      expect.objectContaining({
        point: expect.objectContaining({ id: point(update.index) }),
        operation: "increment",
      }),
    );
    expect(scenario.graph.states).toContainEqual(
      expect.objectContaining({
        status: "pending",
        address: budget === 5 ? 0x808043 : scenario.fixture.addresses.read,
      }),
    );
    if (budget === 5) {
      expect(scenario.graph.edges.some((edge) => edge.kind === "return")).toBe(
        false,
      );
      expect(
        scenario.graph.frontiers.some(
          (frontier) => frontier.reason === "call-return-context",
        ),
      ).toBe(true);
    } else
      expect(scenario.graph.edges).toContainEqual(
        expect.objectContaining({
          kind: "return",
          frame_index: 0,
          stack_reads: [1, 0],
        }),
      );
    expect(
      report.memory_flows.some((flow) => flow.read_point_id === "snes-state:6"),
    ).toBe(false);
    expect(report.game_drafts[0]!.rule_summaries).toEqual([]);
  },
);
