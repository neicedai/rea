import { beforeAll, expect, it } from "vitest";
import {
  createEvidence,
  type Evidence,
  type EvidenceProvider,
} from "../evidence.js";
import type { JsonValue } from "../jsonValue.js";
import {
  nesCodeTraceReportSchema,
  traceNesCodeInputSchema,
} from "../nesCodeTrace.js";
import { deriveNesMapperTrace } from "../nesMapperTraceDerivation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayComparisonAssumptions } from "./gameplayComparisonAssumptions.js";
import type { GameplayComparisonScenario } from "./gameplayComparison.js";
import { nesGameplayInputPairFixture } from "./nesGameplayInputPair.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

let fixture: Awaited<ReturnType<typeof nesGameplayInputPairFixture>>;
beforeAll(async () => {
  fixture = await nesGameplayInputPairFixture("both", { earlier: 0, later: 0 });
});

const provider = { id: "nes", name: "NES source analysis", version: "1.0" };
function parameters(): Evidence["parameters"] {
  return structuredClone(
    traceNesCodeInputSchema.parse({
      path: "/game.nes",
      initial: { mapper: 0 },
      cpu: { sp: 255 },
      initial_controllers: {
        model: "standard-controllers",
        buttons: [0, null],
        strobe: true,
        dma_reads: "absent",
        oam_dma_pending: { status: "none" },
      },
    }),
  );
}
function record(value: JsonValue | undefined): Record<string, JsonValue> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected a source parameter object");
  return value;
}
function scenario(
  input = parameters(),
  identity: EvidenceProvider = provider,
): GameplayComparisonScenario {
  const report = structuredClone(fixture.raw),
    parsed = traceNesCodeInputSchema.safeParse(input);
  if (report.code_trace.status !== "derived")
    throw new Error("Expected original fixture trace");
  const mapper = report.code_trace.mapper_trace;
  if (
    mapper.status !== "derived" ||
    !("controller_trace" in mapper) ||
    mapper.controller_trace === null
  )
    throw new Error("Expected original fixture controller state");
  if (parsed.success) {
    mapper.initial = parsed.data.initial;
    if (parsed.data.initial_controllers === null)
      report.code_trace.mapper_trace = deriveNesMapperTrace(
        report.header,
        parsed.data.initial,
        [],
      );
    else
      mapper.controller_trace.initial = structuredClone(
        parsed.data.initial_controllers,
      );
  }
  return ownedScenario(report, input, identity);
}
/** Authored metadata variants exercise context consistency, never certify replay feasibility. */
function ownedScenario(
  report: GameplayComparisonScenario["report"],
  input: Evidence["parameters"],
  identity: EvidenceProvider = provider,
  original: JsonValue = report,
): GameplayComparisonScenario {
  const parent = createEvidence(
    {
      path: report.artifact.path,
      format: "nes",
      sha256: report.artifact.sha256,
    },
    identity,
    {
      operation: "trace_nes_code",
      parameters: input,
      result: original,
      confidence: "derived",
    },
  );
  return { parent, report, source: adaptNesTraceGameplaySource(report) };
}
function controller(report: GameplayComparisonScenario["report"]) {
  const trace = report.code_trace;
  if (trace.status !== "derived") throw new Error("Expected original trace");
  const mapper = trace.mapper_trace;
  if (
    mapper.status !== "derived" ||
    !("controller_trace" in mapper) ||
    mapper.controller_trace === null
  )
    throw new Error("Expected retained original controller context");
  return mapper.controller_trace;
}

it("compares complete retained assumptions and keeps acquisition differences without attributing them to the model", () => {
  const left = scenario(),
    input = parameters();
  input.path = "/copy/game.nes";
  input.max_file_bytes = 999999;
  const copied = scenario(input),
    acquisition = gameplayComparisonAssumptions(left, copied);
  expect(acquisition.basis).toBe("same-assumptions");
  expect(acquisition.parameters_complete).toEqual({ left: true, right: true });
  expect(acquisition.differences.map((difference) => difference.path)).toEqual([
    "/max_file_bytes",
    "/path",
  ]);
  record(input.initial_controllers).buttons = [1, 2];
  const right = scenario(input),
    before = structuredClone([left, right]),
    comparison = gameplayComparisonAssumptions(left, right);
  expect(comparison.basis).toBe("controller-buttons-only");
  expect(comparison.model_identity).toBe("same");
  expect(comparison.differences).toEqual(
    expect.arrayContaining([
      {
        path: "/initial_controllers/buttons/0",
        left: { present: true, value: 0 },
        right: { present: true, value: 1 },
      },
      {
        path: "/initial_controllers/buttons/1",
        left: { present: true, value: null },
        right: { present: true, value: 2 },
      },
    ]),
  );
  expect([left, right]).toEqual(before);
  expect(gameplayComparisonAssumptions(left, left).differences).toEqual([]);
});

