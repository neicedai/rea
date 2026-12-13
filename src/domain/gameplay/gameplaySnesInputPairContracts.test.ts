import { expect, it } from "vitest";
import type {
  GameplayInputPairLink,
  GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayInputPairLinkSchema } from "./gameplayInputPairs.js";
import { gameplayMechanicGraphSchema } from "./gameplayExplanation.js";
import { gameplayInputPairConditionStatements } from "./gameplayInputPairStatements.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { snesGameplayInputPairFixture } from "./snesGameplayInputPair.fixture.js";

const evidence = `ev_${"d".repeat(64)}`;
const project = (source: GameplaySource) =>
  projectCartridgeGameplay(source, evidence);

it("keeps two SFC reads ordered by the shared local path when source point arrays are reordered", async () => {
  const fixture = await snesGameplayInputPairFixture(),
    source = fixture.source,
    report = project(source),
    original = report.input_pair_links.filter(
      (link) => link.address === fixture.result_offset,
    );
  expect(original).toHaveLength(8);
  expect(original).toMatchObject(
    Array.from({ length: 8 }, (_, bit) => ({
      relation: "local-path-bit-function",
      space: "snes-wram",
      byte_position: 0,
      target_bit: bit,
      truth_table: 2,
    })),
  );
  const reordered = project({ ...source, nodes: [...source.nodes].reverse() });
  expect(reordered.input_pair_links).toEqual(report.input_pair_links);
  const graphLinks = report.mechanic_graph.links.filter(
    (link) => link.kind === "input-pair-write",
  );
  expect(graphLinks).toHaveLength(report.input_pair_links.length * 2);
  expect(
    gameplayMechanicGraphSchema.safeParse(report.mechanic_graph).success,
  ).toBe(true);
  for (const link of original) {
    const edges = graphLinks.filter(
      (edge) =>
        edge.to === `memory-write:${link.write_ref}` &&
        edge.mask === 1 << link.target_bit,
    );
    expect(edges).toMatchObject([
      {
        relation: link.relation,
        byte_position: 0,
        bit_mapping: {
          source_bit: link.earlier_source_bit,
          target_bit: link.target_bit,
        },
        input_pair: { operand: "earlier", truth_table: 2 },
      },
      {
        relation: link.relation,
        byte_position: 0,
        bit_mapping: {
          source_bit: link.later_source_bit,
          target_bit: link.target_bit,
        },
        input_pair: { operand: "later", truth_table: 2 },
      },
    ]);
  }
});

it("rejects missing SFC pair coordinates, conflicting destination owners and fabricated local continuity", async () => {
  const fixture = await snesGameplayInputPairFixture(),
    source = fixture.source,
    pair = source.input_pair_links![0]!,
    missing = { ...pair } as Record<string, unknown>;
  delete missing.byte_position;
  expect(gameplayInputPairLinkSchema.safeParse(missing).success).toBe(false);
  for (const patch of [
    { byte_position: 1 },
    { truth_table: 3 },
    { target_bit: 8 },
    { address: 0x20000 },
    { relation: "conditional-trace-bit-function" },
    {
      earlier_input_ref: pair.later_input_ref,
      earlier_input_point_id: pair.later_input_point_id,
      later_input_ref: pair.earlier_input_ref,
      later_input_point_id: pair.earlier_input_point_id,
    },
    {
      later_input_ref: pair.earlier_input_ref,
      later_input_point_id: pair.earlier_input_point_id,
    },
    { source_refs: [pair.earlier_input_ref, pair.write_ref] },
  ]) {
    const forged = { ...pair, ...patch } as GameplayInputPairLink;
    expect(() => project({ ...source, input_pair_links: [forged] })).toThrow(
      /input-pair link/u,
    );
  }
  expect(() => project({ ...source, input_pair_links: [pair, pair] })).toThrow(
    /input-pair link/u,
  );
  expect(() => project({ ...source, local_paths: [] })).toThrow(
    /input-pair link/u,
  );
  const paths = source.local_paths!;
  expect(() =>
    project({
      ...source,
      local_paths: [...paths, [pair.earlier_input_point_id]],
    }),
  ).toThrow(/local input path/u);
  const entry = source.entries[0]!;
  expect(() =>
    project({
      ...source,
      entries: [
        ...source.entries,
        { ...entry, point_id: pair.later_input_point_id },
      ],
    }),
  ).toThrow(/local input path/u);
  const edge = source.transfers.find(
    (transfer) =>
      transfer.admission === "followed" &&
      transfer.to === pair.later_input_point_id,
  )!;
  expect(() =>
    project({
      ...source,
      transfers: source.transfers.map((transfer) =>
        transfer.id === edge.id
          ? { ...transfer, kind: "call" as const }
          : transfer,
      ),
    }),
  ).toThrow(/local input path/u);
  const single = {
    input_ref: pair.earlier_input_ref,
    input_point_id: pair.earlier_input_point_id,
    write_ref: pair.write_ref,
    write_point_id: pair.write_point_id,
    space: "snes-wram" as const,
    address: pair.address,
    byte_position: 0 as const,
    source_bit: pair.earlier_source_bit,
    target_bit: pair.target_bit,
    relation: "local-path-bit-copy" as const,
    source_refs: pair.source_refs,
  };
  expect(() => project({ ...source, input_bit_links: [single] })).toThrow(
    /input-pair link/u,
  );
});

