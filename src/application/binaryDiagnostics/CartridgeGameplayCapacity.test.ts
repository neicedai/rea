import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import { adaptNesTraceGameplaySource } from "../../domain/gameplay/nesTraceGameplaySource.js";
import type { GameplayGameInput } from "../../domain/gameplay/gameplayExplanation.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";
import { createGameplayAllocation } from "./GameplayAllocation.js";
import {
  cartridgeGameplayCapacityFixture,
  type CartridgeGameplayCapacityKind,
} from "./CartridgeGameplayCapacity.fixture.js";

type Fixture = Awaited<ReturnType<typeof cartridgeGameplayCapacityFixture>>;
const fixtures = new Map<string, Promise<Fixture>>();
function fixture(kind: CartridgeGameplayCapacityKind, count: 64 | 128 | 256) {
  const key = `${kind}:${count}`;
  let result = fixtures.get(key);
  if (result === undefined) {
    result = cartridgeGameplayCapacityFixture(kind, count);
    fixtures.set(key, result);
  }
  return result;
}
function sourceFacts(original: Fixture) {
  let reserved_bytes = 0;
  const source = adaptNesTraceGameplaySource(original.raw, {
      reserve(bytes) {
        reserved_bytes += bytes;
      },
    }),
    links =
      original.kind === "single"
        ? (source.input_bit_links ?? [])
        : (source.input_pair_links ?? []);
  return {
    source,
    links,
    reserved_bytes,
    total_refs: links.reduce(
      (total, link) => total + link.source_refs.length,
      0,
    ),
    max_refs: Math.max(...links.map((link) => link.source_refs.length)),
  };
}

for (const kind of ["single", "pair"] as const)
  it(`retains complete ${kind} provenance while measuring quadratic reference expansion on small real traces`, async () => {
    const measurements = [];
    for (const count of [64, 128, 256] as const) {
      const original = await fixture(kind, count),
        trace = original.raw.code_trace;
      if (trace.status !== "derived") throw new Error(trace.reason);
      expect(trace.instructions).toHaveLength(
        original.request.max_instructions,
      );
      expect(trace.stop.reason).toBe("instruction-budget");
      expect(trace.stop.address).toBe(original.loop_address);
      expect(trace.branch_choices_used).toBe(0);
      expect(original.parent.parameters.max_instructions).toBe(
        original.request.max_instructions,
      );
      expect(original.parent.normalized_result).toEqual(original.raw);
      const writes = trace.instructions.filter(
        (instruction) => instruction.address === original.write_address,
      );
      expect(writes).toHaveLength(count);
      expect(
        writes.every((instruction) => instruction.writes[0]?.value === 1),
      ).toBe(true);
      const measured = sourceFacts(original),
        final = measured.links.at(-1)!,
        lastWrite = writes.at(-1)!;
      expect(measured.links).toHaveLength(count + Number(kind === "pair"));
      expect(final.write_ref).toBe(
        `/code_trace/instructions/${lastWrite.index}/writes/0`,
      );
      expect(final.source_refs).toContain(final.write_ref);
      expect(final.source_refs).toContain(
        `/code_trace/instructions/${original.setup_instructions}/data_reads/0`,
      );
      if ("truth_table" in final) expect(final.truth_table).toBe(2);
      else expect(final).toMatchObject({ source_bit: 0, target_bit: 0 });
      measurements.push({
        count,
        total_refs: measured.total_refs,
        max_refs: measured.max_refs,
      });
    }
    // Output link count is linear, but retaining every growing proof is quadratic.
    // Keep these native traces small; the regression must not exhaust the process.
    for (let index = 1; index < measurements.length; index++) {
      const previous = measurements[index - 1]!,
        current = measurements[index]!;
      expect(current.total_refs / previous.total_refs).toBeGreaterThan(3);
      expect(current.total_refs / previous.total_refs).toBeLessThan(5);
      expect(current.max_refs / previous.max_refs).toBeGreaterThan(1.7);
      expect(current.max_refs / previous.max_refs).toBeLessThan(2.3);
    }
  });

