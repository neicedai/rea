import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  buildGameplayMechanicGraph,
  gameplayEffectId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
} from "./gameplayMechanicGraph.js";

/** Literal source programs establish event identities; no provider or play observation is simulated. */
async function project(program: number[]) {
  const fixture = nesPpuFixture(program),
    path = "/synthetic/memory-flow-graph.nes",
    { trace, header } = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        max_instructions: 64,
      },
    ),
    report = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header,
      code_trace: trace,
      limitations: ["Synthetic conditional source path, not observed play."],
    });
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(
      adaptNesTraceGameplaySource(report),
      `ev_${"a".repeat(64)}`,
    ),
  );
}
it("keeps an unconditional writer and the exact masked read-to-condition chain without inventing a conditional effect", async () => {
  const report = await project([
      0xa9, 3, 0x85, 0, 0xa5, 0, 0x29, 1, 0xc9, 1, 0xf0, 1, 0xea, 2,
    ]),
    flow = report.memory_flows[0]!,
    rule = report.conditional_rules[0]!,
    graph = report.mechanic_graph;
  expect(report.memory_flows).toHaveLength(1);
  expect(rule.effects).toEqual([]);
  expect(graph.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: gameplayMemoryWriteId(flow.write_ref),
        kind: "memory-write",
        point_id: flow.write_point_id,
      }),
      expect.objectContaining({
        id: gameplayMemoryReadId(flow.read_ref),
        kind: "memory-read",
        point_id: flow.read_point_id,
      }),
    ]),
  );
  expect(graph.links).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: gameplayMemoryWriteId(flow.write_ref),
        to: gameplayMemoryReadId(flow.read_ref),
        kind: "reaching-write",
        relation: "conditional-trace-last-writer",
        at_point_id: flow.read_point_id,
      }),
      expect.objectContaining({
        from: gameplayMemoryReadId(flow.read_ref),
        to: gameplayRuleId(rule.edge_ref),
        kind: "read-condition",
        relation: "actual-read",
        role: "lhs",
        byte_position: 0,
        mask: 1,
        at_point_id: flow.read_point_id,
      }),
    ]),
  );
  expect(graph.links.some((link) => link.kind === "conditional-effect")).toBe(
    false,
  );
});
it("attaches an actual conditional RMW effect to its final write event while retaining its two physical bus writes", async () => {
  const report = await project([
      0xa9, 2, 0x85, 0, 0xa9, 0, 0xf0, 1, 0xea, 0xe6, 0, 0xa5, 0, 0xc9, 3, 0xf0,
      1, 0xea, 2,
    ]),
    effect = report.conditional_rules
      .flatMap((rule) => rule.effects)
      .find((item) => item.operation === "increment")!,
    final = effect.writes.at(-1)!,
    flow = report.memory_flows.find(
      (item) => item.write_ref === final.source_ref,
    )!;
  expect(effect.writes.map((write) => write.value)).toEqual([2, 3]);
  expect(flow).toBeDefined();
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: gameplayEffectId(effect.point.id),
      to: gameplayMemoryWriteId(final.source_ref),
      kind: "effect-memory-write",
      relation: "physical-write",
      at_point_id: effect.point.id,
    }),
  );
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      from: gameplayMemoryWriteId(final.source_ref),
      to: gameplayMemoryReadId(flow.read_ref),
      kind: "reaching-write",
    }),
  );
  expect(
    report.mechanic_graph.links.some(
      (link) =>
        link.kind === "reaching-write" &&
        link.from === gameplayMemoryWriteId(effect.writes[0]!.source_ref),
    ),
  ).toBe(false);
});
it("uses the historical actual read rather than a later read of the same cell or a write made before the branch", async () => {
  const sameCell = await project([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0xa6, 0, 0xc9, 2, 0xf0, 1, 0xea, 2,
    ]),
    rule = sameCell.conditional_rules[0]!,
    subject = rule.condition.subjects.find(
      (item) => item.kind === "state-variable",
    )!,
    links = sameCell.mechanic_graph.links.filter(
      (link) => link.kind === "read-condition",
    );
  expect(sameCell.memory_flows).toHaveLength(2);
  expect(links).toHaveLength(1);
  expect(links[0]).toMatchObject({
    from: gameplayMemoryReadId(subject.access_ref!),
    at_point_id: subject.at_point_id,
  });
  expect(subject.at_point_id).not.toBe(rule.branch.id);
  const overwritten = await project([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0xaa, 0xa9, 7, 0x85, 0, 0xe0, 2, 0xf0, 1, 0xea,
      2,
    ]),
    newerWrite = overwritten.memory_accesses.find(
      (access) => access.kind === "write" && access.value === 7,
    )!;
  expect(newerWrite).toBeDefined();
  expect(
    overwritten.memory_flows.some(
      (flow) => flow.write_ref === newerWrite.source_ref,
    ),
  ).toBe(false);
  expect(
    overwritten.mechanic_graph.links.filter(
      (link) => link.kind === "read-condition",
    ),
  ).toHaveLength(1);
});
it("links the actual copied-cell reload while retaining its earlier RAM-read copy proof separately", async () => {
  const report = await project([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0x85, 1, 0xa5, 1, 0xc9, 2, 0xf0, 1, 0xea, 2,
    ]),
    old = report.memory_flows.find((flow) => flow.address === 0)!,
    copied = report.memory_flows.find((flow) => flow.address === 1)!,
    rule = report.conditional_rules[0]!,
    subject = rule.condition.subjects.find(
      (item) => item.kind === "state-variable",
    )!,
    links = report.mechanic_graph.links.filter(
      (link) => link.kind === "read-condition",
    );
  expect(subject).toMatchObject({
    address: 1,
    access_ref: copied.read_ref,
    at_point_id: copied.read_point_id,
  });
  expect(subject.source_refs).toContain(old.read_ref);
  expect(
    report.mechanic_graph.nodes.some(
      (node) => node.id === gameplayMemoryReadId(copied.read_ref),
    ),
  ).toBe(true);
  expect(links).toMatchObject([
    {
      from: gameplayMemoryReadId(copied.read_ref),
      to: gameplayRuleId(rule.edge_ref),
      at_point_id: copied.read_point_id,
    },
  ]);
  expect(
    links.some((link) => link.from === gameplayMemoryReadId(old.read_ref)),
  ).toBe(false);
});
it("does not manufacture event causality from a shared cell, a missing flow or a value-equivalence subject", async () => {
  const report = await project([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0xc9, 2, 0xf0, 1, 0xea, 2,
    ]),
    noFlows = buildGameplayMechanicGraph({ ...report, memory_flows: [] }),
    equivalent = structuredClone(report);
  for (const rule of equivalent.conditional_rules)
    rule.condition.subjects = rule.condition.subjects.map((subject) =>
      subject.kind !== "state-variable"
        ? subject
        : {
            ...subject,
            relation: "value-equivalent",
            access_ref: null,
          },
    );
  expect(
    noFlows.links.some(
      (link) =>
        link.kind === "reaching-write" || link.kind === "read-condition",
    ),
  ).toBe(false);
  const graph = buildGameplayMechanicGraph(equivalent);
  expect(graph.links.some((link) => link.kind === "reaching-write")).toBe(true);
  expect(graph.links.some((link) => link.kind === "read-condition")).toBe(
    false,
  );
  expect(
    graph.links.some(
      (link) =>
        link.kind === "condition-state" && link.relation === "value-equivalent",
    ),
  ).toBe(true);
});
