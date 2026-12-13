import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { gameplayPredicateSchema } from "./gameplayPredicate.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import {
  gameplayValueProvenanceSchema,
  type GameplayValueFlagOperation,
  type GameplayValueNode,
} from "./gameplayValueProvenance.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";

async function sample(kind: "logical" | "unary", nes = false) {
  const program =
      kind === "logical"
        ? [0xa9, 2, 0x29, 1, 0xf0, 1, 0, 0]
        : [0xa9, 0x80, 0x0a, 0xb0, 1, 0, 0],
    { source } = nes
      ? await nesStateChangeFixture(program, "trace")
      : await snesStateChangeFixture(program),
    value = source.value_provenance!,
    operation = value.nodes.find(
      (node): node is GameplayValueFlagOperation => node.kind === kind,
    )!,
    root = value.conditions!.find(
      (root) => "operation_id" in root && root.operation_id === operation.id,
    )!;
  expect(root).toBeDefined();
  const replace = (node: unknown): GameplaySource => ({
    ...source,
    value_provenance: {
      ...value,
      nodes: value.nodes.map((old) =>
        old.id === operation.id ? (node as GameplayValueNode) : old,
      ),
    },
  });
  return { source, value, operation, root, replace };
}
function admit(source: GameplaySource) {
  return admitGameplayValueProvenance(source, gameplayStateChanges(source));
}
function predicates(
  source: GameplaySource,
  point_id: string,
  predicate: NonNullable<
    GameplaySource["transfers"][number]["condition"]
  >["predicate"],
): GameplaySource {
  return {
    ...source,
    transfers: source.transfers.map((edge) =>
      edge.from === point_id && edge.condition !== null
        ? { ...edge, condition: { ...edge.condition, predicate } }
        : edge,
    ),
  };
}

it("rejects a BIT operand mask substituted for an original register-operation result", async () => {
  for (const program of [
    [0xa9, 2, 0x29, 1, 0xf0, 1, 0, 0],
    [0xa2, 1, 0xca, 0xf0, 1, 0, 0],
    [0x18, 0xa9, 255, 0x69, 1, 0xf0, 1, 0, 0],
  ]) {
    for (const nes of [false, true]) {
      const { source } = nes
          ? await nesStateChangeFixture(program, "trace")
          : await snesStateChangeFixture(program),
        root = source.value_provenance!.conditions!.find(
          (root) => root.flag === "z",
        )!,
        condition = source.transfers.find(
          (edge) => edge.from === root.point_id && edge.condition !== null,
        )!.condition!,
        predicate = gameplayPredicateSchema.parse({
          kind: "zero-test",
          width_bits: 8,
          operation_width_bits: 8,
          expression: "masked-operand",
          mask: 1,
          equals_zero: condition.value,
        });
      expect(admit(source)).toEqual(source.value_provenance);
      expect(() => admit(predicates(source, root.point_id, predicate))).toThrow(
        /original (?:operation|arithmetic) flag.*predicate/u,
      );
    }
  }
});

it("preserves strict logical and unary flag shapes in both Zod and converted JSON Schema", async () => {
  const validate = new Ajv2020({ strict: false }).compile(
    z.toJSONSchema(gameplayValueProvenanceSchema),
  );
  for (const kind of ["logical", "unary"] as const) {
    const fixture = await sample(kind),
      operation = fixture.operation,
      flags = operation.flags_after!;
    for (const candidate of [
      operation,
      { ...operation, flags_after: undefined },
      {
        ...operation,
        flags_after: { ...flags, z: { ...flags.z, value: null } },
      },
    ]) {
      const value = fixture.replace(candidate).value_provenance!;
      expect(gameplayValueProvenanceSchema.safeParse(value).success).toBe(true);
      expect(validate(value), JSON.stringify(validate.errors)).toBe(true);
    }
    for (const flags_after of [
      { ...flags, n: undefined },
      { ...flags, z: { value: false } },
      { ...flags, z: { ...flags.z, source_ref: null } },
      { ...flags, v: { value: false, source_ref: "/not-a-written-flag" } },
      ...(kind === "logical"
        ? [{ ...flags, c: { value: false, source_ref: "/not-a-written-flag" } }]
        : []),
    ]) {
      const value = fixture.replace({
        ...operation,
        flags_after,
      }).value_provenance!;
      expect(gameplayValueProvenanceSchema.safeParse(value).success).toBe(
        false,
      );
      expect(validate(value), JSON.stringify(flags_after)).toBe(false);
    }
  }
  const predicate = {
      kind: "shift-carry",
      operator: "ROR",
      width_bits: 16,
      is_set: false,
    },
    schema = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayPredicateSchema),
    );
  for (const valid of [
    predicate,
    { ...predicate, operator: "ASL", width_bits: 8, is_set: true },
  ]) {
    expect(schema(valid)).toBe(true);
    expect(gameplayPredicateSchema.parse(valid)).toEqual(valid);
  }
  for (const invalid of [
    { ...predicate, width_bits: 32 },
    { ...predicate, operator: "INX" },
    { ...predicate, operator: "ADC" },
    { ...predicate, bit_index: 15 },
  ]) {
    expect(schema(invalid)).toBe(false);
    expect(gameplayPredicateSchema.safeParse(invalid).success).toBe(false);
  }
});

