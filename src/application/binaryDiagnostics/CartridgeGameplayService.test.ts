import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesGameplayCartridge } from "../../../tests/fixtures/nesGameplayCartridge.js";
import { nesTraceGameplayCartridge } from "../../../tests/fixtures/nesTraceGameplayCartridge.js";

import { createEvidence, type Evidence } from "../../domain/evidence.js";
import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import { parseNesHeader } from "../../domain/nes.js";
import {
  discoverNesCodeInputSchema,
  nesCodeDiscoveryReportSchema,
} from "../../domain/nesCodeDiscovery.js";
import { discoverNesCode } from "../../domain/nesCodeDiscoveryDerivation.js";
import { deriveNesCode } from "../../domain/nesCodeDerivation.js";
import {
  nesCodeTraceReportSchema,
  traceNesCodeInputSchema,
} from "../../domain/nesCodeTrace.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../domain/gameplay/gameplayExplanation.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";
import { createGameplayAllocation } from "./GameplayAllocation.js";

/** A parsed original header with explicitly unavailable discovery tests only the projection boundary. */
const source = (): Evidence => {
  const bytes = Buffer.alloc(16 + 16384);
  bytes.set([0x4e, 0x45, 0x53, 0x1a, 1]);
  const header = parseNesHeader(bytes);
  if (!header.ok) throw new Error(header.error);
  const artifact = {
      path: "/authored-gameplay-boundary.nes",
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
    report = nesCodeDiscoveryReportSchema.parse({
      artifact,
      header: header.value,
      code_discovery: {
        status: "unsupported",
        reason: "Explicit unavailable graph",
      },
      limitations: ["No executable graph supplied by this boundary fixture."],
    });
  return createEvidence(
    {
      path: artifact.path,
      sha256: artifact.sha256,
      format: "nes",
      architecture: "6502",
    },
    NES_CARTRIDGE_PROVIDER,
    {
      operation: "discover_nes_code",
      parameters: { path: artifact.path },
      result: report,
      confidence: "derived",
      locations: [{ kind: "artifact-path", path: artifact.path }],
    },
  );
};

const unavailableTraceSource = (): Evidence => {
  const parent = source(),
    original = nesCodeDiscoveryReportSchema.parse(parent.normalized_result),
    report = nesCodeTraceReportSchema.parse({
      artifact: original.artifact,
      header: original.header,
      code_trace: {
        status: "unsupported",
        reason: "Explicit unavailable trace",
      },
      limitations: ["No conditional instruction sample was supplied."],
    });
  return createEvidence(
    {
      path: report.artifact.path,
      sha256: report.artifact.sha256,
      format: "nes",
      architecture: "6502",
    },
    NES_CARTRIDGE_PROVIDER,
    {
      operation: "trace_nes_code",
      parameters: { path: report.artifact.path },
      result: report,
      confidence: "derived",
      locations: parent.locations,
    },
  );
};

it("returns an expected capacity failure through both inline and retained workflows without changing authenticated source Evidence", () => {
  const parent = source(),
    original = JSON.stringify(parent),
    allocation = () =>
      createGameplayAllocation(() => ({
        total_available_size: 0,
        heap_size_limit: 1024,
      }));
  for (const result of [
    analyzeCartridgeGameplayValidated(
      { source: parent },
      undefined,
      allocation(),
    ),
    analyzeCartridgeGameplayValidated(
      {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      },
      () => parent,
      allocation(),
    ),
  ]) {
    expect(result).toMatchObject({
      ok: false,
      error: {
        _tag: "AnalysisResourceConstraintError",
        operation: "analyze_cartridge_gameplay",
        resource: "memory",
      },
    });
    if (result.ok) throw new Error("Expected memory admission failure");
    expect(result.error).toBeInstanceOf(AnalysisResourceConstraintError);
  }
  expect(JSON.stringify(parent)).toBe(original);
});

it("does not disguise unrelated allocation-programming failures as capacity or invalid source Evidence", () => {
  const parent = source(),
    failure = new RangeError("Authored allocation implementation failure");
  expect(() =>
    analyzeCartridgeGameplayValidated({ source: parent }, undefined, {
      reserve() {
        throw failure;
      },
    }),
  ).toThrow(failure);
});

async function interpretedSource() {
  const fixture = nesGameplayCartridge(),
    header = parseNesHeader(fixture.bytes);
  if (!header.ok) throw new Error(header.error);
  const input = discoverNesCodeInputSchema.parse({
    path: "/authored-interpretations.nes",
    initial: fixture.initial,
    roots: fixture.roots,
    max_nodes: fixture.max_nodes,
    max_work_items: fixture.max_work_items,
  });
  const report = nesCodeDiscoveryReportSchema.parse({
    artifact: {
      path: input.path,
      bytes: fixture.bytes.length,
      sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
    },
    header: header.value,
    limitations: [],
    code_discovery: await discoverNesCode(
      header.value,
      fixture.bytes.subarray(
        header.value.prgRom.offset,
        header.value.prgRom.offset + header.value.prgRom.size,
      ),
      input,
    ),
  });
  const parent = createEvidence(
    {
      path: report.artifact.path,
      sha256: report.artifact.sha256,
      format: "nes",
    },
    NES_CARTRIDGE_PROVIDER,
    { operation: "discover_nes_code", parameters: input, result: report },
  );
  const baseline = analyzeCartridgeGameplayValidated({ source: parent });
  if (!baseline.ok) throw baseline.error;
  const clues = cartridgeGameplayReportSchema.parse(
    baseline.value.normalized_result,
  );
  const point = (address: number) => {
    const found = clues.points.find(
      (candidate) => candidate.address === address,
    );
    if (found === undefined) throw new Error("Missing actual authored point");
    return found;
  };
  const control = clues.input_candidates[0],
    outcome = clues.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.addresses.threshold_branch &&
        rule.condition.flag === "c" &&
        rule.condition.value,
    );
  if (control === undefined || outcome === undefined)
    throw new Error("Missing authored rule anchors");
  const game: GameplayGameInput = {
    id: "authored-game",
    title: "Caller-described counter game",
    entry_point_ids: [point(fixture.addresses.input_read).id],
    controls: [
      {
        id: "activate",
        access_ref: control.access_ref,
        button: "A",
        mask: 1,
        description: "Caller says A changes the score",
      },
    ],
    variables: [
      {
        id: "score",
        space: "nes-ram",
        address: 0,
        label: "Score",
        description: "Caller-described score counter",
        at_point_ids: [point(fixture.addresses.increment).id],
      },
    ],
    outcomes: [
      {
        id: "finish",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: "Caller says the threshold means victory",
      },
    ],
    objective: { text: "Reach the threshold", source_refs: [outcome.edge_ref] },
  };
  return { parent, clues, game, point, fixture };
}

