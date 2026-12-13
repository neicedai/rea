import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { expect, it } from "vitest";
import {
  gameplayValueProvenanceSchema,
  type GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

async function fixture() {
  const result = await snesStateChangeFixture([
    0xd8, 0xa9, 2, 0x8d, 0, 9, 0xad, 0, 9, 0x18, 0x69, 1, 0x8d, 0, 9, 0xad, 0,
    9, 0xc9, 3, 0xd0, 1, 0xdb, 0xdb,
  ]);
  if (result.source.value_provenance === undefined)
    throw new Error("Missing original value graph");
  return { ...result, value: result.source.value_provenance };
}

it("keeps byte/word operand coordinates and arithmetic context structural after JSON Schema conversion", async () => {
  const { value } = await fixture(),
    validate = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayValueProvenanceSchema),
    ),
    arithmetic = value.nodes.find((node) => node.kind === "arithmetic")!;
  expect(validate(value), JSON.stringify(validate.errors)).toBe(true);
  const graph = (node: unknown) => ({
    ...value,
    nodes: value.nodes.map((original) =>
      original === arithmetic ? node : original,
    ),
  });
  const word = {
    ...arithmetic,
    width_bits: 16,
    left: [...arithmetic.left, ...arithmetic.left],
    right: [...arithmetic.right, ...arithmetic.right],
    before: [...arithmetic.before, ...arithmetic.before],
    operand: [...arithmetic.operand, ...arithmetic.operand],
    result: [...arithmetic.result, ...arithmetic.result],
  };
  for (const node of [arithmetic, word]) {
    const {
      model: _model,
      carry_in: _carry,
      decimal_mode: _decimal,
      flags_after: _flags,
      ...logical
    } = node;
    for (const valid of [
      node,
      { ...logical, kind: "logical", operator: "AND" },
    ]) {
      expect(
        gameplayValueProvenanceSchema.safeParse(graph(valid)).success,
      ).toBe(true);
      expect(validate(graph(valid)), JSON.stringify(validate.errors)).toBe(
        true,
      );
    }
  }
  for (const patch of [
    { width_bits: 16 },
    { left: [] },
    { carry_in: undefined },
    { decimal_mode: undefined },
    { model: "emulator" },
    { result: [{ value: 256, bits: null }] },
  ]) {
    const forged = graph({ ...arithmetic, ...patch });
    expect(gameplayValueProvenanceSchema.safeParse(forged).success).toBe(false);
    expect(validate(forged), JSON.stringify(patch)).toBe(false);
  }
  expect(arithmetic).toMatchObject({
    width_bits: 8,
    before: [{ value: 2 }],
    operand: [{ value: 1 }],
    result: [{ value: 3 }],
    carry_in: false,
    decimal_mode: false,
    model: "snes-65c816",
  });
});

it("rejects forged source, point, access, binding and DAG identities before consumers run", async () => {
  const { source, value } = await fixture(),
    changes = gameplayStateChanges(source),
    project = (provenance: GameplayValueProvenance) =>
      admitGameplayValueProvenance(
        { ...source, value_provenance: provenance },
        changes,
      ),
    read = value.nodes.find((node) => node.kind === "read")!,
    operation = value.nodes.find((node) => node.kind === "arithmetic")!,
    transport = value.nodes.find((node) => node.kind === "transport")!;
  expect(project(value)).toEqual(value);
  const duplicate = structuredClone(value);
  duplicate.nodes.push(duplicate.nodes[0]!);
  expect(() => project(duplicate)).toThrow(/value node/u);
  const sourceMismatch = {
    ...value,
    qualification: "conditional-trace-register-value" as const,
  };
  expect(() => project(sourceMismatch)).toThrow(/qualified source/u);
  for (const replacement of [
    { ...read, read_ref: "/missing/read" },
    { ...operation, model: "nes-2a03" as const },
    { ...operation, point_id: read.point_id },
    { ...transport, source: { node_id: "missing", byte_position: 0 as const } },
    {
      ...transport,
      source: { node_id: transport.id, byte_position: 0 as const },
    },
    { ...transport, source: { node_id: read.id, byte_position: 1 as const } },
  ]) {
    const original = replacement.id;
    expect(() =>
      project({
        ...value,
        nodes: value.nodes.map((node) =>
          node.id === original ? replacement : node,
        ),
      }),
    ).toThrow(TypeError);
  }
  const duplicateWrite = structuredClone(value);
  duplicateWrite.stores.push(duplicateWrite.stores[0]!);
  expect(() => project(duplicateWrite)).toThrow(/value store/u);
  const missingWrite = structuredClone(value);
  missingWrite.stores[0]!.writes[0]!.write_ref = "/missing/write";
  expect(() => project(missingWrite)).toThrow(/value binding/u);
  const uncertain = new Map(changes);
  for (const store of value.stores) {
    const effect = uncertain.get(store.point_id)!;
    uncertain.set(store.point_id, {
      ...effect,
      write_facts: effect.write_facts.map((fact) => ({
        ...fact,
        certainty: "possible" as const,
      })),
    });
  }
  expect(() => admitGameplayValueProvenance(source, uncertain)).toThrow(
    /value binding/u,
  );
});

