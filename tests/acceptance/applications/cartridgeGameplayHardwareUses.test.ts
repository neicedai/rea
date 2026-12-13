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
import {
  gameplayHardwareUseProgram,
  gameplayHardwareUseRequest,
  gameplayHardwareUseGame,
} from "../../../src/domain/gameplay/gameplayHardwareUses.fixture.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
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

const kinds = ["nes-oam-input", "snes-dma-same-value"] as const;
type Kind = (typeof kinds)[number];
type Report = CartridgeGameplayReport;
type Literal = ReturnType<typeof gameplayHardwareUseProgram>;

function entry(text: string, point: string) {
  const matches = text
    .split(/\n(?=条目 \d+：原事件 )/u)
    .filter((part) => part.split("\n")[0]?.includes(`：原事件 ${point}（`));
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

function originalWriters(report: Report, parent: Evidence) {
  const uses = report.hardware_uses;
  if (uses === undefined)
    throw new Error("Missing original hardware consumers");
  for (const use of uses) {
    assertSourceReferences(parent.normalized_result, use.source_refs);
    assertSourceReferences(parent.normalized_result, [
      use.read_ref,
      use.transfer_ref,
    ]);
    const writer = use.source_writer;
    if (writer === null) continue;
    const effect = report.state_changes.find(
        (item) => item.point.id === writer.point_id,
      ),
      fact = effect?.write_facts.find(
        (item) => item.write_ref === writer.write_ref,
      );
    expect(fact).toMatchObject({
      certainty: "definite",
      byte_position: writer.write_byte_position,
    });
    expect(["store", "rmw-result"]).toContain(fact?.phase);
    expect(
      effect?.writes.some((write) => write.source_ref === writer.write_ref),
    ).toBe(true);
    expect(
      report.memory_flows.some((flow) => flow.read_ref === use.read_ref),
    ).toBe(false);
  }
  return uses;
}

function nesFacts(
  parent: Evidence,
  report: Report,
  literal: Literal,
  digest: string,
) {
  const raw = nesCodeTraceReportSchema.parse(parent.normalized_result);
  expect(raw.artifact.sha256).toBe(digest);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing original NES trace");
  const trace = raw.code_trace,
    input = trace.instructions.find(
      (item) => item.address === literal.addresses.input,
    ),
    masked = trace.instructions.find(
      (item) => item.address === literal.addresses["input-mask"],
    ),
    mapped = trace.mapper_trace;
  expect(input?.cpu_after.a).toBeNull();
  expect(input?.data_reads[0]).toMatchObject({
    address: 0x4016,
    value: null,
    known_bits: { mask: 1, value: 1 },
  });
  expect(masked?.cpu_after.a).toBe(1);
  if (mapped.status !== "derived" || !("ppu_trace" in mapped))
    throw new Error("Missing original OAM model");
  expect(mapped.ppu_trace.final.oam?.cells["254"]).toMatchObject({
    value: 227,
  });
  expect(mapped.ppu_trace.final.oam?.cells["255"]).toMatchObject({ value: 1 });
  const uses = originalWriters(report, parent);
  expect(uses).toHaveLength(256);
  expect(uses.filter((use) => use.source_writer !== null)).toHaveLength(4);
  for (const [destination, field, mask] of [
    [253, "tile-index", 255],
    [254, "attributes", 227],
    [255, "x", 255],
    [0, "y", 255],
  ] as const) {
    const use = uses.find(
      (item) =>
        item.destination.kind === "nes-oam" &&
        item.destination.address === destination,
    );
    expect(use?.destination).toMatchObject({
      kind: "nes-oam",
      field,
      destination_mask: mask,
      status: "written",
    });
  }
  const x = uses.find(
      (use) =>
        use.destination.kind === "nes-oam" &&
        use.destination.field === "x" &&
        use.destination.address === 255,
    ),
    writer = report.state_changes.find(
      (effect) => effect.point.address === literal.addresses["input-store"],
    ),
    attribute = report.memory_accesses.find(
      (access) => access.kind === "write" && access.address === 0x201,
    );
  if (writer === undefined || x?.source_writer === null || x === undefined)
    throw new Error("Missing exact input-fed OAM writer");
  expect(x.source_writer.point_id).toBe(writer.point.id);
  expect(attribute?.value).toBe(255);
  const own = entry(report.game_drafts[0]!.draft_text, writer.point.id);
  expect(own).toContain("关联输入与背景：");
  expect(own).toContain("硬件供值用途：");
  expect(own).toContain("精灵槽 63、X 坐标字节");
  expect(own).toContain(x.read_ref);
  expect(
    report.input_candidates.some(
      (candidate) => candidate.cpu_address === 0x4016,
    ),
  ).toBe(true);
}

function snesFacts(
  parent: Evidence,
  report: Report,
  literal: Literal,
  digest: string,
) {
  const raw = snesCodeDiscoveryReportSchema.parse(parent.normalized_result);
  expect(raw.cartridge.artifact.sha256).toBe(digest);
  if (raw.discovery.status !== "derived")
    throw new Error("Missing original SFC discovery");
  const transfers = raw.discovery.states.filter(
      (state) => state.status === "dma-transfer",
    ),
    uses = originalWriters(report, parent),
    use = uses[0],
    writer = report.state_changes.find(
      (effect) => effect.point.address === literal.addresses.replacement,
    );
  expect(transfers).toHaveLength(1);
  expect(transfers[0]?.data_reads[0]).toMatchObject({
    source: "ram",
    ram_offset: 0x900,
    write_index: 0,
  });
  expect(uses).toHaveLength(1);
  if (use?.source_writer === null || use === undefined || writer === undefined)
    throw new Error("Missing latest physical SFC writer");
  expect(use.source_writer).toMatchObject({
    point_id: writer.point.id,
    write_ref: "/discovery/ram_writes/1",
    write_byte_position: 0,
  });
  expect(use.context).toEqual({
    point_id: use.read_point_id,
    phase: "transfer",
  });
  expect(use.destination).toMatchObject({
    kind: "snes-bbus",
    address: 0x2118,
    status: "written",
  });
  const text = report.game_drafts[0]!.draft_text,
    own = entry(text, writer.point.id),
    seed = report.state_changes.find(
      (effect) => effect.point.address === literal.addresses.seed,
    );
  expect(own).toContain("硬件供值用途：");
  expect(own).toContain("SFC B-bus 端口 $2118");
  expect(own).toContain(use.read_ref);
  if (seed === undefined)
    throw new Error("Missing original earlier equal-valued write");
  expect(entry(text, seed.point.id)).not.toContain("硬件供值用途：");
}

async function runHardwareUses(cli: TestCli, kind: Kind) {
  const workspace = await createTestTempDirectory("rea-hardware-uses-"),
    client = await connectTestMcp(`hardware-uses-${kind}`),
    delivery = await createToolDelivery(client, cli, workspace),
    literal = gameplayHardwareUseProgram(kind),
    path = join(
      workspace,
      `${kind}.${literal.platform === "nes" ? "nes" : "sfc"}`,
    ),
    request = gameplayHardwareUseRequest(kind, path),
    digest = createHash("sha256").update(literal.bytes).digest("hex");
  await writeFile(path, literal.bytes);
  const parent = await delivery.invoke(
      literal.platform === "nes" ? "trace-nes-code" : "discover-snes-code",
      request,
    ),
    snapshot = JSON.stringify(parent);
  expect(parent.parameters).toMatchObject(request);
  expect(
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  ).toBe(digest);
  await unlink(path);
  const evidence = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
    }),
    plain = cartridgeGameplayReportSchema.parse(evidence.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
    }),
    evidence,
  );
  const games = [gameplayHardwareUseGame(plain, kind)],
    described = await delivery.invoke("analyze-cartridge-gameplay", {
      source: parent,
      games,
    }),
    report = cartridgeGameplayReportSchema.parse(described.normalized_result);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games,
    }),
    described,
  );
  expect(JSON.stringify({ ...report, game_drafts: [] })).toBe(
    JSON.stringify({ ...plain, game_drafts: [] }),
  );
  if (literal.platform === "nes") nesFacts(parent, report, literal, digest);
  else snesFacts(parent, report, literal, digest);
  assertGameplayDraftSections(report, parent.normalized_result);
  for (const draft of report.game_drafts) {
    expect(draft.meaning_verification).toBe("unverified");
    expect(draft.whole_game_rules_complete).toBe(false);
    expect(draft.draft_text).toContain(
      "玩家身份、可见画面、最终设备状态和玩法含义仍待验证",
    );
  }
  for (const item of [evidence, described])
    expect(item.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(described.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games,
  });
  const validate = delivery.contract("analyze_cartridge_gameplay").output,
    uses = report.hardware_uses;
  if (uses === undefined || uses.length === 0)
    throw new Error("Missing schema hardware-use positive");
  expect(validate(described)).toBe(true);
  for (const invalid of [
    { ...uses[0], observed_gameplay: true },
    {
      ...uses[0],
      source_writer: { ...uses[0]!.source_writer, write_byte_position: 2 },
    },
    { ...uses[0], destination: { ...uses[0]!.destination, address: -1 } },
  ])
    expect(
      validate({
        ...described,
        normalized_result: { ...report, hardware_uses: [invalid] },
      }),
    ).toBe(false);
  expect(JSON.stringify(parent)).toBe(snapshot);
}

for (const kind of kinds)
  cliTest(
    `reads ${kind} exact historical DMA consumers through CLI/default SDK after ROM deletion`,
    async ({ cli }) => runHardwareUses(cli, kind),
  );
