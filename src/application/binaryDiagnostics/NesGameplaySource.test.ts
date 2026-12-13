import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  nesGameplayCartridge,
  nesGameplayInputStateProgram,
  nesGameplayProvenanceCartridge,
} from "../../../tests/fixtures/nesGameplayCartridge.js";
import {
  nesCodeDiscoveryReportSchema,
  type NesCodeDiscovery,
} from "../../domain/nesCodeDiscovery.js";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
  type GameplayConditionSubject,
} from "../../domain/gameplay/cartridgeGameplay.js";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import { adaptNesGameplaySource } from "../../domain/gameplay/nesGameplaySource.js";
import { NesCartridgeProvider } from "../../native/nes/NesCartridgeProvider.js";
import { NesCodeDiscoveryService } from "./NesCodeDiscoveryService.js";

function resolveReference(source: unknown, reference: string): unknown {
  let value = source;
  for (const part of reference.slice(1).split("/")) {
    if (value === null || typeof value !== "object")
      throw new Error(`Reference leaves its source: ${reference}`);
    value = Reflect.get(
      value,
      part.replaceAll("~1", "/").replaceAll("~0", "~"),
    );
  }
  expect(value, reference).not.toBeUndefined();
  return value;
}

function verifyReferences(source: GameplaySource, report: unknown) {
  for (const node of source.nodes) {
    for (const ref of [
      node.point.analysis_ref,
      node.point.context_ref,
      node.point.instruction_ref,
    ])
      if (ref !== null) resolveReference(report, ref);
    for (const access of node.accesses)
      resolveReference(report, access.source_ref);
  }
  for (const transfer of source.transfers) {
    resolveReference(report, transfer.source_ref);
    for (const ref of [
      ...(transfer.condition?.predicate_refs ?? []),
      ...(transfer.condition?.producer_refs ?? []),
      ...(transfer.condition?.subjects.flatMap((subject) => [
        ...subject.source_refs,
        ...(subject.access_ref === null ? [] : [subject.access_ref]),
      ]) ?? []),
    ])
      resolveReference(report, ref);
  }
  for (const link of source.input_state_links ?? [])
    for (const reference of link.source_refs)
      resolveReference(report, reference);
}

function verifyPointMapping(
  source: GameplaySource,
  graph: Extract<NesCodeDiscovery, { status: "derived" }>,
) {
  for (const analysis of graph.analyses) {
    const point = source.nodes.find(
      (node) => node.point.id === `nes-analysis:${analysis.index}`,
    )!.point;
    const instruction = graph.nodes[analysis.node_index]!;
    expect(point.instruction_ref).toBe(
      `/code_discovery/nodes/${instruction.index}`,
    );
    expect(point.file_offsets).toEqual(instruction.file_offsets);
    expect(point.context_ref).toBe(
      `/code_discovery/contexts/${instruction.context_index}`,
    );
  }
}

function verifyCounterSubject(
  subjects: readonly GameplayConditionSubject[],
  graph: Extract<NesCodeDiscovery, { status: "derived" }>,
  incrementAddress: number,
) {
  const counterSubject = subjects.find(
    (subject) => subject.kind === "state-variable" && subject.address === 0,
  );
  expect(counterSubject).toMatchObject({
    kind: "state-variable",
    space: "nes-ram",
    address: 0,
    role: "lhs",
  });
  expect(
    counterSubject?.source_refs.some((reference) =>
      reference.startsWith("/code_discovery/write_witnesses/"),
    ),
  ).toBe(true);
  const counterWriters = (counterSubject?.source_refs ?? []).filter(
    (reference) => reference.startsWith("/code_discovery/write_witnesses/"),
  );
  expect(
    counterWriters.some((reference) => {
      const writer =
        graph.write_witnesses[Number(reference.split("/").at(-1))]!;
      return graph.nodes[writer.node_index]!.address === incrementAddress;
    }),
  ).toBe(true);
}

