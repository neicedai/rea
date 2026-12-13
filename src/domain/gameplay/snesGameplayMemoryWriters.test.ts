import { expect, it } from "vitest";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { SnesGameplayMemoryWriters } from "./snesGameplayMemoryWriters.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const point = (state: State) => `snes-state:${state.index}`;
const writeRef = (state: State, byte = 0) =>
  `/discovery/ram_writes/${state.ram_writes[byte]}`;
const prefix = [
  0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 0, 9, 0xad, 0x19, 0x42, 0xf0, 0, 0xa9, 0,
];
async function fixture(program: readonly number[], bytes?: Uint8Array) {
  const { raw, source } = await snesStateChangeFixture(
    program,
    bytes === undefined ? undefined : { bytes },
  );
  if (raw.discovery.status !== "derived") throw new Error(raw.discovery.reason);
  const graph = raw.discovery,
    states = graph.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    memoryGraph = new SnesGameplayMemoryGraph(graph),
    writers = new SnesGameplayMemoryWriters(graph, memoryGraph),
    local = new SnesGameplayLocalMemory(
      graph,
      new SnesGameplayLocalPath(graph),
      memoryGraph,
    ),
    report = cartridgeGameplayReportSchema.parse(
      projectCartridgeGameplay(source, `ev_${"e".repeat(64)}`),
    );
  return { raw, source, graph, states, memoryGraph, writers, local, report };
}

type TransferKind = "BRA" | "BRL" | "JMP" | "JML";
const transferInput = [0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 0, 9];
async function directTransfer(kind: TransferKind, tail: readonly number[]) {
  const bytes = snesCartridgeFixture({ copierHeader: true }),
    target = kind === "JML" ? 0x818040 : 0x808020,
    transfer = {
      BRA: [0x80, 0x16],
      BRL: [0x82, 0x15, 0],
      JMP: [0x4c, 0x20, 0x80],
      JML: [0x5c, 0x40, 0x80, 0x81],
    }[kind];
  bytes.set(tail, 512 + (kind === "JML" ? 0x8040 : 0x20));
  return {
    ...(await fixture([...transferInput, ...transfer, 0xdb], bytes)),
    target,
  };
}

it("retains direct BRA/BRL/JMP and cross-bank JML instruction proof while keeping symbolic input history local", async () => {
  for (const kind of ["BRA", "BRL", "JMP", "JML"] as const) {
    const {
        raw,
        states,
        graph,
        source,
        memoryGraph,
        writers,
        local,
        report,
        target,
      } = await directTransfer(
        kind,
        [0xee, 0, 9, 0xad, 0, 9, 0xc9, 0x81, 0xd0, 1, 0xdb, 0xdb],
      ),
      transfer = states.find((state) => state.instruction.mnemonic === kind)!,
      update = states.find((state) => state.address === target)!,
      reload = states.find((state) => state.address === target + 3)!,
      input = source.input_state_links![0]!,
      flow = report.memory_flows.find(
        (item) => item.read_point_id === point(update),
      )!,
      step = memoryGraph.predecessors(update.index)[0]!,
      stateReference = `/discovery/states/${transfer.index}`;
    expect(
      graph.edges.filter((edge) => edge.from_state === transfer.index),
    ).toHaveLength(1);
    expect(step.sibling).toBeNull();
    expect(step.source).toBe(transfer);
    expect(flow).toMatchObject({
      write_ref: input.write_ref,
      qualification: "local-path-last-writer",
    });
    expect(flow.source_refs).toEqual(
      expect.arrayContaining([
        `/discovery/edges/${step.edge.index}`,
        `${stateReference}/instruction`,
        `${stateReference}/facts_after`,
        `${stateReference}/facts_after/ram_version`,
        `/discovery/states/${update.index}/facts`,
      ]),
    );
    for (const reference of flow.source_refs) {
      let value: unknown = raw;
      for (const part of reference.slice(1).split("/"))
        value = (value as Record<string, unknown>)[part];
      expect(value, reference).not.toBeUndefined();
    }
    expect(writers.before(update.index, 0x900)!.joined).toBe(false);
    expect(local.read(update, 0)).toBeUndefined();
    expect(local.read(reload, 0)?.state.index).toBe(update.index);
    expect(
      source.local_paths!.some(
        (path) =>
          path.includes(input.write_point_id) && path.includes(point(update)),
      ),
    ).toBe(false);
    expect(
      source.state_change_facts!.find(
        (fact) => fact.point_id === point(update),
      )!.register_inputs,
    ).toEqual([]);
    expect(
      report.game_drafts[0]!.rule_summaries.some(
        (rule) =>
          rule.relation === "state-update-chain" &&
          rule.state_changes.some((part) =>
            part.source_refs.includes(input.write_ref),
          ),
      ),
    ).toBe(true);
    if (kind === "JML")
      expect(transfer.address >>> 16).not.toBe(update.address >>> 16);
  }
});

