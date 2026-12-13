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
import { gameplayRegisterResultId } from "../../../src/domain/gameplay/gameplayRegisterResultGraph.js";
import { gameplayValueId } from "../../../src/domain/gameplay/gameplayValueProvenanceGraph.js";
import {
  gameplayMemoryReadId,
  gameplayEffectId,
} from "../../../src/domain/gameplay/gameplayMechanicGraph.js";
import type { GameplayValueRegisterResult } from "../../../src/domain/gameplay/gameplayValueProvenance.js";
import {
  gameplayRegisterResultGame,
  nesGameplayRegisterResultCartridge,
  snesGameplayRegisterResultCartridge,
  type GameplayRegisterResultCartridge,
} from "../../fixtures/cartridgeGameplayRegisterResultCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import { assertSourceReferences } from "../../support/cartridgeGameplayDraftAssertions.js";
import { stateUpdateChainStatement } from "../../support/cartridgeGameplayChainAssertions.js";

type Draft = CartridgeGameplayReport["game_drafts"][number];
function candidateAction(
  draft: Draft,
  summary: Draft["rule_summaries"][number],
) {
  const heading = `线索 · 见关联视图 ${draft.rule_summaries.indexOf(summary) + 1} /`,
    start = draft.draft_text.indexOf(heading),
    end = draft.draft_text.indexOf("\n输入来源：", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const chunk = draft.draft_text.slice(start, end),
    action = chunk.indexOf("候选动作摘要\n");
  return action < 0 ? null : chunk.slice(action);
}

function assertActionSummary(
  report: CartridgeGameplayReport,
  fixture: GameplayRegisterResultCartridge,
  result: GameplayValueRegisterResult,
  rule: CartridgeGameplayReport["conditional_rules"][number],
) {
  for (const draft of report.game_drafts)
    for (const summary of draft.rule_summaries) {
      const ids = new Set(
          summary.state_changes.flatMap((part) => part.mechanic_node_ids),
        ),
        effects = report.state_changes.filter((effect) =>
          ids.has(gameplayEffectId(effect.point.id)),
        ),
        block = candidateAction(draft, summary);
      if (effects.length === 0) {
        expect(block).toBeNull();
        continue;
      }
      expect(block).not.toBeNull();
      const displayed = [...block!.matchAll(/^原更新候选 ([^\n：]+)：/gmu)].map(
        (match) => match[1],
      );
      expect(new Set(displayed)).toEqual(
        new Set(effects.map((effect) => effect.point.id)),
      );
      expect(displayed).toHaveLength(effects.length);
      expect(block).not.toContain(`原更新候选 ${result.point_id}：`);
      expect(block).toContain("同视图判断：");
      expect(block).toContain("尚未逐项确认哪次更新决定该判断");
      if (draft === report.game_drafts[1])
        expect(block).not.toMatch(
          /CallerSelector|CallerCounterUpdate|CallerIndexByte/u,
        );
    }
  if (fixture.kind === "word-history") {
    const draft = report.game_drafts[0]!,
      { summary } = stateUpdateChainStatement(draft, rule.edge_ref),
      block = candidateAction(draft, summary)!,
      update = report.state_changes.find(
        (effect) => effect.point.address === fixture.addresses.update,
      )!,
      marker = `原更新候选 ${update.point.id}：`,
      line = block.slice(block.indexOf(marker)).split("\n")[0]!;
    expect(update.width_bits).toBe(16);
    expect(result.width_bits).toBe(16);
    expect(result.result.map((fact) => fact.value)).toEqual([1, 128]);
    expect(line).toContain("16 位递增");
    expect(line).toContain("高字节 $00 → $00");
    expect(line).toContain("低字节 $01 → $02");
    expect(line).toContain("CallerCounterUpdate");
    expect(line).not.toContain("8001");
    expect(block).toContain("16 位结果的第 15 位已设置");
    expect(block).not.toContain("CallerLaterCounter");
    expect(block).toContain("调用者候选胜利（待验证）");
  }
}

function nativeHistory(
  parent: Evidence,
  fixture: GameplayRegisterResultCartridge,
  result: GameplayValueRegisterResult,
) {
  if (fixture.platform === "nes") {
    const raw = nesCodeTraceReportSchema.parse(
      parent.normalized_result,
    ).code_trace;
    if (raw.status !== "derived")
      throw new Error("Missing native conditional trace");
    const lookup = raw.instructions.find(
      (i) => i.address === fixture.addresses.lookup,
    )!;
    expect(lookup.mnemonic).toBe("LDA");
    expect(lookup.data_reads).toEqual([
      expect.objectContaining({ address: 0x8301, file_offset: 785 }),
    ]);
    expect(result.result.map((v) => v.value)).toEqual([
      fixture.flag === "n" ? 128 : 0,
    ]);
    for (const flag of ["n", "z"] as const) {
      expect(result.flags_after[flag].value).toBe(lookup.cpu_after[flag]);
      expect(result.flags_after[flag].source_ref).toBe(
        `/code_trace/instructions/${lookup.index}/cpu_after/${flag}`,
      );
    }
    return lookup.data_reads.map((r) => ({
      cpu_address: r.address,
      file_offset: r.file_offset,
    }));
  }
  const raw = snesCodeDiscoveryReportSchema.parse(
    parent.normalized_result,
  ).discovery;
  if (raw.status !== "derived")
    throw new Error("Missing native local discovery");
  const lookup = raw.states.find(
    (s) => s.address === fixture.addresses.lookup,
  )!;
  if (lookup.status !== "decoded")
    throw new Error("Missing original decoded result");
  expect(lookup.instruction.context_before.x).toBe(
    fixture.index_width_bits === 8,
  );
  expect(result.flags_after.n.value).toBe(
    lookup.facts_after.condition_flags.negative,
  );
  expect(result.flags_after.z.value).toBe(
    lookup.facts_after.condition_flags.zero,
  );
  if (fixture.kind === "word-history") {
    const branch = raw.states.find(
      (s) => s.address === fixture.addresses.threshold,
    )!;
    if (branch.status !== "decoded")
      throw new Error("Missing historical branch");
    expect(lookup.facts_after.x_value).toBe(0x8001);
    expect(branch.instruction.context_before.x).toBe(true);
    expect(branch.facts.x_value).toBe(1);
    expect(branch.facts.condition_flags.negative).toBe(true);
    expect(result.result.map((v) => v.value)).toEqual([1, 128]);
  } else expect(result.result.map((v) => v.value)).toEqual([0, 0]);
  return lookup.data_reads.map((r) => {
    if (r.source !== "rom") throw new Error("Missing original ROM coordinate");
    return { cpu_address: r.cpu_address, file_offset: r.file_offset };
  });
}
function assertGraph(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayRegisterResultCartridge,
) {
  const at = (key: string) =>
      report.points.find((p) => p.address === fixture.addresses[key])!,
    value = report.value_provenance!,
    result = value.register_results!.find(
      (r) => r.point_id === at("lookup").id,
    )!,
    selection = value.address_selections!.find(
      (s) => s.point_id === result.point_id,
    )!,
    rule = report.conditional_rules.find(
      (r) => r.branch.id === at("threshold").id && r.admission === "followed",
    )!,
    root = value.conditions!.find(
      (r) =>
        "register_result_id" in r &&
        r.register_result_id === result.id &&
        r.point_id === rule.branch.id,
    )!,
    id = gameplayRegisterResultId(result.id);
  expect(result).toMatchObject({
    width_bits: fixture.width_bits,
    register: fixture.register,
    operator: fixture.kind === "word-history" ? "LDX" : "LDA",
  });
  expect(result.sources.every((s) => s !== null)).toBe(true);
  expect(result.flags_after[fixture.flag].value).toBe(true);
  expect(root).toMatchObject({
    flag: fixture.flag,
    register_result_id: result.id,
  });
  expect(rule.condition.producer_refs).toContain(at("lookup").instruction_ref);
  expect(report.state_changes.some((c) => c.point.id === result.point_id)).toBe(
    false,
  );
  expect(
    value.nodes.some(
      (n) =>
        n.point_id === result.point_id &&
        ["arithmetic", "logical", "unary"].includes(n.kind),
    ),
  ).toBe(false);
  expect(report.mechanic_graph.nodes.filter((n) => n.id === id)).toEqual([
    expect.objectContaining({
      kind: "register-result",
      point_id: result.point_id,
      space: null,
      address: null,
    }),
  ]);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "value-condition",
      from: id,
      to: `condition:${rule.edge_ref}`,
      flag: fixture.flag,
    }),
  );
  for (const [position, source] of result.sources.entries()) {
    if (source === null) throw new Error("Missing literal result identity");
    expect(report.mechanic_graph.links).toContainEqual(
      expect.objectContaining({
        kind: "register-result-source",
        from: gameplayValueId(source.node_id),
        to: id,
        role: null,
        byte_position: null,
        mask: null,
        result_mapping: {
          source_byte_position: source.byte_position,
          result_byte_position: position,
        },
      }),
    );
  }
  expect(selection).toMatchObject({
    index_width_bits: fixture.index_width_bits,
  });
  expect(
    selection.reads.map(({ cpu_address, file_offset }) => ({
      cpu_address,
      file_offset,
    })),
  ).toEqual(nativeHistory(parent, fixture, result));
  for (const read of selection.reads)
    expect(report.mechanic_graph.nodes).toContainEqual(
      expect.objectContaining({ id: gameplayMemoryReadId(read.read_ref) }),
    );
  assertSourceReferences(parent.normalized_result, result.source_refs);
  assertSourceReferences(parent.normalized_result, root.source_refs);
  assertSourceReferences(parent.normalized_result, selection.source_refs);
  return { result, selection, rule };
}
function assertLiteralZeroWrites(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayRegisterResultCartridge,
) {
  const value = report.value_provenance,
    zero = value?.stores.filter((store) => "source_kind" in store) ?? [];
  if (fixture.platform === "nes") {
    expect(zero).toEqual([]);
    return;
  }
  expect(zero).toHaveLength(1);
  const store = zero[0]!,
    effect = report.state_changes.find(
      (item) => item.point.id === store.point_id,
    )!,
    native = snesCodeDiscoveryReportSchema.parse(
      parent.normalized_result,
    ).discovery,
    width = fixture.width_bits;
  if (native.status !== "derived")
    throw new Error("Missing original zero writes");
  expect(store).toMatchObject({ source_kind: "literal-zero" });
  expect(store).not.toHaveProperty("register");
  expect(effect.point.address).toBe(fixture.addresses.laterCounter);
  expect(effect.point.mnemonic).toBe("STZ");
  expect(effect.operation).toBe("store");
  expect(effect.width_bits).toBe(width);
  expect(effect.flags_after).toBeUndefined();
  expect(store.writes.map((write) => write.byte_position)).toEqual(
    width === 16 ? [0, 1] : [0],
  );
  expect(new Set(store.writes.map((write) => write.source.node_id)).size).toBe(
    store.writes.length,
  );
  for (const binding of store.writes) {
    const node = value!.nodes.find(
        (item) => item.id === binding.source.node_id,
      )!,
      write = effect.writes.find(
        (item) => item.source_ref === binding.write_ref,
      )!,
      raw = native.ram_writes.find(
        (_, index) => `/discovery/ram_writes/${index}` === binding.write_ref,
      );
    expect(binding.source.byte_position).toBe(0);
    expect(node).toMatchObject({
      kind: "constant",
      width_bits: 8,
      value: 0,
      point_id: store.point_id,
    });
    expect(node.source_refs).toContain(`${binding.write_ref}/source`);
    expect(store.source_refs).toContain(binding.write_ref);
    expect(store.source_refs).toContain(`${binding.write_ref}/source`);
    expect(write).toMatchObject({
      kind: "write",
      purpose: "data",
      point_id: store.point_id,
      address: fixture.counter + binding.byte_position,
    });
    expect(effect.write_facts).toContainEqual(
      expect.objectContaining({
        write_ref: binding.write_ref,
        byte_position: binding.byte_position,
        phase: "store",
        certainty: "definite",
      }),
    );
    expect(raw).toMatchObject({
      source: { kind: "zero" },
      definite: true,
      byte_index: binding.byte_position,
    });
    expect(effect.point.instruction_ref).toBe(
      `/discovery/states/${raw!.state_index}/instruction`,
    );
    assertSourceReferences(parent.normalized_result, node.source_refs);
  }
  assertSourceReferences(parent.normalized_result, store.source_refs);
}
function assertDraft(
  report: CartridgeGameplayReport,
  parent: Evidence,
  fixture: GameplayRegisterResultCartridge,
) {
  assertLiteralZeroWrites(report, parent, fixture);
  const { result, rule } = assertGraph(report, parent, fixture),
    draft = report.game_drafts[0]!,
    plain = draft.rule_summaries.find(
      (s) => s.condition_ref === rule.edge_ref && s.relation === "condition",
    )!;
  expect(plain).toBeDefined();
  const text = plain.state_changes.map((p) => p.text).join(" ");
  expect(text).toContain(
    `本分支测试原 ${result.operator} 结果产生的 ${fixture.flag.toUpperCase()} 标志`,
  );
  expect(text).toContain("ROM 选址");
  expect(text).not.toContain("CallerLaterCounter");
  expect(plain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      verification: "unverified-meaning",
    }),
  );
  if (fixture.addresses.update !== undefined) {
    const { statement, summary } = stateUpdateChainStatement(
      draft,
      rule.edge_ref,
    );
    expect(statement.text).toContain("包含 1 次更新");
    expect(statement.text).toContain("CallerCounterUpdate");
    expect(summary.inputs_and_guards.map((p) => p.text).join(" ")).toContain(
      "CallerGate",
    );
  } else
    expect(
      draft.rule_summaries.some(
        (s) =>
          s.condition_ref === rule.edge_ref &&
          s.relation === "state-update-chain",
      ),
    ).toBe(false);
  if (fixture.kind === "input-zero") {
    const inputs = plain.inputs_and_guards.map((p) => p.text).join(" ");
    expect(inputs).toContain("CallerIndexByte");
    expect(inputs).not.toContain("CallerExactBit");
    expect(
      draft.verification_tasks.find(
        (t) =>
          t.target.type === "control-meaning" &&
          t.target.annotation_id === "exact-bit",
      )!.rule_summary_indices,
    ).toEqual([]);
  }
  expect(draft.draft_text).toContain("玩法导读");
  expect(draft.draft_text).toContain("ROM 选址");
  const late = report.game_drafts[1]!;
  expect(late.draft_text).not.toMatch(
    /CallerSelector|CallerIndexByte|CallerCounterUpdate/u,
  );
  expect(
    late.rule_summaries.some((s) =>
      s.state_changes.some((p) => p.text.includes("ROM 选址")),
    ),
  ).toBe(false);
  for (const current of report.game_drafts) {
    expect(current.meaning_verification).toBe("unverified");
    expect(current.whole_game_rules_complete).toBe(false);
    for (const statement of current.statements)
      assertSourceReferences(parent.normalized_result, statement.source_refs);
  }
  assertActionSummary(report, fixture, result, rule);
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
  fixtures: GameplayRegisterResultCartridge[],
) {
  const workspace = await createTestTempDirectory("rea-register-result-"),
    client = await connectTestMcp("cartridge-register-result"),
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
          ? await delivery.invoke("trace-nes-code", {
              path,
              ...fixture.request,
            })
          : await delivery.invoke("discover-snes-code", {
              path,
              ...fixture.request,
            }),
      snapshot = JSON.stringify(parent);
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
      game = gameplayRegisterResultGame(report, fixture),
      rule = report.conditional_rules.find(
        (r) => r.edge_ref === game.outcomes[0]!.edge_ref,
      )!,
      late = {
        ...structuredClone(game),
        id: "late",
        entry_point_ids: [rule.branch.id],
        controls: [],
        variables: [],
      },
      games = [game, late],
      input = { source: parent, games },
      wire = delivery.contract("analyze_cartridge_gameplay"),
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
    if (fixture.platform === "snes") {
      const normalized = cartridgeGameplayReportSchema.parse(
          evidence.normalized_result,
        ),
        value = normalized.value_provenance!;
      expect(value.stores.some((store) => "source_kind" in store)).toBe(true);
      for (const register of ["a", null])
        expect(
          wire.output({
            ...evidence,
            normalized_result: {
              ...normalized,
              value_provenance: {
                ...value,
                stores: value.stores.map((store) =>
                  "source_kind" in store ? { ...store, register } : store,
                ),
              },
            },
          }),
        ).toBe(false);
    }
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
  "connects direct FC sign and SFC word-zero load tests to retained indexed selection and per-game drafts",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterResultCartridge("counter-sign"),
      snesGameplayRegisterResultCartridge("word-zero"),
    ]),
);
cliTest(
  "retains direct input lookup and historical word sign tests after width changes and ROM removal",
  ({ cli }) =>
    runScenarios(cli, [
      nesGameplayRegisterResultCartridge("input-zero"),
      snesGameplayRegisterResultCartridge("word-history"),
    ]),
);
