import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { parseNesHeader } from "../nes.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { discoverNesCode } from "../nesCodeDiscoveryDerivation.js";
import {
  discoverNesCodeInputSchema,
  nesCodeDiscoveryReportSchema,
} from "../nesCodeDiscovery.js";
import { adaptNesGameplaySource } from "./nesGameplaySource.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { gameplayScopeIndex } from "./gameplayScope.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";
import { snesGameplayStateChangeFixtureBytes } from "./snesGameplayStateChange.fixture.js";

async function nesCoverage(
  program: readonly number[],
  maxWorkItems = 128,
  options?: { max_continuations: number },
) {
  const rom = nesPpuFixture(program),
    parsed = parseNesHeader(rom.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const path = "/synthetic/coverage-ownership.nes",
    graph = await discoverNesCode(
      parsed.value,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      discoverNesCodeInputSchema.parse({
        path,
        initial: { mapper: 0 },
        roots: [rom.entry],
        max_work_items: maxWorkItems,
        ...options,
      }),
    ),
    raw = nesCodeDiscoveryReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: parsed.value,
      code_discovery: graph,
      limitations: ["Actual literal discovery, not observed play."],
    });
  if (raw.code_discovery.status !== "derived")
    throw new Error("Expected graph");
  return {
    graph: raw.code_discovery,
    raw,
    source: adaptNesGameplaySource(raw),
  };
}

function ownership(source: GameplaySource) {
  const records = source.coverage_ownership ?? [],
    points = new Set(source.nodes.map((node) => node.point.id)),
    refs = new Set([...source.frontier_refs, ...source.pending_refs]);
  expect(new Set(records.map((record) => record.source_ref))).toEqual(refs);
  expect(records.length).toBe(refs.size);
  for (const record of records)
    for (const point of record.point_ids) expect(points.has(point)).toBe(true);
  return new Map(
    records.map((record) => [record.source_ref, record.point_ids]),
  );
}

it("uses exact NES source analysis and complete pending identities, preserving unlocated and ambiguous gaps", async () => {
  const frontier = await nesCoverage([0x6c, 0, 9]),
    unresolved = frontier.graph.frontiers[0]!;
  expect(unresolved.from).not.toBeNull();
  const analysis = frontier.graph.analyses.find(
    (candidate) => candidate.node_index === unresolved.from,
  )!;
  expect(ownership(frontier.source).get("/code_discovery/frontiers/0")).toEqual(
    [`nes-analysis:${analysis.index}`],
  );
  const pending = await nesCoverage([0xea, 0xea, 0x02], 1),
    incoming = pending.graph.edges[0]!;
  expect(pending.graph.pending).toHaveLength(1);
  expect(incoming.target_address).toBe(pending.graph.pending[0]!.address);
  expect(ownership(pending.source).get("/code_discovery/pending/0")).toEqual([
    `nes-analysis:${incoming.analysis_index}`,
  ]);
  const empty = await nesCoverage([0x02]);
  expect(empty.graph.analyses).toEqual([]);
  expect(ownership(empty.source).get("/code_discovery/frontiers/0")).toEqual(
    [],
  );
  const repeated = await nesCoverage(
      [0xa9, 0, 0x85, 0, 0xe6, 0, 0x4c, 4, 0xc1],
      5,
    ),
    item = repeated.graph.pending[0]!,
    candidates = repeated.graph.analyses.filter((candidate) => {
      const node = repeated.graph.nodes[candidate.node_index]!;
      return (
        node.address === item.address &&
        node.context_index === item.context_index &&
        candidate.invocation_index === item.invocation_index &&
        candidate.partition_index === item.partition_index
      );
    });
  expect(candidates).toHaveLength(1);
  const incomingOwners = repeated.graph.edges.filter(
    (edge) =>
      edge.resolution === "resolved" &&
      edge.target_address === item.address &&
      edge.target_context_index === item.context_index &&
      edge.target_invocation_index === item.invocation_index &&
      edge.target_partition_index === item.partition_index,
  );
  expect(
    new Set(incomingOwners.map((edge) => edge.analysis_index)).size,
  ).toBeGreaterThan(1);
  expect(ownership(repeated.source).get("/code_discovery/pending/0")).toEqual(
    [],
  );
});

it("uses explicit call-analysis return owners and leaves a not-yet-analyzed refinement unassigned", async () => {
  const program = Array<number>(0x21).fill(0xea);
  program.splice(0, 4, 0x20, 0x10, 0xc1, 0x02);
  program.splice(0x10, 4, 0x20, 0x20, 0xc1, 0x60);
  program[0x20] = 0x60;
  const returns = await nesCoverage(program, 3),
    pending = returns.graph.pending_returns[0]!;
  expect(pending).toBeDefined();
  const continuation = returns.graph.continuations[pending.continuation_index]!;
  expect(
    ownership(returns.source).get("/code_discovery/pending_returns/0"),
  ).toEqual([
    ...new Set(
      continuation.call_analysis_indices.map(
        (index) => `nes-analysis:${index}`,
      ),
    ),
  ]);
  const refinement = await nesCoverage([0xa6, 0, 0xbd, 0, 0xc2, 0x02], 2);
  expect(refinement.graph.pending_refinements).toHaveLength(1);
  expect(
    ownership(refinement.source).get("/code_discovery/pending_refinements/0"),
  ).toEqual([]);
});

