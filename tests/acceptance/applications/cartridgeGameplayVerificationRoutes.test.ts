import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import type { Evidence } from "../../../src/domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../../src/domain/gameplay/cartridgeGameplay.js";
import type {
  GameplayDraft,
  GameplayGameInput,
} from "../../../src/domain/gameplay/gameplayExplanation.js";
import {
  gameplayVerificationRouteProgram,
  gameplayVerificationRouteRequest,
  gameplayVerificationRouteFcGame,
} from "../../../src/domain/gameplay/gameplayVerificationRoutes.fixture.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  gameplayEffectControlGame,
  snesGameplayEffectControlCartridge,
} from "../../fixtures/cartridgeGameplayEffectControlCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import {
  assertGameplayDraftSections,
  assertSourceReferences,
} from "../../support/cartridgeGameplayDraftAssertions.js";

const cases = ["sfc-mode", "fc-call"] as const;
type Kind = (typeof cases)[number];
type Fixture = ReturnType<typeof gameplayVerificationRouteProgram>;
type Context = {
  report: CartridgeGameplayReport;
  parent: Evidence;
  fixture: Fixture;
  game: GameplayGameInput;
};
const end = "核查路线结束。";

function gameFor(report: CartridgeGameplayReport, fixture: Fixture) {
  if (fixture.platform === "nes")
    return gameplayVerificationRouteFcGame(report, fixture);
  const game = gameplayEffectControlGame(
      report,
      snesGameplayEffectControlCartridge("sfc-game-mode"),
    ),
    action = game.controls[0]!;
  game.controls.push(
    { ...action, id: "other-mask", mask: 1, button: "OtherMask" },
    { ...action, id: "whole", mask: null, button: "WholeInput" },
  );
  return game;
}

function nativeUnknown(parent: Evidence, fixture: Fixture, digest: string) {
  if (fixture.platform === "nes") {
    const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
    expect(raw.artifact.sha256).toBe(digest);
    if (raw.code_trace.status !== "derived")
      throw new Error("Missing original NES call trace");
    const instructions = raw.code_trace.instructions,
      mask = instructions.find(
        (item) => item.address === fixture.addresses.mask,
      ),
      outer = instructions.find(
        (item) => item.address === fixture.addresses.outer,
      );
    expect(mask?.mnemonic).toBe("AND");
    expect(mask?.cpu_after.z).toBeNull();
    expect(outer?.branch_assumption).toEqual({ choice_index: 0, taken: false });
    expect(outer?.next_address).toBe(fixture.addresses.call);
    expect(instructions.some((item) => item.mnemonic === "JSR")).toBe(true);
    expect(instructions.some((item) => item.mnemonic === "RTS")).toBe(true);
    return;
  }
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const masks = raw.discovery.states.filter(
    (state) => state.address === fixture.addresses.inputMask,
  );
  expect(masks.length).toBeGreaterThan(0);
  expect(
    masks.some(
      (state) =>
        state.status === "decoded" &&
        state.facts_after.condition_flags.zero === null,
    ),
  ).toBe(true);
}

function section(draft: GameplayDraft) {
  const text = draft.draft_text,
    start = text.indexOf("核查路线\n"),
    finish = text.indexOf(end);
  expect(text.match(/^核查路线$/gmu)).toHaveLength(1);
  expect(text.match(/^核查路线结束。$/gmu)).toHaveLength(1);
  expect(start).toBeGreaterThan(
    text.indexOf("以上为玩法线索草稿；原始导读与证据如下。"),
  );
  expect(finish).toBeGreaterThan(start);
  expect(start).toBeGreaterThan(text.indexOf("玩法导读\n"));
  expect(text.indexOf("\n待核查清单\n")).toBeGreaterThan(finish);
  return text.slice(start, finish);
}

function taskBlock(draft: GameplayDraft, block: string, annotation: string) {
  const position = draft.verification_tasks.findIndex(
    (task) =>
      "annotation_id" in task.target &&
      task.target.annotation_id === annotation,
  );
  expect(position).toBeGreaterThanOrEqual(0);
  const task = draft.verification_tasks[position]!;
  expect(task.status).toBe("unverified");
  const marker = `核查任务 ${position + 1}：`,
    start = block.indexOf(marker),
    next = block.indexOf("\n核查任务 ", start);
  expect(start).toBeGreaterThanOrEqual(0);
  const selected = block.slice(start, next === -1 ? undefined : next);
  expect(selected).toContain(`${marker}${task.question}`);
  expect(selected).toContain(`反馈核查：${task.suggested_check}`);
  return { task, selected };
}

