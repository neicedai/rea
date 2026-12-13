import { createHash } from "node:crypto";
import { expect, it } from "vitest";

import {
  nesGameplayGuardCartridge,
  snesGameplayGuardCartridge,
} from "../../../tests/fixtures/cartridgeGameplayGuardCartridges.js";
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
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import {
  NES_CARTRIDGE_PROVIDER,
  SNES_CARTRIDGE_PROVIDER,
} from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

type Kind = Parameters<typeof nesGameplayGuardCartridge>[0];
async function source(
  platform: "nes" | "snes",
  kind: Kind = "guarded",
  independent = false,
) {
  if (platform === "snes") {
    const fixture = snesGameplayGuardCartridge(kind, independent),
      { raw } = await snesDraftCoverageFixture(
        fixture.bytes,
        fixture.profiles.map((profile) => profile.root),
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
          parameters: { path: artifact.path, ...fixture.request },
          result: raw,
          confidence: "derived",
        },
      );
    return { platform, fixture, raw, parent };
  }
  const fixture = nesGameplayGuardCartridge(kind),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      { ...fixture.request, path: `/literal/guard-${kind}.nes` },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal selected guard path, not observed play or necessary gameplay conditions.",
      ],
    }),
    parent = createEvidence(
      {
        path: raw.artifact.path,
        sha256: raw.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: raw,
        confidence: "derived",
      },
    );
  return { platform, fixture, raw, parent };
}
type Source = Awaited<ReturnType<typeof source>>;
type Profile = Source["fixture"];
function analyze(selected: Source, games?: GameplayGameInput[]) {
  const result = analyzeCartridgeGameplayValidated({
    source: selected.parent,
    ...(games === undefined ? {} : { games }),
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
  };
}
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
  profile: Pick<Profile, "addresses" | "root" | "cells">,
  name = "Current",
): GameplayGameInput {
  const selected = rules(report, profile),
    points = new Map(report.points.map((point) => [point.id, point])),
    statusReads = report.memory_accesses.filter(
      (access) =>
        access.kind === "read" &&
        points.get(access.point_id)?.address === profile.addresses.status_read,
    ),
    inputs = report.input_candidates.filter(
      (candidate) =>
        points.get(candidate.point_id)?.address ===
        profile.addresses.input_read,
    ),
    increments = report.state_changes.filter(
      (effect) => effect.point.address === profile.addresses.increment,
    );
  return {
    id: `${name}-game`,
    title: `${name} caller scope`,
    entry_point_ids: [
      report.entry_points.find((entry) => entry.address === profile.root)!
        .point_id!,
    ],
    objective: null,
    controls: inputs.map((input, index) => ({
      id: `action-${index}`,
      access_ref: input.access_ref,
      mask: report.source.platform === "nes" ? 1 : 0x80,
      button: `${name}Action${index}`,
      description: `${name} input interpretation`,
    })),
    variables: [
      ...statusReads.map((read, index) => ({
        id: `mode-${index}`,
        space:
          report.source.platform === "nes"
            ? ("nes-ram" as const)
            : ("snes-wram" as const),
        address: profile.cells.status,
        label: `${name}Mode${index}`,
        description: "Name only for this earlier status read",
        at_point_ids: [read.point_id],
      })),
      {
        id: "counter",
        space: report.source.platform === "nes" ? "nes-ram" : "snes-wram",
        address: profile.cells.counter,
        label: `${name}Counter`,
        description: "Unverified caller counter meaning",
        at_point_ids: increments.map((effect) => effect.point.id),
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: selected.terminal.edge_ref,
        kind: "win",
        description: `${name}Threshold is a candidate only`,
      },
    ],
  };
}
function resolve(raw: unknown, reference: string) {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      expect(current !== null && typeof current === "object", reference).toBe(
        true,
      );
      const value = Reflect.get(
        current as object,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function canonical(draft: GameplayDraft, raw: unknown) {
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  for (const summary of draft.rule_summaries)
    for (const part of [
      summary.condition,
      ...summary.inputs_and_guards,
      ...summary.state_changes,
      ...summary.candidate_results,
    ])
      for (const index of part.statement_indices) {
        expect(draft.statements[index]!.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
        expect(draft.statements[index]!.annotation_ids).toEqual(
          expect.arrayContaining(part.annotation_ids),
        );
        if (part.guard_path !== undefined)
          expect(draft.statements[index]!.guard_path).toEqual(part.guard_path);
      }
}
function packet(
  report: CartridgeGameplayReport,
  profile: Pick<Profile, "addresses">,
) {
  const selected = rules(report, profile),
    result = report.guard_continuations?.find(
      (item) =>
        item.from_edge_ref === selected.status.edge_ref &&
        item.to_edge_ref === selected.input.edge_ref,
    );
  expect(result).toBeDefined();
  return result!;
}
function summary(
  report: CartridgeGameplayReport,
  terminal: string,
  draft = report.game_drafts[0]!,
) {
  const result = draft.rule_summaries.find(
    (item) =>
      item.relation === "state-update-chain" && item.condition_ref === terminal,
  );
  expect(result).toBeDefined();
  return result!;
}
function pathPart(
  draft: GameplayDraft,
  part: ReturnType<typeof summary>,
  from: string,
  to: string,
) {
  const result = part.inputs_and_guards.find(
    (item) =>
      item.basis === "static-derivation" &&
      item.guard_path?.from_edge_ref === from &&
      item.guard_path.to_edge_ref === to &&
      item.mechanic_node_ids.includes(`condition:${from}`) &&
      item.mechanic_node_ids.includes(`condition:${to}`),
  );
  expect(result).toBeDefined();
  for (const index of result!.statement_indices)
    expect(draft.statements[index]).toBeDefined();
  return result!;
}

for (const platform of ["nes", "snes"] as const)
  it(`retains the real ${platform} status-to-input path before the exact counter update without assigning the update to the status branch`, async () => {
    const selected = await source(platform),
      plain = analyze(selected).report,
      described = game(plain, selected.fixture),
      original = JSON.stringify(selected.parent),
      { report, evidence } = analyze(selected, [described]),
      draft = report.game_drafts[0]!,
      owned = rules(report, selected.fixture),
      proof = packet(report, selected.fixture),
      chain = summary(report, owned.terminal.edge_ref),
      part = pathPart(draft, chain, proof.from_edge_ref, proof.to_edge_ref);
    expect(proof.qualification).toBe(
      platform === "nes"
        ? "conditional-trace-path-order"
        : "local-discovery-path-order",
    );
    expect(
      owned.status.effects.some((effect) => effect.operation === "increment"),
    ).toBe(false);
    expect(
      owned.input.effects
        .find((effect) => effect.operation === "increment")!
        .writes.map((write) => write.value),
    ).toEqual(platform === "nes" ? [2, 3] : [3]);
    expect(part.source_refs).toEqual(expect.arrayContaining(proof.source_refs));
    expect(part.annotation_ids).toEqual([]);
    expect(part.verification).toBe("machine-evidence");
    expect(part.text).toContain("较早判断");
    expect(part.text).toContain("随后");
    expect(part.text).toContain("不表示同时成立");
    expect(part.text).not.toContain("CurrentMode0");
    expect(report.mechanic_graph.links).toContainEqual({
      from: `condition:${proof.from_edge_ref}`,
      to: `condition:${proof.to_edge_ref}`,
      kind: "guard-continuation",
      relation: proof.qualification,
      at_point_id: owned.input.branch.id,
      role: null,
      byte_position: null,
      mask: null,
      guard_path: {
        from_edge_ref: proof.from_edge_ref,
        to_edge_ref: proof.to_edge_ref,
        qualification: proof.qualification,
      },
      source_refs: proof.source_refs,
    });
    expect(proof.source_refs).toEqual(
      expect.arrayContaining([owned.status.edge_ref, owned.input.edge_ref]),
    );
    for (const reference of [...proof.source_refs, ...proof.transfer_refs])
      resolve(selected.raw, reference);
    expect(proof.corridor_point_ids).toContain(
      report.points.find(
        (point) => point.address === selected.fixture.addresses.input_read,
      )!.id,
    );
    expect(proof.corridor_point_ids).not.toContain(
      owned.input.effects.find((effect) => effect.operation === "increment")!
        .point.id,
    );
    expect(
      chain.inputs_and_guards.map((item) => item.text).join(" "),
    ).toContain("CurrentMode0");
    expect(
      chain.inputs_and_guards.map((item) => item.text).join(" "),
    ).toContain("CurrentAction0");
    expect(chain.candidate_results).toContainEqual(
      expect.objectContaining({
        annotation_ids: ["candidate"],
        basis: "caller-interpretation",
        verification: "unverified-meaning",
      }),
    );
    expect(draft.whole_game_rules_complete).toBe(false);
    expect(draft.meaning_verification).toBe("unverified");
    expect(
      draft.state_summaries.every((state) => state.semantic_role === null),
    ).toBe(true);
    expect(evidence.subject).toEqual(selected.parent.subject);
    expect(evidence.evidence_links).toEqual([selected.parent.evidence_id]);
    expect(JSON.stringify(selected.parent)).toBe(original);
    canonical(draft, selected.raw);
  });

it("keeps the earlier status read historical when a later write changes that same cell before the input condition", async () => {
  for (const platform of ["nes", "snes"] as const) {
    const selected = await source(platform, "overwrite-status"),
      plain = analyze(selected).report,
      described = game(plain, selected.fixture),
      overwrite = plain.state_changes.find(
        (effect) =>
          effect.point.address === selected.fixture.addresses.overwrite,
      )!;
    described.variables.push({
      id: "later-mode",
      space: platform === "nes" ? "nes-ram" : "snes-wram",
      address: selected.fixture.cells.status,
      label: "ChangedMode",
      description: "Later actual status write, separate from the earlier guard",
      at_point_ids: [overwrite.point.id],
    });
    const report = analyze(selected, [described]).report,
      owned = rules(report, selected.fixture),
      proof = packet(report, selected.fixture),
      chain = summary(report, owned.terminal.edge_ref);
    expect(overwrite.writes.map((write) => write.value)).toEqual([0]);
    const originalRead = report.memory_accesses.find(
      (access) =>
        access.source_ref ===
        owned.status.condition.subjects.find(
          (subject) =>
            subject.kind === "state-variable" &&
            subject.address === selected.fixture.cells.status &&
            subject.relation === "actual-read" &&
            subject.access_ref !== null,
        )!.access_ref,
    )!;
    expect(originalRead.value).toBe(1);
    expect(originalRead.point_id).not.toBe(overwrite.point.id);
    expect(proof.corridor_point_ids).toContain(overwrite.point.id);
    const part = pathPart(
      report.game_drafts[0]!,
      chain,
      proof.from_edge_ref,
      proof.to_edge_ref,
    );
    expect(part.text).not.toContain("ChangedMode");
    expect(
      chain.inputs_and_guards.map((item) => item.text).join(" "),
    ).toContain("CurrentMode0");
    expect(
      chain.state_changes.flatMap((item) => item.mechanic_node_ids),
    ).not.toContain(`effect:${overwrite.point.id}`);
    canonical(report.game_drafts[0]!, selected.raw);
  }
});

it("does not borrow a preceding status meaning into an explicitly inner game scope on either platform", async () => {
  for (const platform of ["nes", "snes"] as const) {
    const selected = await source(platform),
      plain = analyze(selected).report,
      described = game(plain, selected.fixture),
      owned = rules(plain, selected.fixture),
      input = plain.input_candidates.find(
        (candidate) =>
          plain.points.find((point) => point.id === candidate.point_id)
            ?.address === selected.fixture.addresses.input_read,
      )!;
    described.entry_point_ids = [input.point_id];
    described.variables = described.variables.filter(
      (variable) => variable.id === "counter",
    );
    const report = analyze(selected, [described]).report,
      draft = report.game_drafts[0]!,
      chain = summary(report, owned.terminal.edge_ref);
    expect(packet(report, selected.fixture)).toBeDefined();
    expect(draft.scope_point_ids).not.toContain(owned.status.branch.id);
    expect(
      chain.inputs_and_guards.some(
        (part) =>
          part.mechanic_node_ids.includes(
            `condition:${owned.status.edge_ref}`,
          ) &&
          part.mechanic_node_ids.includes(`condition:${owned.input.edge_ref}`),
      ),
    ).toBe(false);
    expect(
      chain.inputs_and_guards.flatMap((part) => part.annotation_ids),
    ).not.toContain("mode-0");
    expect(draft.draft_text).not.toContain("CurrentMode0");
    expect(
      chain.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain("CurrentAction0");
    canonical(draft, selected.raw);
  }
});

it("separates independent SFC status paths sharing WRAM cells and keeps the caller candidate on its own terminal condition", async () => {
  const selected = await source("snes", "guarded", true);
  if (!("profiles" in selected.fixture))
    throw new Error("Missing independent SFC roots");
  const plain = analyze(selected).report,
    games = selected.fixture.profiles.map((profile, index) =>
      game(plain, profile, index === 0 ? "First" : "Second"),
    );
  games[1]!.outcomes = [];
  const report = analyze(selected, games).report;
  for (const [index, draft] of report.game_drafts.entries()) {
    const ownName = index === 0 ? "First" : "Second",
      foreign = index === 0 ? "Second" : "First",
      profile = selected.fixture.profiles[index]!,
      owned = rules(report, profile),
      chain = summary(report, owned.terminal.edge_ref, draft),
      proof = packet(report, profile);
    expect(
      pathPart(draft, chain, proof.from_edge_ref, proof.to_edge_ref),
    ).toBeDefined();
    expect(draft.draft_text).toContain(`${ownName}Mode0`);
    expect(draft.draft_text).not.toContain(`${foreign}Mode0`);
    expect(chain.candidate_results.length).toBe(index === 0 ? 1 : 0);
    expect(
      draft.rule_summaries
        .filter((item) => item.condition_ref !== owned.terminal.edge_ref)
        .flatMap((item) => item.candidate_results),
    ).toEqual([]);
    canonical(draft, selected.raw);
  }
});

it("keeps repeated NES status and input occurrences distinct even though their CPU addresses and numeric status agree", async () => {
  const selected = await source("nes", "repeated"),
    plain = analyze(selected).report,
    described = game(plain, selected.fixture),
    report = analyze(selected, [described]).report,
    statuses = report.conditional_rules.filter(
      (rule) => rule.branch.address === selected.fixture.addresses.status_guard,
    ),
    inputs = report.conditional_rules.filter(
      (rule) => rule.branch.address === selected.fixture.addresses.input_guard,
    ),
    terminal = rules(report, selected.fixture).terminal,
    chain = summary(report, terminal.edge_ref);
  expect(statuses).toHaveLength(2);
  expect(inputs).toHaveLength(2);
  for (const [index, status] of statuses.entries()) {
    expect(report.guard_continuations).toContainEqual(
      expect.objectContaining({
        from_edge_ref: status.edge_ref,
        to_edge_ref: inputs[index]!.edge_ref,
      }),
    );
    expect(report.guard_continuations).not.toContainEqual(
      expect.objectContaining({
        from_edge_ref: status.edge_ref,
        to_edge_ref: inputs[1 - index]!.edge_ref,
      }),
    );
    expect(
      chain.inputs_and_guards.map((part) => part.text).join(" "),
    ).toContain(`CurrentMode${index}`);
  }
  expect(
    report.state_changes
      .filter((effect) => effect.operation === "increment")
      .map((effect) => effect.writes.map((write) => write.value)),
  ).toEqual([
    [2, 3],
    [3, 4],
  ]);
  canonical(report.game_drafts[0]!, selected.raw);
});

it("retains an earlier SFC status test across a matched call as path order while the next input condition keeps its own update", async () => {
  const selected = await source("snes", "call-boundary"),
    plain = analyze(selected).report,
    described = game(plain, selected.fixture),
    report = analyze(selected, [described]).report,
    owned = rules(report, selected.fixture),
    chain = summary(report, owned.terminal.edge_ref);
  const continuation = report.guard_continuations?.find(
    (proof) =>
      proof.from_edge_ref === owned.status.edge_ref &&
      proof.to_edge_ref === owned.input.edge_ref,
  );
  expect(continuation).toBeDefined();
  expect(continuation!.qualification).toBe("local-discovery-path-order");
  expect(continuation!.call_contexts).toHaveLength(1);
  const context = continuation!.call_contexts![0]!;
  if (context.qualification !== "local-discovery-call-return")
    throw new Error("Expected the original local SFC call context");
  expect(context.traversed_return_edge_ref).toBe(
    context.returns[0]!.return_edge_ref,
  );
  expect(continuation!.source_refs).toEqual(
    expect.arrayContaining(context.returns[0]!.source_refs),
  );
  expect(
    chain.inputs_and_guards.some(
      (part) =>
        part.mechanic_node_ids.includes(`condition:${owned.status.edge_ref}`) &&
        part.mechanic_node_ids.includes(`condition:${owned.input.edge_ref}`),
    ),
  ).toBe(true);
  expect(chain.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "CurrentMode0",
  );
  expect(chain.inputs_and_guards.map((part) => part.text).join(" ")).toContain(
    "CurrentAction0",
  );
  expect(
    owned.input.effects.some((effect) => effect.operation === "increment"),
  ).toBe(true);
  expect(owned.status.effects).toEqual([]);
  canonical(report.game_drafts[0]!, selected.raw);
});