it("retains both direct incoming transfer proofs when a join preserves the common writer", async () => {
  const { states, graph, report } = await fixture([
      ...transferInput,
      0xad,
      0x19,
      0x42,
      0xf0,
      4,
      0xa9,
      0,
      0x80,
      5,
      0xa9,
      0,
      0x4c,
      0x16,
      0x80,
      0xee,
      0,
      9,
      0xad,
      0,
      9,
      0xdb,
    ]),
    update = states.find((state) => state.instruction.mnemonic === "INC")!,
    incoming = graph.edges.filter(
      (edge) => edge.to_state === update.index && edge.admission === "followed",
    ),
    flow = report.memory_flows.find(
      (item) => item.read_point_id === point(update),
    )!;
  expect(incoming).toHaveLength(2);
  expect(
    incoming
      .map((edge) => graph.states[edge.from_state])
      .every(
        (state) =>
          state?.status === "decoded" &&
          ["BRA", "JMP"].includes(state.instruction.mnemonic),
      ),
  ).toBe(true);
  expect(flow.qualification).toBe("local-join-last-writer");
  for (const edge of incoming) {
    expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
    expect(flow.source_refs).toContain(
      `/discovery/states/${edge.from_state}/instruction`,
    );
  }
});

it("resets preceding transfer proof at a fresh write and admits control proof before materializing it", async () => {
  const { states, graph, report, target } = await directTransfer(
      "JMP",
      [0xa9, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xdb],
    ),
    transfer = states.find((state) => state.instruction.mnemonic === "JMP")!,
    fresh = states.find((state) => state.address === target + 2)!,
    reload = states.find((state) => state.address === target + 5)!,
    flow = report.memory_flows.find(
      (item) => item.read_point_id === point(reload),
    )!;
  expect(flow).toMatchObject({
    write_ref: writeRef(fresh),
    qualification: "local-path-last-writer",
  });
  expect(flow.source_refs).not.toContain(
    `/discovery/states/${transfer.index}/instruction`,
  );
  const before = JSON.stringify(graph),
    failure = new Error("control proof admission"),
    phases: string[] = [],
    writers = new SnesGameplayMemoryWriters(
      graph,
      new SnesGameplayMemoryGraph(graph),
      {
        reserve(_bytes, phase) {
          phases.push(phase);
          if (phase === "snes-memory-writer-control-proof") throw failure;
        },
      },
    );
  expect(() => writers.before(fresh.index, 0x900)).toThrow(failure);
  expect(phases.at(-1)).toBe("snes-memory-writer-control-proof");
  expect(JSON.stringify(graph)).toBe(before);
});