it("keeps missing top-level and nested default fields unknown instead of filling their source facts", () => {
  for (const omit of [
    (input: Evidence["parameters"]) => {
      delete input.max_instructions;
    },
    (input: Evidence["parameters"]) => {
      delete record(input.cpu).c;
    },
    (input: Evidence["parameters"]) => {
      delete record(input.initial_controllers).ports;
    },
  ]) {
    const input = parameters();
    omit(input);
    const missing = scenario(input),
      comparison = gameplayComparisonAssumptions(missing, scenario());
    expect(comparison.basis).toBe("unknown");
    expect(comparison.parameters_complete).toEqual({
      left: false,
      right: true,
    });
    expect(comparison.differences).toHaveLength(1);
    expect(comparison.differences[0]!.left).toEqual({ present: false });
    expect(gameplayComparisonAssumptions(missing, missing).basis).toBe(
      "unknown",
    );
  }
  const invalid = parameters();
  record(invalid.cpu).a = 256;
  expect(
    gameplayComparisonAssumptions(scenario(invalid), scenario())
      .parameters_complete.left,
  ).toBe(false);
});

it("classifies CPU, protocol, snapshot, budget and caller-branch differences as mixed assumptions", () => {
  for (const change of [
    (input: Evidence["parameters"]) => {
      record(input.cpu).a = 1;
    },
    (input: Evidence["parameters"]) => {
      record(input.cpu).a = 1;
      record(input.initial_controllers).buttons = [1, null];
    },
    (input: Evidence["parameters"]) => {
      record(input.initial_controllers).strobe = false;
    },
    (input: Evidence["parameters"]) => {
      record(input.initial_controllers).dma_reads = "unobserved";
    },
    (input: Evidence["parameters"]) => {
      input.max_instructions = 20;
    },
    (input: Evidence["parameters"]) => {
      input.branch_choices = [{ address: 0x8000, taken: false }];
    },
    (input: Evidence["parameters"]) => {
      const ports = record(input.initial_controllers).ports as JsonValue[];
      const reports = record(ports[0]).serial_reports as JsonValue[];
      record(reports[0]).buttons = 1;
    },
  ]) {
    const input = parameters();
    change(input);
    const comparison = gameplayComparisonAssumptions(
      scenario(),
      scenario(input),
    );
    expect(comparison.parameters_complete).toEqual({ left: true, right: true });
    expect(comparison.basis).toBe("mixed-assumptions");
  }
  const left = parameters(),
    right = parameters();
  record(left.initial_controllers).buttons = [
    { value: 0, origin: { kind: "initial-buttons", port: 1 } },
    null,
  ];
  record(right.initial_controllers).buttons = [
    { value: 1, origin: { kind: "initial-buttons", port: 1 } },
    null,
  ];
  expect(
    gameplayComparisonAssumptions(scenario(left), scenario(right)).basis,
  ).toBe("mixed-assumptions");
});

it("requires a known identical provider id and version for a controlled assumption basis", () => {
  const original = scenario();
  for (const changed of [
    { ...provider, id: "other-model" },
    { ...provider, version: "2.0" },
  ]) {
    const comparison = gameplayComparisonAssumptions(
      original,
      scenario(parameters(), changed),
    );
    expect(comparison.model_identity).toBe("different");
    expect(comparison.basis).toBe("mixed-assumptions");
  }
  const unknown = scenario(parameters(), { ...provider, version: null });
  expect(gameplayComparisonAssumptions(original, unknown)).toMatchObject({
    model_identity: "unknown",
    basis: "unknown",
  });
  expect(gameplayComparisonAssumptions(unknown, unknown).basis).toBe("unknown");
  expect(
    gameplayComparisonAssumptions(
      original,
      scenario(parameters(), { ...provider, name: "Different display" }),
    ).basis,
  ).toBe("same-assumptions");
});

it("preserves escaped unknown keys, array omissions and nulls without treating invalid parameters as complete", () => {
  const left = parameters(),
    right = parameters();
  left["extra/~"] = { "inner/~": [null, 7] };
  right["extra/~"] = { "inner/~": [0] };
  const comparison = gameplayComparisonAssumptions(
    scenario(left),
    scenario(right),
  );
  expect(comparison.basis).toBe("unknown");
  expect(comparison.differences).toEqual([
    {
      path: "/extra~1~0/inner~1~0/0",
      left: { present: true, value: null },
      right: { present: true, value: 0 },
    },
    {
      path: "/extra~1~0/inner~1~0/1",
      left: { present: true, value: 7 },
      right: { present: false },
    },
  ]);
});