it("returns a typed capacity refusal for complete original long-trace Evidence and leaves the source reusable", async () => {
  const original = await fixture("pair", 64),
    measured = sourceFacts(original),
    parentBefore = JSON.stringify(original.parent),
    romBefore = createHash("sha256").update(original.bytes).digest("hex"),
    available = Math.floor(measured.reserved_bytes / 2);
  expect(available).toBeGreaterThan(65536);
  for (const retained of [false, true]) {
    const allocation = createGameplayAllocation(() => ({
        total_available_size: available,
        heap_size_limit: measured.reserved_bytes * 4,
      })),
      input = retained
        ? {
            kind: "retained-evidence" as const,
            evidence_id: original.parent.evidence_id,
          }
        : original.parent,
      result = analyzeCartridgeGameplayValidated(
        { source: input, games: [] },
        retained
          ? (id) =>
              id === original.parent.evidence_id ? original.parent : undefined
          : undefined,
        allocation,
      );
    if (result.ok)
      throw new Error("Expected complete evidence allocation to be refused");
    expect(result.error).toBeInstanceOf(AnalysisResourceConstraintError);
    if (!(result.error instanceof AnalysisResourceConstraintError))
      throw result.error;
    expect(result.error).toMatchObject({
      operation: "analyze_cartridge_gameplay",
      resource: "memory",
      reportedLimits: {
        boundary: "cartridge-gameplay-allocation",
        available_heap_bytes: available,
      },
    });
    expect(
      result.error.reportedLimits?.projected_allocation_bytes,
    ).toBeGreaterThan(0);
    expect(
      result.error.reportedLimits?.required_headroom_bytes,
    ).toBeGreaterThan(available);
    expect("value" in result).toBe(false);
    expect(JSON.stringify(original.parent)).toBe(parentBefore);
    expect(createHash("sha256").update(original.bytes).digest("hex")).toBe(
      romBefore,
    );
  }
  const recovered = analyzeCartridgeGameplayValidated({
    source: original.parent,
    games: [],
  });
  if (!recovered.ok) throw recovered.error;
  const report = cartridgeGameplayReportSchema.parse(
    recovered.value.normalized_result,
  );
  expect(
    report.points.filter((point) => point.kind === "instruction"),
  ).toHaveLength(original.request.max_instructions);
  expect(report.input_pair_links).toHaveLength(65);
  expect(recovered.value.evidence_links).toEqual([original.parent.evidence_id]);
  expect(JSON.stringify(original.parent)).toBe(parentBefore);
  expect(createHash("sha256").update(original.bytes).digest("hex")).toBe(
    romBefore,
  );
});

it("converts a refusal inside a real source proof collector into a typed Result before producing child Evidence", async () => {
  const original = await fixture("single", 64),
    parentBefore = JSON.stringify(original.parent),
    romBefore = Buffer.from(original.bytes),
    failure = new AnalysisResourceConstraintError(
      "analyze_cartridge_gameplay",
      "memory",
      "This original source proof cannot allocate its next unique reference.",
      {
        boundary: "cartridge-gameplay-allocation",
        phase: "nes-proof-references",
      },
    );
  let proofReservations = 0,
    earlierReservations = 0;
  const result = analyzeCartridgeGameplayValidated(
    { source: original.parent, games: [] },
    undefined,
    {
      reserve(_bytes, phase) {
        if (phase === "nes-proof-references") {
          if (++proofReservations === 128) throw failure;
        } else earlierReservations++;
      },
    },
  );
  if (result.ok)
    throw new Error("Expected the source-proof allocation tripwire");
  expect(result.error).toBe(failure);
  expect(proofReservations).toBe(128);
  expect(earlierReservations).toBeGreaterThan(0);
  expect("value" in result).toBe(false);
  expect(JSON.stringify(original.parent)).toBe(parentBefore);
  expect(original.bytes).toEqual(romBefore);
});

function stateMeaningGame(original: Fixture): GameplayGameInput {
  const source = sourceFacts(original).source;
  const write = source.nodes
    .flatMap((node) => node.accesses)
    .find(
      (access) =>
        access.kind === "write" &&
        access.purpose === "data" &&
        access.space === "nes-ram" &&
        access.address !== null,
    );
  if (write === undefined || write.address === null)
    throw new Error("Missing actual state write for the allocation tripwire");
  return {
    id: "state-meaning",
    title: "Caller state meaning",
    entry_point_ids: [source.nodes[0]!.point.id],
    objective: null,
    controls: [],
    outcomes: [],
    variables: [
      {
        id: "actual-state",
        space: "nes-ram",
        address: write.address,
        label: "Caller state",
        description: "Unverified",
        at_point_ids: [write.point_id],
      },
    ],
  };
}