async function discover(maxWork?: number, fixture = nesGameplayCartridge()) {
  const workspace = await createTestTempDirectory("rea-nes-gameplay-source-");
  const path = join(workspace, "input-counter-state.nes");
  await writeFile(path, fixture.bytes);
  const service = new NesCodeDiscoveryService(new NesCartridgeProvider());
  try {
    const result = await service.discover({
      path,
      initial: fixture.initial,
      roots: fixture.roots,
      max_nodes: fixture.max_nodes,
      max_work_items: maxWork ?? fixture.max_work_items,
    });
    if (!result.ok) throw result.error;
    return {
      fixture,
      evidence: result.value,
      report: nesCodeDiscoveryReportSchema.parse(
        result.value.normalized_result,
      ),
    };
  } finally {
    await service.close();
  }
}

it("derives input-conditioned counter and threshold writes from the actual NROM discovery", async () => {
  const { fixture, evidence, report } = await discover();
  if (report.code_discovery.status !== "derived")
    throw new Error(report.code_discovery.reason);
  const graph = report.code_discovery;
  const original = structuredClone(report);
  const source = adaptNesGameplaySource(report);
  const projected = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence.evidence_id),
  );
  expect(report).toEqual(original);
  expect(source.nodes).toHaveLength(graph.analyses.length);
  expect(source.nodes.flatMap((node) => node.accesses)).toHaveLength(
    graph.data_references.length,
  );
  verifyReferences(source, report);
  verifyPointMapping(source, graph);
  const input = projected.input_candidates.find(
    (candidate) => candidate.cpu_address === 0x4016,
  );
  expect(input).toMatchObject({ button_mapping: null });
  expect(
    projected.memory_accesses.find(
      (access) => access.source_ref === input?.access_ref,
    ),
  ).toMatchObject({ value: null, bits: null, space: "io" });
  const variables = projected.state_variables;
  expect(variables.map((variable) => variable.address).sort()).toEqual([0, 1]);
  expect(variables.every((variable) => variable.semantic_role === null)).toBe(
    true,
  );
  expect(projected.memory_accesses).toContainEqual(
    expect.objectContaining({
      cpu_address: 0x0800,
      address: 0,
      space: "nes-ram",
    }),
  );
  expect(
    projected.memory_accesses.some((access) => access.purpose === "stack"),
  ).toBe(true);
  const inputRule = projected.conditional_rules.find(
    (rule) =>
      rule.branch.address === fixture.addresses.input_branch &&
      rule.outcome === "branch-not-taken",
  );
  expect(inputRule?.condition).toMatchObject({ flag: "z", value: false });
  expect(inputRule!.condition.predicate).toEqual({
    kind: "zero-test",
    width_bits: 8,
    operation_width_bits: 8,
    expression: "masked-value",
    mask: 1,
    equals_zero: false,
  });
  expect(inputRule?.condition.summary).toContain("AND #$01");
  expect(inputRule?.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "input-read",
      access_ref: input?.access_ref,
      mask: 1,
      relation: "local-dataflow",
      role: "result",
      byte_position: 0,
      at_point_id: inputRule?.branch.id,
    }),
  );
  const increment = inputRule?.effects.find(
    (effect) => effect.operation === "increment",
  );
  expect(increment?.point.address).toBe(fixture.addresses.increment);
  expect(increment?.writes.map((write) => write.value)).toEqual([2, 3]);
  expect(increment?.writes.every((write) => write.address === 0)).toBe(true);
  expect(increment?.read_refs).toHaveLength(1);
  const threshold = projected.conditional_rules.find(
    (rule) => rule.branch.address === fixture.addresses.threshold_branch,
  );
  expect(threshold?.condition).toMatchObject({ flag: "c", value: true });
  expect(threshold!.condition.predicate).toEqual({
    kind: "comparison",
    width_bits: 8,
    operator: "unsigned-ge",
    operand: { origin: "immediate", known_mask: 255, value: 3 },
  });
  expect(threshold?.condition.summary).toContain(">= $03");
  verifyCounterSubject(
    threshold?.condition.subjects ?? [],
    graph,
    fixture.addresses.increment,
  );
  expect(threshold?.effects).toContainEqual(
    expect.objectContaining({
      operation: "store",
      writes: [expect.objectContaining({ address: 1, value: 1 })],
    }),
  );
  const continuation = graph.continuations.find(
    (item) =>
      graph.nodes[item.call_node_index]!.address === fixture.addresses.call,
  );
  expect(continuation).toBeDefined();
  expect(
    graph.edges.some(
      (edge) =>
        edge.kind === "return" &&
        edge.continuation_index === continuation?.index,
    ),
  ).toBe(true);
  expect(projected.coverage.whole_game_rules_complete).toBe(false);
  expect(
    projected.unresolved_questions.map((question) => question.topic),
  ).toContain("win-loss");

  const ambiguous = structuredClone(report);
  if (ambiguous.code_discovery.status !== "derived")
    throw new Error("Missing cloned graph");
  const edge = graph.edges.find(
    (item) =>
      graph.nodes[item.from]!.address === fixture.addresses.input_branch &&
      item.kind === "branch-not-taken",
  )!;
  const destination = graph.analyses.find(
    (analysis) => analysis.node_index === edge.to,
  )!;
  ambiguous.code_discovery.analyses.push({
    ...structuredClone(destination),
    index: graph.analyses.length,
  });
  const transfer = adaptNesGameplaySource(ambiguous).transfers.find(
    (item) => item.source_ref === `/code_discovery/edges/${edge.index}`,
  );
  expect(transfer).toMatchObject({ to: null, admission: "unresolved" });
  expect(transfer?.unresolved_reason).toContain("multiple examined analyses");
});

