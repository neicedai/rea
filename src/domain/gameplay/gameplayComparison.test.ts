import { expect, it } from "vitest";
import { z } from "zod";
import {
  cartridgeGameplayComparisonReportSchema,
  type CartridgeGameplayComparisonReport,
} from "./gameplayComparison.js";

function report(): CartridgeGameplayComparisonReport {
  const scenario = {
      evidence_id: `ev_${"a".repeat(64)}`,
      provider: { id: "nes", name: "NES", version: "1" },
      parameters: {},
      trace_status: "unavailable" as const,
      instruction_count: 0,
      termination: null,
      stop_ref: "/code_trace",
      branch_choices_used: null,
    },
    suffix = {
      point_ids: [],
      effects: [],
      inputs: [],
      branches: [],
      frontier_refs: [],
    };
  return {
    platform: "nes",
    artifact: {
      sha256: "b".repeat(64),
      left_path: "/game.nes",
      right_path: "/copy.nes",
    },
    scenarios: { left: scenario, right: scenario },
    assumptions: {
      basis: "unknown",
      model_identity: "unknown",
      parameters_complete: { left: false, right: false },
      differences: [],
      boundaries: [],
    },
    alignment: {
      paired_instruction_count: 0,
      boundary: {
        reason: "source-unavailable",
        left_index: null,
        right_index: null,
        left_ref: "/code_trace",
        right_ref: "/code_trace",
        left_instruction: null,
        right_instruction: null,
      },
    },
    paired_events: [],
    suffixes: { left: suffix, right: suffix },
    summary_text: "两侧来源均未保留可对齐指令。",
    limitations: ["条件推导未观察游戏操作。"],
    whole_game_rules_complete: false,
    physical_gameplay_observed: false,
  };
}

it("advertises a strict NES-only comparison with fixed unknown gameplay authority and explicit omission values", () => {
  const original = report(),
    schema = cartridgeGameplayComparisonReportSchema,
    wire = z.toJSONSchema(schema);
  expect(schema.parse(original)).toEqual(original);
  expect(wire).toMatchObject({
    type: "object",
    additionalProperties: false,
    properties: {
      platform: { const: "nes" },
      whole_game_rules_complete: { const: false },
      physical_gameplay_observed: { const: false },
    },
  });
  const absent = report();
  absent.assumptions.differences = [
    {
      path: "/cpu/c",
      left: { present: false },
      right: { present: true, value: null },
    },
  ];
  expect(schema.parse(absent)).toEqual(absent);
  for (const invalid of [
    { ...original, platform: "snes" },
    { ...original, physical_gameplay_observed: true },
    { ...original, whole_game_rules_complete: true },
    { ...original, execute: { tool: "trace_nes_code" } },
    {
      ...original,
      assumptions: {
        ...original.assumptions,
        differences: [
          {
            path: "not/a/pointer",
            left: { present: false },
            right: { present: false },
          },
        ],
      },
    },
    {
      ...original,
      assumptions: {
        ...original.assumptions,
        differences: [
          {
            path: "/cpu/c",
            left: { present: false, value: null },
            right: { present: true },
          },
        ],
      },
    },
  ])
    expect(schema.safeParse(invalid).success).toBe(false);
});

it("keeps null target identity, write phase facts and original boundary instruction snapshots explicit", () => {
  const original = report();
  original.alignment.boundary = {
    reason: "instruction-identity",
    left_index: 0,
    right_index: 0,
    left_ref: "/code_trace/instructions/0",
    right_ref: "/code_trace/instructions/0",
    left_instruction: {
      address: 0x8000,
      bytes_hex: "a501",
      file_offsets: [16, 17],
      prg_view: null,
      next_address: 0x8002,
    },
    right_instruction: {
      address: 0x8000,
      bytes_hex: "a502",
      file_offsets: [16, 17],
      prg_view: null,
      next_address: 0x8002,
    },
  };
  original.paired_events = [
    {
      ordinal: 0,
      address: 0x8000,
      bytes_hex: "e601",
      file_offsets: [16, 17],
      left_ref: "/code_trace/instructions/0",
      right_ref: "/code_trace/instructions/0",
      accesses: [
        {
          left: {
            id: "write-0",
            point_id: "nes-trace:0",
            kind: "write",
            space: "nes-ram",
            address: null,
            cpu_address: null,
            value: null,
            bits: null,
            purpose: "data",
            source_ref: "/code_trace/instructions/0/writes/0",
          },
          right: {
            id: "write-0",
            point_id: "nes-trace:0",
            kind: "write",
            space: "nes-ram",
            address: 1,
            cpu_address: 1,
            value: 7,
            bits: null,
            purpose: "data",
            source_ref: "/code_trace/instructions/0/writes/0",
          },
          relation: "target-unknown",
          common_known_mask: null,
          differing_known_mask: null,
          left_binding: null,
          right_binding: null,
          left_write_fact: {
            write_ref: "/code_trace/instructions/0/writes/0",
            byte_position: 0,
            phase: "rmw-dummy",
            certainty: "definite",
          },
          right_write_fact: null,
        },
      ],
      branch: null,
    },
  ];
  expect(cartridgeGameplayComparisonReportSchema.parse(original)).toEqual(
    original,
  );
  const invalid = structuredClone(original) as unknown as Record<
    string,
    unknown
  >;
  invalid.alignment = {
    ...original.alignment,
    boundary: { ...original.alignment.boundary, reason: "rejoined-by-address" },
  };
  expect(
    cartridgeGameplayComparisonReportSchema.safeParse(invalid).success,
  ).toBe(false);
});
