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
import type { GameplayGameInput } from "../../../src/domain/gameplay/gameplayExplanation.js";
import { nesCodeTraceReportSchema } from "../../../src/domain/nesCodeTrace.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  nesGameplayGuardCartridge,
  snesGameplayGuardCartridge,
} from "../../fixtures/cartridgeGameplayGuardCartridges.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest, type TestCli } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
  invokeMcpEvidence,
} from "../../support/cliMcpDelivery.js";

type Profile = ReturnType<typeof nesGameplayGuardCartridge>;
type Context = {
  cli: TestCli;
  client: Awaited<ReturnType<typeof connectTestMcp>>;
  delivery: Awaited<ReturnType<typeof createToolDelivery>>;
  workspace: string;
};
function rules(
  report: CartridgeGameplayReport,
  profile: Pick<Profile, "addresses">,
) {
  const status = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === profile.addresses.status_guard &&
        rule.admission === "followed",
    )!,
    input = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === profile.addresses.input_guard &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === profile.addresses.increment,
        ),
    )!,
    terminal = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === profile.addresses.threshold &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) =>
            effect.point.address === profile.addresses.candidate_write,
        ),
    )!;
  expect(status).toBeDefined();
  expect(input).toBeDefined();
  expect(terminal).toBeDefined();
  return { status, input, terminal };
}
function game(
  report: CartridgeGameplayReport,
  profile: Pick<Profile, "root" | "addresses" | "cells">,
  name: string,
): GameplayGameInput {
  const selected = rules(report, profile),
    statusRead = report.memory_accesses.find(
      (access) =>
        access.kind === "read" &&
        report.points.find((point) => point.id === access.point_id)?.address ===
          profile.addresses.status_read,
    )!,
    input = report.input_candidates.find(
      (candidate) =>
        report.points.find((point) => point.id === candidate.point_id)
          ?.address === profile.addresses.input_read,
    )!,
    increment = selected.input.effects.find(
      (effect) => effect.operation === "increment",
    )!;
  return {
    id: `${name}-game`,
    title: `${name} caller scope`,
    entry_point_ids: [
      report.entry_points.find((entry) => entry.address === profile.root)!
        .point_id!,
    ],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: input.access_ref,
        mask: report.source.platform === "nes" ? 1 : 128,
        button: `${name}Action`,
        description: "Caller describes this original input sample only",
      },
    ],
    variables: [
      {
        id: "mode",
        space: report.source.platform === "nes" ? "nes-ram" : "snes-wram",
        address: profile.cells.status,
        label: `${name}EarlierMode`,
        description:
          "Earlier status read; not a current or necessary gameplay condition",
        at_point_ids: [statusRead.point_id],
      },
      {
        id: "counter",
        space: report.source.platform === "nes" ? "nes-ram" : "snes-wram",
        address: profile.cells.counter,
        label: `${name}Counter`,
        description: "Unverified caller variable meaning",
        at_point_ids: [increment.point.id],
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: selected.terminal.edge_ref,
        kind: "win",
        description: `${name}Threshold is an unverified caller candidate`,
      },
    ],
  };
}
function resolve(raw: unknown, reference: string) {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      if (current === null || typeof current !== "object")
        throw new Error(`Invalid original ordered-guard proof ${reference}`);
      const value = Reflect.get(
        current,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function assertPath(
  report: CartridgeGameplayReport,
  raw: unknown,
  profile: Pick<Profile, "addresses">,
  name: string,
) {
  const selected = rules(report, profile),
    draft = report.game_drafts[0]!,
    proof = report.guard_continuations?.find(
      (item) =>
        item.from_edge_ref === selected.status.edge_ref &&
        item.to_edge_ref === selected.input.edge_ref,
    ),
    chain = draft.rule_summaries.find(
      (summary) =>
        summary.relation === "state-update-chain" &&
        summary.condition_ref === selected.terminal.edge_ref,
    )!;
  expect(proof).toBeDefined();
  expect(chain).toBeDefined();
  expect(
    selected.status.effects.some((effect) => effect.operation === "increment"),
  ).toBe(false);
  expect(
    selected.input.effects
      .find((effect) => effect.operation === "increment")!
      .writes.map((write) => write.value),
  ).toEqual(report.source.platform === "nes" ? [2, 3] : [3]);
  expect(proof!.qualification).toBe(
    report.source.platform === "nes"
      ? "conditional-trace-path-order"
      : "local-discovery-path-order",
  );
  for (const reference of [...proof!.source_refs, ...proof!.transfer_refs])
    resolve(raw, reference);
  const machine = chain.inputs_and_guards.find(
    (part) =>
      part.basis === "static-derivation" &&
      part.guard_path?.from_edge_ref === proof!.from_edge_ref &&
      part.guard_path.to_edge_ref === proof!.to_edge_ref,
  )!;
  expect(machine).toBeDefined();
  expect(machine.verification).toBe("machine-evidence");
  expect(machine.annotation_ids).toEqual([]);
  expect(machine.text).toContain("较早判断");
  expect(machine.text).toContain("随后");
  expect(machine.text).toContain("不表示同时成立");
  expect(machine.text).not.toContain(`${name}EarlierMode`);
  expect(machine.guard_path).toEqual({
    from_edge_ref: proof!.from_edge_ref,
    to_edge_ref: proof!.to_edge_ref,
    qualification: proof!.qualification,
  });
  expect(machine.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      `condition:${proof!.from_edge_ref}`,
      `condition:${proof!.to_edge_ref}`,
    ]),
  );
  expect(machine.source_refs).toEqual(
    expect.arrayContaining(proof!.source_refs),
  );
  for (const index of machine.statement_indices)
    expect(draft.statements[index]!.guard_path).toEqual(machine.guard_path);
  const meanings = chain.inputs_and_guards.filter(
    (part) =>
      part.basis === "caller-interpretation" &&
      part.guard_path?.from_edge_ref === proof!.from_edge_ref &&
      part.guard_path.to_edge_ref === proof!.to_edge_ref,
  );
  expect(meanings.length).toBeGreaterThan(0);
  expect(meanings.map((part) => part.text).join(" ")).toContain(
    `${name}EarlierMode`,
  );
  expect(
    meanings.every((part) => part.verification === "unverified-meaning"),
  ).toBe(true);
  expect(chain.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    `${name}Action`,
  );
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      annotation_ids: ["candidate"],
      basis: "caller-interpretation",
      verification: "unverified-meaning",
    }),
  );
  expect(
    draft.rule_summaries
      .filter((summary) => summary.condition_ref !== selected.terminal.edge_ref)
      .flatMap((summary) => summary.candidate_results),
  ).toEqual([]);
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(
    draft.state_summaries.every((state) => state.semantic_role === null),
  ).toBe(true);
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
}
async function analyze(
  context: Context,
  parent: Evidence,
  selected: GameplayGameInput,
  name: string,
) {
  const { cli, client, delivery, workspace } = context,
    input = { source: parent, games: [selected] },
    wire = delivery.contract("analyze_cartridge_gameplay"),
    path = join(workspace, `${name}-guard-analysis.json`);
  expect(wire.input(input), JSON.stringify(wire.input.errors)).toBe(true);
  await writeFile(path, JSON.stringify(input));
  const run = await cli.run({
    arguments: ["analyze-cartridge-gameplay", path, "--json"],
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(wire.output(run.json), JSON.stringify(wire.output.errors)).toBe(true);
  const evidence = parseEvidence(run.json);
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", input),
    evidence,
  );
  assert.deepEqual(
    await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
      source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      games: [selected],
    }),
    evidence,
  );
  expect(evidence.subject).toEqual(parent.subject);
  expect(evidence.evidence_links).toEqual([parent.evidence_id]);
  expect(evidence.confidence).toBe("inferred");
  return cartridgeGameplayReportSchema.parse(evidence.normalized_result);
}

