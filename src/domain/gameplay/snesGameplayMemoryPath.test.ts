import { beforeAll, expect, it } from "vitest";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../snesCodeDiscovery.js";
import { snesBranchCondition } from "../snesConditionFlags.js";
import { err, ok } from "../result.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
let graph: SnesCodeDiscovery;
const entry = 0x808000;
async function derive(program: number[]) {
  return discoverSnesCode(
    (address) => {
      const offset = address - entry;
      return offset >= 0 && offset < program.length
        ? ok({ value: program[offset]!, file_offset: 512 + offset })
        : err("Outside literal source");
    },
    [
      {
        address: entry,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
        direct_page: 0,
        data_bank: 0,
        hdma_events: [],
        interrupt_events: [],
      },
    ],
    { maxWorkItems: program.length * 2 },
  );
}
const decoded = (graph: SnesCodeDiscovery) =>
  graph.states.filter((state): state is State => state.status === "decoded");
function points(graph: SnesCodeDiscovery) {
  const states = decoded(graph),
    write = states.find((state) => state.ram_writes.length > 0)!,
    read = states.find((state) =>
      state.data_reads.some((read) => read.source === "ram"),
    )!,
    branch = states.find((state) => state.instruction.flow.kind === "branch")!,
    followed = graph.edges.find(
      (edge) =>
        edge.from_state === branch.index && edge.admission === "followed",
    )!,
    excluded = graph.edges.find(
      (edge) =>
        edge.from_state === branch.index && edge.admission === "excluded",
    )!;
  return { write, read, branch, followed, excluded };
}
function inMemoryHistory(
  path: SnesGameplayMemoryGraph,
  first: number,
  last: number,
) {
  const pending = path.predecessors(last).map((step) => step.source.index),
    seen = new Set<number>();
  while (pending.length > 0) {
    const index = pending.pop()!;
    if (index === first) return true;
    if (seen.has(index)) continue;
    seen.add(index);
    for (const step of path.predecessors(index))
      pending.push(step.source.index);
  }
  return false;
}
beforeAll(async () => {
  // An unknown actual IO byte is stored before an independently known BEQ.
  graph = await derive([
    0xad, 0x18, 0x42, 0x8d, 0, 9, 0xa9, 0, 0xf0, 1, 0xea, 0xad, 0, 9, 0xc9, 1,
    0xd0, 1, 0xdb, 0xdb,
  ]);
});

it("continues physical WRAM order across a real source-entailed branch while every symbolic path remains fallthrough-only", () => {
  const { write, read, branch, followed, excluded } = points(graph),
    before = structuredClone(graph),
    path = new SnesGameplayMemoryGraph(graph),
    local = new SnesGameplayLocalPath(graph);
  expect(excluded.admission).toBe("excluded");
  expect(inMemoryHistory(path, write.index, read.index)).toBe(true);
  expect(local.compare(write.index, read.index)).toBeNull();
  expect(local.previous(followed.to_state!)).toBeUndefined();
  const references = [
    ...path.stepReferences(path.predecessors(followed.to_state!)[0]!),
    ...path.stepReferences(path.predecessors(read.index)[0]!),
  ];
  expect(references).toEqual(
    expect.arrayContaining([
      `/discovery/edges/${followed.index}`,
      `/discovery/edges/${excluded.index}`,
      `/discovery/states/${branch.index}/instruction`,
      `/discovery/states/${branch.index}/facts_after`,
      `/discovery/states/${followed.to_state}/facts/ram_version`,
    ]),
  );
  const arrival = graph.edges.find(
    (edge) => edge.admission === "followed" && edge.to_state === read.index,
  )!;
  expect([...path.stepReferences(path.predecessors(read.index)[0]!)][0]).toBe(
    `/discovery/edges/${arrival.index}`,
  );
  for (const reference of references) {
    let value: unknown = { discovery: graph };
    for (const part of reference.slice(1).split("/"))
      value = (value as Record<string, unknown>)[part];
    expect(value, reference).not.toBeUndefined();
  }
  expect(graph).toEqual(before);
});

it("uses retained constraints when the scalar flag is unknown instead of requiring a guessed flag value", () => {
  const source = structuredClone(graph),
    { write, read, branch } = points(source);
  const producer = decoded(source).find(
    (state) =>
      state.instruction.mnemonic === "LDA" && state.data_reads.length === 0,
  )!;
  // Preserve the actual zero producer's admitted Z=1 rows, with a relaxed scalar view.
  branch.facts_after.condition_support = {
    origin_state: producer.index,
    allowed_mask: 0b1100110011001100,
  };
  branch.facts_after.condition_flags.zero = null;
  expect(
    snesBranchCondition(branch.instruction, branch.facts_after, true).admitted,
  ).toBe(true);
  expect(
    snesBranchCondition(branch.instruction, branch.facts_after, false).admitted,
  ).toBe(false);
  expect(
    inMemoryHistory(
      new SnesGameplayMemoryGraph(source),
      write.index,
      read.index,
    ),
  ).toBe(true);
});

