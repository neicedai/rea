import { expect, it } from "vitest";
import type {
  GameplaySource,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import { snesGameplayStateChangeFixtureBytes } from "./snesGameplayStateChange.fixture.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

const accesses = (source: GameplaySource) =>
  new Map(
    source.nodes
      .flatMap((node) => node.accesses)
      .map((access) => [access.source_ref, access]),
  );
function changes(source: GameplaySource, name: string) {
  const points = new Set(
    source.nodes
      .filter((node) => node.point.mnemonic === name)
      .map((node) => node.point.id),
  );
  return (source.state_change_facts ?? []).filter((fact) =>
    points.has(fact.point_id),
  );
}
const results = (fact: GameplayStateChangeFact) =>
  fact.writes.filter((write) => write.phase === "rmw-result");
function operandFlow(
  source: GameplaySource,
  fact: GameplayStateChangeFact,
  position = 0,
) {
  const operand = fact.operand_reads?.find(
    (read) => read.byte_position === position,
  );
  expect(operand).toBeDefined();
  return source.memory_flows?.find(
    (flow) => flow.read_ref === operand!.read_ref,
  );
}
function terminal(source: GameplaySource, address: number) {
  const point = source.nodes.find((node) => node.point.address === address)!;
  return source.transfers.filter(
    (edge) =>
      edge.from === point.point.id &&
      edge.admission === "followed" &&
      edge.condition !== null,
  );
}
function references(source: GameplaySource, raw: unknown) {
  const refs = [
    ...(source.memory_flows ?? []).flatMap((flow) => [
      flow.write_ref,
      flow.read_ref,
      ...flow.source_refs,
    ]),
    ...(source.state_change_facts ?? []).flatMap((fact) => [
      ...fact.source_refs,
      ...(fact.operand_reads ?? []).map((read) => read.read_ref),
      ...fact.writes.map((write) => write.write_ref),
    ]),
  ];
  for (const ref of refs) {
    let value: unknown = raw;
    for (const part of ref.slice(1).split("/"))
      value = (value as Record<string, unknown>)[part];
    expect(value, ref).not.toBeUndefined();
  }
}

it("retains complete input-write through two actual RMW updates into a real condition in NES trace and SFC discovery", async () => {
  for (const kind of ["nes-two-updates", "sfc-two-updates"] as const) {
    const { raw, source, terminal_branch, terminal_read } =
        await gameplayUpdateChainFixture(kind),
      input = source.input_state_links![0]!,
      first = changes(source, "INC")[0]!,
      second = changes(source, "DEC")[0]!,
      reload = source.nodes.find(
        (node) => node.point.address === terminal_read,
      )!,
      read = reload.accesses.find(
        (access) => access.kind === "read" && access.purpose === "data",
      )!,
      finalFlow = source.memory_flows!.find(
        (flow) => flow.read_ref === read.source_ref,
      )!;
    references(source, raw);
    expect(operandFlow(source, first)?.write_ref).toBe(input.write_ref);
    expect(operandFlow(source, second)?.write_ref).toBe(
      results(first)[0]!.write_ref,
    );
    expect(finalFlow.write_ref).toBe(results(second)[0]!.write_ref);
    const conditions = terminal(source, terminal_branch);
    expect(conditions.length).toBeGreaterThan(0);
    for (const condition of conditions)
      expect(condition.condition!.subjects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "state-variable",
            relation: "actual-read",
            access_ref: finalFlow.read_ref,
            at_point_id: finalFlow.read_point_id,
          }),
        ]),
      );
    expect(
      source.input_state_links!.every(
        (link) =>
          ![...results(first), ...results(second)].some(
            (write) => write.write_ref === link.write_ref,
          ),
      ),
    ).toBe(true);
  }
});