cliTest(
  "preserves earlier status and later input path order through authentic NES/SFC sources and CLI/default SDK gameplay analysis without claiming concurrent or necessary game conditions",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-gameplay-guard-paths-public-",
      ),
      client = await connectTestMcp("cartridge-gameplay-guard-paths"),
      delivery = await createToolDelivery(client, cli, workspace),
      context = { cli, client, delivery, workspace },
      nes = nesGameplayGuardCartridge(),
      snes = snesGameplayGuardCartridge(),
      nesPath = join(workspace, "guard.nes"),
      snesPath = join(workspace, "guard.sfc");
    await writeFile(nesPath, nes.bytes);
    await writeFile(snesPath, snes.bytes);
    const nesParent = await delivery.invoke("trace-nes-code", {
        path: nesPath,
        ...nes.request,
      }),
      snesParent = await delivery.invoke("discover-snes-code", {
        path: snesPath,
        ...snes.request,
      }),
      nesRaw = nesCodeTraceReportSchema.parse(nesParent.normalized_result),
      snesRaw = snesCodeDiscoveryReportSchema.parse(
        snesParent.normalized_result,
      ),
      original = JSON.stringify([nesParent, snesParent]);
    for (const [path, bytes, artifact] of [
      [nesPath, nes.bytes, nesRaw.artifact],
      [snesPath, snes.bytes, snesRaw.cartridge.artifact],
    ] as const) {
      expect(
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex"),
      ).toBe(createHash("sha256").update(bytes).digest("hex"));
      expect(artifact.path).toBe(path);
      expect(artifact.sha256).toBe(
        createHash("sha256").update(bytes).digest("hex"),
      );
      await unlink(path);
    }
    const nesPlain = cartridgeGameplayReportSchema.parse(
        (
          await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
            source: nesParent,
          })
        ).normalized_result,
      ),
      snesPlain = cartridgeGameplayReportSchema.parse(
        (
          await invokeMcpEvidence(client, "analyze_cartridge_gameplay", {
            source: snesParent,
          })
        ).normalized_result,
      ),
      nesGame = game(nesPlain, nes, "Nes"),
      snesGame = game(snesPlain, snes, "Sfc"),
      nesReport = await analyze(context, nesParent, nesGame, "nes"),
      snesReport = await analyze(context, snesParent, snesGame, "sfc");
    assertPath(nesReport, nesRaw, nes, "Nes");
    assertPath(snesReport, snesRaw, snes, "Sfc");
    expect(nesReport.game_drafts[0]!.draft_text).not.toContain(
      "SfcEarlierMode",
    );
    expect(snesReport.game_drafts[0]!.draft_text).not.toContain(
      "NesEarlierMode",
    );
    expect(
      snesReport.input_candidates.every(
        (candidate) => candidate.button_mapping === null,
      ),
    ).toBe(true);
    expect(JSON.stringify([nesParent, snesParent])).toBe(original);
  },
);