it("uses the later predicate byte independently of the writer byte and preserves raw sample meaning", async () => {
  for (const kind of [
    "press",
    "word-xba",
    "word-xba-high-read",
    "word-xba-word-test",
  ] as const) {
    const fixture = await snesGameplayInputPairFixture(kind),
      report = project(fixture.source),
      index = new GameplayCausalIndex(report),
      rule = report.conditional_rules.find(
        (entry) =>
          entry.branch.address === fixture.input_branch &&
          entry.condition.predicate?.kind === "zero-test" &&
          !entry.condition.predicate.equals_zero,
      )!,
      query = {
        rule,
        flows: index.conditionFlows(rule),
        links: index.pairLinks,
        accesses: index.accesses,
        labels: labelIndex(undefined, new Map()),
        scope: new Set(report.points.map((point) => point.id)),
      },
      statements = gameplayInputPairConditionStatements(query);
    expect(statements).toHaveLength(1);
    const text = statements[0]!.statement.text;
    expect(text).toContain("原始位取值对");
    expect(text).not.toContain("按下变化候选");
    expect(text).toContain("不证明两次独立硬件采样");
    if (kind !== "press") expect(text).toContain("本次局部发现路径");
    if (kind === "word-xba-high-read" || kind === "word-xba-word-test")
      expect(text).toContain("逻辑高字节");
    const predicate = rule.condition.predicate;
    if (kind === "press" || kind === "word-xba") {
      expect(predicate).toMatchObject({
        kind: "zero-test",
        expression: "masked-result",
        mask: 0x80,
      });
    }
    expect(text).toContain("本次已选条件对较早→较晚原位接受的取值对为 0→1");
    if (
      predicate?.kind !== "zero-test" ||
      (predicate.expression !== "masked-value" &&
        predicate.expression !== "masked-result")
    )
      throw new Error("Expected exact retained masked test");
    const zeroRule = report.conditional_rules.find(
        (entry) =>
          entry.branch.address === fixture.input_branch &&
          entry.condition.predicate?.kind === "zero-test" &&
          entry.condition.predicate.equals_zero,
      )!,
      zero = gameplayInputPairConditionStatements({
        ...query,
        rule: zeroRule,
        flows: index.conditionFlows(zeroRule),
      });
    expect(zero[0]!.statement.text).toContain(
      "本次已选条件对较早→较晚原位接受的取值对为 0→0、1→0、1→1",
    );
    const multi = gameplayInputPairConditionStatements({
      ...query,
      rule: {
        ...rule,
        condition: {
          ...rule.condition,
          predicate: { ...predicate, mask: predicate.mask | 1 },
        },
      },
    });
    expect(multi[0]!.statement.text).toContain(
      "未把多位判断化为单个位的触发规则",
    );
    expect(multi[0]!.statement.text).not.toContain(
      "本次已选条件对较早→较晚原位接受",
    );
    const ambiguous = gameplayInputPairConditionStatements({
      ...query,
      rule: {
        ...rule,
        condition: {
          ...rule.condition,
          subjects: rule.condition.subjects.flatMap((subject) => [
            subject,
            {
              ...subject,
              byte_position:
                subject.byte_position === 0 ? (1 as const) : (0 as const),
            },
          ]),
        },
      },
    });
    expect(ambiguous[0]!.statement.text).not.toContain(
      "本次已选条件对较早→较晚原位接受",
    );
    if (predicate.expression === "masked-result") {
      const operands = gameplayInputPairConditionStatements({
        ...query,
        rule: {
          ...rule,
          condition: {
            ...rule.condition,
            subjects: rule.condition.subjects.map((subject) => ({
              ...subject,
              role: "rhs" as const,
            })),
          },
        },
      });
      expect(operands[0]!.statement.text).toContain("仅确认这些位参与条件");
      expect(operands[0]!.statement.text).not.toContain(
        "本次已选条件对较早→较晚原位接受",
      );
      const mixed = gameplayInputPairConditionStatements({
        ...query,
        rule: {
          ...rule,
          condition: {
            ...rule.condition,
            subjects: rule.condition.subjects.flatMap((subject) => [
              subject,
              {
                ...subject,
                role: "rhs" as const,
                byte_position:
                  subject.byte_position === 0 ? (1 as const) : (0 as const),
              },
            ]),
          },
        },
      });
      expect(mixed[0]!.statement.text).not.toContain(
        "本次已选条件对较早→较晚原位接受",
      );
    }
  }
});
