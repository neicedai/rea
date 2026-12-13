import { createHash } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import { createEvidence, type Evidence } from "../evidence.js";
import type { NesControllerUpdate } from "../nesControllerUpdates.js";
import { nesCodeTraceReportSchema, type NesCodePath } from "../nesCodeTrace.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import type { GameplayComparisonScenario } from "./gameplayComparison.js";
import { gameplayComparisonAssumptions } from "./gameplayComparisonAssumptions.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

type Report = GameplayComparisonScenario["report"];
const entry = nesPpuFixture().entry;
const provider = {
  id: "literal-nes",
  name: "Literal conditional source",
  version: "1",
};
const controllers = {
  model: "standard-controllers",
  buttons: [0, 0],
  strobe: true,
  dma_reads: "absent",
  oam_dma_pending: { status: "none" },
  next_event_index: 1000,
};
function rows(
  buttons: NesControllerUpdate["buttons"] = 0,
): NesControllerUpdate[] {
  return [
    {
      before_instruction_index: 0,
      expected_address: entry,
      port: 1,
      buttons: 0,
    },
    {
      before_instruction_index: 3,
      expected_address: entry + 6,
      port: 1,
      buttons,
    },
  ];
}
function attemptedRows(): NesControllerUpdate[] {
  return [
    ...rows(),
    {
      before_instruction_index: 5,
      expected_address: entry + 11,
      port: 1,
      buttons: 1,
    },
    {
      before_instruction_index: 8,
      expected_address: entry,
      port: 1,
      buttons: 0,
    },
  ];
}
function owned(
  report: Report,
  parameters: Evidence["parameters"],
  original: Report = report,
): GameplayComparisonScenario {
  const parent = createEvidence(
    {
      path: report.artifact.path,
      sha256: report.artifact.sha256,
      format: "nes",
      architecture: "6502",
    },
    provider,
    {
      operation: "trace_nes_code",
      parameters,
      result: original,
      confidence: "derived",
    },
  );
  return { parent, report, source: adaptNesTraceGameplaySource(report) };
}
async function scenario(
  updates?: NesControllerUpdate[],
  budget = 32,
  extra: Record<string, unknown> = {},
  program: readonly number[] = [
    0xad, 0x16, 0x40, 0x85, 0x10, 0xea, 0xad, 0x16, 0x40, 0x85, 0x11, 0x02,
  ],
): Promise<GameplayComparisonScenario> {
  const fixture = nesPpuFixture(program),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      {
        path: "/literal/comparison-controller-updates.nes",
        initial: { mapper: 0 },
        entry: fixture.entry,
        initial_controllers: controllers,
        ...(updates === undefined ? {} : { controller_updates: updates }),
        max_instructions: budget,
        ...extra,
      },
    ),
    report = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal source derivation; controller schedules are assumptions, not observed play.",
      ],
    });
  return owned(report, derived.input);
}
function trace(report: Report): NesCodePath {
  if (report.code_trace.status !== "derived")
    throw new Error("Expected literal derived trace");
  return report.code_trace;
}
function coverage(report: Report) {
  const result = trace(report).controller_updates;
  if (result === undefined)
    throw new Error("Expected original schedule coverage");
  return result;
}
function changed(
  base: GameplayComparisonScenario,
  edit: (raw: Report, parameters: Evidence["parameters"]) => void,
  reparse = false,
) {
  const raw = structuredClone(base.report),
    parameters = structuredClone(base.parent.parameters);
  edit(raw, parameters);
  // The comparison must inspect the parent's original JSON, even when a parsed view is still complete.
  return owned(
    reparse ? nesCodeTraceReportSchema.parse(raw) : base.report,
    parameters,
    raw,
  );
}
function mapper(report: Report) {
  const result = trace(report).mapper_trace;
  if (
    result.status !== "derived" ||
    !("controller_trace" in result) ||
    result.controller_trace === null
  )
    throw new Error("Expected original controller event replay");
  return result;
}
let zero: GameplayComparisonScenario,
  omitted: GameplayComparisonScenario,
  empty: GameplayComparisonScenario,
  frontier: GameplayComparisonScenario,
  pending: GameplayComparisonScenario,
  busFrontier: GameplayComparisonScenario;