it("keeps graph, input and rule-summary provenance and text allocation failures inside the Result boundary", async () => {
  for (const [kind, phase] of [
    ["single", "graph-node-references"],
    ["single", "draft-input-bits"],
    ["pair", "draft-input-pairs"],
    ["pair", "draft-rule-summary-support-index"],
    ["pair", "draft-rule-summary-part-sources"],
    ["pair", "draft-rule-summary-final-part"],
    ["pair", "draft-rule-summary-parts-text"],
    ["pair", "draft-rule-summary-state-text"],
    ["pair", "draft-state-description"],
    ["pair", "draft-state-description-collections"],
    ["pair", "draft-state-meaning"],
    ["pair", "draft-rule-summary-state-uses"],
    ["pair", "draft-state-cell"],
    ["pair", "draft-state-rule-proof"],
    ["pair", "draft-state-canonical-proof"],
    ["pair", "draft-state-overview-card"],
    ["pair", "draft-verification-task"],
    ["pair", "draft-verification-task-proof"],
    ["pair", "draft-verification-navigation"],
    ["pair", "draft-verification-items"],
    ["pair", "draft-section-text-items"],
    ["pair", "draft-play-guide"],
    ["pair", "draft-play-guide-fact-indices"],
    ["pair", "draft-play-guide-owned-facts"],
    ["pair", "draft-play-guide-text"],
    ["pair", "draft-text"],
  ] as const) {
    const original = await fixture(kind, 64),
      parentBefore = JSON.stringify(original.parent),
      romBefore = Buffer.from(original.bytes),
      failure = new AnalysisResourceConstraintError(
        "analyze_cartridge_gameplay",
        "memory",
        "The next complete gameplay representation cannot fit.",
        { boundary: "cartridge-gameplay-allocation", phase },
      );
    let visited = 0;
    const result = analyzeCartridgeGameplayValidated(
      {
        source: original.parent,
        ...(phase === "draft-state-meaning"
          ? { games: [stateMeaningGame(original)] }
          : {}),
      },
      undefined,
      {
        reserve(_bytes, current) {
          if (current === phase) {
            visited++;
            throw failure;
          }
        },
      },
    );
    if (result.ok) throw new Error(`Expected the ${phase} tripwire`);
    expect(visited).toBe(1);
    expect(result.error).toBe(failure);
    expect("value" in result).toBe(false);
    expect(JSON.stringify(original.parent)).toBe(parentBefore);
    expect(original.bytes).toEqual(romBefore);
  }
});

it("admits repeated caller-label text before its first expansion and preserves the complete label when capacity is available", async () => {
  const original = await fixture("single", 64),
    source = sourceFacts(original).source,
    input = source.input_bindings![0]!,
    label = `完整调用者按键说明：${'界"\\\0'.repeat(256)}`,
    game = {
      id: "long-label",
      title: "Caller-scoped literal loop",
      entry_point_ids: [source.nodes[0]!.point.id],
      controls: [
        {
          id: "original-label",
          access_ref: input.access_ref,
          mask: 1,
          button: label,
          description: "Caller label, not an independently confirmed action.",
        },
      ],
      variables: [],
      outcomes: [],
      objective: null,
    },
    parentBefore = JSON.stringify(original.parent),
    romBefore = Buffer.from(original.bytes),
    failure = new AnalysisResourceConstraintError(
      "analyze_cartridge_gameplay",
      "memory",
      "The original caller label cannot be expanded into its first statement.",
      {
        boundary: "cartridge-gameplay-allocation",
        phase: "draft-control-label",
      },
    );
  let labelExpansions = 0,
    laterExpansions = 0;
  const refused = analyzeCartridgeGameplayValidated(
    { source: original.parent, games: [game] },
    undefined,
    {
      reserve(bytes, phase) {
        if (phase === "draft-control-label" && bytes >= label.length * 2) {
          labelExpansions++;
          throw failure;
        }
        if (phase === "draft-input-bits-text" || phase === "draft-text")
          laterExpansions++;
      },
    },
  );
  if (refused.ok)
    throw new Error("Expected the first caller-label expansion to be refused");
  expect(refused.error).toBe(failure);
  expect(labelExpansions).toBe(1);
  expect(laterExpansions).toBe(0);
  const complete = analyzeCartridgeGameplayValidated({
    source: original.parent,
    games: [game],
  });
  if (!complete.ok) throw complete.error;
  const report = cartridgeGameplayReportSchema.parse(
      complete.value.normalized_result,
    ),
    draft = report.game_drafts[0]!,
    bitStatements = draft.statements.filter((statement) =>
      statement.text.startsWith("输入位打包："),
    );
  expect(bitStatements).toHaveLength(64);
  expect(
    bitStatements.every((statement) => statement.text.includes(label)),
  ).toBe(true);
  expect(
    bitStatements.every(
      (statement) => statement.verification === "unverified-meaning",
    ),
  ).toBe(true);
  expect(draft.draft_text.split(label).length - 1).toBeGreaterThanOrEqual(64);
  expect(complete.value.parameters.games).toEqual([game]);
  expect(JSON.stringify(original.parent)).toBe(parentBefore);
  expect(original.bytes).toEqual(romBefore);
});
