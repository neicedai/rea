import { beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { Ajv2020 } from "ajv/dist/2020.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import {
  gameplayCallContextSchema,
  gameplayRegionCallContextSchema,
  snesGameplayCallContextSchema,
  type SnesGameplayCallContext,
} from "./gameplayCallContext.js";
import { GameplayConditionalRegionIndex } from "./gameplayConditionalRegion.js";
import {
  gameplayCallContextReferences,
  gameplayCallContextText,
  gameplayConditionalEffectReferences,
} from "./gameplayCallContextProof.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

const guard = [0xa9, 1, 0xd0, 1, 0xea];
async function fixture(
  caller: readonly number[],
  pieces: readonly (readonly [number, readonly number[]])[],
) {
  const bytes = snesCartridgeFixture({ copierHeader: true });
  for (const [offset, program] of pieces) bytes.set(program, 512 + offset);
  return snesStateChangeFixture([...guard, ...caller], { bytes });
}
let near: Awaited<ReturnType<typeof fixture>>,
  long: Awaited<ReturnType<typeof fixture>>,
  multiple: Awaited<ReturnType<typeof fixture>>;
beforeAll(async () => {
  [near, long, multiple] = await Promise.all([
    fixture(
      [0x20, 0x40, 0x80, 0x20, 0x60, 0x80],
      [
        [0x40, [0x48, 0xee, 0, 9, 0x68, 0x60]],
        [0x60, [0xce, 1, 9, 0x60]],
      ],
    ),
    fixture([0x22, 0x40, 0x80, 0x81], [[0x8040, [0xee, 0, 9, 0x6b]]]),
    fixture(
      [0x20, 0x40, 0x80],
      [[0x40, [0xad, 0x19, 0x42, 0xd0, 1, 0x60, 0x60]]],
    ),
  ]);
});
function context(source: GameplaySource): SnesGameplayCallContext {
  const result = source.call_contexts?.find(
    (item): item is SnesGameplayCallContext =>
      item.qualification === "local-discovery-call-return",
  );
  if (result === undefined) throw new Error("Missing original SFC call owner");
  return result;
}
function region(source: GameplaySource, allocation?: GameplayAllocation) {
  const clues = projectCartridgeGameplayClues(source, allocation),
    index = new GameplayConditionalRegionIndex({
      source,
      allocation,
      nodes: new Map(source.nodes.map((node) => [node.point.id, node])),
      changes: new Map(
        clues.state_changes.map((change) => [change.point.id, change]),
      ),
    });
  const edge = source.transfers.find(
    (item) => item.kind === "branch-taken" && item.from === "snes-state:1",
  );
  if (edge === undefined) throw new Error("Missing original outer guard");
  return {
    index,
    edge,
    rule: clues.conditional_rules.find(
      (rule) => rule.edge_ref === edge.source_ref,
    )!,
  };
}

it("advertises call-kind-correlated two/three-byte tuples and keeps source admission separate from region exit selection", () => {
  const schema = new Ajv2020({ strict: false }).compile(
    z.toJSONSchema(snesGameplayCallContextSchema),
  );
  for (const source of [near.source, long.source]) {
    const original = context(source),
      exit = original.returns[0]!,
      traversed = {
        ...original,
        traversed_return_edge_ref: exit.return_edge_ref,
      };
    expect(gameplayCallContextSchema.parse(original)).toEqual(original);
    expect(schema(original)).toBe(true);
    expect(
      original.returns.every(
        (item) =>
          item.stack_pairs.length === (original.call_kind === "JSR" ? 2 : 3),
      ),
    ).toBe(true);
    expect(gameplayCallContextSchema.safeParse(traversed).success).toBe(false);
    expect(gameplayRegionCallContextSchema.parse(traversed)).toEqual(traversed);
    expect(
      gameplayRegionCallContextSchema.safeParse({
        ...original,
        traversed_return_edge_ref: undefined,
      }).success,
    ).toBe(false);
    expect(
      schema({
        ...original,
        call_kind: original.call_kind === "JSR" ? "JSL" : "JSR",
      }),
    ).toBe(false);
    expect(
      gameplayCallContextSchema.safeParse({ ...original, returns: [] }).success,
    ).toBe(false);
    expect(
      gameplayCallContextSchema.safeParse({
        ...original,
        execute: { tool: "discover_snes_code" },
      }).success,
    ).toBe(false);
  }
  const group = context(multiple.source),
    duplicate = { ...group, returns: [...group.returns, group.returns[0]!] };
  expect(group.returns).toHaveLength(2);
  expect(gameplayCallContextSchema.safeParse(duplicate).success).toBe(false);
});

it("validates instruction/transfer identity and physical stack bindings without accepting an indirect call or preselected source exit", () => {
  const edits: ((
    source: GameplaySource,
    packet: SnesGameplayCallContext,
  ) => GameplaySource)[] = [
    (source, packet) => ({
      ...source,
      call_contexts: [{ ...packet, call_edge_ref: packet.call_ref }],
    }),
    (source, packet) => ({
      ...source,
      transfers: source.transfers.map((edge) =>
        edge.source_ref === packet.call_edge_ref
          ? { ...edge, indirect: true }
          : edge,
      ),
    }),
    (source, packet) => ({
      ...source,
      nodes: source.nodes.map((node) =>
        node.point.id === packet.call_point_id
          ? {
              ...node,
              accesses: node.accesses.map((access) =>
                access.purpose === "stack"
                  ? { ...access, space: "nes-ram" }
                  : access,
              ),
            }
          : node,
      ),
    }),
    (source, packet) => ({
      ...source,
      nodes: source.nodes.map((node) =>
        node.point.id === packet.returns[0]!.return_point_id
          ? {
              ...node,
              accesses: node.accesses.map((access) => ({
                ...access,
                value: null,
              })),
            }
          : node,
      ),
    }),
    (source, packet) => ({
      ...source,
      call_contexts: [
        {
          ...packet,
          traversed_return_edge_ref: packet.returns[0]!.return_edge_ref,
        },
      ],
    }),
  ];
  for (const edit of edits) {
    const source = edit(near.source, context(near.source));
    expect(() => region(source)).toThrow(TypeError);
  }
});