beforeAll(async () => {
  [zero, omitted, empty, frontier, pending, busFrontier] = await Promise.all([
    scenario(rows()),
    scenario(),
    scenario([]),
    scenario(attemptedRows()),
    scenario(rows(), 3),
    scenario(attemptedRows(), 32, {
      initial_cpu_bus: { model: "nmos-6502-bus", dma_reads: "absent" },
    }),
  ]);
});

it("classifies full, partial and null button changes at identical original anchors as controller-only conditions", async () => {
  const alternatives = await Promise.all([
    scenario(rows(1)),
    scenario(rows({ mask: 1, value: 1 })),
    scenario(rows(null)),
  ]);
  for (const right of alternatives) {
    const result = gameplayComparisonAssumptions(zero, right);
    expect(result.basis).toBe("controller-buttons-only");
    expect(result.parameters_complete).toEqual({ left: true, right: true });
    expect(result.differences.map((item) => item.path)).toEqual([
      "/controller_updates/1/buttons",
    ]);
    const read = trace(right.report).instructions[3]!.data_reads[0]!;
    expect(read.mapper_origins).toContainEqual(
      expect.objectContaining({
        kind: "standard-controller",
        live: expect.objectContaining({
          origin: { kind: "buttons-event", port: 1, index: 1002 },
        }),
      }),
    );
  }
  const [partialLeft, partialRight] = await Promise.all([
    scenario(rows({ mask: 3, value: 1 })),
    scenario(rows({ mask: 1, value: 0 })),
  ]);
  const partial = gameplayComparisonAssumptions(partialLeft, partialRight);
  expect(partial.basis).toBe("controller-buttons-only");
  expect(partial.differences.map((item) => item.path)).toEqual([
    "/controller_updates/1/buttons/mask",
    "/controller_updates/1/buttons/value",
  ]);
});

it("keeps changed instruction positions, expected addresses, ports and row inventories mixed", async () => {
  const moved = rows(),
    wrongAddress = rows(),
    otherPort = rows();
  moved[1] = {
    ...moved[1]!,
    before_instruction_index: 2,
    expected_address: entry + 5,
  };
  wrongAddress[1]!.expected_address++;
  otherPort[1]!.port = 2;
  const alternatives = await Promise.all([
    scenario(moved),
    scenario(wrongAddress),
    scenario(otherPort),
    scenario(rows().slice(0, 1)),
    scenario([]),
  ]);
  for (const right of alternatives)
    expect(gameplayComparisonAssumptions(zero, right).basis).toBe(
      "mixed-assumptions",
    );
  expect(trace(alternatives[1]!.report).stop.reason).toBe(
    "controller-update-mismatch",
  );
});

it("retains raw absence versus explicit empty selection without parser-supplied schedule facts", () => {
  expect(omitted.parent.parameters).not.toHaveProperty("controller_updates");
  expect(empty.parent.parameters.controller_updates).toEqual([]);
  expect(trace(omitted.report)).not.toHaveProperty("controller_updates");
  expect(trace(empty.report).controller_updates).toEqual({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 0 },
  });
  const result = gameplayComparisonAssumptions(omitted, empty);
  expect(result.basis).toBe("mixed-assumptions");
  expect(result.parameters_complete).toEqual({ left: true, right: true });
  expect(result.differences).toContainEqual({
    path: "/controller_updates",
    left: { present: false },
    right: { present: true, value: [] },
  });
});