it("retains both word operands from distinct real writers without projecting high-byte influence from the low-byte source", async () => {
  const { raw, source, terminal_read, terminal_branch } =
      await gameplayUpdateChainFixture("sfc-word-fanin"),
    update = changes(source, "INC")[0]!,
    input = source.input_state_links![0]!,
    low = operandFlow(source, update, 0)!,
    high = operandFlow(source, update, 1)!,
    byRef = accesses(source);
  references(source, raw);
  expect(low.write_ref).toBe(input.write_ref);
  expect(high.write_ref).not.toBe(input.write_ref);
  expect(byRef.get(high.write_ref)).toMatchObject({ address: 0x901, value: 0 });
  expect(update.operand_reads!.map((read) => read.byte_position)).toEqual([
    0, 1,
  ]);
  expect(results(update).map((write) => write.byte_position)).toEqual([1, 0]);
  const reload = source.nodes.find(
    (node) => node.point.address === terminal_read,
  )!;
  for (const read of reload.accesses.filter(
    (access) => access.kind === "read" && access.purpose === "data",
  )) {
    const flow = source.memory_flows!.find(
      (candidate) => candidate.read_ref === read.source_ref,
    )!;
    expect(results(update).map((write) => write.write_ref)).toContain(
      flow.write_ref,
    );
    for (const condition of terminal(source, terminal_branch))
      expect(condition.condition!.subjects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "state-variable",
            relation: "actual-read",
            access_ref: flow.read_ref,
          }),
        ]),
      );
  }
});

it("breaks the original input lineage at the latest same-value constant event, independently of the old numeric witness", async () => {
  const { raw, source } = await gameplayUpdateChainFixture("sfc-overwrite"),
    input = source.input_state_links![0]!,
    update = changes(source, "INC")[0]!,
    flow = operandFlow(source, update)!,
    stores = changes(source, "STA");
  references(source, raw);
  expect(flow.write_ref).toBe(stores[2]!.writes[0]!.write_ref);
  expect(flow.write_ref).not.toBe(input.write_ref);
  expect(stores[2]!.operand_reads).toBeNull();
  expect(
    source.input_state_links!.some((link) => link.write_ref === flow.write_ref),
  ).toBe(false);
  if (!("discovery" in raw) || raw.discovery.status !== "derived")
    throw new Error("Missing SFC source");
  const state = raw.discovery.states.find(
    (candidate) =>
      candidate.status === "decoded" &&
      candidate.instruction.mnemonic === "INC",
  )!;
  if (state.status !== "decoded") throw new Error("Missing actual INC");
  expect(state.data_reads[0]).toMatchObject({
    source: "ram",
    write_index: 1,
    value: 0x80,
  });
  expect(flow.write_ref).toBe("/discovery/ram_writes/2");
});

it("preserves an input writer through complete disjoint stack saves and restores without extending symbolic identity", async () => {
  const { raw, source } = await gameplayUpdateChainFixture("sfc-stack-transit"),
    input = source.input_state_links![0]!,
    update = changes(source, "INC")[0]!,
    flow = operandFlow(source, update)!;
  references(source, raw);
  expect(flow.write_ref).toBe(input.write_ref);
  if (!("discovery" in raw) || raw.discovery.status !== "derived")
    throw new Error("Missing SFC discovery");
  for (const state of raw.discovery.states.filter(
    (state) =>
      state.status === "decoded" &&
      ["PHA", "PLA"].includes(state.instruction.mnemonic),
  )) {
    expect(flow.source_refs).toContain(
      `/discovery/states/${state.index}/instruction`,
    );
    expect(
      source.local_paths!.some(
        (path) =>
          path.includes(input.write_point_id) &&
          path.includes(`snes-state:${state.index}`),
      ),
    ).toBe(false);
  }
  expect(source.input_state_links).toHaveLength(1);
  expect(
    source.input_state_links!.some((link) =>
      results(update).some((write) => write.write_ref === link.write_ref),
    ),
  ).toBe(false);
});

it("does not bridge missing local flows across a conflicting-writer canonical join", async () => {
  const { raw, source } = await gameplayUpdateChainFixture(
      "sfc-conflicting-join",
    ),
    updates = changes(source, "INC");
  references(source, raw);
  if (!("discovery" in raw) || raw.discovery.status !== "derived")
    throw new Error("Missing SFC discovery");
  const graph = raw.discovery,
    joined = graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "INC",
    );
  expect(joined).toHaveLength(1);
  const incoming = graph.edges.filter(
    (edge) =>
      edge.admission === "followed" && edge.to_state === joined[0]!.index,
  );
  expect(incoming).toHaveLength(2);
  expect(new Set(incoming.map((edge) => edge.from_state)).size).toBe(2);
  for (const edge of incoming) {
    expect(edge.kind).toBe("fallthrough");
    expect(edge.target_address).toBe(joined[0]!.address);
    const predecessor = graph.states[edge.from_state]!;
    expect(predecessor.status).toBe("decoded");
    if (predecessor.status === "decoded") {
      expect(predecessor.instruction).toMatchObject({
        mnemonic: "LDA",
        addressing_mode: "immediate-m",
      });
      expect(
        predecessor.instruction.source_bytes.map((byte) => byte.value),
      ).toEqual([0xa9, 0]);
    }
  }
  const branch = graph.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "BEQ",
    )!,
    alternatives = graph.edges.filter(
      (edge) => edge.from_state === branch.index,
    );
  expect(alternatives.map((edge) => edge.admission)).toEqual([
    "followed",
    "followed",
  ]);
  expect(new Set(alternatives.map((edge) => edge.to_state)).size).toBe(2);
  expect(updates.length).toBeGreaterThan(0);
  for (const update of updates)
    expect(operandFlow(source, update)).toBeUndefined();
  expect(source.input_state_links).toHaveLength(1);
  expect(
    source.memory_flows!.some((flow) =>
      updates.some((update) =>
        results(update).some((write) => write.write_ref === flow.write_ref),
      ),
    ),
  ).toBe(true);
});