it("qualifies authenticated normalized controller contradictions as unknown while preserving the original machine facts", () => {
  const left = scenario(),
    changed = structuredClone(left.report);
  controller(changed).initial.buttons[0] = 1;
  const right = ownedScenario(
      nesCodeTraceReportSchema.parse(changed),
      left.parent.parameters,
    ),
    comparison = gameplayComparisonAssumptions(left, right);
  expect(comparison.parameters_complete).toEqual({ left: true, right: true });
  expect(comparison.differences).toEqual([]);
  expect(comparison.basis).toBe("unknown");
  expect(comparison.boundaries).toContainEqual(
    expect.stringContaining(
      "右侧原始参数 /initial_controllers 与保留的原始快照 /code_trace/mapper_trace/controller_trace/initial",
    ),
  );
  expect(right.source.nodes).toEqual(left.source.nodes);
  const partial = structuredClone(left.report);
  delete (controller(partial).initial as unknown as Record<string, unknown>)
    .ports;
  const parsed = nesCodeTraceReportSchema.parse(partial);
  expect(controller(parsed).initial.ports).toEqual(
    controller(left.report).initial.ports,
  );
  expect(
    gameplayComparisonAssumptions(
      left,
      ownedScenario(parsed, left.parent.parameters, provider, partial),
    ).basis,
  ).toBe("unknown");
  const later = structuredClone(left.report);
  controller(later).initialized.buttons[0] = 2;
  controller(later).final.buttons[0] = 3;
  expect(
    gameplayComparisonAssumptions(
      left,
      ownedScenario(
        nesCodeTraceReportSchema.parse(later),
        left.parent.parameters,
      ),
    ).basis,
  ).toBe("same-assumptions");
});

it("leaves selected models with missing original snapshots unknown and rejects a retained model selected as null", () => {
  const left = scenario(),
    missing = structuredClone(left.report);
  if (missing.code_trace.status !== "derived")
    throw new Error("Expected original trace");
  missing.code_trace.mapper_trace = {
    status: "unsupported",
    reason: "Original model context unavailable",
  };
  const right = ownedScenario(
      nesCodeTraceReportSchema.parse(missing),
      left.parent.parameters,
    ),
    comparison = gameplayComparisonAssumptions(left, right);
  expect(comparison.basis).toBe("unknown");
  expect(comparison.differences).toEqual([]);
  expect(comparison.boundaries).toContainEqual(
    expect.stringContaining("/controller_trace/initial"),
  );
  expect(right.source.nodes).toEqual(left.source.nodes);
  const input = parameters();
  input.initial_controllers = null;
  expect(
    gameplayComparisonAssumptions(left, ownedScenario(left.report, input))
      .basis,
  ).toBe("unknown");
});

it("accepts ordinary absent optional facets selected as null without requiring fictional CPU snapshots", async () => {
  const value = await nesStateChangeFixture([0x60], "trace");
  if (!("code_trace" in value.raw))
    throw new Error("Expected original trace report");
  const input = traceNesCodeInputSchema.parse({
      path: value.raw.artifact.path,
      initial: { mapper: 0 },
      max_instructions: 64,
    }),
    original = ownedScenario(value.raw, input);
  expect(gameplayComparisonAssumptions(original, original)).toMatchObject({
    basis: "same-assumptions",
    parameters_complete: { left: true, right: true },
  });
  const failure = new Error("Context walk cancelled");
  let phase = "";
  expect(() =>
    gameplayComparisonAssumptions(
      original,
      original,
      {
        reserve(_bytes, current) {
          phase = current;
        },
      },
      () => {
        if (phase === "comparison-context-value-pair") throw failure;
      },
    ),
  ).toThrow(failure);
});

it("admits large input copies before parsing and checks cancellation during both preflight and the difference walk", () => {
  const input = parameters();
  input.path = `/${"x".repeat(50000)}.nes`;
  const original = scenario(input),
    failure = new Error("Measured capacity exhausted"),
    allocation: GameplayAllocation = {
      reserve(bytes, phase) {
        if (phase === "comparison-assumptions-parse" && bytes > 100000)
          throw failure;
      },
    };
  expect(() =>
    gameplayComparisonAssumptions(original, scenario(), allocation),
  ).toThrow(failure);
  const cancelled = new Error("Cancelled"),
    left = scenario(),
    right = scenario();
  expect(() =>
    gameplayComparisonAssumptions(left, right, undefined, () => {
      throw cancelled;
    }),
  ).toThrow(cancelled);
  let phase = "";
  const tracked: GameplayAllocation = {
    reserve(_bytes, current) {
      phase = current;
    },
  };
  expect(() =>
    gameplayComparisonAssumptions(left, right, tracked, () => {
      if (phase === "comparison-assumptions-walk") throw cancelled;
    }),
  ).toThrow(cancelled);
});
