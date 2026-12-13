import { beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import {
  nesGameplayCallContextSchema,
  type NesGameplayCallContext,
} from "./gameplayCallContext.js";
import { GameplayConditionalRegionIndex } from "./gameplayConditionalRegion.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

let source: GameplaySource;
beforeAll(async () => {
  const fixture = nesPpuFixture();
  fixture.bytes.set(
    [
      0xa9,
      1,
      0xd0,
      1,
      0xea,
      0x20,
      (fixture.entry + 0x10) & 255,
      (fixture.entry + 0x10) >> 8,
      0x85,
      0x20,
      0x02,
    ],
    fixture.programOffset,
  );
  fixture.bytes.set(
    [0x20, (fixture.entry + 0x20) & 255, (fixture.entry + 0x20) >> 8, 0x60],
    fixture.programOffset + 0x10,
  );
  fixture.bytes.set([0xe6, 0x10, 0x60], fixture.programOffset + 0x20);
  const derived = await deriveNesFixtureTrace(
    fixture.bytes,
    fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
    {
      path: "/literal/conditional-nested-calls.nes",
      initial: { mapper: 0 },
      entry: fixture.entry,
      cpu: { sp: 0 },
      initial_ram: [{ address: 0x10, value: 0 }],
      max_instructions: 32,
    },
  );
  source = adaptNesTraceGameplaySource(
    nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: "a".repeat(64),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal conditional source fixture; gameplay is not observed.",
      ],
    }),
  );
});
function contexts(): NesGameplayCallContext[] {
  return structuredClone(
    (source.call_contexts ?? []).filter(
      (context): context is NesGameplayCallContext =>
        context.qualification === "conditional-trace-call-return",
    ),
  );
}
function regions(selected: GameplaySource = source) {
  return new GameplayConditionalRegionIndex({
    source: selected,
    nodes: new Map(selected.nodes.map((node) => [node.point.id, node])),
    changes: new Map(),
  });
}

it("advertises ordered physical return-byte proof with complete original support and strict qualification", () => {
  const context = contexts()[0]!,
    schema = nesGameplayCallContextSchema;
  expect(schema.parse(context)).toEqual(context);
  expect(z.toJSONSchema(schema)).toMatchObject({
    type: "object",
    additionalProperties: false,
    properties: {
      qualification: { const: "conditional-trace-call-return" },
      stack_pairs: { minItems: 2, maxItems: 2 },
    },
  });
  const unsupported = structuredClone(context);
  unsupported.source_refs = unsupported.source_refs.filter(
    (ref) => ref !== unsupported.stack_pairs[0].origin_ref,
  );
  const duplicate = structuredClone(context);
  duplicate.source_refs.push(duplicate.call_ref);
  const sameCell = structuredClone(context);
  sameCell.stack_pairs[1].address = sameCell.stack_pairs[0].address;
  for (const invalid of [
    unsupported,
    duplicate,
    sameCell,
    { ...context, qualification: "observed-call-return" },
    { ...context, stack_pairs: [...context.stack_pairs].reverse() },
    { ...context, execute: { tool: "trace_nes_code" } },
  ])
    expect(schema.safeParse(invalid).success).toBe(false);
});

it("walks both proven nested calls and their actual returns before collecting a later caller write", () => {
  const clues = projectCartridgeGameplayClues(source),
    rule = clues.conditional_rules[0]!;
  expect(rule.region).toMatchObject({
    point_ids: [
      "nes-trace:2",
      "nes-trace:3",
      "nes-trace:4",
      "nes-trace:5",
      "nes-trace:6",
      "nes-trace:7",
    ],
    stop_reason: "control-transfer",
    call_contexts: [
      { call_point_id: "nes-trace:2", return_point_id: "nes-trace:6" },
      { call_point_id: "nes-trace:3", return_point_id: "nes-trace:5" },
    ],
  });
  expect(
    rule.effects.map((effect) => [effect.point.id, effect.operation]),
  ).toEqual([
    ["nes-trace:4", "increment"],
    ["nes-trace:7", "store"],
  ]);
  expect(rule.region.call_contexts![0]).toBe(
    source.call_contexts!.find(
      (context) => context.call_point_id === "nes-trace:2",
    ),
  );
});

it("rejects context identity substitutions and exact-value claims unsupported by the source-owned stack accesses", () => {
  const edits: ((context: NesGameplayCallContext) => void)[] = [
    (context) => {
      context.call_point_id = "nes-trace:4";
    },
    (context) => {
      context.return_point_id = "nes-trace:7";
    },
    (context) => {
      context.continuation_point_id = context.entry_point_id;
    },
    (context) => {
      context.stack_pairs[0].write_ref = context.stack_pairs[1].write_ref;
    },
    (context) => {
      context.continuation_address++;
    },
  ];
  for (const edit of edits) {
    const call_contexts = contexts();
    edit(call_contexts[0]!);
    expect(() => regions({ ...source, call_contexts })).toThrow(TypeError);
  }
  const call_contexts = contexts();
  expect(() =>
    regions({
      ...source,
      call_contexts: [...call_contexts, call_contexts[0]!],
    }),
  ).toThrow(/Duplicate/u);
  expect(() => regions({ ...source, operation: "discover_nes_code" })).toThrow(
    /qualified NES/u,
  );
});

it("stops before original phase points and never borrows a source frame for a region that starts inside its callee", () => {
  const edge = source.transfers.find((item) => item.kind === "branch-taken")!,
    blocked = { ...source, control_boundary_point_ids: ["nes-trace:4"] },
    partial = regions(blocked).branch(edge);
  expect(partial.region).toMatchObject({
    point_ids: ["nes-trace:2", "nes-trace:3"],
    stop_reason: "control-transfer",
  });
  expect(partial.region.call_contexts).toHaveLength(2);
  const local = regions().branch({ ...edge, to: "nes-trace:4" });
  expect(local.region).toEqual({
    point_ids: ["nes-trace:4"],
    stop_reason: "control-transfer",
  });
  expect(() =>
    regions({ ...source, control_boundary_point_ids: ["foreign-point"] }),
  ).toThrow(/Missing/u);
});

it("admits native context indexes, original packet proof and each region walk before expansion", () => {
  for (const rejected of [
    "gameplay-region-indices",
    "gameplay-region-call-proof",
    "gameplay-region-walk",
  ]) {
    const reached: string[] = [],
      failure = new Error(rejected);
    expect(() => {
      const owner = new GameplayConditionalRegionIndex({
        source,
        nodes: new Map(source.nodes.map((node) => [node.point.id, node])),
        changes: new Map(),
        allocation: {
          reserve(_bytes, phase) {
            reached.push(phase);
            if (phase === rejected) throw failure;
          },
        },
      });
      owner.branch(
        source.transfers.find((edge) => edge.kind === "branch-taken")!,
      );
    }).toThrow(failure);
    expect(reached.at(-1)).toBe(rejected);
  }
});