it("requires original coverage presence, a complete original prefix and the exact pending partition", () => {
  const edits: ((raw: Report, parameters: Evidence["parameters"]) => void)[] = [
    (raw) => {
      delete trace(raw).controller_updates;
    },
    (raw) => {
      coverage(raw).applied[0]!.update_index = 1;
    },
    (raw) => {
      coverage(raw).pending.count++;
    },
    (raw) => {
      coverage(raw).pending.start--;
    },
    (raw) => {
      const value = coverage(raw),
        last = value.applied.pop()!;
      value.frontier = [
        {
          update_index: last.update_index,
          before_instruction_index: last.before_instruction_index,
        },
      ];
    },
    (_raw, parameters) => {
      delete parameters.controller_updates;
    },
    (_raw, parameters) => {
      const values = parameters.controller_updates;
      if (!Array.isArray(values)) throw new Error("Expected raw caller rows");
      const first = values[0];
      if (first === null || typeof first !== "object" || Array.isArray(first))
        throw new Error("Expected raw caller row");
      delete first.buttons;
    },
  ];
  for (const edit of edits) {
    const right = changed(zero, edit),
      result = gameplayComparisonAssumptions(zero, right);
    expect(right.report).toBe(zero.report);
    expect(result.basis).toBe("unknown");
    expect(result.boundaries.join(" ")).toContain("controller_updates");
  }
  const inventedEmpty = changed(omitted, (raw) => {
    trace(raw).controller_updates = {
      applied: [],
      frontier: [],
      pending: { start: 0, count: 0 },
    };
  });
  expect(gameplayComparisonAssumptions(omitted, inventedEmpty).basis).toBe(
    "unknown",
  );
});

it("checks original event payload and original instruction identity and range instead of a convenient parsed view", () => {
  const edits: ((raw: Report) => void)[] = [
    (raw) => {
      const mapper = trace(raw).mapper_trace;
      if (mapper.status !== "derived")
        throw new Error("Expected original mapper replay");
      const step = mapper.steps[coverage(raw).applied[0]!.mapper_event_index];
      if (
        step === undefined ||
        !("event" in step) ||
        step.event.kind !== "controller-buttons"
      )
        throw new Error("Expected original external button event");
      step.event.buttons = 1;
    },
    (raw) => {
      trace(raw).instructions[0]!.address++;
    },
    (raw) => {
      const instruction = trace(raw).instructions[0]!;
      if (!("mapper_event_range" in instruction))
        throw new Error("Expected original event owner");
      instruction.mapper_event_range.count = 0;
    },
    (raw) => {
      coverage(raw).applied[0]!.mapper_event_index++;
    },
  ];
  for (const edit of edits) {
    const right = changed(zero, edit);
    expect(right.report).toBe(zero.report);
    expect(gameplayComparisonAssumptions(zero, right).basis).toBe("unknown");
  }
});

it("retains genuine frontier and unvisited pending rows as qualified assumptions without inventing applications", () => {
  expect(coverage(frontier.report)).toMatchObject({
    frontier: [{ update_index: 2, before_instruction_index: 5 }],
    pending: { start: 3, count: 1 },
  });
  expect(coverage(pending.report)).toMatchObject({
    applied: [{ update_index: 0, before_instruction_index: 0 }],
    frontier: [],
    pending: { start: 1, count: 1 },
  });
  expect(gameplayComparisonAssumptions(frontier, frontier).basis).toBe(
    "same-assumptions",
  );
  expect(gameplayComparisonAssumptions(pending, pending).basis).toBe(
    "same-assumptions",
  );
  expect(gameplayComparisonAssumptions(busFrontier, busFrontier).basis).toBe(
    "same-assumptions",
  );
});

it("rejects extra or undeclared committed controller events even with a matching parsed convenience view", () => {
  const edits: ((raw: Report, parameters: Evidence["parameters"]) => void)[] = [
    (raw) => {
      const value = mapper(raw),
        duplicate = structuredClone(value.steps[0]!);
      duplicate.index = value.steps.length;
      (value.steps as unknown[]).push(duplicate);
    },
    (raw, parameters) => {
      parameters.controller_updates = [];
      trace(raw).controller_updates = {
        applied: [],
        frontier: [],
        pending: { start: 0, count: 0 },
      };
    },
    (raw, parameters) => {
      delete parameters.controller_updates;
      delete trace(raw).controller_updates;
    },
  ];
  for (const edit of edits) {
    const right = changed(zero, edit, true);
    expect(gameplayComparisonAssumptions(zero, right).basis).toBe("unknown");
  }
});