it("preserves authenticated unavailable discovery, original identity and exact parent links through inline and retained inputs", () => {
  const parent = source(),
    inline = analyzeCartridgeGameplayValidated({ source: parent }),
    retained = analyzeCartridgeGameplayValidated(
      {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      },
      (id) => (id === parent.evidence_id ? parent : undefined),
    );
  if (!inline.ok) throw inline.error;
  if (!retained.ok) throw retained.error;
  expect(retained.value).toEqual(inline.value);
  expect(inline.value.subject).toEqual(parent.subject);
  expect(inline.value.evidence_links).toEqual([parent.evidence_id]);
  expect(inline.value.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(inline.value.confidence).toBe("derived");
  expect(inline.value.authority).toBe(parent.authority);
  expect(inline.value.normalized_result).toMatchObject({
    source: { evidence_id: parent.evidence_id, operation: "discover_nes_code" },
    coverage: {
      source_status: "unavailable",
      whole_game_rules_complete: false,
    },
    points: [],
    state_changes: [],
    conditional_rules: [],
  });
});

it("rejects a missing or mismatched session reference and a tampered semantic Evidence ID", () => {
  const parent = source(),
    reference = {
      source: {
        kind: "retained-evidence" as const,
        evidence_id: parent.evidence_id,
      },
    },
    missing = analyzeCartridgeGameplayValidated(reference),
    mismatch = analyzeCartridgeGameplayValidated(reference, () => ({
      ...parent,
      evidence_id: `ev_${"a".repeat(64)}`,
    })),
    changed = structuredClone(parent);
  changed.parameters = { path: "/different-source.nes" };
  const tampered = analyzeCartridgeGameplayValidated({ source: changed });
  expect(missing).toMatchObject({ ok: false, error: { reason: "missing" } });
  expect(mismatch).toMatchObject({
    ok: false,
    error: { reason: "identity_mismatch" },
  });
  expect(tampered).toMatchObject({
    ok: false,
    error: { _tag: "EvidenceIntegrityError" },
  });
});

it("preserves an authenticated unavailable conditional NES trace through inline and retained sources", () => {
  const parent = unavailableTraceSource(),
    inline = analyzeCartridgeGameplayValidated({ source: parent }),
    retained = analyzeCartridgeGameplayValidated(
      {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      },
      () => parent,
    );
  if (!inline.ok) throw inline.error;
  if (!retained.ok) throw retained.error;
  expect(retained.value).toEqual(inline.value);
  expect(inline.value.subject).toEqual(parent.subject);
  expect(inline.value.evidence_links).toEqual([parent.evidence_id]);
  expect(inline.value.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
  });
  expect(inline.value.confidence).toBe("derived");
  expect(inline.value.authority).toBe(parent.authority);
  expect(inline.value.normalized_result).toMatchObject({
    source: { evidence_id: parent.evidence_id, operation: "trace_nes_code" },
    coverage: {
      source_status: "unavailable",
      whole_game_rules_complete: false,
    },
    points: [],
    state_changes: [],
    input_candidates: [],
    conditional_rules: [],
  });
});

