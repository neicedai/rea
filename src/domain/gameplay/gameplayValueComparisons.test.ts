import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { expect, it } from "vitest";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import {
  gameplayValueProvenanceSchema,
  type GameplayValueProvenance,
} from "./gameplayValueProvenance.js";

async function sample(threshold = 4) {
  const { source } = await snesStateChangeFixture([
    0xd8,
    0xa9,
    2,
    0x8d,
    0,
    9,
    0xee,
    0,
    9,
    0xad,
    0,
    9,
    0x18,
    0x69,
    1,
    0xc9,
    threshold,
    0xb0,
    1,
    0xdb,
    0xdb,
  ]);
  const value = source.value_provenance!,
    comparison = value.comparisons![0]!,
    root = value.conditions!.find(
      (root) => "comparison_id" in root && root.comparison_id === comparison.id,
    )!;
  if (!("comparison_id" in root) || comparison.width_bits !== 8)
    throw new Error("Missing original byte comparison root");
  return { source, value, comparison, root };
}

it("keeps comparison consumption separate from register-result bytes after JSON Schema conversion", async () => {
  const { value, comparison, root } = await sample(),
    validate = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayValueProvenanceSchema),
    ),
    graph = (record: unknown, conditions: unknown = [root]) => ({
      ...value,
      comparisons: [record],
      conditions,
    }),
    word = {
      ...comparison,
      width_bits: 16,
      left: [...comparison.left, ...comparison.left],
      right: [...comparison.right, ...comparison.right],
      before: [...comparison.before, ...comparison.before],
      operand: [...comparison.operand, ...comparison.operand],
    };
  for (const valid of [
    value,
    graph(word),
    graph({
      ...comparison,
      flags_after: {
        ...comparison.flags_after,
        c: { ...comparison.flags_after.c, value: null },
      },
    }),
  ]) {
    expect(gameplayValueProvenanceSchema.safeParse(valid).success).toBe(true);
    expect(validate(valid), JSON.stringify(validate.errors)).toBe(true);
  }
  for (const invalid of [
    graph({ ...comparison, width_bits: 16 }),
    graph({ ...comparison, right: [] }),
    graph({ ...comparison, result: comparison.before }),
    graph({ ...comparison, carry_in: false }),
    graph({
      ...comparison,
      flags_after: { ...comparison.flags_after, v: comparison.flags_after.c },
    }),
    graph({
      ...comparison,
      flags_after: { ...comparison.flags_after, n: { value: null } },
    }),
    graph(comparison, [{ ...root, flag: "v" }]),
    graph(comparison, [
      { ...root, operation_id: "also-an-arithmetic-operation" },
    ]),
  ]) {
    expect(gameplayValueProvenanceSchema.safeParse(invalid).success).toBe(
      false,
    );
    expect(validate(invalid), JSON.stringify(invalid)).toBe(false);
  }
});

it("retains a comparison only from its use root and shares complete original operand prefixes", async () => {
  const { value, comparison, root } = await sample(),
    builder = new GameplayValueBuilder(value.qualification);
  for (const node of value.nodes) builder.add(node);
  builder.comparison(comparison);
  expect(builder.finish()).toEqual({
    qualification: value.qualification,
    nodes: [],
    stores: [],
  });
  builder.condition(root);
  builder.comparison({
    ...comparison,
    source_refs: [...comparison.source_refs, comparison.source_refs[0]!],
  });
  builder.condition(root);
  const retained = builder.finish();
  expect(retained.comparisons).toEqual([comparison]);
  expect(retained.conditions).toEqual([root]);
  expect(retained.stores).toEqual([]);
  expect(retained.nodes.some((node) => node.kind === "arithmetic")).toBe(true);
  expect(retained.nodes.some((node) => node.kind === "read")).toBe(true);
  expect(retained.nodes.some((node) => node.id === comparison.id)).toBe(false);
  expect(new Set(retained.nodes.map((node) => node.id)).size).toBe(
    retained.nodes.length,
  );
  expect(() => builder.comparison({ ...comparison, register: "x" })).toThrow(
    /Conflicting original comparison/u,
  );
});