it("rejects fabricated frontier partitions and missing, extra or wrong-port original controller frontier operations", () => {
  const moved = changed(
    frontier,
    (raw) => {
      const value = coverage(raw);
      value.frontier = [];
      value.pending = { start: 2, count: 2 };
    },
    true,
  );
  const invented = changed(
    pending,
    (raw) => {
      const value = coverage(raw);
      value.frontier = [{ update_index: 1, before_instruction_index: 3 }];
      value.pending = { start: 2, count: 0 };
    },
    true,
  );
  for (const right of [moved, invented])
    expect(gameplayComparisonAssumptions(right, right).basis).toBe("unknown");
  const edits: ((raw: Report) => void)[] = [
    (raw) => {
      const state = mapper(raw).controller_trace!;
      state.frontier = state.frontier.filter(
        (item) => item.kind !== "controller-buttons",
      );
    },
    (raw) => {
      const state = mapper(raw).controller_trace!;
      state.frontier.push(
        structuredClone(
          state.frontier.find((item) => item.kind === "controller-buttons")!,
        ),
      );
    },
    (raw) => {
      mapper(raw).controller_trace!.frontier.find(
        (item) => item.kind === "controller-buttons",
      )!.port = 2;
    },
  ];
  for (const edit of edits) {
    const right = changed(frontier, edit, true);
    expect(gameplayComparisonAssumptions(right, right).basis).toBe("unknown");
  }
});

it("binds staged button values to the original bus frontier payload when that phase is retained", () => {
  for (const mode of ["changed", "missing", "extra"] as const) {
    const right = changed(
      busFrontier,
      (raw) => {
        const stop = trace(raw).stop;
        if (!("cpu_bus_frontier" in stop))
          throw new Error("Expected original bus frontier");
        const events = stop.cpu_bus_frontier.mapper_events,
          event = events.find((item) => item.kind === "controller-buttons");
        if (event?.kind !== "controller-buttons")
          throw new Error("Expected staged controller input");
        if (mode === "changed") event.buttons = 0;
        else if (mode === "missing")
          stop.cpu_bus_frontier.mapper_events = events.filter(
            (item) => item.kind !== "controller-buttons",
          );
        else events.push(structuredClone(event));
      },
      true,
    );
    expect(gameplayComparisonAssumptions(right, right).basis).toBe("unknown");
  }
});

it("accepts genuinely pending updates when interrupt uncertainty or an incomplete DMA precedes the staging boundary", async () => {
  const boundaryRows = rows().slice(0, 1),
    bus = { model: "nmos-6502-bus", dma_reads: "absent" },
    [irq, dma] = await Promise.all([
      scenario(boundaryRows, 32, {
        initial_cpu_bus: bus,
        initial_interrupts: {
          model: "nmos-6502-interrupts",
          external_irq: false,
          pending_irq: null,
          pending_nmi: false,
          nmi_edges: "absent",
        },
      }),
      scenario(boundaryRows, 32, {
        initial_cpu_bus: bus,
        initial_cpu_dma: {
          model: "oam-cpu-dma",
          region: "ntsc",
          cpu_phase: "get",
        },
        initial_ppu: nesPpuFixtureState({
          oam: {
            ...nesPpuFixtureOam(),
            dma_pending: { status: "pending", page: 0x82 },
          },
        }),
        initial_controllers: {
          ...controllers,
          oam_dma_pending: { status: "pending", page: 0x82 },
        },
        max_oam_dma_source_bytes: 0,
      }),
    ]);
  expect(trace(irq.report).stop.reason).toBe("interrupt-uncertain");
  expect(trace(dma.report).stop.reason).toBe("oam-dma-source-budget");
  for (const selected of [irq, dma]) {
    expect(coverage(selected.report)).toEqual({
      applied: [],
      frontier: [],
      pending: { start: 0, count: 1 },
    });
    expect(gameplayComparisonAssumptions(selected, selected).basis).toBe(
      "same-assumptions",
    );
  }
});

