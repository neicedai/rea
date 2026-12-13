import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import {
  gameplayValueProvenanceSchema,
  gameplayValueRegisterResultInputs,
  gameplayValueRegisterResultSchema,
  type GameplayValueProvenance,
  type GameplayValueRegisterResult,
} from "./gameplayValueProvenance.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";

let cached: Promise<GameplaySource> | undefined;
function sample() {
  return (cached ??= nesStateChangeFixture(
    [0xa9, 0, 0xf0, 1, 2, 2],
    "trace",
  ).then((v) => v.source));
}
function parts(source: GameplaySource) {
  const value = source.value_provenance!,
    result = value.register_results![0]!,
    root = value.conditions!.find(
      (r) => "register_result_id" in r && r.register_result_id === result.id,
    )!;
  if (!("register_result_id" in root))
    throw new Error("Missing result test root");
  return { value, result, root };
}
function admit(source: GameplaySource, value = source.value_provenance!) {
  return admitGameplayValueProvenance(
    { ...source, value_provenance: value },
    gameplayStateChanges(source),
  );
}
function replaceResult(
  value: GameplayValueProvenance,
  replacement: GameplayValueRegisterResult,
) {
  return { ...value, register_results: [replacement] };
}

it("retains the original native load result and flag test without a synthetic arithmetic node or write", async () => {
  const source = await sample(),
    snapshot = structuredClone(source),
    { value, result, root } = parts(source);
  expect(admit(source)).toEqual(value);
  expect(result).toMatchObject({
    operator: "LDA",
    register: "a",
    width_bits: 8,
    result: [{ value: 0 }],
    flags_after: { z: { value: true }, n: { value: false } },
  });
  expect(root.flag).toBe("z");
  expect(value.stores).toEqual([]);
  expect(
    value.nodes.every((n) => n.kind === "constant" || n.kind === "transport"),
  ).toBe(true);
  expect(
    source.nodes.find((n) => n.point.id === result.point_id)!.accesses,
  ).toEqual([]);
  expect(source).toEqual(snapshot);
});

it("validates nullable result identities and native flag facts in Zod and converted JSON Schema", async () => {
  const { value, result, root } = parts(await sample()),
    validate = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayValueProvenanceSchema),
    ),
    graph = (r: unknown, conditions: unknown = [root]) => ({
      ...value,
      register_results: [r],
      conditions,
    });
  for (const valid of [
    value,
    graph({ ...result, sources: [null] }),
    graph({
      ...result,
      flags_after: {
        ...result.flags_after,
        z: { ...result.flags_after.z, value: null },
      },
    }),
  ]) {
    expect(gameplayValueProvenanceSchema.safeParse(valid).success).toBe(true);
    expect(validate(valid), JSON.stringify(validate.errors)).toBe(true);
  }
  for (const invalid of [
    graph({ ...result, sources: [] }),
    graph({ ...result, sources: [null, null] }),
    graph({ ...result, result: [] }),
    graph({ ...result, before: result.result }),
    graph({ ...result, flags_after: { z: result.flags_after.z } }),
    graph({
      ...result,
      flags_after: { ...result.flags_after, c: result.flags_after.z },
    }),
    graph({ ...result, sources: [{ node_id: "actual", byte_position: 2 }] }),
    graph(result, [{ ...root, flag: "c" }]),
    graph(result, [{ ...root, comparison_id: "other" }]),
    graph(result, [{ ...root, register_result_id: undefined }]),
  ]) {
    expect(gameplayValueProvenanceSchema.safeParse(invalid).success).toBe(
      false,
    );
    expect(validate(invalid), JSON.stringify(invalid)).toBe(false);
  }
});