it("rejects trace source tampering, mismatched ROM identity, malformed reports and unrelated trace operations", () => {
  const parent = unavailableTraceSource();
  if (parent.subject === null) throw new Error("Missing trace source identity");
  const tampered = structuredClone(parent);
  tampered.parameters = { path: "/tampered-trace.nes" };
  expect(analyzeCartridgeGameplayValidated({ source: tampered })).toMatchObject(
    {
      ok: false,
      error: { _tag: "EvidenceIntegrityError" },
    },
  );
  for (const replacement of [
    {
      path: "/another-trace.nes",
      format: "nes",
      sha256: parent.subject.digest.sha256,
    },
    {
      path: parent.subject.local_path,
      format: "snes",
      sha256: parent.subject.digest.sha256,
    },
    { path: parent.subject.local_path, format: "nes", sha256: "b".repeat(64) },
  ] as const) {
    const other = createEvidence(replacement, NES_CARTRIDGE_PROVIDER, {
      operation: parent.operation,
      parameters: parent.parameters,
      result: parent.normalized_result,
    });
    expect(analyzeCartridgeGameplayValidated({ source: other })).toMatchObject({
      ok: false,
      error: { _tag: "EvidenceIntegrityError" },
    });
  }
  const malformed = createEvidence(undefined, NES_CARTRIDGE_PROVIDER, {
    operation: "trace_nes_code",
    parameters: {},
    result: source().normalized_result,
  });
  expect(
    analyzeCartridgeGameplayValidated({ source: malformed }),
  ).toMatchObject({
    ok: false,
    error: { _tag: "AnalysisInputError" },
  });
  const mapperOnly = createEvidence(undefined, NES_CARTRIDGE_PROVIDER, {
    operation: "trace_nes_mapper_events",
    parameters: {},
    result: parent.normalized_result,
  });
  expect(
    analyzeCartridgeGameplayValidated({ source: mapperOnly }),
  ).toMatchObject({
    ok: false,
    error: { reason: "wrong_operation" },
  });
});

it("preserves authenticated final-write flows through inline and retained traces and rejects rehashed duplicate instruction indices", async () => {
  const fixture = nesTraceGameplayCartridge("held-a"),
    header = parseNesHeader(fixture.bytes);
  if (!header.ok) throw new Error(header.error);
  const input = traceNesCodeInputSchema.parse({
    ...fixture.request,
    path: "/duplicate-trace-index.nes",
  });
  const trace = await deriveNesCode(
    header.value,
    fixture.bytes.subarray(
      header.value.prgRom.offset,
      header.value.prgRom.offset + header.value.prgRom.size,
    ),
    input,
  );
  if (trace.status !== "derived" || trace.instructions.length < 2)
    throw new Error("Missing actual conditional trace instructions");
  const artifact = {
    path: input.path,
    bytes: fixture.bytes.length,
    sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
  };
  const evidenceFor = (code_trace: typeof trace) =>
    createEvidence(
      {
        path: artifact.path,
        sha256: artifact.sha256,
        format: "nes",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: input,
        result: nesCodeTraceReportSchema.parse({
          artifact,
          header: header.value,
          code_trace,
          limitations: [],
        }),
        confidence: "derived",
      },
    );
  const parent = evidenceFor(trace),
    inline = analyzeCartridgeGameplayValidated({ source: parent }),
    retained = analyzeCartridgeGameplayValidated(
      {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
      },
      () => parent,
    );
  if (!inline.ok) throw inline.error;
  if (!retained.ok) throw retained.error;
  expect(inline.value).toEqual(retained.value);
  const projected = cartridgeGameplayReportSchema.parse(
    inline.value.normalized_result,
  );
  expect(projected.input_state_links).toEqual([]);
  expect(projected.memory_flows).toContainEqual(
    expect.objectContaining({
      space: "nes-ram",
      address: 0,
      write_ref: "/code_trace/instructions/10/writes/1",
      write_point_id: "nes-trace:10",
      read_ref: "/code_trace/instructions/11/data_reads/0",
      read_point_id: "nes-trace:11",
      qualification: "conditional-trace-last-writer",
    }),
  );
  const changed = structuredClone(trace);
  changed.instructions[1]!.index = changed.instructions[0]!.index;
  expect(
    analyzeCartridgeGameplayValidated({ source: evidenceFor(changed) }),
  ).toMatchObject({
    ok: false,
    error: {
      _tag: "AnalysisInputError",
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [
            "source",
            "normalized_result",
            "code_trace",
            "instructions",
            1,
            "index",
          ],
        }),
      ]),
    },
  });
});