function originalHops(context: Context, draft: GameplayDraft, block: string) {
  const { report, parent, fixture } = context,
    pairs = [...block.matchAll(/^原条件续接：(\S+) → (\S+)（/gmu)],
    packets = pairs.map((pair) => {
      const packet = report.guard_continuations?.find(
        (value) =>
          value.from_edge_ref === pair[1] && value.to_edge_ref === pair[2],
      );
      if (packet === undefined)
        throw new Error("Route invented a continuation");
      const from = report.conditional_rules.find(
          (rule) => rule.edge_ref === packet.from_edge_ref,
        ),
        to = report.conditional_rules.find(
          (rule) => rule.edge_ref === packet.to_edge_ref,
        );
      expect(from?.admission).toBe("followed");
      expect(to?.admission).toBe("followed");
      expect(draft.scope_point_ids).toEqual(
        expect.arrayContaining([
          from!.branch.id,
          to!.branch.id,
          ...packet.corridor_point_ids,
        ]),
      );
      expect(packet.qualification).toBe(
        fixture.platform === "nes"
          ? "conditional-trace-path-order"
          : "local-discovery-path-order",
      );
      expect(block).toContain(`原判断检查点 ${from!.edge_ref}：`);
      expect(block).toContain(`原判断检查点 ${to!.edge_ref}：`);
      assertSourceReferences(parent.normalized_result, packet.source_refs);
      return packet;
    });
  expect(packets.length).toBeGreaterThanOrEqual(2);
  expect(
    packets.some(
      (first) =>
        report.conditional_rules.some(
          (rule) =>
            rule.edge_ref === first.from_edge_ref &&
            rule.branch.address === fixture.addresses.outer,
        ) &&
        packets.some(
          (second) =>
            second.from_edge_ref === first.to_edge_ref &&
            report.conditional_rules.some(
              (rule) =>
                rule.edge_ref === second.to_edge_ref &&
                rule.branch.address === fixture.addresses.threshold,
            ),
        ),
    ),
  ).toBe(true);
  for (const packet of packets)
    if (
      !report.guard_continuations?.some(
        (next) => next.from_edge_ref === packet.to_edge_ref,
      ) &&
      report.conditional_rules.find(
        (rule) => rule.edge_ref === packet.to_edge_ref,
      )?.branch.address !== fixture.addresses.threshold
    )
      expect(block).toContain(
        `核查边界（${packet.to_edge_ref}）：止于此原判断`,
      );
  if (fixture.platform === "nes") {
    const calls = packets.flatMap((packet) => packet.call_contexts ?? []);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(
        report.points.find((point) => point.id === call.call_point_id)?.address,
      ).toBe(fixture.addresses.call);
      expect(block).toContain(`原调用续接凭据：${call.call_point_id}`);
      assertSourceReferences(parent.normalized_result, call.source_refs);
    }
  }
  return packets;
}

