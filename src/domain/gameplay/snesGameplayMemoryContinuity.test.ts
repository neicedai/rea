import { expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
async function fixture(program: readonly number[]) {
  const { raw, source } = await snesStateChangeFixture(program);
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    path = new SnesGameplayLocalPath(graph),
    memory = new SnesGameplayLocalMemory(
      graph,
      path,
      new SnesGameplayMemoryGraph(graph),
    ),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, `ev_${"c".repeat(64)}`),
    );
  for (const flow of report.memory_flows)
    for (const pointer of flow.source_refs) {
      const value = pointer
        .slice(1)
        .split("/")
        .reduce<unknown>(
          (parent, key) =>
            parent !== null && typeof parent === "object"
              ? Reflect.get(parent, key)
              : undefined,
          raw,
        );
      expect(value, pointer).not.toBeUndefined();
    }
  return { raw, source, graph, states, path, memory, report };
}
const program = [
  0xa9, 1, 0x8d, 0, 9, 0xc9, 1, 0xf0, 1, 0xea, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 2,
  0xf0, 1, 0xdb, 0xdb,
];
const point = (state: State) => `snes-state:${state.index}`;

it("retains physical WRAM flow across a proved branch while keeping the expression read map and legacy path separate", async () => {
  const { graph, states, source, path, memory, report } =
      await fixture(program),
    store = states.find((state) => state.instruction.mnemonic === "STA")!,
    update = states.find((state) => state.instruction.mnemonic === "INC")!,
    reload = states.find(
      (state) =>
        state.instruction.mnemonic === "LDA" && state.data_reads.length > 0,
    )!,
    branch = states.find((state) => state.instruction.mnemonic === "BEQ")!,
    flow = report.memory_flows.find(
      (item) => item.read_point_id === point(update),
    )!,
    edges = graph.edges.filter((edge) => edge.from_state === branch.index);
  expect(edges.map((edge) => edge.admission).sort()).toEqual([
    "excluded",
    "followed",
  ]);
  expect(flow).toMatchObject({
    write_ref: `/discovery/ram_writes/${store.ram_writes[0]}`,
    qualification: "local-path-last-writer",
  });
  for (const edge of edges)
    expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
  expect(path.compare(store.index, update.index)).toBeNull();
  expect(memory.read(update, 0)).toBeUndefined();
  expect(memory.read(reload, 0)?.state.index).toBe(update.index);
  expect(
    source.local_paths!.some(
      (chain) => chain.includes(point(store)) && chain.includes(point(update)),
    ),
  ).toBe(false);
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (rule) =>
        rule.relation === "state-update-chain" &&
        rule.state_changes.some((part) =>
          part.source_refs.includes(flow.write_ref),
        ),
    ),
  ).toBe(true);
});

it("uses the new physical input-store flow for an actual condition without reviving IO or TSB register identity", async () => {
  const { states, source, memory, report } = await fixture([
      0x9c, 2, 9, 0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 0, 9, 0xa2, 1, 0xd0, 1,
      0xea, 0xad, 0, 9, 0x8d, 1, 9, 0x0c, 2, 9, 0xc9, 0x80, 0xd0, 1, 0xdb, 0xdb,
    ]),
    reload = states.find(
      (state) =>
        state.instruction.mnemonic === "LDA" &&
        state.data_reads.some((read) => read.source === "ram"),
    )!,
    tsb = states.find((state) => state.instruction.mnemonic === "TSB")!,
    laterStore = states.find(
      (state) =>
        state.instruction.mnemonic === "STA" && state.address > reload.address,
    )!,
    input = source.input_state_links!.find((link) => link.address === 0x900)!;
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: input.write_ref,
      read_point_id: point(reload),
    }),
  );
  expect(memory.read(reload, 0)).toBeUndefined();
  expect(
    source.input_state_links!.filter(
      (link) => link.write_point_id === point(laterStore),
    ),
  ).toEqual([]);
  expect(
    source.state_change_facts!.find((fact) => fact.point_id === point(tsb))!
      .register_inputs,
  ).toEqual([]);
  for (const links of [
    source.input_bit_links ?? [],
    source.input_pair_links ?? [],
  ])
    expect(
      links.filter((link) =>
        [point(laterStore), point(tsb)].includes(link.write_point_id),
      ),
    ).toEqual([]);
  const terminal = report.conditional_rules.filter(
    (rule) => rule.branch.address > tsb.address,
  );
  expect(terminal.length).toBeGreaterThan(0);
  expect(
    terminal.every((rule) =>
      rule.condition.subjects.every((subject) => subject.kind !== "input-read"),
    ),
  ).toBe(true);
  expect(
    report.game_drafts[0]!.statements.some((statement) =>
      statement.text.startsWith("输入状态传递链"),
    ),
  ).toBe(true);
});

it("replaces a prebranch writer with the actual same-value local overwrite while preserving the older numeric witness", async () => {
  const { graph, states, report, memory } = await fixture([
      0xa9, 1, 0x8d, 0, 9, 0xc9, 1, 0xf0, 1, 0xea, 0x8d, 0, 9, 0xad, 0, 9, 0xdb,
    ]),
    reload = states.find(
      (state) =>
        state.instruction.mnemonic === "LDA" && state.data_reads.length > 0,
    )!;
  expect(graph.ram_writes.map((write) => write.value)).toEqual([1, 1]);
  expect(reload.data_reads[0]).toMatchObject({
    source: "ram",
    write_index: 0,
    value: 1,
  });
  expect(
    report.memory_flows.find((flow) => flow.read_point_id === point(reload))!
      .write_ref,
  ).toBe("/discovery/ram_writes/1");
  expect(memory.read(reload, 0)?.write.index).toBe(1);
});

it("keeps both incoming word bytes and high-first physical result writes distinct across a proved branch", async () => {
  const { graph, states, report, memory } = await fixture([
      0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0, 9, 0xc9, 0x34, 0x12, 0xf0, 1, 0xea,
      0xee, 0, 9, 0xad, 0, 9, 0xdb,
    ]),
    update = states.find((state) => state.instruction.mnemonic === "INC")!,
    reload = states.find(
      (state) =>
        state.instruction.mnemonic === "LDA" && state.data_reads.length > 0,
    )!;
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
      .filter((flow) => flow.read_point_id === point(update))
      .map((flow) => flow.write_ref),
  ).toEqual(["/discovery/ram_writes/0", "/discovery/ram_writes/1"]);
  expect(
    report.memory_flows
      .filter((flow) => flow.read_point_id === point(reload))
      .map((flow) => flow.write_ref),
  ).toEqual(["/discovery/ram_writes/3", "/discovery/ram_writes/2"]);
  expect(memory.read(update, 0)).toBeUndefined();
  expect(memory.read(update, 1)).toBeUndefined();
  expect(memory.read(reload, 0)?.write.index).toBe(3);
  expect(memory.read(reload, 1)?.write.index).toBe(2);
});

it("admits the expanded exact path proof before collecting its refs without mutating source evidence", async () => {
  const { graph, path } = await fixture(program),
    snapshot = JSON.stringify(graph),
    failure = new Error("memory path proof capacity"),
    phases: string[] = [];
  expect(
    () =>
      new SnesGameplayLocalMemory(
        graph,
        path,
        new SnesGameplayMemoryGraph(graph),
        {
          reserve(_bytes, phase) {
            phases.push(phase);
            if (phase === "snes-local-memory-flow-proof") throw failure;
          },
        },
      ),
  ).toThrow(failure);
  expect(phases.at(-1)).toBe("snes-local-memory-flow-proof");
  expect(JSON.stringify(graph)).toBe(snapshot);
});