it("rejects authenticated Evidence from another operation or with malformed original discovery", () => {
  const parent = source(),
    different = createEvidence(undefined, NES_CARTRIDGE_PROVIDER, {
      operation: "inspect_nes_cartridge",
      parameters: {},
      result: {},
    }),
    malformed = createEvidence(undefined, NES_CARTRIDGE_PROVIDER, {
      operation: "discover_nes_code",
      parameters: parent.parameters,
      result: {},
    });
  expect(
    analyzeCartridgeGameplayValidated({ source: different }),
  ).toMatchObject({
    ok: false,
    error: { reason: "wrong_operation" },
  });
  expect(
    analyzeCartridgeGameplayValidated({ source: malformed }),
  ).toMatchObject({
    ok: false,
    error: { _tag: "AnalysisInputError" },
  });
});

it("rejects a valid report whose authenticated subject path, format or digest belongs to another cartridge", () => {
  const parent = source();
  if (parent.subject === null)
    throw new Error("Missing authored source identity");
  for (const replacement of [
    {
      path: "/another-game.nes",
      format: "nes",
      sha256: parent.subject.digest.sha256,
    },
    {
      path: parent.subject.local_path,
      format: "snes",
      sha256: parent.subject.digest.sha256,
    },
    { path: parent.subject.local_path, format: "nes", sha256: "a".repeat(64) },
  ] as const) {
    const other = createEvidence(replacement, NES_CARTRIDGE_PROVIDER, {
      operation: parent.operation,
      parameters: parent.parameters,
      result: parent.normalized_result,
    });
    expect(analyzeCartridgeGameplayValidated({ source: other })).toMatchObject({
      ok: false,
      error: { _tag: "EvidenceIntegrityError" },
    });
  }
});

it("keeps an actual unresolved discovery frontier explicit after source authentication", async () => {
  const original = nesCodeDiscoveryReportSchema.parse(
      source().normalized_result,
    ),
    bytes = Buffer.alloc(original.artifact.bytes);
  bytes.set(original.header.header);
  // One actual indirect JMP reads an unknown RAM pointer and cannot select a target.
  bytes.set([0x6c, 0x00, 0x00], original.header.prgRom.offset);
  const input = discoverNesCodeInputSchema.parse({
      path: original.artifact.path,
      initial: { mapper: 0 },
      roots: [0x8000],
    }),
    discovery = await discoverNesCode(
      original.header,
      bytes.subarray(original.header.prgRom.offset),
      input,
    );
  if (discovery.status !== "derived") throw new Error(discovery.reason);
  expect(discovery.frontiers.length).toBeGreaterThan(0);
  const artifact = {
      ...original.artifact,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
    parent = createEvidence(
      { path: artifact.path, sha256: artifact.sha256, format: "nes" },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "discover_nes_code",
        parameters: input,
        result: nesCodeDiscoveryReportSchema.parse({
          ...original,
          artifact,
          code_discovery: discovery,
        }),
      },
    ),
    result = analyzeCartridgeGameplayValidated({ source: parent });
  if (!result.ok) throw result.error;
  expect(result.value.normalized_result).toMatchObject({
    coverage: {
      source_termination: discovery.termination,
      frontier_refs: discovery.frontiers.map(
        (_, position) => `/code_discovery/frontiers/${position}`,
      ),
      whole_game_rules_complete: false,
    },
  });
});