it("keeps a valid cross-cell WRAM-port update chain distinct from a destination-before claim", async () => {
  const { raw, source } = await gameplayUpdateChainFixture("sfc-port"),
    update = changes(source, "INC")[0]!,
    flow = operandFlow(source, update)!,
    byRef = accesses(source);
  references(source, raw);
  expect(flow.write_ref).toBe(source.input_state_links![0]!.write_ref);
  expect(byRef.get(update.operand_reads![0]!.read_ref)).toMatchObject({
    address: 0x900,
    cpu_address: 0x2180,
  });
  expect(byRef.get(results(update)[0]!.write_ref)).toMatchObject({
    address: 0x901,
  });
  expect(
    source.memory_flows!.some(
      (candidate) => candidate.write_ref === results(update)[0]!.write_ref,
    ),
  ).toBe(true);
});

it("retains an actual operand lineage even when TSB makes the complete result constant and proves no input-bit influence", async () => {
  const { raw, source, terminal_branch } =
      await gameplayUpdateChainFixture("sfc-constant-bit"),
    update = changes(source, "TSB")[0]!,
    byRef = accesses(source);
  references(source, raw);
  expect(operandFlow(source, update)?.write_ref).toBe(
    source.input_state_links![0]!.write_ref,
  );
  expect(byRef.get(update.operand_reads![0]!.read_ref)).toMatchObject({
    value: null,
    bits: { known_mask: 0x7f, value: 0 },
  });
  expect(byRef.get(results(update)[0]!.write_ref)).toMatchObject({
    value: 255,
    bits: { known_mask: 255, value: 255 },
  });
  expect(
    source.input_state_links!.some(
      (link) => link.write_ref === results(update)[0]!.write_ref,
    ),
  ).toBe(false);
  expect(
    terminal(source, terminal_branch)[0]?.condition?.predicate,
  ).toMatchObject({
    kind: "comparison",
    operator: "eq",
    operand: { value: 255, known_mask: 255 },
  });
});

it("extends only the independent public root tail with a typed threshold and complete store-to-TSB-to-TRB lineage", async () => {
  const fixture = snesGameplayStateChangeFixtureBytes(),
    coordinates = fixture.state_changes,
    { raw, source } = await snesStateChangeFixture(coordinates.program, {
      bytes: fixture.bytes,
      address: coordinates.root,
    }),
    set = changes(source, "TSB")[0]!,
    clear = changes(source, "TRB")[0]!,
    stores = changes(source, "STA"),
    prior = stores.find(
      (store) =>
        accesses(source).get(store.writes[0]!.write_ref)?.address ===
        coordinates.flags,
    )!;
  references(source, raw);
  expect(operandFlow(source, set)?.write_ref).toBe(prior.writes[0]!.write_ref);
  expect(operandFlow(source, clear)?.write_ref).toBe(
    results(set)[0]!.write_ref,
  );
  const read = source.nodes
      .find((node) => node.point.address === coordinates.reload)!
      .accesses.find((access) => access.kind === "read")!,
    final = source.memory_flows!.find(
      (flow) => flow.read_ref === read.source_ref,
    )!;
  expect(final.write_ref).toBe(results(clear)[0]!.write_ref);
  const condition = terminal(source, coordinates.branch)[0]!.condition!;
  expect(condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
    width_bits: 8,
    operand: { value: 0x8b, known_mask: 255 },
  });
  expect(condition.subjects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "state-variable",
        relation: "actual-read",
        access_ref: final.read_ref,
        at_point_id: final.read_point_id,
      }),
    ]),
  );
});
