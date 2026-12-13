import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { parseEvidence, type Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { GameplayCausalIndex } from "../../../src/domain/gameplay/gameplayCausalSlice.js";
import { gameplayAddressSelectionId } from "../../../src/domain/gameplay/gameplayAddressSelectionGraph.js";
import { gameplayRegisterResultId } from "../../../src/domain/gameplay/gameplayRegisterResultGraph.js";
import {
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
} from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import type { GameplayIndirectAddressSelection } from "../../../src/domain/gameplay/gameplayValueProvenance.js";
import {
  gameplayPointerSelectionGame,
  nesGameplayPointerSelectionCartridge,
  snesGameplayPointerSelectionCartridge,
  type GameplayPointerCartridge,
} from "../../fixtures/cartridgeGameplayPointerSelectionCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";

function nativeHistory(
  parent: Evidence,
  fixture: GameplayPointerCartridge,
  selection: GameplayIndirectAddressSelection,
) {
  if (fixture.platform === "nes") {
    const raw = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (raw.status !== "derived")
      throw new Error("Missing native pointer trace");
    const lookup = raw.instructions.find(
      (instruction) => instruction.address === fixture.addresses.lookup,
    )!;
    expect(lookup.mnemonic).toBe("LDA");
    expect(lookup.data_reads.map((read) => read.address)).toEqual([
      ...fixture.pointer_cells,
      ...fixture.data_addresses,
    ]);
    expect(lookup.data_reads.slice(2).map((read) => read.value)).toEqual(
      fixture.data_values,
    );
    expect(selection.pointer.reads.map((read) => read.read_ref)).toEqual(
      [0, 1].map(
        (position) =>
          `/code_trace/instructions/${lookup.index}/data_reads/${position}`,
      ),
    );
    expect(selection.reads).toEqual(
      lookup.data_reads.slice(2).map((read, position) => ({
        read_ref: `/code_trace/instructions/${lookup.index}/data_reads/${position + 2}`,
        cpu_address: read.address,
        file_offset: read.file_offset,
      })),
    );
    expect(lookup.cpu_after[fixture.flag]).toBe(true);
    if (fixture.kind === "nes-post-wrap")
      expect(lookup.data_reads.slice(0, 2).map((read) => read.value)).toEqual([
        255, 130,
      ]);
    return;
  }
  const raw = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (raw.status !== "derived")
    throw new Error("Missing native pointer discovery");
  const lookup = raw.states.find(
      (state) => state.address === fixture.addresses.lookup,
    )!,
    branch = raw.states.find(
      (state) => state.address === fixture.addresses.threshold,
    )!;
  if (lookup.status !== "decoded" || branch.status !== "decoded")
    throw new Error("Missing original pointer states");
  expect(
    lookup.data_pointer!.source_bytes.map((read) => read.cpu_address),
  ).toEqual(fixture.pointer_cells);
  expect(lookup.data_reads.map((read) => read.value)).toEqual(
    fixture.data_values,
  );
  expect(selection.pointer.reads.map((read) => read.read_ref)).toEqual(
    lookup.data_pointer!.source_bytes.map(
      (_, position) =>
        `/discovery/states/${lookup.index}/data_pointer/source_bytes/${position}`,
    ),
  );
  expect(selection.reads).toEqual(
    lookup.data_reads.map((read, position) => {
      if (read.source !== "rom")
        throw new Error("Missing actual selected ROM byte");
      return {
        read_ref: `/discovery/states/${lookup.index}/data_reads/${position}`,
        cpu_address: read.cpu_address,
        file_offset: read.file_offset,
      };
    }),
  );
  expect(lookup.facts_after.condition_flags.negative).toBe(true);
  if (fixture.kind === "sfc-long-word") {
    expect(lookup.instruction.context_before.x).toBeNull();
    expect(lookup.instruction.context_before.m).toBe(false);
    expect(selection.index).toBeNull();
  } else {
    expect(lookup.facts.y_value).toBe(0x101);
    expect(lookup.instruction.context_before.x).toBe(false);
    expect(branch.facts.y_value).toBe(1);
    expect(branch.instruction.context_before.x).toBe(true);
    expect(selection.index?.before.map((fact) => fact.value)).toEqual([1, 1]);
  }
}

function pointerRelations(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayPointerCartridge,
) {
  const at = (key: string) =>
    report.points.find((point) => point.address === fixture.addresses[key])!;
  const selection = report.value_provenance!.address_selections!.find(
    (selection) => selection.point_id === at("lookup").id,
  );
  if (selection?.addressing_mode !== "indirect")
    throw new Error("Missing exact indirect packet");
  const result = report.value_provenance!.register_results!.find(
    (result) => result.point_id === selection.point_id,
  )!;
  const rule = report.conditional_rules.find(
    (rule) =>
      rule.branch.id === at("threshold").id && rule.admission === "followed",
  )!;
  expect(selection.pointer.width_bits).toBe(fixture.pointer_width_bits);
  expect(selection.pointer.reads.map((read) => read.cpu_address)).toEqual(
    fixture.pointer_cells,
  );
  expect(selection.reads.map((read) => read.cpu_address)).toEqual(
    fixture.data_addresses,
  );
  expect(selection.index?.width_bits ?? null).toBe(fixture.index_width_bits);
  expect(selection.index?.stage ?? null).toBe(fixture.index_stage);
  expect(result).toMatchObject({
    operator: "LDA",
    register: "a",
    width_bits: fixture.data_width_bits,
  });
  expect(result.result.map((fact) => fact.value)).toEqual(fixture.data_values);
  expect(result.flags_after[fixture.flag].value).toBe(true);
  expect(rule.condition.memory_result).toBeUndefined();
  expect(rule.condition.producer_refs).toContain(at("lookup").instruction_ref);
  expect(report.value_provenance!.conditions).toContainEqual(
    expect.objectContaining({
      point_id: rule.branch.id,
      flag: fixture.flag,
      register_result_id: result.id,
    }),
  );
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-condition",
      from: gameplayRegisterResultId(result.id),
      to: `condition:${rule.edge_ref}`,
      flag: fixture.flag,
    }),
  );
  expect(
    report.state_changes.some(
      (change) => change.point.id === selection.point_id,
    ),
  ).toBe(false);
  const id = gameplayAddressSelectionId(selection.id);
  for (const [position, pointer] of selection.pointer.reads.entries()) {
    const access = report.memory_accesses.find(
      (access) => access.source_ref === pointer.read_ref,
    )!;
    expect(access).toMatchObject({
      kind: "read",
      point_id: selection.point_id,
      purpose: fixture.platform === "nes" ? "transfer" : "data",
      cpu_address: pointer.cpu_address,
    });
    expect(pointer.flow).not.toBeNull();
    expect(
      report.memory_flows.some((flow) => flow.read_ref === pointer.read_ref),
    ).toBe(false);
    expect(
      report.value_provenance!.nodes.some(
        (node) => node.kind === "read" && node.read_ref === pointer.read_ref,
      ),
    ).toBe(false);
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "read-pointer",
        from: gameplayMemoryReadId(pointer.read_ref),
        to: id,
        relation: selection.qualification,
        pointer_mapping: { pointer_byte_position: position },
        role: null,
        byte_position: null,
        mask: null,
      }),
    );
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "reaching-write",
        from: gameplayMemoryWriteId(pointer.flow!.write_ref),
        to: gameplayMemoryReadId(pointer.read_ref),
        relation: pointer.flow!.qualification,
      }),
    );
    assertSourceReferences(parent.normalized_result, pointer.flow!.source_refs);
  }
  const indexLinks = report.mechanic_graph.links.filter(
    (link) => link.kind === "read-index" && link.to === id,
  );
  expect(indexLinks).toHaveLength(
    fixture.index_width_bits === null ? 0 : fixture.index_width_bits / 8,
  );
  for (const link of indexLinks)
    expect(link).toMatchObject({
      index_stage: fixture.index_stage,
      role: null,
      byte_position: null,
      mask: null,
    });
  for (const link of report.mechanic_graph.links.filter(
    (link) =>
      (link.kind === "read-pointer" ||
        link.kind === "read-index" ||
        link.kind === "selected-read") &&
      (link.from === id || link.to === id),
  )) {
    expect(link).not.toHaveProperty("value_mapping");
    expect(link).not.toHaveProperty("value");
  }
  nativeHistory(parent, fixture, selection);
  assertSourceReferences(parent.normalized_result, selection.source_refs);
  return { selection, result, rule, at };
}