it("commits caller games and preserves unverified meanings identically for inline and retained source Evidence", async () => {
  const { parent, game } = await interpretedSource();
  const inline = analyzeCartridgeGameplayValidated({
      source: parent,
      games: [game],
    }),
    retained = analyzeCartridgeGameplayValidated(
      {
        source: { kind: "retained-evidence", evidence_id: parent.evidence_id },
        games: [game],
      },
      () => parent,
    );
  if (!inline.ok) throw inline.error;
  if (!retained.ok) throw retained.error;
  expect(inline.value).toEqual(retained.value);
  expect(inline.value.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games: [game],
  });
  expect(inline.value.confidence).toBe("inferred");
  const report = cartridgeGameplayReportSchema.parse(
    inline.value.normalized_result,
  );
  expect(report.game_drafts).toContainEqual(
    expect.objectContaining({
      game_id: game.id,
      identity: "caller-defined",
      interpretation_origin: "caller",
      meaning_verification: "unverified",
      whole_game_rules_complete: false,
    }),
  );
  const meanings = report.game_drafts
    .flatMap((draft) => draft.statements)
    .filter((statement) => statement.basis === "caller-interpretation");
  expect(meanings.length).toBeGreaterThan(0);
  for (const statement of meanings)
    expect(statement.verification).toBe("unverified-meaning");
  for (const variable of report.state_variables)
    expect(variable.semantic_role).toBeNull();
  const explicitEmpty = analyzeCartridgeGameplayValidated({
    source: parent,
    games: [],
  });
  if (!explicitEmpty.ok) throw explicitEmpty.error;
  expect(explicitEmpty.value.parameters).toEqual({
    source_evidence_id: parent.evidence_id,
    games: [],
  });
  expect(explicitEmpty.value.confidence).toBe("derived");
});

it("rejects duplicate, dangling, out-of-scope and mismatched caller anchors without changing source identity", async () => {
  const { parent, game, clues, point, fixture } = await interpretedSource();
  const cases: GameplayGameInput[][] = [[game, structuredClone(game)]];
  const mutate = (change: (copy: GameplayGameInput) => void) => {
    const copy = structuredClone(game);
    change(copy);
    cases.push([copy]);
  };
  mutate((copy) => {
    copy.variables[0]!.id = copy.controls[0]!.id;
  });
  mutate((copy) => {
    copy.controls.push({ ...copy.controls[0]!, id: "duplicate-control" });
  });
  mutate((copy) => {
    copy.entry_point_ids = ["not-a-discovery-point"];
  });
  mutate((copy) => {
    copy.controls[0]!.access_ref = "/code_discovery/data_references/999999";
  });
  mutate((copy) => {
    copy.controls[0]!.access_ref = clues.state_variables[0]!.write_refs[0]!;
  });
  mutate((copy) => {
    copy.variables[0]!.address = 0x7ff;
  });
  mutate((copy) => {
    copy.variables[0]!.space = "snes-wram";
  });
  mutate((copy) => {
    copy.variables[0]!.at_point_ids = [point(fixture.addresses.input_read).id];
  });
  mutate((copy) => {
    copy.entry_point_ids = [point(fixture.addresses.return).id];
  });
  mutate((copy) => {
    copy.variables.push({
      ...structuredClone(copy.variables[0]!),
      id: "conflicting-label",
    });
  });
  mutate((copy) => {
    copy.outcomes[0]!.edge_ref = "/code_discovery/nodes/0";
  });
  const stack = clues.memory_accesses.find(
    (access) => access.purpose === "stack" && access.address !== null,
  );
  if (stack?.address === null || stack === undefined)
    throw new Error("Missing actual stack-only access");
  const stackOnly = structuredClone(game);
  stackOnly.entry_point_ids = [stack.point_id];
  stackOnly.controls = [];
  stackOnly.outcomes = [];
  stackOnly.objective = null;
  stackOnly.variables[0] = {
    ...stackOnly.variables[0]!,
    address: stack.address,
    at_point_ids: [stack.point_id],
  };
  cases.push([stackOnly]);
  for (const ref of [
    "/code_discovery/__proto__",
    "/code_discovery/nodes/length",
    "/code_discovery/nodes/01",
    "/code_discovery/~2invalid",
    "/code_discovery/absent",
  ])
    mutate((copy) => {
      copy.objective!.source_refs = [ref];
    });
  for (const games of cases) {
    const result = analyzeCartridgeGameplayValidated({ source: parent, games });
    expect(result).toMatchObject({
      ok: false,
      error: { _tag: "AnalysisInputError" },
    });
  }
  const shared = structuredClone(game);
  shared.id = "second-caller-game";
  const allowed = analyzeCartridgeGameplayValidated({
    source: parent,
    games: [game, shared],
  });
  if (!allowed.ok) throw allowed.error;
  expect(allowed.value.evidence_links).toEqual([parent.evidence_id]);
  const splitMask = structuredClone(game);
  splitMask.controls.push({
    ...splitMask.controls[0]!,
    id: "other-bit",
    mask: 2,
  });
  const differentBits = analyzeCartridgeGameplayValidated({
    source: parent,
    games: [splitMask],
  });
  if (!differentBits.ok) throw differentBits.error;
});