it("does not treat missing, unresolved, extra, false-target, pending or version-incompatible branch evidence as a unique continuation", () => {
  const mutations: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      const { excluded } = points(graph);
      graph.edges = graph.edges.filter((edge) => edge !== excluded);
    },
    (graph) => {
      points(graph).excluded.admission = "unresolved";
    },
    (graph) => {
      const { excluded } = points(graph);
      graph.edges.push({ ...excluded, index: graph.edges.length });
    },
    (graph) => {
      points(graph).followed.target_address!++;
    },
    (graph) => {
      const { followed } = points(graph),
        target = graph.states[followed.to_state!]!;
      graph.states[target.index] = {
        index: target.index,
        address: target.address,
        context: target.context,
        facts: target.facts,
        status: "pending",
      };
    },
    (graph) => {
      const { followed } = points(graph);
      graph.states[followed.to_state!]!.facts.ram_version = null;
    },
    (graph) => {
      const { branch } = points(graph);
      graph.frontiers.push({
        state_index: branch.index,
        address: branch.address,
        reason: "dma-context",
        message: "Unresolved source frontier",
        source_bytes: [],
      });
    },
    (graph) => {
      const { followed } = points(graph);
      const target = graph.states[followed.to_state!]!;
      if (target.status === "decoded") target.instruction.mnemonic = "RTI";
    },
  ];
  for (const mutate of mutations) {
    const source = structuredClone(graph),
      { write, read } = points(source);
    mutate(source);
    const path = new SnesGameplayMemoryGraph(source);
    expect(inMemoryHistory(path, write.index, read.index)).toBe(false);
    expect(path.predecessors(points(source).followed.to_state!)).toEqual([]);
  }
});

it("cuts independent roots and disallowed incoming joins while preserving original two-followed branch histories", async () => {
  for (const kind of ["root", "join"] as const) {
    const source = structuredClone(graph),
      { write, read, followed } = points(source);
    if (kind === "root")
      source.roots.push({
        ...source.roots[0]!,
        input_index: 1,
        state_index: followed.to_state!,
      });
    else
      source.edges.push({
        ...followed,
        index: source.edges.length,
        from_state: read.index,
      });
    expect(
      inMemoryHistory(
        new SnesGameplayMemoryGraph(source),
        write.index,
        read.index,
      ),
    ).toBe(false);
  }
  const unknown = await derive([
      0xa9, 1, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0xf0, 1, 0xea, 0xad, 0, 9, 0xdb,
    ]),
    states = decoded(unknown),
    write = states.find((state) => state.ram_writes.length > 0)!,
    reads = states.filter((state) =>
      state.data_reads.some((read) => read.source === "ram"),
    );
  expect(
    unknown.edges.filter(
      (edge) => edge.kind.startsWith("branch") && edge.admission === "followed",
    ),
  ).toHaveLength(2);
  for (const read of reads)
    expect(
      inMemoryHistory(
        new SnesGameplayMemoryGraph(unknown),
        write.index,
        read.index,
      ),
    ).toBe(true);
});

it("rejects a forged excluded sibling at the real raw source semantic boundary before gameplay adaptation", async () => {
  const { report } = await snesGameplayFixture("flow-branch");
  if (report.discovery.status !== "derived")
    throw new Error(report.discovery.reason);
  const branch = decoded(report.discovery).find(
      (state) => state.instruction.flow.kind === "branch",
    )!,
    alternatives = report.discovery.edges.filter(
      (edge) => edge.from_state === branch.index,
    );
  expect(alternatives.map((edge) => edge.admission)).toEqual([
    "followed",
    "followed",
  ]);
  alternatives[1]!.admission = "excluded";
  alternatives[1]!.to_state = null;
  alternatives[1]!.reason = "Forged condition qualification";
  report.discovery.coverage.excluded_edges++;
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.some((issue) =>
        issue.message.includes(
          "Every decoded branch must retain its exact alternatives and condition-qualified admissions",
        ),
      ),
    ).toBe(true);
});

it("isolates unanchored memory cycles before any reference or chain query", async () => {
  const source = await derive([0xea, 0xea, 0xdb]),
    [first, second] = decoded(source),
    edge = source.edges[0]!;
  source.roots = [];
  source.edges = [
    {
      ...edge,
      index: 0,
      from_state: first!.index,
      to_state: second!.index,
      target_address: second!.address,
    },
    {
      ...edge,
      index: 1,
      from_state: second!.index,
      to_state: first!.index,
      target_address: first!.address,
    },
  ];
  const before = new SnesGameplayMemoryGraph(source),
    after = new SnesGameplayMemoryGraph(source);
  expect(before.predecessors(first!.index)).toEqual([]);
  expect(before.predecessors(second!.index)).toEqual([]);
  expect(inMemoryHistory(after, first!.index, second!.index)).toBe(false);
  expect([...before.states()]).toEqual([...after.states()]);
});

