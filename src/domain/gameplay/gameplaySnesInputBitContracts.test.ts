import { expect, it } from "vitest";
import type { GameplayInputBitLink } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayInputBitLinkSchema } from "./gameplayInputBits.js";
import { gameplayMechanicGraphSchema } from "./gameplayExplanation.js";
import { gameplayInputBitStatements } from "./gameplayInputBitStatements.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { snesGameplayInputPairFixture } from "./snesGameplayInputPair.fixture.js";

const evidence = `ev_${"b".repeat(64)}`;

it("retains local copied and inverted SFC bit equations without naming observed buttons", async () => {
  for (const [kind, relation, wording] of [
    ["cancel-earlier", "local-path-bit-copy", "值相同"],
    ["inverted", "local-path-bit-inversion", "互为取反"],
  ] as const) {
    const fixture = await snesGameplayInputPairFixture(kind),
      report = projectCartridgeGameplay(fixture.source, evidence),
      writePoint = report.points.find(
        (point) => point.address === fixture.result_write,
      )!,
      links = report.input_bit_links.filter(
        (link) => link.write_point_id === writePoint.id,
      );
    expect(links).toHaveLength(8);
    expect(links).toMatchObject(
      Array.from({ length: 8 }, (_, bit) => ({
        relation,
        space: "snes-wram",
        address: fixture.result_offset,
        byte_position: 0,
        source_bit: bit,
        target_bit: bit,
      })),
    );
    const graphLinks = report.mechanic_graph.links.filter(
      (link) =>
        link.kind === "input-bit-write" && link.at_point_id === writePoint.id,
    );
    expect(graphLinks).toHaveLength(8);
    expect(graphLinks).toMatchObject(
      links.map((link) => ({
        relation,
        byte_position: 0,
        mask: 1 << link.target_bit,
        bit_mapping: {
          source_bit: link.source_bit,
          target_bit: link.target_bit,
        },
        source_refs: link.source_refs,
      })),
    );
    expect(
      gameplayMechanicGraphSchema.safeParse(report.mechanic_graph).success,
    ).toBe(true);
    const statements = gameplayInputBitStatements(links, {
      accesses: new Map(
        report.memory_accesses.map((access) => [access.source_ref, access]),
      ),
      labels: labelIndex(undefined, new Map()),
      scope: new Set(report.points.map((point) => point.id)),
    });
    expect(statements).toHaveLength(1);
    expect(statements[0]!.text).toContain("本次局部发现路径");
    expect(statements[0]!.text).toContain("逻辑低字节");
    expect(statements[0]!.text).toContain(wording);
    expect(statements[0]!.text).not.toContain("对应位值相同");
    expect(
      report.input_candidates.every((input) => input.button_mapping === null),
    ).toBe(true);
  }
});

it("rejects SFC bit links with missing logical coordinates or inconsistent physical output facts", async () => {
  const fixture = await snesGameplayInputPairFixture("inverted"),
    source = fixture.source,
    link = source.input_bit_links!.find(
      (entry) => entry.relation === "local-path-bit-inversion",
    )!,
    project = (links: readonly GameplayInputBitLink[]) =>
      projectCartridgeGameplay({ ...source, input_bit_links: links }, evidence);
  const missing = { ...link } as Record<string, unknown>;
  delete missing.byte_position;
  expect(gameplayInputBitLinkSchema.safeParse(missing).success).toBe(false);
  for (const patch of [
    { byte_position: 1 },
    { source_bit: 8 },
    { target_bit: 8 },
    { address: 0x20000 },
    { space: "nes-ram" },
    { relation: "conditional-trace-bit-copy" },
    { source_refs: [link.input_ref] },
  ]) {
    const forged = { ...link, ...patch } as GameplayInputBitLink;
    expect(() => project([forged])).toThrow(/input-bit link/u);
  }
  expect(() => project([link, link])).toThrow(/input-bit link/u);
  const possible = source.state_change_facts!.map((fact) => ({
    ...fact,
    writes: fact.writes.map((write) =>
      write.write_ref === link.write_ref
        ? { ...write, certainty: "possible" as const }
        : write,
    ),
  }));
  expect(() =>
    projectCartridgeGameplay(
      { ...source, state_change_facts: possible },
      evidence,
    ),
  ).toThrow(/input-bit link/u);
});

it("keeps SFC graph equations strict and admits normalization allocation before cloning proofs", async () => {
  const fixture = await snesGameplayInputPairFixture("inverted"),
    report = projectCartridgeGameplay(fixture.source, evidence),
    edge = report.mechanic_graph.links.find(
      (link) => link.kind === "input-bit-write",
    )!,
    missing = { ...edge } as Record<string, unknown>;
  delete missing.byte_position;
  expect(
    gameplayMechanicGraphSchema.safeParse({
      ...report.mechanic_graph,
      links: [missing],
    }).success,
  ).toBe(false);
  expect(
    gameplayMechanicGraphSchema.safeParse({
      ...report.mechanic_graph,
      links: [
        { ...edge, relation: "conditional-trace-bit-copy", byte_position: 1 },
      ],
    }).success,
  ).toBe(false);
  const rejected = new Error("stop before normalized bit proof allocation"),
    before = JSON.stringify(fixture.source);
  expect(() =>
    projectCartridgeGameplay(fixture.source, evidence, undefined, {
      reserve: (_bytes, phase) => {
        if (phase === "input-bit-normalization-schema") throw rejected;
      },
    }),
  ).toThrow(rejected);
  expect(JSON.stringify(fixture.source)).toBe(before);
});