it("allows a qualified ordinary PHA/PLA prologue while retaining exact selected exits and excluding a future call from the first effect", () => {
  const { rule } = region(near.source),
    contexts = rule.region.call_contexts!;
  expect(rule.effects.map((effect) => effect.operation)).toEqual([
    "increment",
    "decrement",
  ]);
  expect(contexts).toHaveLength(2);
  for (const call of contexts) {
    if (call.qualification !== "local-discovery-call-return")
      throw new Error("Expected SFC call owner");
    expect(call.traversed_return_edge_ref).toBe(
      call.returns[0]!.return_edge_ref,
    );
    expect(rule.region.point_ids).toContain(call.returns[0]!.return_point_id);
  }
  const first = rule.effects[0]!,
    refs = gameplayConditionalEffectReferences(rule)(first),
    future = contexts[1]!;
  expect(refs).not.toContain(future.call_ref);
  expect(refs).toContain(contexts[0]!.call_ref);
  expect(gameplayCallContextText(rule)).toContain("本区域经过返回");
  const nodes = near.source.nodes.filter((node) =>
    ["PHA", "PLA"].includes(node.point.mnemonic ?? ""),
  );
  expect(nodes).toHaveLength(2);
  for (const node of nodes)
    expect(rule.region.point_ids).toContain(node.point.id);
  const tampered = {
    ...rule,
    region: {
      ...rule.region,
      point_ids: rule.region.point_ids.filter((point) =>
        contexts.every(
          (call) =>
            call.qualification !== "local-discovery-call-return" ||
            call.returns.every((exit) => exit.return_point_id !== point),
        ),
      ),
    },
  };
  expect(() => [...gameplayCallContextReferences(tampered)]).toThrow(
    /traversed/u,
  );
});

it("retains multiple returns only as admission witnesses when the region stops before a callee branch", () => {
  const { rule } = region(multiple.source),
    group = rule.region.call_contexts![0]!;
  if (group.qualification !== "local-discovery-call-return")
    throw new Error("Expected SFC call owner");
  expect(group.returns).toHaveLength(2);
  expect(group.traversed_return_edge_ref).toBeUndefined();
  expect(rule.region.stop_reason).toBe("branch");
  expect(rule.effects).toEqual([]);
  expect(rule.region.point_ids).not.toContain(
    group.returns[0]!.return_point_id,
  );
  expect(gameplayCallContextText(rule)).toContain(
    "匹配返回仅作进入资格，本区域尚未经过返回",
  );
  expect(new Set(gameplayCallContextReferences(rule))).toEqual(
    new Set(group.source_refs),
  );
});

it("stops before independent roots, joins and original phase points inside an otherwise matched call", () => {
  const original = region(near.source).rule,
    update = original.effects[0]!,
    node = near.source.nodes.find((item) => item.point.id === update.point.id)!;
  for (const kind of ["root", "join", "phase"] as const) {
    const source: GameplaySource =
        kind === "root"
          ? {
              ...near.source,
              entries: [
                ...near.source.entries,
                {
                  point_id: node.point.id,
                  address: node.point.address,
                  source_ref: "/independent-root",
                },
              ],
            }
          : kind === "phase"
            ? { ...near.source, control_boundary_point_ids: [node.point.id] }
            : {
                ...near.source,
                transfers: [
                  ...near.source.transfers,
                  {
                    ...near.source.transfers.find(
                      (edge) => edge.to === node.point.id,
                    )!,
                    id: "extra-original-incoming",
                    from: near.source.entries[0]!.point_id!,
                    source_ref: "/extra-original-incoming",
                  },
                ],
              },
      result = region(source).rule;
    expect(result.effects).toEqual([]);
    expect(result.region.point_ids).not.toContain(node.point.id);
    expect(result.region.stop_reason).toBe(
      kind === "join" ? "join" : "control-transfer",
    );
    expect(gameplayCallContextText(result)).toContain("本区域尚未经过返回");
  }
});

it("admits nested call proof strings and each new visit before native expansion and preserves the original source on refusal", () => {
  const original = context(near.source);
  if (original.call_kind !== "JSR")
    throw new Error("Expected original near-call fixture");
  const longRef = `/retained/${"x".repeat(65536)}`,
    packet = {
      ...original,
      returns: original.returns.map((exit) => ({
        ...exit,
        source_refs: [...exit.source_refs, longRef],
      })),
      source_refs: [...original.source_refs, longRef],
    },
    source = { ...near.source, call_contexts: [packet] },
    snapshot = JSON.stringify(source),
    failure = new Error("nested call admission");
  let admitted = 0;
  expect(() =>
    region(source, {
      reserve(bytes, phase) {
        if (phase === "gameplay-region-call-proof") {
          admitted = bytes;
          throw failure;
        }
      },
    }),
  ).toThrow(failure);
  expect(admitted).toBeGreaterThan(longRef.length * 4);
  expect(JSON.stringify(source)).toBe(snapshot);
  expect(() => {
    const { index, edge } = region(near.source, {
      reserve(_bytes, phase) {
        if (phase === "gameplay-region-call-visit") throw failure;
      },
    });
    index.branch(edge);
  }).toThrow(failure);
});