it("normalizes long write-free fallthrough corridors once while retaining branch checkpoints", async () => {
  const source = await derive([
      0xa9,
      1,
      0x8d,
      0,
      9,
      0xa9,
      0,
      0xf0,
      1,
      0xea,
      ...Array<number>(512).fill(0xea),
      0xa9,
      1,
      0xd0,
      1,
      0xea,
      ...Array<number>(512).fill(0xea),
      0xad,
      0,
      9,
      0xdb,
    ]),
    { write, read } = points(source),
    path = new SnesGameplayMemoryGraph(source),
    branches = decoded(source).filter(
      (state) => state.instruction.flow.kind === "branch",
    ),
    targets = branches.map(
      (branch) =>
        source.edges.find(
          (edge) =>
            edge.from_state === branch.index && edge.admission === "followed",
        )!.to_state!,
    );
  expect(inMemoryHistory(path, write.index, read.index)).toBe(true);
  expect(path.resolutionIndex(write.index)).toBe(write.index);
  for (const branch of branches)
    expect(path.resolutionIndex(branch.index)).toBe(branch.index);
  for (const target of targets)
    expect(path.resolutionIndex(target)).toBe(target);
  expect(path.resolutionIndex(read.index)).toBe(targets[1]);
  expect(
    new Set(
      decoded(source)
        .filter((state) => state.instruction.mnemonic === "NOP")
        .map((state) => path.resolutionIndex(state.index)),
    ).size,
  ).toBe(2);
});

it("admits graph indices, components, aliases and each expanded proof before growth", () => {
  const { followed } = points(graph);
  for (const rejected of [
    "snes-memory-graph-index",
    "snes-memory-graph-inputs",
    "snes-memory-graph-components",
    "snes-memory-graph-component",
    "snes-memory-graph-resolutions",
    "snes-memory-graph-step-proof",
  ]) {
    const failure = new Error(rejected),
      reached: string[] = [];
    expect(() => {
      const path = new SnesGameplayMemoryGraph(graph, {
        reserve(_bytes, phase) {
          reached.push(phase);
          if (phase === rejected) throw failure;
        },
      });
      Array.from(
        path.stepReferences(path.predecessors(followed.to_state!)[0]!),
      );
    }).toThrow(failure);
    expect(reached.at(-1)).toBe(rejected);
  }
});

it("isolates an actual direct branch self-cycle including its otherwise valid incoming prefix", async () => {
  const source = await derive([0xa9, 1, 0x8d, 0, 9, 0x80, 0xfe]),
    branch = decoded(source).find(
      (state) => state.instruction.mnemonic === "BRA",
    )!,
    original = source.edges.filter((edge) => edge.to_state === branch.index),
    path = new SnesGameplayMemoryGraph(source);
  expect(original).toHaveLength(2);
  expect(original.some((edge) => edge.from_state === branch.index)).toBe(true);
  expect(path.predecessors(branch.index)).toEqual([]);
  expect(path.resolutionIndex(branch.index)).toBe(branch.index);
});

it("admits direct jumps inside a matched physical callee while symbolic paths retain their boundaries", async () => {
  const source = await derive([
      0x20, 4, 0x80, 0xdb, 0xa9, 1, 0x8d, 0, 9, 0x4c, 13, 0x80, 0xea, 0xad, 0,
      9, 0x60,
    ]),
    states = decoded(source),
    control = states.find((state) => state.instruction.mnemonic === "JMP")!,
    read = states.find((state) => state.address === 0x80800d)!,
    write = states.find(
      (state) =>
        state.ram_writes.length > 0 && state.instruction.mnemonic === "STA",
    )!,
    call = source.edges.find((edge) => edge.kind === "call")!,
    returned = source.edges.find((edge) => edge.kind === "return")!,
    path = new SnesGameplayMemoryGraph(source),
    step = path.predecessors(read.index)[0]!;
  expect(call.frame_index).not.toBeNull();
  expect(returned.frame_index).toBe(call.frame_index);
  expect(step.source).toBe(control);
  expect(step.edge.frame_index).toBeNull();
  expect(step.edge.pointer_index).toBeNull();
  expect(inMemoryHistory(path, write.index, read.index)).toBe(true);
  expect(
    new SnesGameplayLocalPath(source).compare(write.index, read.index),
  ).toBeNull();
  expect(path.predecessors(source.roots[0]!.state_index)).toEqual([]);
  expect(path.predecessors(call.to_state!).map((item) => item.edge)).toEqual([
    call,
  ]);
  expect(
    path.predecessors(returned.to_state!).map((item) => item.edge),
  ).toEqual([returned]);
  expect([...path.stepReferences(step)]).not.toContain(
    `/discovery/edges/${call.index}`,
  );
});