it("retains legacy write-only mapper traces without controller updates as the same supplied assumptions", async () => {
  const fixture = nesPpuFixture([0xa9, 0, 0x8d, 0, 0x80, 0x02]),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      {
        path: "/literal/legacy-mapper-write.nes",
        initial: { mapper: 0 },
        entry: fixture.entry,
      },
    ),
    report = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal mapper source writes; no controller schedule or observed play.",
      ],
    }),
    selected = owned(report, derived.input),
    mapped = trace(report).mapper_trace;
  if (mapped.status !== "derived") throw new Error(mapped.reason);
  expect(mapped.steps[0]).toMatchObject({
    write: { address: 0x8000, value: 0 },
  });
  expect(mapped.steps[0]).not.toHaveProperty("event");
  expect(selected.parent.parameters).not.toHaveProperty("controller_updates");
  expect(gameplayComparisonAssumptions(selected, selected).basis).toBe(
    "same-assumptions",
  );
});

function semanticDma() {
  return {
    initial_ppu: nesPpuFixtureState({
      oam: {
        ...nesPpuFixtureOam(),
        dma_pending: { status: "pending", page: 0x82 },
      },
    }),
    initial_controllers: {
      ...controllers,
      oam_dma_pending: { status: "pending", page: 0x82 },
    },
  };
}

it("qualifies an applied controller group after the actual semantic OAM prelude within its instruction range", async () => {
  const updates = [{ ...rows()[0]!, buttons: 1 }],
    selected = await scenario(updates, 1, semanticDma()),
    result = trace(selected.report),
    instruction = result.instructions[0]!,
    application = coverage(selected.report).applied[0]!;
  expect(selected.parent.parameters.initial_cpu_bus).toBeNull();
  expect(result.stop.reason).toBe("instruction-budget");
  expect(instruction).toHaveProperty("oam_dma_reads.length", 256);
  if (!("mapper_event_range" in instruction))
    throw new Error("Expected source instruction event range");
  expect(application.mapper_event_index).toBe(
    instruction.mapper_event_range.start + 1,
  );
  expect(mapper(selected.report).steps.slice(0, 3)).toMatchObject([
    { event: { kind: "oam-dma" } },
    { event: { kind: "controller-buttons", port: 1, buttons: 1 } },
    { event: { kind: "cpu-read", address: 0x4016 } },
  ]);
  expect(instruction.data_reads[0]!.mapper_origins).toContainEqual(
    expect.objectContaining({
      kind: "standard-controller",
      live: expect.objectContaining({
        origin: {
          kind: "buttons-event",
          port: 1,
          index: controllers.next_event_index + application.mapper_event_index,
        },
      }),
    }),
  );
  expect(gameplayComparisonAssumptions(selected, selected).basis).toBe(
    "same-assumptions",
  );
});

it("keeps a failed semantic DMA instruction group in the frontier and a DMA-budget-blocked group pending", async () => {
  const updates = [{ ...rows()[0]!, buttons: 1 }],
    [attempted, blocked] = await Promise.all([
      scenario(updates, 32, semanticDma(), [0x02]),
      scenario(updates, 32, {
        ...semanticDma(),
        max_oam_dma_source_bytes: 0,
      }),
    ]),
    stopped = trace(attempted.report),
    operations = mapper(attempted.report).controller_trace!.frontier;
  expect(stopped.instructions).toEqual([]);
  expect(stopped.stop.reason).toBe("unsupported-opcode");
  expect(stopped.stop).toHaveProperty("oam_dma_reads.length", 256);
  expect(coverage(attempted.report)).toEqual({
    applied: [],
    frontier: [{ update_index: 0, before_instruction_index: 0 }],
    pending: { start: 1, count: 0 },
  });
  expect(operations.slice(0, 2)).toMatchObject([
    { kind: "oam-dma" },
    { kind: "controller-buttons", port: 1 },
  ]);
  expect(mapper(attempted.report).controller_trace!.final.buttons).toEqual([
    0, 0,
  ]);
  expect(trace(blocked.report).stop.reason).toBe("oam-dma-source-budget");
  expect(coverage(blocked.report)).toEqual({
    applied: [],
    frontier: [],
    pending: { start: 0, count: 1 },
  });
  for (const selected of [attempted, blocked])
    expect(gameplayComparisonAssumptions(selected, selected).basis).toBe(
      "same-assumptions",
    );
});