it("retains a real work-budget boundary and an unavailable source without inventing rules", async () => {
  const { evidence, report } = await discover(1);
  const source = adaptNesGameplaySource(report);
  const projected = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence.evidence_id),
  );
  expect(source.termination).toBe("work-item-budget");
  expect(source.pending_refs.length).toBeGreaterThan(0);
  expect(projected.conditional_rules).toEqual([]);
  expect(projected.coverage.whole_game_rules_complete).toBe(false);
  for (const reference of source.pending_refs)
    resolveReference(report, reference);
  const unavailable = adaptNesGameplaySource({
    ...report,
    code_discovery: {
      status: "unsupported",
      reason: "Authored unsupported board qualification",
    },
  });
  expect(unavailable).toMatchObject({
    status: "unavailable",
    termination: null,
    nodes: [],
    transfers: [],
    frontier_refs: ["/code_discovery"],
  });
});

it("uses actual store/load writer provenance and stops input attribution at clobbers, joins and calls", async () => {
  for (const kind of [
    "store-load",
    "replaced-read",
    "clobber",
    "branch-join",
    "call-boundary",
  ] as const) {
    const fixture = nesGameplayProvenanceCartridge(kind);
    const { report } = await discover(undefined, fixture);
    const source = adaptNesGameplaySource(report);
    verifyReferences(source, report);
    const rules = source.transfers.filter(
      (transfer) =>
        source.nodes.find((node) => node.point.id === transfer.from)?.point
          .address === fixture.addresses.provenance_branch,
    );
    expect(rules.length, kind).toBeGreaterThan(0);
    const subjects = rules
      .flatMap((transfer) => transfer.condition?.subjects ?? [])
      .filter((subject) => subject.kind === "input-read");
    if (kind === "store-load" || kind === "replaced-read") {
      expect(subjects.length, kind).toBeGreaterThan(0);
      const expectedAddress = kind === "store-load" ? 0x4016 : 0x4017;
      for (const subject of subjects) {
        expect(subject).toMatchObject({ mask: 1, relation: "local-dataflow" });
        expect(resolveReference(report, subject.access_ref)).toMatchObject({
          address: expectedAddress,
          kind: "read",
          value: null,
        });
        expect(
          subject.source_refs.some((reference) =>
            reference.startsWith("/code_discovery/write_witnesses/"),
          ),
        ).toBe(true);
      }
    } else expect(subjects, kind).toEqual([]);
  }
});