it("does not use an actually resolved indirect JMP as physical or symbolic continuity", async () => {
  const bytes = snesCartridgeFixture({ copierHeader: true });
  bytes.set([0xad, 0, 9, 0xdb], 512 + 0x20);
  const { graph, states, writers, local, report } = await fixture(
      [
        0xa9, 0x20, 0x85, 0, 0xa9, 0x80, 0x85, 1, 0xa9, 1, 0x8d, 0, 9, 0x6c, 0,
        0,
      ],
      bytes,
    ),
    transfer = states.find((state) => state.instruction.mnemonic === "JMP")!,
    reload = states.find((state) => state.address === 0x808020)!;
  expect(transfer.instruction.flow.indirect).toBe(true);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: transfer.index,
      to_state: reload.index,
      admission: "followed",
      kind: "jump",
    }),
  );
  expect(reload.data_reads[0]).toMatchObject({ source: "ram", value: 1 });
  expect(writers.before(reload.index, 0x900)).toBeNull();
  expect(local.read(reload, 0)).toBeUndefined();
  expect(
    report.memory_flows.some((flow) => flow.read_point_id === point(reload)),
  ).toBe(false);
});

it("preserves one exact physical writer through every original join input without reviving symbolic input identity", async () => {
  const { graph, states, source, writers, local, report } = await fixture([
      ...prefix,
      0xee,
      0,
      9,
      0xad,
      0,
      9,
      0xc9,
      0x81,
      0xd0,
      1,
      0xdb,
      0xdb,
    ]),
    input = source.input_state_links![0]!,
    update = states.find((state) => state.instruction.mnemonic === "INC")!,
    reload = states.find((state) => state.address === update.address + 3)!,
    incoming = graph.edges.filter(
      (edge) => edge.to_state === update.index && edge.admission === "followed",
    ),
    result = writers.before(update.index, 0x900)!,
    flow = report.memory_flows.find(
      (item) => item.read_point_id === point(update),
    )!;
  expect(incoming).toHaveLength(2);
  expect(result.joined).toBe(true);
  expect(flow).toMatchObject({
    write_ref: input.write_ref,
    qualification: "local-join-last-writer",
  });
  for (const edge of incoming)
    expect(flow.source_refs).toContain(`/discovery/edges/${edge.index}`);
  expect(local.read(update, 0)).toBeUndefined();
  expect(local.read(reload, 0)?.state.index).toBe(update.index);
  expect(
    source.state_change_facts!.find((fact) => fact.point_id === point(update))!
      .register_inputs,
  ).toEqual([]);
  expect(
    report.memory_flows.find((item) => item.read_point_id === point(reload))!
      .qualification,
  ).toBe("local-path-last-writer");
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (rule) =>
        rule.relation === "state-update-chain" &&
        rule.qualification === "local-join-last-writer",
    ),
  ).toBe(true);
  expect(writers.before(update.index, 0x900)).toBe(result);
  expect(
    [...writers.references(result, update.index)].filter(
      (reference) => reference === input.write_ref,
    ),
  ).toHaveLength(1);
});

it("resets join provenance at a fresh definite write while keeping the earlier join read qualified", async () => {
  const { states, source, graph, local, report } = await fixture([
      ...prefix,
      0xad,
      0,
      9,
      0x8d,
      0,
      9,
      0xad,
      0,
      9,
      0xdb,
    ]),
    joinRead = states.find(
      (state) => state.address === 0x808000 + prefix.length,
    )!,
    fresh = states.find((state) => state.address === joinRead.address + 3)!,
    finalRead = states.find((state) => state.address === fresh.address + 3)!,
    first = report.memory_flows.find(
      (flow) => flow.read_point_id === point(joinRead),
    )!,
    last = report.memory_flows.find(
      (flow) => flow.read_point_id === point(finalRead),
    )!;
  expect(
    graph.edges.filter(
      (edge) =>
        edge.to_state === joinRead.index && edge.admission === "followed",
    ),
  ).toHaveLength(2);
  expect(first.qualification).toBe("local-join-last-writer");
  expect(last).toMatchObject({
    write_ref: writeRef(fresh),
    qualification: "local-path-last-writer",
  });
  expect(local.read(joinRead, 0)).toBeUndefined();
  expect(local.read(finalRead, 0)?.state.index).toBe(fresh.index);
  expect(
    source.input_state_links!.some(
      (input) => input.write_point_id === point(fresh),
    ),
  ).toBe(false);
});

