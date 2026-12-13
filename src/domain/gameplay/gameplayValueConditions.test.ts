import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { expect, it } from "vitest";
import { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import {
  gameplayValueProvenanceSchema,
  type GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

async function sample() {
  const { source } = await snesStateChangeFixture([
    0xd8, 0xa9, 0x7f, 0x18, 0x69, 1, 0x70, 1, 0xdb, 0xdb,
  ]);
  const value = source.value_provenance!,
    root = value.conditions![0]!;
  if (!("operation_id" in root)) throw new Error("Missing arithmetic root");
  const operation = value.nodes.find((node) => node.id === root.operation_id)!;
  if (operation.kind !== "arithmetic" || operation.width_bits !== 8)
    throw new Error("Missing byte arithmetic");
  return { source, value, root, operation };
}

it("keeps nullable native flag facts and condition identities exact after JSON Schema conversion", async () => {
  const { value, operation, root } = await sample(),
    validate = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayValueProvenanceSchema),
    ),
    graph = (node: unknown, conditions: unknown = [root]) => ({
      ...value,
      nodes: value.nodes.map((old) => (old.id === operation.id ? node : old)),
      conditions,
    });
  const flags = operation.flags_after!;
  for (const valid of [
    value,
    graph({
      ...operation,
      flags_after: { ...flags, v: { ...flags.v, value: null } },
    }),
    graph({ ...operation, flags_after: undefined }),
  ]) {
    expect(gameplayValueProvenanceSchema.safeParse(valid).success).toBe(true);
    expect(validate(valid), JSON.stringify(validate.errors)).toBe(true);
  }
  for (const invalid of [
    graph({ ...operation, flags_after: { ...flags, v: { value: null } } }),
    graph({ ...operation, flags_after: { ...flags, c: undefined } }),
    graph({
      ...operation,
      flags_after: { ...flags, v: { ...flags.v, source_ref: null } },
    }),
    graph(operation, [{ ...root, flag: "d" }]),
    graph(operation, [{ ...root, operation_id: undefined }]),
    graph(operation, [{ ...root, value: true }]),
  ]) {
    expect(gameplayValueProvenanceSchema.safeParse(invalid).success).toBe(
      false,
    );
    expect(validate(invalid), JSON.stringify(invalid)).toBe(false);
  }
});

it("retains a condition-only operation and shared operands without fabricating a store root", async () => {
  const { value, root } = await sample(),
    builder = new GameplayValueBuilder(value.qualification);
  for (const node of value.nodes) builder.add(node);
  builder.add({
    id: "unused-same-value",
    point_id: "unused",
    width_bits: 8,
    kind: "constant",
    value: 0x80,
    source_refs: ["/unused"],
  });
  expect(builder.finish()).toEqual({
    qualification: value.qualification,
    nodes: [],
    stores: [],
  });
  builder.condition(root);
  builder.condition({
    ...root,
    source_refs: [...root.source_refs, root.source_refs[0]!],
  });
  expect(builder.finish()).toEqual(value);
  expect(value.stores).toEqual([]);
  expect(value.nodes.some((node) => node.id === "unused-same-value")).toBe(
    false,
  );
  expect(() =>
    builder.condition({ ...root, operation_id: "unused-same-value" }),
  ).toThrow(/Conflicting original flag condition/u);
});

it("rejects substituted branch, operation, flag owner, proof and native outcome before consumers run", async () => {
  const { source, value, root, operation } = await sample(),
    changes = gameplayStateChanges(source),
    project = (replacement: GameplayValueProvenance) =>
      admitGameplayValueProvenance(
        { ...source, value_provenance: replacement },
        changes,
      );
  expect(project(value)).toEqual(value);
  const conflicting: GameplayValueProvenance = {
    ...value,
    nodes: value.nodes.map((node) =>
      node.id === operation.id
        ? {
            ...operation,
            flags_after: {
              ...operation.flags_after!,
              v: { ...operation.flags_after!.v, value: false },
            },
          }
        : node,
    ),
  };
  const patches: GameplayValueProvenance[] = [
    { ...value, conditions: [root, root] },
    { ...value, conditions: [{ ...root, point_id: operation.point_id }] },
    { ...value, conditions: [{ ...root, flag: "c" }] },
    {
      ...value,
      conditions: [
        {
          ...root,
          operation_id: value.nodes.find((node) => node.kind === "constant")!
            .id,
        },
      ],
    },
    {
      ...value,
      conditions: [
        {
          ...root,
          source_refs: root.source_refs.filter(
            (ref) => ref !== operation.flags_after!.v.source_ref,
          ),
        },
      ],
    },
    {
      ...value,
      nodes: value.nodes.map((node) =>
        node.id === operation.id
          ? { ...operation, flags_after: undefined }
          : node,
      ),
    },
    {
      ...value,
      nodes: value.nodes.map((node) =>
        node.id === operation.id
          ? {
              ...operation,
              flags_after: {
                ...operation.flags_after!,
                v: { value: true, source_ref: "/another/flag" },
              },
            }
          : node,
      ),
    },
    conflicting,
    {
      ...value,
      nodes: value.nodes.map((node) =>
        node.id === operation.id
          ? {
              ...operation,
              left: [{ node_id: operation.id, byte_position: 0 }],
            }
          : node,
      ),
    },
  ];
  for (const replacement of patches)
    expect(() => project(replacement)).toThrow(TypeError);
  const transfers = source.transfers.map((edge) =>
    edge.from === root.point_id && edge.condition !== null
      ? {
          ...edge,
          condition: { ...edge.condition, producer_refs: [] },
        }
      : edge,
  );
  expect(() =>
    admitGameplayValueProvenance({ ...source, transfers }, changes),
  ).toThrow(/arithmetic flag owner/u);
  const wrongPredicate = source.transfers.map((edge) =>
    edge.from === root.point_id && edge.condition !== null
      ? {
          ...edge,
          condition: { ...edge.condition, predicate: null },
        }
      : edge,
  );
  expect(() =>
    admitGameplayValueProvenance(
      { ...source, transfers: wrongPredicate },
      changes,
    ),
  ).toThrow(/arithmetic flag predicate/u);
  const callerChoice = source.transfers.map((edge) =>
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
      { ...source, transfers: callerChoice, value_provenance: conflicting },
      changes,
    ),
  ).toThrow(/arithmetic flag outcome/u);
});

it("admits condition roots and native flag references before allocating while retaining caller evidence", async () => {
  const { source, value, root } = await sample(),
    original = JSON.stringify(source),
    failure = new Error("flag provenance capacity");
  for (const phase of [
    "gameplay-value-native-flags",
    "gameplay-value-native-flag-reference",
    "gameplay-value-condition-index",
    "gameplay-value-branch-index",
    "gameplay-value-branch-group",
    "gameplay-value-branch-entry",
  ]) {
    expect(() =>
      admitGameplayValueProvenance(source, gameplayStateChanges(source), {
        reserve(_bytes, at) {
          if (at === phase) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(JSON.stringify(source)).toBe(original);
  }
  for (const phase of [
    "gameplay-value-condition",
    "gameplay-value-condition-proof",
  ]) {
    const builder = new GameplayValueBuilder(value.qualification, {
      reserve(_bytes, at) {
        if (at === phase) throw failure;
      },
    });
    expect(() => builder.condition(root)).toThrow(failure);
    expect(builder.finish().conditions).toBeUndefined();
  }
});