it("serializes shared original prefixes once and never interns distinct same-value events", () => {
  const builder = new GameplayValueBuilder("local-discovery-register-value"),
    first = builder.add({
      id: "first",
      kind: "constant",
      width_bits: 8,
      point_id: "p0",
      value: 3,
      source_refs: ["/first"],
    }),
    second = builder.add({
      id: "second",
      kind: "constant",
      width_bits: 8,
      point_id: "p1",
      value: 3,
      source_refs: ["/second"],
    });
  let cursor = first;
  for (let index = 0; index < 1024; index++)
    cursor = builder.add({
      id: `transport-${index}`,
      kind: "transport",
      width_bits: 8,
      point_id: `p${index + 2}`,
      source: cursor,
      source_refs: [`/step/${index}`],
    });
  for (const point_id of ["one", "two"])
    builder.store({
      point_id,
      register: "a",
      writes: [
        { write_ref: `/${point_id}/write`, byte_position: 0, source: cursor },
      ],
      source_refs: [`/${point_id}`],
    });
  const graph = builder.finish();
  expect(graph.nodes).toHaveLength(1025);
  expect(graph.nodes.some((node) => node.id === second.node_id)).toBe(false);
  expect(graph.stores.map((store) => store.writes[0]!.source.node_id)).toEqual([
    cursor.node_id,
    cursor.node_id,
  ]);
  expect(() =>
    builder.add({
      id: "first",
      kind: "constant",
      width_bits: 8,
      point_id: "p0",
      value: 4,
      source_refs: ["/first"],
    }),
  ).toThrow(/Conflicting/u);
  expect(first.node_id).not.toBe(second.node_id);
});

it("admits source normalization and reachable-DAG growth before allocation while preserving original evidence", async () => {
  const { source } = await fixture(),
    snapshot = JSON.stringify(source),
    failure = new Error("value graph capacity");
  for (const phase of [
    "gameplay-value-admission",
    "gameplay-value-admission-proof",
    "gameplay-value-components",
    "gameplay-value-source-point-index",
    "gameplay-value-source-access-index",
  ]) {
    expect(() =>
      admitGameplayValueProvenance(source, gameplayStateChanges(source), {
        reserve(_bytes, at) {
          if (at === phase) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(JSON.stringify(source)).toBe(snapshot);
  }
  const builder = new GameplayValueBuilder("local-discovery-register-value", {
      reserve(_bytes, phase) {
        if (phase === "gameplay-value-reachable-node") throw failure;
      },
    }),
    sourceByte = builder.add({
      id: "original",
      kind: "constant",
      width_bits: 8,
      point_id: "p0",
      value: 1,
      source_refs: ["/original"],
    });
  builder.store({
    point_id: "p1",
    register: "a",
    writes: [{ write_ref: "/write", byte_position: 0, source: sourceByte }],
    source_refs: ["/write"],
  });
  expect(() => builder.finish()).toThrow(failure);
});

it("retains unary byte/word snapshots and rejects mismatched register, carry, model and memory-effect identities", async () => {
  const validate = new Ajv2020({ strict: false }).compile(
    z.toJSONSchema(gameplayValueProvenanceSchema),
  );
  for (const word of [false, true]) {
    const { source } = await snesStateChangeFixture(
      word ? [0xa9, 2, 1, 0x0a, 0x8d, 0, 9] : [0xa9, 2, 0x0a, 0x8d, 0, 9],
      { m: !word },
    );
    const value = source.value_provenance!,
      unary = value.nodes.find((node) => node.kind === "unary")!;
    expect(unary).toMatchObject({
      kind: "unary",
      operator: "ASL",
      register: "a",
      carry_in: null,
      width_bits: word ? 16 : 8,
    });
    expect(validate(value), JSON.stringify(validate.errors)).toBe(true);
    const graph = (node: unknown) => ({
      ...value,
      nodes: value.nodes.map((original) =>
        original === unary ? node : original,
      ),
    });
    for (const patch of [
      { sources: [] },
      { before: [] },
      { result: [] },
      { carry_in: undefined },
      { model: "emulator" },
      { result: [{ value: 256, bits: null }] },
    ]) {
      const forged = graph({ ...unary, ...patch });
      expect(gameplayValueProvenanceSchema.safeParse(forged).success).toBe(
        false,
      );
      expect(validate(forged), JSON.stringify(patch)).toBe(false);
    }
    const changes = gameplayStateChanges(source);
    expect(admitGameplayValueProvenance(source, changes)).toEqual(value);
    for (const patch of [
      { register: "x" },
      { carry_in: true },
      { model: "nes-2a03" },
    ])
      expect(() =>
        admitGameplayValueProvenance(
          {
            ...source,
            value_provenance: graph({
              ...unary,
              ...patch,
            }) as GameplayValueProvenance,
          },
          changes,
        ),
      ).toThrow(TypeError);
    const memory = {
      ...source,
      nodes: source.nodes.map((owner) =>
        owner.point.id === unary.point_id
          ? {
              ...owner,
              accesses: [
                {
                  id: "data",
                  point_id: owner.point.id,
                  kind: "read" as const,
                  purpose: "data" as const,
                  space: "snes-wram" as const,
                  address: 0x900,
                  cpu_address: 0x900,
                  value: 2,
                  bits: null,
                  source_ref: "/memory/read",
                },
              ],
            }
          : owner,
      ),
    };
    expect(() => admitGameplayValueProvenance(memory, changes)).toThrow(
      /register unary/u,
    );
    const encoded = {
      ...source,
      nodes: source.nodes.map((owner) =>
        owner.point.id === unary.point_id
          ? { ...owner, point: { ...owner.point, file_offsets: [512, 513] } }
          : owner,
      ),
    };
    expect(() => admitGameplayValueProvenance(encoded, changes)).toThrow(
      /register unary/u,
    );
  }
});