function assertRoute(context: Context) {
  const { report, parent, fixture, game } = context,
    draft = report.game_drafts[0]!,
    block = section(draft),
    input = report.input_candidates.find(
      (item) =>
        item.cpu_address === (fixture.platform === "nes" ? 0x4016 : 0x4218),
    ),
    action = taskBlock(draft, block, "action"),
    candidate = game.outcomes.find((outcome) => outcome.id === "candidate-win");
  expect(input).toBeDefined();
  expect(action.task.target).toMatchObject({
    type: "control-meaning",
    access_ref: input!.access_ref,
    mask: fixture.platform === "nes" ? 1 : 128,
  });
  expect(action.selected).toContain("输入检查起点：");
  expect(action.selected).toContain("CallerAction");
  expect(action.selected).toContain(input!.access_ref);
  expect(action.selected).toContain(
    `测试掩码 $${(fixture.platform === "nes" ? 1 : 128).toString(16).toUpperCase()}`,
  );
  expect(action.selected).toContain("原生标志记录为 Z=未知");
  expect(candidate).toBeDefined();
  const packets = originalHops(context, draft, action.selected),
    target = report.conditional_rules.find(
      (rule) => rule.edge_ref === candidate!.edge_ref,
    ),
    use = report.value_provenance?.conditions?.find(
      (value) =>
        value.point_id === target?.branch.id && "comparison_id" in value,
    );
  expect(target?.branch.address).toBe(fixture.addresses.threshold);
  expect(target?.admission).toBe("followed");
  if (use === undefined || !("comparison_id" in use))
    throw new Error("Missing original CMP binding");
  const binding = report.comparison_memory_sources?.find(
      (value) => value.comparison_id === use.comparison_id,
    ),
    effect = report.state_changes.find(
      (value) => value.point.id === binding?.effect_point_id,
    );
  expect(effect?.point.address).toBe(fixture.addresses.increment);
  expect(effect?.operation).toBe("increment");
  expect(action.selected).toContain(`原更新 ${effect!.point.id}（INC）`);
  expect(
    packets.some((packet) => packet.to_edge_ref === target!.edge_ref),
  ).toBe(true);
  expect(action.selected).toContain(
    `仅原出口 ${candidate!.edge_ref} 的调用者候选胜利（待验证）：${candidate!.description}`,
  );
  if (fixture.platform === "nes")
    expect(action.selected).toContain("调用者显式选路假设");
  for (const id of ["other-mask", "whole"]) {
    const other = taskBlock(draft, block, id);
    expect(other.selected).not.toContain("输入检查起点：");
    expect(other.selected).not.toContain("原条件续接：");
  }
  for (const outcome of game.outcomes) {
    const reverse = taskBlock(draft, block, outcome.id).selected;
    originalHops(context, draft, reverse);
    expect(reverse).toContain(`目标原出口：${outcome.edge_ref}`);
    expect(reverse).toContain(outcome.description);
    for (const other of game.outcomes)
      if (other.id !== outcome.id)
        expect(reverse).not.toContain(other.description);
  }
  expect(block).toContain("这是数据供值边，不是条件续接边或执行步骤。");
  expect(block).toContain("不证明全局可达");
  expect(block).toContain("按键次数、独立帧或实际游戏胜负");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  assertGameplayDraftSections(report, parent.normalized_result);
}

async function runRoutes(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-verification-route-"),
    client = await connectTestMcp(`cartridge-verification-routes-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    fixture = gameplayVerificationRouteProgram(kind),
    path = join(
      workspace,
      `${kind}.${fixture.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayVerificationRouteRequest(kind, path),
    digest = createHash("sha256").update(fixture.bytes).digest("hex");
  await writeFile(path, fixture.bytes);
  const parent = await delivery.invoke(
      fixture.platform === "nes" ? "trace-nes-code" : "discover-snes-code",
      request,
    ),
    snapshot = JSON.stringify(parent);
  expect(parent.parameters).toMatchObject(request);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  nativeUnknown(parent, fixture, digest);
  await unlink(path);
  const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
    }),
    report = cartridgeGameplayReportSchema.parse(evidence.normalized_result),
    game = gameFor(report, fixture),
    games = [game];
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    }),
    evidence,
  );
  const described = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
      games,
    }),
    callerReport = cartridgeGameplayReportSchema.parse(
      described.normalized_result,
    );
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    described,
  );
  expect(JSON.stringify({ ...callerReport, game_drafts: [] })).toBe(
    JSON.stringify({ ...report, game_drafts: [] }),
  );
  assertRoute({ report: callerReport, parent, fixture, game });
  for (const draft of callerReport.game_drafts)
    for (const statement of draft.statements) {
      assertSourceReferences(parent.normalized_result, statement.source_refs);
      if (statement.basis === "caller-interpretation")
        expect(statement.verification).toBe("unverified-meaning");
    }
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(described.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(described.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  expect(JSON.stringify(parent)).toBe(snapshot);
  const validate = delivery.contract("analyze_cartridge_gameplay").output;
  expect(validate(described)).toBe(true);
  expect(
    validate({
      ...described,
      normalized_result: { ...callerReport, verification_routes: [] },
    }),
  ).toBe(false);
}

for (const kind of cases)
  cliTest(
    `retains ${kind} exact-input verification routes through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runRoutes(cli, kind),
  );