it("uses actual result sign bits without mistaking a wrapped comparison for an input sign test", async () => {
  for (const kind of ["raw-sign", "masked-sign", "compare-sign"] as const) {
    const fixture = nesGameplayProvenanceCartridge(kind);
    const { report } = await discover(undefined, fixture);
    const source = adaptNesGameplaySource(report);
    verifyReferences(source, report);
    const conditions = source.transfers
      .filter(
        (transfer) =>
          source.nodes.find((node) => node.point.id === transfer.from)?.point
            .address === fixture.addresses.provenance_branch,
      )
      .flatMap((transfer) =>
        transfer.condition === null ? [] : [transfer.condition],
      );
    expect(conditions.length, kind).toBeGreaterThan(0);
    const subjects = conditions
      .flatMap((condition) => condition.subjects)
      .filter((subject) => subject.kind === "input-read");
    if (kind === "masked-sign") expect(subjects).toEqual([]);
    else {
      expect(subjects.length, kind).toBeGreaterThan(0);
      expect(
        subjects.every(
          (subject) => subject.mask === (kind === "raw-sign" ? 0x80 : 1),
        ),
      ).toBe(true);
      if (kind === "compare-sign")
        expect(conditions.map((condition) => condition.predicate)).toEqual(
          conditions.map((condition) => ({
            kind: "wrapped-subtraction-sign",
            width_bits: 8,
            operand: { origin: "immediate", known_mask: 255, value: 0x80 },
            is_set: condition.value,
          })),
        );
      else
        expect(conditions.map((condition) => condition.predicate)).toEqual(
          conditions.map((condition) => ({
            kind: "bit-test",
            width_bits: 8,
            expression: "result",
            bit_index: 7,
            is_set: condition.value,
          })),
        );
      if (kind === "compare-sign")
        expect(
          conditions.every((condition) =>
            condition.summary.includes("modulo 256"),
          ),
        ).toBe(true);
    }
  }
});

it("retains unconditional input stores through actual register and RAM copies but stops at local provenance barriers", async () => {
  for (const kind of ["copies", "branch", "call"] as const) {
    const fixture = nesGameplayCartridge();
    fixture.bytes.fill(
      0x02,
      fixture.fileOffset(0x8020),
      fixture.fileOffset(0x8060),
    );
    fixture.bytes.set(
      nesGameplayInputStateProgram(kind),
      fixture.fileOffset(0x8020),
    );
    const { report, evidence } = await discover(undefined, fixture);
    const source = adaptNesGameplaySource(report);
    verifyReferences(source, report);
    const projected = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, evidence.evidence_id),
    );
    const links = projected.input_state_links;
    if (kind !== "copies") {
      expect(links, kind).toEqual([]);
      continue;
    }
    expect(
      links.map((link) => [link.address, link.mask, link.relation]),
    ).toEqual([
      [2, null, "local-copy"],
      [3, null, "local-copy"],
      [4, 1, "local-masked-copy"],
      [5, 1, "local-masked-copy"],
      [9, 255, "local-masked-copy"],
    ]);
    expect(projected.conditional_rules).toEqual([]);
    for (const link of links) {
      const input = projected.memory_accesses.find(
        (item) => item.source_ref === link.input_ref,
      )!;
      const write = projected.memory_accesses.find(
        (item) => item.source_ref === link.write_ref,
      )!;
      expect(input.point_id).toBe(link.input_point_id);
      expect(write).toMatchObject({
        kind: "write",
        purpose: "data",
        space: "nes-ram",
        address: link.address,
        point_id: link.write_point_id,
      });
      expect(
        projected.input_candidates.some(
          (item) => item.access_ref === link.input_ref,
        ),
      ).toBe(true);
    }
    const first = links[0]!;
    expect(
      source.nodes.find((item) => item.point.id === first.input_point_id)!.point
        .address,
    ).toBe(0x8020);
    expect(links[2]!.input_ref).toBe(first.input_ref);
    expect(links[2]!.source_refs).toContain(first.write_ref);
    expect(
      links[2]!.source_refs.filter((reference) =>
        reference.startsWith("/code_discovery/data_references/"),
      ).length,
    ).toBeGreaterThanOrEqual(3);
    expect(links.every((link) => ![6, 7, 8, 10].includes(link.address))).toBe(
      true,
    );
  }
});