it("retains a budget frontier's original call-edge owner across reanalysis rather than rebinding its callee context", async () => {
  const program = Array<number>(0x11).fill(0xea);
  program.splice(
    0,
    12,
    0xa9,
    0,
    0x85,
    0,
    0x20,
    0x10,
    0xc1,
    0xe6,
    0,
    0x4c,
    4,
    0xc1,
  );
  program[0x10] = 0x60;
  const { graph, source } = await nesCoverage(program, 128, {
      max_continuations: 1,
    }),
    frontier = graph.frontiers.find(
      (candidate) => candidate.reason === "continuation-budget",
    )!;
  expect(frontier).toBeDefined();
  const analyses = graph.analyses.filter(
    (analysis) => analysis.node_index === frontier.from,
  );
  expect(analyses.length).toBeGreaterThan(1);
  const edge = graph.edges.find(
    (candidate) =>
      candidate.resolution === "unresolved" &&
      candidate.reason === "continuation-budget",
  )!;
  expect(frontier.invocation_index).toBe(edge.target_invocation_index);
  expect(frontier.invocation_index).not.toBe(
    graph.nodes[edge.from]!.invocation_index,
  );
  expect(
    ownership(source).get(
      `/code_discovery/frontiers/${graph.frontiers.indexOf(frontier)}`,
    ),
  ).toEqual([`nes-analysis:${edge.analysis_index}`]);
});

it("deduplicates the trace budget stop shared by frontier and pending refs at its real boundary", async () => {
  const { source, raw } = await nesStateChangeFixture(
    Array<number>(70).fill(0xea),
    "trace",
  );
  if (!("code_trace" in raw) || raw.code_trace.status !== "derived")
    throw new Error("Expected trace");
  expect(raw.code_trace.stop.reason).toBe("instruction-budget");
  expect(source.frontier_refs).toEqual(["/code_trace/stop"]);
  expect(source.pending_refs).toEqual(["/code_trace/stop"]);
  const boundary = source.nodes.find(
    (node) => node.point.analysis_ref === "/code_trace/stop",
  )!;
  expect(boundary.point.kind).toBe("boundary");
  expect(ownership(source).get("/code_trace/stop")).toEqual([
    boundary.point.id,
  ]);
});

it("owns the public fixture unknown main dispatch exclusively in the main scope without moving either root's proof addresses", async () => {
  const fixture = snesGameplayStateChangeFixtureBytes(),
    { raw, source } = await snesDraftCoverageFixture(fixture.bytes, [
      fixture.root,
      ...fixture.extra_roots,
    ]);
  if (raw.discovery.status !== "derived") throw new Error("Expected discovery");
  const graph = raw.discovery,
    jump = graph.states.find(
      (state) =>
        state.address === fixture.state_changes.main_unresolved_jump &&
        state.status === "decoded",
    )!;
  expect(jump.status).toBe("decoded");
  if (jump.status !== "decoded") throw new Error("Expected JMP");
  expect(jump.instruction.mnemonic).toBe("JMP");
  const pointer = graph.indirect_pointers.find(
    (entry) => entry.state_index === jump.index,
  )!;
  expect(pointer.target_address).toBeNull();
  expect(pointer.reason).not.toBeNull();
  expect(pointer.source_bytes.map((byte) => byte.value)).toEqual([null, null]);
  const owners = ownership(source),
    scoped = gameplayScopeIndex(source),
    main = scoped([source.entries[0]!.point_id!]),
    independent = scoped([source.entries[1]!.point_id!]);
  expect(graph.frontiers.length).toBeGreaterThan(0);
  for (const [index, frontier] of graph.frontiers.entries()) {
    expect(frontier.state_index).toBe(jump.index);
    const points = owners.get(`/discovery/frontiers/${index}`)!;
    expect(points).toEqual([`snes-state:${jump.index}`]);
    expect(
      points.every((point) => main.has(point) && !independent.has(point)),
    ).toBe(true);
  }
  for (const address of [
    fixture.state_changes.word_store,
    fixture.state_changes.word_increment,
    fixture.state_changes.bit_set,
    fixture.state_changes.bit_clear,
    fixture.state_changes.zero_store,
    fixture.state_changes.compare,
    fixture.state_changes.branch,
  ])
    expect(
      source.nodes.some(
        (node) =>
          node.point.address === address && independent.has(node.point.id),
      ),
    ).toBe(true);
  expect(graph.termination).toBe("queue-exhausted");
});