function assertDraft(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayPointerCartridge,
) {
  const { selection, rule, at } = pointerRelations(report, parent, fixture),
    draft = report.game_drafts[0]!;
  const plain = draft.rule_summaries.find(
    (view) =>
      view.relation === "condition" && view.condition_ref === rule.edge_ref,
  )!;
  expect(plain).toBeDefined();
  expect(plain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  const text = plain.state_changes.map((part) => part.text).join(" ");
  expect(text).toContain("ROM 指针选址");
  expect(text).toContain("CallerPointerLow");
  expect(text).toContain("CallerPointerHigh");
  expect(text).not.toContain("CallerLaterPointer");
  expect(text).not.toContain("CallerLaterIndex");
  const index = new GameplayCausalIndex(report),
    slice = index.slice(rule, new Set(report.points.map((point) => point.id)));
  expect(slice.address_reads).toHaveLength(fixture.pointer_width_bits / 8);
  expect(slice.has_update).toBe(fixture.update_cell !== null);
  if (fixture.update_cell !== null) {
    const { statement, summary } = stateUpdateChainStatement(
      draft,
      rule.edge_ref,
    );
    expect(statement.text).toContain("包含 1 次更新");
    expect(statement.text).toContain("CallerPointerUpdate");
    expect(statement.text).not.toContain("CallerLaterPointer");
    expect(
      summary.candidate_results.flatMap((part) => part.annotation_ids),
    ).toEqual(["candidate"]);
    expect(
      slice.changes.filter((change) => change.operation === "increment"),
    ).toHaveLength(1);
    expect(slice.changes.map((change) => change.point.id)).not.toContain(
      at("laterPointer").id,
    );
  } else
    expect(
      draft.rule_summaries.some(
        (view) =>
          view.relation === "state-update-chain" &&
          view.condition_ref === rule.edge_ref,
      ),
    ).toBe(false);
  for (const pointer of selection.pointer.reads) {
    const access = report.memory_accesses.find(
      (access) => access.source_ref === pointer.read_ref,
    )!;
    const state = draft.state_summaries.find(
      (state) =>
        state.space === access.space && state.address === access.address,
    )!;
    expect(state.read_refs).toContain(pointer.read_ref);
    expect(state.condition_uses).toEqual([]);
    expect(
      state.related_rules.some(
        (view) =>
          view.roles.includes("address-source") &&
          draft.rule_summaries[view.rule_summary_index]!.condition_ref ===
            rule.edge_ref,
      ),
    ).toBe(true);
  }
  if (fixture.kind === "nes-pre-index") {
    const inputs = plain.inputs_and_guards.map((part) => part.text).join(" ");
    expect(inputs).toContain("CallerIndexByte");
    expect(inputs).not.toContain("CallerExactBit");
    expect(
      draft.verification_tasks.find(
        (task) =>
          task.target.type === "control-meaning" &&
          task.target.annotation_id === "exact-bit",
      )!.rule_summary_indices,
    ).toEqual([]);
  }
  if (fixture.kind === "sfc-index-history") {
    expect(text).toContain("CallerIndexLow");
    expect(text).toContain("CallerIndexHigh");
    for (const address of [0x900, 0x901])
      expect(
        draft.state_summaries
          .find((state) => state.address === address)!
          .related_rules.some((use) => use.roles.includes("address-source")),
      ).toBe(true);
  }
  if (fixture.data_width_bits === 16) {
    const data = slice.value_nodes.flatMap((node) =>
      node.kind === "read" ? [node.read_ref] : [],
    );
    expect(data).toContain(selection.reads[1]!.read_ref);
    expect(data).not.toContain(selection.reads[0].read_ref);
    expect(text).toContain("CallerPointerBank");
  }
  const guide = draft.draft_text.split("玩法规则速览")[0]!;
  expect(guide).toContain("玩法导读");
  expect(guide).toContain("ROM 指针选址");
  expect(guide).toContain("CallerPointerLow");
  expect(guide).toContain("待验证");
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(
    /CallerPointer|CallerIndex|ROM 指针选址/u,
  );
  expect(
    late.rule_summaries.some((view) => view.relation === "state-update-chain"),
  ).toBe(false);
  for (const current of report.game_drafts) {
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
    for (const statement of current.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
  }
  expect(report.value_provenance!.comparisons ?? []).toEqual([]);
  expect(report.comparison_memory_sources).toBeUndefined();
  for (const current of report.game_drafts)
    expect(current.draft_text).not.toContain("比较输入来源：");
  for (const current of report.game_drafts)
    expect(current.draft_text).not.toContain("变量条件：");
  for (const current of report.game_drafts)
    expect(current.draft_text).not.toContain("条件代入：");
}

async function runScenarios(
  cli: TestCli,
  fixtures: GameplayPointerCartridge[],
) {
  const workspace = await createTestTempDirectory("rea-pointer-selection-"),
    client = await connectTestMcp("cartridge-pointer-selection"),
    delivery = await createToolDelivery(client, cli, workspace);
  for (const fixture of fixtures) {
    const path = join(
        workspace,
        `${fixture.kind}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
      ),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    await writeFile(path, fixture.bytes);
    const parent =
      fixture.platform === "nes"
        ? await delivery.invoke("trace-nes-code", { path, ...fixture.request })
        : await delivery.invoke("discover-snes-code", {
            path,
            ...fixture.request,
          });
    const snapshot = JSON.stringify(parent);
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    const original = await invokeMcpEvidence(
        client,
        "analyze_cartridge_gameplay",
        { source: parent },
      ),
      report = cartridgeGameplayReportSchema.parse(original.normalized_result),
      game = gameplayPointerSelectionGame(report, fixture);
    const rule = report.conditional_rules.find(
      (rule) => rule.edge_ref === game.outcomes[0]!.edge_ref,
    )!;
    const late = {
        ...structuredClone(game),
        id: "late",
        entry_point_ids: [rule.branch.id],
        controls: [],
        variables: [],
        outcomes: [],
      },
      games = [game, late],
      input = { source: parent, games };
    const wire = delivery.contract("analyze_cartridge_gameplay"),
      workflow = join(workspace, `${fixture.kind}.json`);
    expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
    await unlink(path);
    await writeFile(workflow, JSON.stringify(input));
    const run = await cli.run({
      arguments: ["analyze-cartridge-gameplay", workflow, "--json"],
    });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(
      true,
    );
    const evidence = parseEvidence(run.json);
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
      evidence,
    );
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
        games,
      }),
      evidence,
    );
    expect(evidence.subject).toEqual(parent.subject);
    expect(evidence.evidence_links).toEqual([parent.evidence_id]);
    expect(evidence.parameters.games).toEqual(games);
    expect(JSON.stringify(parent)).toBe(snapshot);
    assertDraft(
      cartridgeGameplayReportSchema.parse(evidence.normalized_result),
      parent,
      fixture,
    );
  }
}
cliTest(
  "retains native NES pre-indexed input and wrapped post-indexed pointer updates through CLI/default SDK",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayPointerSelectionCartridge("nes-pre-index"),
      nesGameplayPointerSelectionCartridge("nes-post-wrap"),
    ]),
);
cliTest(
  "retains unindexed word data and historical word indices separately from SFC pointer bytes after ROM removal",
  ({ cli }) =>
    runScenarios(cli, [
      snesGameplayPointerSelectionCartridge("sfc-long-word"),
      snesGameplayPointerSelectionCartridge("sfc-index-history"),
    ]),
);
