import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  snesGameplayFixture,
  snesGameplayFlowFixtureCases,
  type SnesGameplayFixtureKind,
} from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const stateRef = (state: State) => `/discovery/states/${state.index}`;
const pointId = (state: State) => `snes-state:${state.index}`;
const decoded = (graph: SnesCodeDiscovery) =>
  graph.states.filter((state): state is State => state.status === "decoded");
async function fixture(kind: SnesGameplayFixtureKind) {
  const { report: original } = await snesGameplayFixture(kind);
  if (original.discovery.status !== "derived")
    throw new Error("Missing actual SFC discovery");
  const graph = original.discovery,
    source = adaptSnesGameplaySource(original),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`),
    );
  for (const flow of report.memory_flows)
    for (const ref of flow.source_refs) {
      let value: unknown = original;
      for (const part of ref.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, ref).not.toBeUndefined();
    }
  return { graph, source, report };
}

it("connects an unknown input write to its actual local reload and comparison without naming a button", async () => {
  const { graph, source, report } = await fixture("flow-input"),
    coordinates = snesGameplayFlowFixtureCases["flow-input"],
    write = decoded(graph).find(
      (state) => state.address === coordinates.write_address,
    )!,
    read = decoded(graph).find(
      (state) => state.address === coordinates.read_address,
    )!,
    input = report.input_state_links[0]!,
    flow = report.memory_flows[0]!;
  expect(source.operation).toBe("discover_snes_code");
  expect(graph.ram_writes[write.ram_writes[0]!]?.value).toBeNull();
  expect(read.data_reads[0]?.value).toBeNull();
  expect(report.memory_flows).toHaveLength(1);
  expect(flow).toMatchObject({
    qualification: "local-path-last-writer",
    space: "snes-wram",
    address: 0x900,
    write_ref: input.write_ref,
    write_point_id: pointId(write),
    read_ref: `${stateRef(read)}/data_reads/0`,
    read_point_id: pointId(read),
  });
  expect(flow.source_refs).toEqual(
    expect.arrayContaining([
      "/discovery/edges",
      "/discovery/roots",
      "/discovery/states",
    ]),
  );
  expect(
    report.conditional_rules.every((rule) =>
      rule.condition.subjects.some(
        (subject) =>
          subject.kind === "state-variable" &&
          subject.access_ref === flow.read_ref,
      ),
    ),
  ).toBe(true);
  const chains = report.game_drafts[0]!.statements.filter((statement) =>
    statement.text.startsWith("输入状态传递链（本次局部发现路径）"),
  );
  expect(chains).toHaveLength(2);
  expect(
    chains.every((statement) => statement.verification === "machine-evidence"),
  ).toBe(true);
  expect(
    chains.every((statement) => !statement.text.includes("标准手柄")),
  ).toBe(true);
});

it("replaces same-value physical writers while preserving the old numeric read witness and breaking input identity", async () => {
  const { graph, report } = await fixture("flow-constant-overwrite"),
    coordinates = snesGameplayFlowFixtureCases["flow-constant-overwrite"],
    write = decoded(graph).find(
      (state) => state.address === coordinates.write_address,
    )!,
    read = decoded(graph).find(
      (state) => state.address === coordinates.read_address,
    )!;
  expect(graph.ram_writes.map((event) => event.value)).toEqual([null, 1, 1]);
  expect(read.data_reads[0]).toMatchObject({ source: "ram", write_index: 1 });
  expect(report.memory_flows).toMatchObject([
    { write_ref: "/discovery/ram_writes/2", write_point_id: pointId(write) },
  ]);
  expect(report.input_state_links).toMatchObject([
    { write_ref: "/discovery/ram_writes/0" },
  ]);
  const followed = report.conditional_rules.filter(
    (rule) => rule.admission === "followed",
  );
  expect(followed).toHaveLength(1);
  expect(followed[0]!.condition).toMatchObject({
    flag: "z",
    value: true,
    predicate: {
      kind: "comparison",
      width_bits: 8,
      operator: "eq",
      operand: { origin: "immediate", known_mask: 255, value: 1 },
    },
  });
  expect(followed[0]!.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      role: "lhs",
      relation: "actual-read",
      access_ref: report.memory_flows[0]!.read_ref,
      at_point_id: report.memory_flows[0]!.read_point_id,
    }),
  );
  expect(
    report.game_drafts[0]!.statements.some((statement) =>
      statement.text.startsWith("输入状态传递链"),
    ),
  ).toBe(false);
  expect(
    report.game_drafts[0]!.statements.some((statement) =>
      statement.text.startsWith("状态传递链（本次局部发现路径）"),
    ),
  ).toBe(true);
});

it("selects the newest physical input overwrite even when the numeric witness reuses the first partial writer", async () => {
  const { graph, report } = await fixture("input-overwrite"),
    read = decoded(graph).find((state) => state.address === 0x808010)!;
  expect(read.data_reads[0]).toMatchObject({ source: "ram", write_index: 0 });
  expect(report.memory_flows).toMatchObject([
    {
      address: 0x900,
      write_ref: "/discovery/ram_writes/1",
      read_point_id: pointId(read),
    },
  ]);
  expect(report.input_state_links.map((link) => link.write_ref)).toEqual([
    "/discovery/ram_writes/0",
    "/discovery/ram_writes/1",
  ]);
});

it("preserves each word and XBA byte's input mask through its own physical write and read", async () => {
  const { report } = await fixture("flow-word-xba");
  expect(
    report.memory_flows.map((flow) => ({
      address: flow.address,
      write_ref: flow.write_ref,
    })),
  ).toEqual([
    { address: 0x900, write_ref: "/discovery/ram_writes/0" },
    { address: 0x901, write_ref: "/discovery/ram_writes/1" },
  ]);
  expect(report.input_state_links).toMatchObject([
    {
      address: 0x900,
      input_ref: "/discovery/states/1/data_reads/1",
      mask: 0x0f,
    },
    {
      address: 0x901,
      input_ref: "/discovery/states/1/data_reads/0",
      mask: 0xf0,
    },
  ]);
  expect(report.memory_flows[0]!.read_ref).not.toBe(
    report.memory_flows[1]!.read_ref,
  );
});

it("reads the incoming word before an INC writes high then low, and gives later reads the final events", async () => {
  const { graph, report } = await fixture("flow-rmw"),
    increment = decoded(graph).find(
      (state) => state.instruction.mnemonic === "INC",
    )!,
    reload = decoded(graph).find(
      (state) =>
        state.instruction.mnemonic === "LDA" && state.data_reads.length > 0,
    )!;
  expect(increment.ram_writes).toEqual([2, 3]);
  expect(
    graph.ram_writes.map((write) => [write.ram_offset, write.value]),
  ).toEqual([
    [0x900, 0x34],
    [0x901, 0x12],
    [0x901, 0x12],
    [0x900, 0x35],
  ]);
  expect(
    report.memory_flows
      .filter((flow) => flow.read_point_id === pointId(increment))
      .map((flow) => flow.write_ref),
  ).toEqual(["/discovery/ram_writes/0", "/discovery/ram_writes/1"]);
  expect(
    report.memory_flows
      .filter((flow) => flow.read_point_id === pointId(reload))
      .map((flow) => flow.write_ref),
  ).toEqual(["/discovery/ram_writes/3", "/discovery/ram_writes/2"]);
});

it("retires only overlapping local invalidations and respects invalidation positions around a fresh actual write", async () => {
  for (const kind of ["flow-disjoint", "flow-overlap"] as const) {
    const { graph, report } = await fixture(kind);
    expect(
      decoded(graph).some((state) => state.ram_invalidations.length > 0),
    ).toBe(true);
    expect(report.memory_flows).toHaveLength(kind === "flow-disjoint" ? 1 : 0);
  }
  const before = await fixture("flow-before-invalidation"),
    increment = decoded(before.graph).find(
      (state) => state.instruction.mnemonic === "INC",
    )!;
  expect(increment.ram_invalidations).toMatchObject([{ write_position: 0 }]);
  expect(before.report.memory_flows).toMatchObject([
    { address: 0x1fff, write_ref: "/discovery/ram_writes/0" },
  ]);
  expect(before.graph.ram_writes[0]).toMatchObject({
    definite: true,
    value: null,
  });
  const after = await fixture("flow-after-invalidation"),
    store = decoded(after.graph).find(
      (state) => state.instruction.mnemonic === "STA",
    )!;
  expect(store.ram_invalidations).toMatchObject([{ write_position: 1 }]);
  expect(after.report.memory_flows).toEqual([]);
  // Later unknown memory effects do not erase an actual historical input-copy event.
  expect(after.report.input_state_links).toMatchObject([
    { address: 0x1fff, write_ref: "/discovery/ram_writes/0", mask: null },
  ]);
});

it("retains the physical writer across a complete matched call and return without extending local paths", async () => {
  const { graph, report, source } = await fixture("flow-call"),
    write = decoded(graph).find((state) => state.address === 0x808002)!,
    read = decoded(graph).find((state) => state.address === 0x808008)!,
    edge = graph.edges.find((item) => item.kind === "return")!,
    flow = report.memory_flows.find(
      (item) => item.read_point_id === pointId(read),
    )!;
  expect(edge.frame_index).not.toBeNull();
  expect(flow).toMatchObject({
    address: 0x900,
    write_ref: `/discovery/ram_writes/${write.ram_writes[0]}`,
    qualification: "local-path-last-writer",
  });
  expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
  expect(
    source.local_paths!.some(
      (path) => path.includes(pointId(write)) && path.includes(pointId(read)),
    ),
  ).toBe(false);
});

it("carries a physical writer through complete disjoint stack transit without making stack accesses data", async () => {
  const { graph, report, source } = await fixture("flow-stack"),
    flow = report.memory_flows.find((flow) => flow.address === 0x900)!;
  expect(flow).toBeDefined();
  expect(flow.write_ref).toBe("/discovery/ram_writes/0");
  for (const state of decoded(graph).filter((state) =>
    ["PHA", "PLA"].includes(state.instruction.mnemonic),
  )) {
    expect(flow.source_refs).toContain(`${stateRef(state)}/instruction`);
    expect(
      source.nodes
        .find((node) => node.point.id === pointId(state))!
        .accesses.every((access) => access.purpose === "stack"),
    ).toBe(true);
    expect(
      source.local_paths!.some(
        (path) =>
          path.includes(flow.write_point_id) && path.includes(pointId(state)),
      ),
    ).toBe(false);
  }
  expect(report.memory_flows).toHaveLength(1);
});

it("does not carry a writer across DMA or transfer boundaries even when raw RAM witnesses survive", async () => {
  const { graph, report } = await fixture("flow-phase"),
    reads = decoded(graph)
      .flatMap((state) => state.data_reads)
      .filter((read) => read.source === "ram" && read.ram_offset === 0x900);
  expect(reads.length).toBeGreaterThan(0);
  expect(report.memory_flows.filter((flow) => flow.address === 0x900)).toEqual(
    [],
  );
  const moved = await fixture("flow-mvn");
  expect(moved.graph.ram_writes).toContainEqual(
    expect.objectContaining({
      source: { kind: "unknown" },
      value: null,
      definite: true,
    }),
  );
  expect(moved.report.memory_flows).toEqual([]);
});

it("retains the common prefix writer independently for both followed branch alternatives", async () => {
  const { graph, report, source } = await fixture("flow-branch"),
    write = decoded(graph).find((state) => state.ram_writes.length > 0)!,
    reads = decoded(graph).filter((state) =>
      state.data_reads.some(
        (read) => read.source === "ram" && read.ram_offset === 0x900,
      ),
    ),
    flows = report.memory_flows.filter((flow) => flow.address === 0x900);
  expect(reads).toHaveLength(2);
  expect(flows).toHaveLength(2);
  for (const read of reads)
    expect(flows).toContainEqual(
      expect.objectContaining({
        write_ref: `/discovery/ram_writes/${write.ram_writes[0]}`,
        read_point_id: pointId(read),
        qualification: "local-path-last-writer",
      }),
    );
  expect(
    source.local_paths!.every(
      (path) =>
        !reads.some(
          (read) =>
            path.includes(pointId(write)) && path.includes(pointId(read)),
        ),
    ),
  ).toBe(true);
});

it("isolates root paths instead of treating discovery state-array order as execution", async () => {
  const { graph, report } = await fixture("flow-roots"),
    root = graph.states[graph.roots[1]!.state_index]!;
  expect(root.status).toBe("decoded");
  expect(
    decoded(graph).filter((state) => state.address === 0x808005),
  ).toHaveLength(2);
  expect(report.memory_flows).toHaveLength(1);
  expect(report.memory_flows[0]!.read_point_id).not.toBe(
    `snes-state:${root.index}`,
  );
});