it("checks the exact native flag writer, operator and legal flag set at the shared admission boundary", async () => {
  const fixture = await sample("unary"),
    operation = fixture.operation;
  if (operation.kind !== "unary") throw new Error("Expected unary");
  expect(admit(fixture.source)).toEqual(fixture.value);
  for (const invalid of [
    { ...operation, operator: "LSR" },
    { ...operation, register: "x" },
    {
      ...operation,
      flags_after: { z: operation.flags_after!.z, n: operation.flags_after!.n },
    },
    {
      ...operation,
      flags_after: {
        ...operation.flags_after!,
        c: {
          value: true,
          source_ref: `${operation.flags_after!.z.source_ref}/c`,
        },
      },
    },
    { ...operation, flags_after: undefined },
  ])
    expect(() => admit(fixture.replace(invalid))).toThrow(TypeError);
  const increment = await snesStateChangeFixture([
      0xa2, 0xff, 0xe8, 0xf0, 1, 0xdb, 0xdb,
    ]),
    original = increment.source.value_provenance!,
    node = original.nodes.find((node) => node.kind === "unary")!;
  if (node.kind !== "unary") throw new Error("Expected original INX");
  expect(() =>
    admit({
      ...increment.source,
      value_provenance: {
        ...original,
        nodes: original.nodes.map((old) =>
          old.id === node.id
            ? {
                ...node,
                flags_after: {
                  ...node.flags_after!,
                  c: { value: false, source_ref: "/unexpected/c" },
                },
              }
            : old,
        ),
      },
    }),
  ).toThrow(/operation flags/u);
});

it("keeps a nullable native carry independent of caller choice and rejects known conflicts even for caller-selected paths", async () => {
  const fixture = await sample("unary"),
    operation = fixture.operation;
  if (
    operation.kind !== "unary" ||
    operation.flags_after === undefined ||
    !("c" in operation.flags_after)
  )
    throw new Error("Missing shift flags");
  const flags = operation.flags_after;
  const chosen: GameplaySource = {
      ...fixture.source,
      transfers: fixture.source.transfers.map((edge) =>
        edge.from === fixture.root.point_id && edge.condition !== null
          ? {
              ...edge,
              condition: {
                ...edge.condition,
                outcome_basis: "caller-branch-choice",
              },
            }
          : edge,
      ),
    },
    replace = (value: boolean | null): GameplaySource => ({
      ...chosen,
      value_provenance: fixture.replace({
        ...operation,
        flags_after: {
          ...flags,
          c: { ...flags.c, value },
        },
      }).value_provenance!,
    });
  expect(
    admit(replace(null))!.nodes.find((node) => node.id === operation.id),
  ).toMatchObject({ flags_after: { c: { value: null } } });
  expect(() => admit(replace(false))).toThrow(/operation flag outcome/u);
  expect(() =>
    admit(
      predicates(chosen, fixture.root.point_id, {
        kind: "bit-test",
        expression: "result",
        width_bits: 8,
        bit_index: 7,
        is_set: true,
      }),
    ),
  ).toThrow(/operation flag predicate/u);
  expect(() =>
    admit(
      predicates(chosen, fixture.root.point_id, {
        kind: "shift-carry",
        operator: "LSR",
        width_bits: 8,
        is_set: true,
      }),
    ),
  ).toThrow(/operation flag predicate/u);
});