it("does not borrow a loop-carried input at the cold entry of an explicit root", async () => {
  const fixture = nesGameplayCartridge();
  fixture.roots = [0x8020];
  fixture.bytes.fill(
    0xea,
    fixture.fileOffset(0x8010),
    fixture.fileOffset(0x8020),
  );
  fixture.bytes.set([0xad, 0x16, 0x40], fixture.fileOffset(0x801d));
  fixture.bytes.set([0x85, 2, 0x4c, 0x10, 0x80], fixture.fileOffset(0x8020));
  const { report } = await discover(undefined, fixture);
  if (report.code_discovery.status !== "derived")
    throw new Error(report.code_discovery.reason);
  const graph = report.code_discovery;
  expect(graph.termination).toBe("worklist-exhausted");
  const root = graph.roots[0]!;
  const analyses = graph.analyses.filter(
    (item) =>
      item.node_index === root.node_index &&
      item.invocation_index === root.invocation_index &&
      item.partition_index === root.partition_index,
  );
  expect(analyses.length).toBeGreaterThan(1);
  const source = adaptNesGameplaySource(report);
  const incoming = graph.edges.filter(
    (edge) =>
      edge.kind === "fallthrough" &&
      edge.target_address === 0x8020 &&
      edge.target_invocation_index === root.invocation_index &&
      edge.target_partition_index === root.partition_index &&
      edge.target_context_index === root.context_index,
  );
  expect(incoming.length).toBeGreaterThan(0);
  for (const edge of incoming) {
    const adapted = source.transfers.find(
      (item) => item.source_ref === `/code_discovery/edges/${edge.index}`,
    )!;
    expect(adapted).toMatchObject({
      kind: "sequential",
      admission: "unresolved",
      to: null,
    });
    expect(adapted.unresolved_reason).toContain("multiple examined analyses");
  }
  expect(source.input_state_links).toEqual([]);
  verifyReferences(source, report);
});

it("keeps an explicit root separate from a different invocation falling through the same CPU store address", async () => {
  const fixture = nesGameplayCartridge();
  fixture.roots = [0x8020, 0x8023];
  fixture.bytes.set(
    [0xad, 0x16, 0x40, 0x85, 2, 0x60],
    fixture.fileOffset(0x8020),
  );
  const { report } = await discover(undefined, fixture);
  if (report.code_discovery.status !== "derived")
    throw new Error(report.code_discovery.reason);
  const graph = report.code_discovery;
  const [readRoot, coldStoreRoot] = graph.roots;
  expect(readRoot!.invocation_index).not.toBe(coldStoreRoot!.invocation_index);
  const source = adaptNesGameplaySource(report);
  const stores = graph.analyses.filter(
    (analysis) => graph.nodes[analysis.node_index]!.address === 0x8023,
  );
  expect(stores).toHaveLength(2);
  const hot = stores.find(
    (analysis) => analysis.invocation_index === readRoot!.invocation_index,
  )!;
  const cold = stores.find(
    (analysis) =>
      analysis.node_index === coldStoreRoot!.node_index &&
      analysis.invocation_index === coldStoreRoot!.invocation_index &&
      analysis.partition_index === coldStoreRoot!.partition_index,
  )!;
  expect(source.input_state_links).toHaveLength(1);
  expect(source.input_state_links![0]!.write_point_id).toBe(
    `nes-analysis:${hot.index}`,
  );
  expect(
    source.transfers.filter((edge) => edge.to === `nes-analysis:${cold.index}`),
  ).toEqual([]);
  verifyReferences(source, report);
});
