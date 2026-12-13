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
  GameplayValueByte,
  GameplayValueNode,
} from "../../../src/domain/gameplay/gameplayValueProvenance.js";
import {
  gameplayWriteOutputProgram,
  gameplayWriteOutputRequest,
  gameplayWriteOutputGame,
} from "../../../src/domain/gameplay/gameplayWriteOutput.fixture.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";
import {
  assertGameplayDraftSections,
  assertSourceReferences,
} from "../../support/cartridgeGameplayDraftAssertions.js";

const kind = "sfc-unknown-both";
type Decoded = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Context = {
  report: CartridgeGameplayReport;
  raw: SnesCodeDiscovery;
  parent: Evidence;
};
const incoming = (raw: SnesCodeDiscovery, index: number) =>
  raw.edges.filter(
    (edge) => edge.to_state === index && edge.admission === "followed",
  );
function pointFor(report: CartridgeGameplayReport, index: number) {
  const point = report.points.find(
    (item) => item.analysis_ref === `/discovery/states/${index}`,
  );
  if (point === undefined)
    throw new Error("Missing exact original analysis point");
  return point;
}
function ancestors(report: CartridgeGameplayReport, source: GameplayValueByte) {
  const nodes = new Map(
      report.value_provenance?.nodes.map((node) => [node.id, node]),
    ),
    queue = [source],
    seen = new Set<string>(),
    result: GameplayValueNode[] = [];
  for (let position = 0; position < queue.length; position++) {
    const byte = queue[position]!;
    if (seen.has(byte.node_id)) continue;
    seen.add(byte.node_id);
    const node = nodes.get(byte.node_id);
    if (node === undefined)
      throw new Error("Missing original value dependency");
    result.push(node);
    if (node.kind === "transport") queue.push(node.source);
    else if (node.kind === "unary") queue.push(...node.sources);
    else if (node.kind === "arithmetic" || node.kind === "logical")
      queue.push(...node.left, ...node.right);
  }
  return result;
}
function outputBlock(text: string, point: string) {
  const section = text
    .split("状态写值分析\n")[1]
    ?.split("\n状态写值分析结束。")[0];
  if (section === undefined) throw new Error("Missing historical output block");
  const start = section.indexOf(`原写值上下文：指令 ${point}（`),
    next = section.indexOf("\n原写值上下文：", start);
  expect(start).toBeGreaterThanOrEqual(0);
  return section.slice(start, next === -1 ? undefined : next);
}
function nativeModes(
  raw: SnesCodeDiscovery,
  addresses: Readonly<Record<string, number>>,
) {
  const modes = raw.states.filter((state) => state.status === "mode-condition"),
    arithmetic = raw.states.filter(
      (state): state is Decoded =>
        state.status === "decoded" && state.address === addresses.add,
    ),
    stores = raw.states.filter(
      (state): state is Decoded =>
        state.status === "decoded" && state.address === addresses.output,
    );
  expect(modes).toHaveLength(3);
  for (const state of modes) {
    if (state.status !== "mode-condition")
      throw new Error("Missing mode checkpoint");
    expect(state.source_bytes.map((byte) => byte.value)).toEqual([0x69, 1]);
    expect(state.facts_after).toEqual(state.facts);
    for (const entries of [
      state.effects,
      state.data_reads,
      state.ram_writes,
      state.io_writes,
      state.other_writes,
      state.ram_invalidations,
      state.dma_register_writes,
      state.dma_triggers,
      state.hdma_writes,
    ])
      expect(entries).toEqual([]);
    expect(state.dma_invalidation).toBeNull();
    expect(
      raw.edges.filter((edge) => edge.from_state === state.index),
    ).toHaveLength(2);
  }
  expect(arithmetic).toHaveLength(4);
  expect(
    new Set(
      arithmetic.map(
        (state) => `${state.context.c}:${state.facts.decimal_mode}`,
      ),
    ),
  ).toEqual(new Set(["false:false", "true:false", "false:true", "true:true"]));
  for (const state of arithmetic) {
    expect(state.instruction.mnemonic).toBe("ADC");
    expect(typeof state.context.c).toBe("boolean");
    expect(typeof state.facts.decimal_mode).toBe("boolean");
    expect(state.instruction.context_before.c).toBe(state.context.c);
    expect(state.instruction.context_after.c).toBeNull();
    expect(state.facts.a_low).toBeNull();
    expect(state.facts_after.a_low).toBeNull();
    expect(state.facts_after.condition_flags).toEqual({
      negative: null,
      zero: null,
      overflow: null,
    });
    expect(state.data_reads).toEqual([]);
  }
  expect(stores).toHaveLength(3);
  expect(
    stores.map((state) => incoming(raw, state.index).length).sort(),
  ).toEqual([1, 1, 2]);
  for (const state of stores) {
    expect(state.instruction.mnemonic).toBe("STA");
    expect(state.facts.a_low).toBeNull();
    expect(state.ram_writes).toHaveLength(1);
    expect(raw.ram_writes[state.ram_writes[0]!]!.value).toBeNull();
  }
  return { arithmetic, stores };
}
function binaryWitnesses(block: string, writeRef: string, carry: boolean) {
  const examples = [
    ...block.matchAll(
      /^数学输出位算例：只将此输入的位 (\d+) 从形式字节 \$([0-9A-F]+) 改为 \$([0-9A-F]+)，原写入 (\S+) 的逻辑字节 (\d+)、输出位 (\d+) 为 ([01]) → ([01])；其余形式读取同值：(.+)。$/gmu,
    ),
  ];
  expect(examples).toHaveLength(8);
  const seen = new Set<number>();
  for (const match of examples) {
    const bit = Number(match[1]),
      zero = Number.parseInt(match[2]!, 16),
      one = Number.parseInt(match[3]!, 16),
      outputBit = Number(match[6]);
    expect(seen.has(bit)).toBe(false);
    seen.add(bit);
    expect(zero ^ one).toBe(1 << bit);
    expect(match[4]).toBe(writeRef);
    expect(Number(match[5])).toBe(0);
    expect(match[9]).toBe("无其他参数");
    // This literal has one binary ADC #1 at a fixed original C, not a CPU replay.
    const output = (value: number) => (value + 1 + Number(carry)) & 255;
    expect(Number(match[7])).toBe((output(zero) >>> outputBit) & 1);
    expect(Number(match[8])).toBe((output(one) >>> outputBit) & 1);
    expect(match[7]).not.toBe(match[8]);
  }
  expect([...seen].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
}
function originalStore(context: Context, state: Decoded) {
  const { report, raw } = context,
    point = pointFor(report, state.index),
    effect = report.state_changes.find((item) => item.point.id === point.id),
    store = report.value_provenance?.stores.find(
      (item) => item.point_id === point.id,
    );
  if (effect === undefined || store === undefined || "source_kind" in store)
    throw new Error("Missing exact original register store");
  expect(effect.operation).toBe("store");
  expect(effect.width_bits).toBe(8);
  expect(effect.operand_reads ?? []).toEqual([]);
  expect(effect.write_facts).toMatchObject([
    { phase: "store", certainty: "definite", byte_position: 0 },
  ]);
  expect(effect.writes).toHaveLength(1);
  expect(effect.writes[0]!.value).toBeNull();
  expect(store.register).toBe("a");
  expect(store.writes).toHaveLength(1);
  expect(store.writes[0]!.write_ref).toBe(effect.writes[0]!.source_ref);
  assertSourceReferences(context.parent.normalized_result, effect.source_refs);
  expect(incoming(raw, state.index).length).toBeGreaterThan(0);
  return {
    effect,
    nodes: ancestors(report, store.writes[0]!.source),
    block: outputBlock(report.game_drafts[0]!.draft_text, point.id),
  };
}
function assertLineage(context: Context, stores: readonly Decoded[]) {
  const { report, raw, parent } = context,
    input = report.input_candidates.find((item) => item.cpu_address === 0x4218);
  if (input === undefined) throw new Error("Missing original input read");
  expect(
    report.state_changes.filter(
      (item) => item.point.address === stores[0]!.address,
    ),
  ).toHaveLength(3);
  let positive = 0,
    merged = 0;
  for (const state of stores) {
    const predecessors = incoming(raw, state.index),
      original = originalStore(context, state);
    if (predecessors.length === 1) {
      positive++;
      const producer = raw.states[predecessors[0]!.from_state];
      if (
        producer?.status !== "decoded" ||
        typeof producer.context.c !== "boolean"
      )
        throw new Error("Missing exact decoded arithmetic parent");
      expect(producer.instruction.mnemonic).toBe("ADC");
      expect(producer.facts.decimal_mode).toBe(false);
      const adc = original.nodes.find(
        (node) =>
          node.kind === "arithmetic" &&
          node.point_id === pointFor(report, producer.index).id,
      );
      if (adc?.kind !== "arithmetic")
        throw new Error("Missing same-parent numeric ADC source");
      expect(adc.operator).toBe("ADC");
      expect(adc.carry_in).toBe(producer.context.c);
      expect(adc.decimal_mode).toBe(false);
      expect(adc.flags_after?.c.value).toBeNull();
      expect(
        original.nodes.some(
          (node) => node.kind === "read" && node.read_ref === input.access_ref,
        ),
      ).toBe(true);
      const proofs = new Set(
          original.nodes.flatMap((node) => node.source_refs),
        ),
        carryEdge = incoming(raw, producer.index)[0]!,
        decimalEdge = incoming(raw, carryEdge.from_state)[0]!;
      expect(carryEdge.kind).toBe(
        producer.context.c ? "carry-set" : "carry-clear",
      );
      expect(decimalEdge.kind).toBe("mode-binary");
      for (const edge of [carryEdge, decimalEdge])
        expect(proofs.has(`/discovery/edges/${edge.index}`)).toBe(true);
      for (const node of original.nodes)
        assertSourceReferences(parent.normalized_result, node.source_refs);
      expect(original.block).toContain(
        `（原点 ${adc.point_id}）的 carry_in=${Number(producer.context.c)}；`,
      );
      expect(original.block).toContain(
        `（原点 ${adc.point_id}）的 decimal_mode=0；`,
      );
      expect(original.block).toContain(
        "保存值数学敏感位 $FF；数学不敏感位 $00；未知位 $00",
      );
      binaryWitnesses(
        original.block,
        original.effect.writes[0]!.source_ref,
        producer.context.c,
      );
    } else {
      merged++;
      expect(predecessors).toHaveLength(2);
      const parents = predecessors.map((edge) => raw.states[edge.from_state]);
      expect(
        parents.every(
          (item) =>
            item?.status === "decoded" &&
            item.instruction.mnemonic === "ADC" &&
            item.facts.decimal_mode === true,
        ),
      ).toBe(true);
      expect(original.nodes.some((node) => node.kind === "unknown")).toBe(true);
      expect(
        original.nodes.some(
          (node) => node.kind === "read" || node.kind === "arithmetic",
        ),
      ).toBe(false);
      expect(original.block).toContain("未保留输入关联");
      expect(original.block).not.toContain(`原输入读取 ${input.access_ref}：`);
      expect(original.block).not.toContain("数学输出位算例：");
    }
  }
  expect([positive, merged]).toEqual([2, 1]);
  const draft = report.game_drafts[0]!;
  expect(draft.draft_text.match(/^状态写值分析$/gmu)).toHaveLength(1);
  expect(draft.draft_text.match(/^状态写值分析结束。$/gmu)).toHaveLength(1);
  expect(draft.draft_text).toContain("冻结原式参数");
  expect(draft.draft_text).toContain("未执行游戏或构造实际按键反事实");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  assertGameplayDraftSections(report, parent.normalized_result);
}

cliTest(
  "retains actual SFC C/D mode lineages separately through CLI/default SDK with an unknown merged store",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-mode-lineage-"),
      client = await connectTestMcp("cartridge-mode-lineage"),
      delivery = await createToolDelivery(client, cli, workspace),
      fixture = gameplayWriteOutputProgram(kind),
      path = join(workspace, "mode-lineage.sfc"),
      request = gameplayWriteOutputRequest(kind, path),
      digest = createHash("sha256").update(fixture.bytes).digest("hex");
    await writeFile(path, fixture.bytes);
    const parent = await delivery.invoke("discover-snes-code", request),
      snapshot = JSON.stringify(parent),
      native = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
    expect(parent.parameters).toMatchObject(request);
    expect(native.cartridge.artifact.sha256).toBe(digest);
    expect(
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    ).toBe(digest);
    if (native.discovery.status !== "derived")
      throw new Error("Missing actual native discovery");
    const modes = nativeModes(native.discovery, fixture.addresses);
    await unlink(path);
    const plain = await delivery.invoke("analyze-cartridge-gameplay", {
        source: parent,
      }),
      report = cartridgeGameplayReportSchema.parse(plain.normalized_result);
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      }),
      plain,
    );
    const games = [gameplayWriteOutputGame(report, fixture)],
      described = await delivery.invoke("analyze-cartridge-gameplay", {
        source: parent,
        games,
      }),
      caller = cartridgeGameplayReportSchema.parse(described.normalized_result);
    assert.deepEqual(
      await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
        games,
      }),
      described,
    );
    expect(JSON.stringify({ ...caller, game_drafts: [] })).toBe(
      JSON.stringify({ ...report, game_drafts: [] }),
    );
    assertLineage(
      { report: caller, raw: native.discovery, parent },
      modes.stores,
    );
    for (const draft of caller.game_drafts)
      for (const statement of draft.statements) {
        assertSourceReferences(parent.normalized_result, statement.source_refs);
        if (statement.basis === "caller-interpretation")
          expect(statement.verification).toBe("unverified-meaning");
      }
    const candidate = games[0]!.outcomes[0];
    expect(candidate).toBeDefined();
    for (const summary of caller.game_drafts[0]!.rule_summaries)
      if (
        summary.candidate_results.some((part) =>
          part.annotation_ids.includes("candidate"),
        )
      )
        expect(summary.condition_ref).toBe(candidate!.edge_ref);
    expect(JSON.stringify(parent)).toBe(snapshot);
    expect(plain.parameters).toEqual({
      source_evidence_id: parent.evidence_id,
    });
    expect(described.parameters).toEqual({
      source_evidence_id: parent.evidence_id,
      games,
    });
    expect(plain.evidence_links).toEqual([parent.evidence_id]);
    expect(described.evidence_links).toEqual([parent.evidence_id]);
    const validate = delivery.contract("analyze_cartridge_gameplay").output;
    expect(validate(described)).toBe(true);
    expect(
      validate({
        ...described,
        normalized_result: { ...caller, mode_lineages: [] },
      }),
    ).toBe(false);
  },
);