it("rejects substituted owner, platform, byte, proof and native outcome identities before consumers run", async () => {
  const source = await sample(),
    { value, result, root } = parts(source),
    patched = (patch: Partial<GameplayValueRegisterResult>) =>
      replaceResult(value, {
        ...result,
        ...patch,
      } as GameplayValueRegisterResult);
  const invalid: GameplayValueProvenance[] = [
    patched({ point_id: root.point_id }),
    patched({ register: "x" }),
    patched({ operator: "LDX" }),
    patched({ model: "snes-65c816" }),
    patched({ source_refs: ["/unrelated"] }),
    patched({ sources: [{ node_id: "missing", byte_position: 0 }] }),
    patched({ sources: [{ ...result.sources[0]!, byte_position: 1 }] }),
    patched({
      flags_after: {
        ...result.flags_after,
        z: { value: true, source_ref: "/another/zero" },
      },
    }),
    patched({
      flags_after: {
        ...result.flags_after,
        z: { ...result.flags_after.z, value: false },
      },
    }),
    { ...value, register_results: [result, result] },
    { ...value, register_results: [result, { ...result, id: "same-point" }] },
    { ...value, register_results: [] },
    { ...value, conditions: [root, root] },
    { ...value, conditions: [{ ...root, register_result_id: "missing" }] },
    {
      ...value,
      conditions: [
        {
          ...root,
          source_refs: root.source_refs.filter(
            (r) => r !== result.flags_after.z.source_ref,
          ),
        },
      ],
    },
    { ...value, conditions: [{ ...root, flag: "n" }] },
  ];
  for (const replacement of invalid)
    expect(() => admit(source, replacement)).toThrow();
  const wrongProducer = structuredClone(source),
    branch = wrongProducer.transfers.find((t) => t.from === root.point_id)!;
  branch.condition!.producer_refs = [
    wrongProducer.nodes.find((n) => n.point.id === root.point_id)!.point
      .instruction_ref!,
  ];
  expect(() => admit(wrongProducer)).toThrow(/register-result/u);
});

it("preserves nullable word slots and tests the original destination sign slot before checking source identity", async () => {
  const { source } = await snesStateChangeFixture(
      [0xa9, 0, 0, 0xf0, 1, 0xdb, 0xdb],
      { m: false },
    ),
    { value, result } = parts(source);
  if (result.width_bits !== 16) throw new Error("Missing original word result");
  const partial = {
    ...result,
    sources: [result.sources[0], null],
  } satisfies GameplayValueRegisterResult;
  expect(gameplayValueRegisterResultSchema.parse(partial)).toEqual(partial);
  expect(admit(source, replaceResult(value, partial))).toBeDefined();
  expect([...gameplayValueRegisterResultInputs(partial, "n")]).toEqual([]);
  expect([...gameplayValueRegisterResultInputs(partial, "z")]).toEqual([
    result.sources[0],
  ]);
  const highSource = {
      node_id: "original-word-value",
      byte_position: 1,
    } as const,
    exchanged = {
      ...result,
      operator: "XBA",
      width_bits: 8,
      sources: [highSource],
      result: [result.result[1]],
    } satisfies GameplayValueRegisterResult;
  expect([...gameplayValueRegisterResultInputs(exchanged, "n")]).toEqual([
    highSource,
  ]);
});

it("retains only explicitly rooted result packets and their complete original byte tuples", async () => {
  const { value, result, root } = parts(await sample()),
    builder = new GameplayValueBuilder(value.qualification);
  if (result.width_bits !== 8) throw new Error("Missing native byte result");
  for (const node of value.nodes) builder.add(node);
  builder.registerResult(result);
  expect(builder.finish()).toEqual({
    qualification: value.qualification,
    nodes: [],
    stores: [],
  });
  builder.registerResult({
    ...result,
    source_refs: [...result.source_refs, result.source_refs[0]!],
  });
  builder.condition(root);
  expect(builder.finish()).toEqual(value);
  expect(() => builder.registerResult({ ...result, register: "x" })).toThrow(
    /Conflicting original register result/u,
  );
  expect(() =>
    builder.condition({ ...root, register_result_id: "different" }),
  ).toThrow(/Conflicting original flag condition/u);
  const unknown = new GameplayValueBuilder(value.qualification);
  unknown.registerResult({ ...result, sources: [null] });
  unknown.condition(root);
  expect(unknown.finish()).toMatchObject({
    nodes: [],
    register_results: [{ sources: [null] }],
  });
});

it("admits representation growth before retaining register results and leaves source evidence immutable on refusal", async () => {
  const source = await sample(),
    before = structuredClone(source),
    { result } = parts(source),
    builder = new GameplayValueBuilder(source.value_provenance!.qualification, {
      reserve(_bytes, phase) {
        if (phase === "gameplay-value-register-result")
          throw new Error("capacity-refusal");
      },
    });
  expect(() => builder.registerResult(result)).toThrow("capacity-refusal");
  expect(builder.finish().register_results).toBeUndefined();
  expect(() =>
    admitGameplayValueProvenance(source, gameplayStateChanges(source), {
      reserve(_bytes, phase) {
        if (phase === "gameplay-register-result-source")
          throw new Error("capacity-refusal");
      },
    }),
  ).toThrow("capacity-refusal");
  expect(source).toEqual(before);
});