it("authenticates logical zero-test operation and result width without substituting comparison or sign predicates", async () => {
  const fixture = await sample("logical"),
    historical: GameplaySource = {
      ...fixture.source,
      transfers: fixture.source.transfers.map((edge) =>
        edge.from === fixture.root.point_id && edge.condition !== null
          ? {
              ...edge,
              condition: {
                ...edge.condition,
                predicate: {
                  kind: "zero-test",
                  expression: "retained-expression",
                  width_bits: 16,
                  operation_width_bits: 8,
                  mask: null,
                  equals_zero: edge.condition.value,
                },
              },
            }
          : edge,
      ),
    };
  expect(admit(fixture.source)).toEqual(fixture.value);
  for (const invalid of [
    historical,
    predicates(fixture.source, fixture.root.point_id, {
      kind: "zero-test",
      expression: "result",
      width_bits: 8,
      operation_width_bits: 16,
      mask: null,
      equals_zero: true,
    }),
    predicates(fixture.source, fixture.root.point_id, {
      kind: "comparison",
      operator: "eq",
      width_bits: 8,
      operand: null,
    }),
    predicates(fixture.source, fixture.root.point_id, {
      kind: "bit-test",
      expression: "result",
      width_bits: 8,
      bit_index: 7,
      is_set: true,
    }),
    fixture.replace({
      ...fixture.operation,
      flags_after: {
        ...fixture.operation.flags_after!,
        z: { value: true, source_ref: "/other/native/zero" },
      },
    }),
  ])
    expect(() => admit(invalid)).toThrow(TypeError);
});

it("rejects word logical operations on a conditional NES source with or without optional flag metadata", async () => {
  const fixture = await sample("logical", true),
    operation = fixture.operation;
  if (operation.kind !== "logical") throw new Error("Expected logical");
  for (const flags_after of [operation.flags_after, undefined])
    expect(() =>
      admit(
        fixture.replace({
          ...operation,
          flags_after,
          width_bits: 16,
          left: [operation.left[0], operation.left[0]],
          right: [operation.right[0], operation.right[0]],
          before: [operation.before[0], operation.before[0]],
          operand: [operation.operand[0], operation.operand[0]],
          result: [operation.result[0], operation.result[0]],
        }),
      ),
    ).toThrow(/value operation/u);
});

it("requires the original negative result bit and width for a logical N root", async () => {
  const { source } = await snesStateChangeFixture([
      0xa9, 1, 0x49, 0x80, 0x30, 1, 0xdb, 0xdb,
    ]),
    root = source.value_provenance!.conditions![0]!;
  expect(root.flag).toBe("n");
  expect(admit(source)).toEqual(source.value_provenance);
  for (const predicate of [
    {
      kind: "bit-test",
      expression: "operand",
      width_bits: 8,
      bit_index: 7,
      is_set: true,
    },
    {
      kind: "bit-test",
      expression: "result",
      width_bits: 8,
      bit_index: 0,
      is_set: true,
    },
    {
      kind: "bit-test",
      expression: "result",
      width_bits: 16,
      bit_index: 15,
      is_set: true,
    },
  ] as const)
    expect(() => admit(predicates(source, root.point_id, predicate))).toThrow(
      /operation flag predicate/u,
    );
});

it("reserves native flags for each new operation before parsing or changing retained sources", async () => {
  for (const kind of ["logical", "unary"] as const) {
    const { source } = await sample(kind),
      snapshot = structuredClone(source),
      failure = new Error("native result flag capacity");
    for (const phase of [
      "gameplay-value-native-flags",
      "gameplay-value-native-flag-reference",
    ])
      expect(() =>
        admitGameplayValueProvenance(source, gameplayStateChanges(source), {
          reserve(_bytes, at) {
            if (at === phase) throw failure;
          },
        }),
      ).toThrow(failure);
    expect(source).toEqual(snapshot);
  }
});
