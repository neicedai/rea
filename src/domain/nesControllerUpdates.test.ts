import { Ajv2020 } from "ajv/dist/2020.js";
import { beforeAll, expect, it } from "vitest";
import { z } from "zod";
import {
  nesControllerUpdatesSchema,
  nesControllerUpdatesTraceSchema,
  type NesControllerUpdatesTrace,
} from "./nesControllerUpdates.js";
import {
  nesCodeTraceSchema,
  traceNesCodeInputSchema,
  type NesCodePath,
} from "./nesCodeTrace.js";
import { exploreNesCodeInputSchema } from "./nesCodeExploration.js";
import { nesPpuFixture } from "./nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "./nesSource.fixture.js";

const updates = [
  {
    before_instruction_index: 0,
    expected_address: 0x8000,
    port: 1,
    buttons: 1,
  },
  {
    before_instruction_index: 0,
    expected_address: 0x8000,
    port: 1,
    buttons: 0,
  },
  {
    before_instruction_index: 0,
    expected_address: 0x8000,
    port: 2,
    buttons: { mask: 1, value: 1 },
  },
  {
    before_instruction_index: 10,
    expected_address: 0x8005,
    port: 2,
    buttons: null,
  },
];
const empty = { applied: [], frontier: [], pending: { start: 0, count: 0 } };
function coverage(): NesControllerUpdatesTrace {
  return {
    applied: [
      { update_index: 0, before_instruction_index: 0, mapper_event_index: 10 },
      { update_index: 1, before_instruction_index: 0, mapper_event_index: 11 },
    ],
    frontier: [
      { update_index: 2, before_instruction_index: 5 },
      { update_index: 3, before_instruction_index: 5 },
    ],
    pending: { start: 4, count: 2 },
  };
}
let original: NesCodePath;
beforeAll(async () => {
  const fixture = nesPpuFixture([0xea, 0x02]),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      {
        path: "/literal/no-controller-schedule.nes",
        initial: { mapper: 0 },
        entry: fixture.entry,
      },
    );
  original = derived.trace;
});

it("preserves repeated ports, original order, explicit unknowns and partial button facts", () => {
  expect(nesControllerUpdatesSchema.parse(updates)).toEqual(updates);
  const long = Array.from({ length: 513 }, (_, index) => ({
    before_instruction_index: index,
    expected_address: 0x8000,
    port: 1,
    buttons: index & 255,
  }));
  expect(nesControllerUpdatesSchema.parse(long)).toEqual(long);
  const invalid = [
    [updates[3], updates[0]],
    [updates[0], { ...updates[1], expected_address: 0x8001 }],
    [{ ...updates[0], before_instruction_index: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...updates[0], port: 3 }],
    [{ ...updates[0], buttons: { mask: 1, value: 2 } }],
    [{ ...updates[0], buttons: 256 }],
    [{ ...updates[0], execute: "press A" }],
  ];
  for (const input of invalid)
    expect(nesControllerUpdatesSchema.safeParse(input).success).toBe(false);
});

it("retains absence versus explicit empty schedules in trace and inherited exploration inputs", () => {
  const input = { path: "/game.nes", initial: { mapper: 0 } };
  for (const schema of [traceNesCodeInputSchema, exploreNesCodeInputSchema]) {
    expect(Object.hasOwn(schema.parse(input), "controller_updates")).toBe(
      false,
    );
    expect(
      schema.safeParse({ ...input, controller_updates: undefined }).success,
    ).toBe(false);
    expect(
      schema.parse({ ...input, controller_updates: [] }).controller_updates,
    ).toEqual([]);
    const selected = schema.parse({ ...input, controller_updates: updates });
    expect(selected.controller_updates).toEqual(updates);
    expect(selected.initial_controllers).toBeNull();
  }
});

it("keeps committed applications, an attempted whole group and the pending original range distinct", () => {
  for (const trace of [
    empty,
    coverage(),
    { applied: [], frontier: [], pending: { start: 0, count: 6 } },
    {
      applied: [],
      frontier: [{ update_index: 0, before_instruction_index: 0 }],
      pending: { start: 1, count: 2 },
    },
  ])
    expect(nesControllerUpdatesTraceSchema.parse(trace)).toEqual(trace);
  const edits: ((trace: NesControllerUpdatesTrace) => void)[] = [
    (trace) => {
      trace.applied[1]!.update_index = 2;
    },
    (trace) => {
      trace.applied[1]!.mapper_event_index = 10;
    },
    (trace) => {
      trace.applied[0]!.before_instruction_index = 1;
    },
    (trace) => {
      trace.frontier[1]!.before_instruction_index = 6;
    },
    (trace) => {
      trace.frontier[0]!.update_index = 4;
    },
    (trace) => {
      trace.frontier.forEach((item) => {
        item.before_instruction_index = 0;
      });
    },
    (trace) => {
      trace.pending.start = 3;
    },
    (trace) => {
      trace.pending.count = Number.MAX_SAFE_INTEGER;
    },
  ];
  for (const edit of edits) {
    const invalid = coverage();
    edit(invalid);
    expect(nesControllerUpdatesTraceSchema.safeParse(invalid).success).toBe(
      false,
    );
  }
});

it("adds optional trace coverage and the precise mismatch stop without filling old reports", () => {
  expect(
    Object.hasOwn(nesCodeTraceSchema.parse(original), "controller_updates"),
  ).toBe(false);
  expect(
    nesCodeTraceSchema.safeParse({
      ...original,
      controller_updates: undefined,
    }).success,
  ).toBe(false);
  const selected = { ...original, controller_updates: empty };
  expect(nesCodeTraceSchema.parse(selected)).toEqual(selected);
  const mismatch = {
    ...selected,
    stop: { ...original.stop, reason: "controller-update-mismatch" },
  };
  expect(nesCodeTraceSchema.parse(mismatch)).toEqual(mismatch);
  expect(
    nesCodeTraceSchema.safeParse({
      ...selected,
      controller_updates: {
        ...empty,
        applied: [
          {
            update_index: 1,
            before_instruction_index: 0,
            mapper_event_index: 0,
          },
        ],
      },
    }).success,
  ).toBe(false);
});

it("converts strict schedule and coverage contracts to valid draft-2020-12 schemas without defaults or a count cap", () => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false }),
    inputWire = z.toJSONSchema(nesControllerUpdatesSchema),
    outputWire = z.toJSONSchema(nesControllerUpdatesTraceSchema),
    validateInput = ajv.compile(inputWire),
    validateOutput = ajv.compile(outputWire);
  expect(inputWire.$schema).toContain("2020-12");
  expect(inputWire).not.toHaveProperty("maxItems");
  expect(validateInput(updates), JSON.stringify(validateInput.errors)).toBe(
    true,
  );
  expect(
    validateOutput(coverage()),
    JSON.stringify(validateOutput.errors),
  ).toBe(true);
  expect(validateInput([{ ...updates[0], port: 3 }])).toBe(false);
  expect(validateOutput({ ...empty, observed: true })).toBe(false);
  expect(validateOutput({ ...empty, pending: { start: 0 } })).toBe(false);
  for (const schema of [traceNesCodeInputSchema, exploreNesCodeInputSchema]) {
    const wire = z.toJSONSchema(schema);
    expect(wire.required).not.toContain("controller_updates");
    expect(wire.properties?.controller_updates).not.toHaveProperty("default");
  }
});