it("meets both original word operand bytes before high-first RMW writes reset their own provenance", async () => {
  const { states, graph, writers, report } = await fixture([
      0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0xf0, 0, 0xa9,
      0, 0, 0xee, 0, 9, 0xad, 0, 9, 0xdb,
    ]),
    store = states.find((state) => state.instruction.mnemonic === "STA")!,
    update = states.find((state) => state.instruction.mnemonic === "INC")!,
    reload = states.find((state) => state.address === update.address + 3)!,
    refs = (state: State) =>
      report.memory_flows
        .filter((flow) => flow.read_point_id === point(state))
        .map((flow) => [flow.write_ref, flow.qualification]);
  expect(
    graph.edges.filter(
      (edge) => edge.to_state === update.index && edge.admission === "followed",
    ),
  ).toHaveLength(2);
  expect(writers.before(update.index, 0x900)!.joined).toBe(true);
  expect(writers.before(update.index, 0x901)!.joined).toBe(true);
  expect(refs(update)).toEqual([
    [writeRef(store), "local-join-last-writer"],
    [writeRef(store, 1), "local-join-last-writer"],
  ]);
  expect(refs(reload)).toEqual([
    [writeRef(update, 1), "local-path-last-writer"],
    [writeRef(update), "local-path-last-writer"],
  ]);
});

async function corridor() {
  const program = [
      0xa9,
      1,
      0x8d,
      0,
      9,
      0x8d,
      1,
      9,
      0x8d,
      2,
      9,
      0x8d,
      3,
      9,
      ...Array<number>(1024).fill(0xea),
      0xad,
      0,
      9,
      0xad,
      1,
      9,
      0xad,
      2,
      9,
      0xad,
      3,
      9,
      0xad,
      0x50,
      9,
      0xdb,
    ],
    entry = 0x808000;
  return discoverSnesCode(
    (address) => {
      const offset = address - entry;
      return offset >= 0 && offset < program.length
        ? ok({ value: program[offset]!, file_offset: 512 + offset })
        : err("Outside literal memo source");
    },
    [
      {
        address: entry,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
        data_bank: 0,
        direct_page: 0,
        hdma_events: [],
        interrupt_events: [],
      },
    ],
    { maxWorkItems: program.length * 2 },
  );
}

function actualRamOffset(state: State): number {
  const read = state.data_reads[0];
  if (
    read === undefined ||
    (read.source !== "ram" && read.source !== "wram-port") ||
    read.ram_offset === null
  )
    throw new Error(
      "Expected an actual WRAM read with a retained physical offset.",
    );
  return read.ram_offset;
}

it("memoizes known and unknown byte results at shared checkpoints instead of every state in a long transparent corridor", async () => {
  const graph = await corridor(),
    memory = new SnesGameplayMemoryGraph(graph),
    phases: string[] = [],
    writers = new SnesGameplayMemoryWriters(graph, memory, {
      reserve(_bytes, phase) {
        phases.push(phase);
      },
    }),
    reads = [...memory.states()].filter(
      (state) =>
        state.instruction.mnemonic === "LDA" && state.data_reads.length > 0,
    ),
    results = reads.map((state) =>
      writers.before(state.index, actualRamOffset(state)),
    ),
    entries = phases.filter(
      (phase) => phase === "snes-memory-writer-memo-entry",
    ).length;
  expect(reads).toHaveLength(5);
  expect(results.slice(0, 4).every((result) => result !== null)).toBe(true);
  expect(results[4]).toBeNull();
  expect(entries).toBeLessThan(64);
  const previous = phases.length;
  reads.forEach((state, index) =>
    expect(writers.before(state.index, actualRamOffset(state))).toBe(
      results[index],
    ),
  );
  expect(phases).toHaveLength(previous);
});