it("rejects substituted comparison identity, operator, byte reference, flag proof and followed outcome before consumers run", async () => {
  const { source, value, comparison, root } = await sample(),
    changes = gameplayStateChanges(source),
    project = (replacement: GameplayValueProvenance) =>
      admitGameplayValueProvenance(
        { ...source, value_provenance: replacement },
        changes,
      ),
    record = (replacement: typeof comparison): GameplayValueProvenance => ({
      ...value,
      comparisons: [replacement],
    });
  expect(project(value)).toEqual(value);
  const conflicting = record({
    ...comparison,
    flags_after: {
      ...comparison.flags_after,
      c: { ...comparison.flags_after.c, value: false },
    },
  });
  for (const replacement of [
    { ...value, comparisons: [comparison, comparison] },
    {
      ...value,
      comparisons: [comparison, { ...comparison, id: "same-original-event" }],
    },
    record({ ...comparison, register: "x" }),
    record({ ...comparison, operator: "CPX", register: "x" }),
    record({ ...comparison, model: "nes-2a03" }),
    record({ ...comparison, point_id: root.point_id }),
    record({
      ...comparison,
      left: [{ node_id: comparison.id, byte_position: 0 }],
    }),
    record({
      ...comparison,
      right: [{ ...comparison.right[0]!, byte_position: 1 }],
    }),
    record({
      ...comparison,
      flags_after: {
        ...comparison.flags_after,
        c: { value: true, source_ref: "/another/native/flag" },
      },
    }),
    {
      ...value,
      conditions: [{ ...root, comparison_id: "missing-comparison" }],
    },
    {
      ...value,
      conditions: [
        {
          ...root,
          source_refs: root.source_refs.filter(
            (ref) => ref !== comparison.flags_after.c.source_ref,
          ),
        },
      ],
    },
    conflicting,
  ])
    expect(() => project(replacement)).toThrow(TypeError);
  const transfers = source.transfers.map((edge) =>
    edge.from === root.point_id && edge.condition !== null
      ? {
          ...edge,
          condition: {
            ...edge.condition,
            outcome_basis: "caller-branch-choice" as const,
          },
        }
      : edge,
  );
  expect(() =>
    admitGameplayValueProvenance(
      { ...source, transfers, value_provenance: conflicting },
      changes,
    ),
  ).toThrow(/comparison outcome/u);
});

it("rejects threshold substitutions and same-producer references to a different native flag", async () => {
  const { source, value, comparison, root } = await sample(3),
    changes = gameplayStateChanges(source),
    transfers = source.transfers.map((edge) => {
      const condition = edge.condition;
      return edge.from === root.point_id &&
        condition?.predicate?.kind === "comparison"
        ? {
            ...edge,
            condition: {
              ...condition,
              predicate: {
                ...condition.predicate,
                operand: {
                  origin: "immediate" as const,
                  known_mask: 255,
                  value: 99,
                },
              },
            },
          }
        : edge;
    });
  expect(comparison.flags_after.c.value).toBe(true);
  expect(comparison.flags_after.z.value).toBe(false);
  expect(() =>
    admitGameplayValueProvenance({ ...source, transfers }, changes),
  ).toThrow(/comparison predicate/u);
  const forged: GameplayValueProvenance = {
    ...value,
    comparisons: [
      {
        ...comparison,
        flags_after: {
          ...comparison.flags_after,
          c: {
            ...comparison.flags_after.c,
            source_ref: comparison.flags_after.z.source_ref,
          },
        },
      },
    ],
    conditions: [
      {
        ...root,
        source_refs: root.source_refs.map((ref) =>
          ref === comparison.flags_after.c.source_ref
            ? comparison.flags_after.z.source_ref
            : ref,
        ),
      },
    ],
  };
  expect(() =>
    admitGameplayValueProvenance(
      { ...source, value_provenance: forged },
      changes,
    ),
  ).toThrow(/original operation flag/u);
});

it("admits comparison growth before allocation and leaves original source and builder reusable after refusal", async () => {
  const { source, value, comparison, root } = await sample(),
    original = JSON.stringify(source),
    failure = new Error("comparison capacity");
  expect(() =>
    admitGameplayValueProvenance(source, gameplayStateChanges(source), {
      reserve(_bytes, phase) {
        if (phase === "gameplay-value-comparison-index") throw failure;
      },
    }),
  ).toThrow(failure);
  expect(JSON.stringify(source)).toBe(original);
  for (const phase of [
    "gameplay-value-comparison",
    "gameplay-value-comparison-proof",
  ]) {
    const builder = new GameplayValueBuilder(value.qualification, {
      reserve(_bytes, at) {
        if (at === phase) throw failure;
      },
    });
    expect(() => builder.comparison(comparison)).toThrow(failure);
    expect(builder.finish().comparisons).toBeUndefined();
  }
  const builder = new GameplayValueBuilder(value.qualification);
  builder.condition(root);
  expect(() => builder.finish()).toThrow(/Missing original comparison/u);
  for (const node of value.nodes) builder.add(node);
  builder.comparison(comparison);
  expect(builder.finish().comparisons).toEqual([comparison]);
});
