import { beforeAll, expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type {
  GameplayValueByte,
  GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import type { SnesGameplayInputByte } from "./snesGameplayInputValue.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
const stateRef = (state: State) => `/discovery/states/${state.index}`;
async function fixture(program: readonly number[], word = true) {
  const sample = await snesStateChangeFixture(program, { m: !word });
  if (sample.raw.discovery.status !== "derived")
    throw new Error(sample.raw.discovery.reason);
  return {
    ...sample,
    graph: sample.raw.discovery,
    states: sample.raw.discovery.states.filter(
      (state): state is State => state.status === "decoded",
    ),
    snapshot: JSON.stringify(sample.raw),
  };
}
type Sample = Awaited<ReturnType<typeof fixture>>;
let input: Sample;
beforeAll(async () => {
  input = await fixture([
    0xad, 0x18, 0x42, 0xe2, 0x20, 0xc2, 0x20, 0x8d, 0, 9, 0xdb,
  ]);
});
function named(sample: Sample, mnemonic: string) {
  const state = sample.states.find(
    (state) => state.instruction.mnemonic === mnemonic,
  );
  if (state === undefined) throw new Error(`Missing actual ${mnemonic}`);
  return state;
}
function lineage(values: GameplayValueProvenance, source: GameplayValueByte) {
  const seen = new Set<string>(),
    nodes = [];
  let selected = source;
  while (true) {
    const node = values.nodes.find((node) => node.id === selected.node_id);
    if (node === undefined || seen.has(node.id))
      throw new Error("Missing or cyclic original numeric source");
    seen.add(node.id);
    nodes.push(node);
    if (node.kind !== "transport") return nodes;
    selected = node.source;
  }
}
function opaque(
  trace: SnesGameplayInputTrace,
  state: State,
  field: SnesRegisterByte,
  byte: SnesGameplayInputByte,
) {
  expect(byte.proof).toEqual({ refs: [stateRef(state)], parents: [] });
  for (const [bit, value] of byte.bits.entries()) {
    expect(value).toEqual({
      expression: trace.expressions.opaque(
        `register:${state.index}:${field}:after`,
        bit,
      ),
      transformed: false,
      copy: null,
      proof: byte.proof,
    });
    expect(trace.expressions.inputSource(value.expression)).toBeNull();
    expect(trace.expressions.pair(value.expression)).toBeNull();
  }
}

it.each(["input", "literal"] as const)(
  "preserves both physical A numeric byte sources through SEP/REP while keeping the old opaque Boolean result for %s",
  async (kind) => {
    const sample =
        kind === "input"
          ? input
          : await fixture([
              0xa9, 0x34, 0x12, 0xe2, 0x20, 0xc2, 0x20, 0x8d, 0, 9, 0xdb,
            ]),
      trace = new SnesGameplayInputTrace(sample.graph),
      statuses = [named(sample, "SEP"), named(sample, "REP")],
      requests = [];
    expect(statuses[0]!.instruction.context_before.m).toBe(false);
    expect(statuses[0]!.instruction.context_after.m).toBe(true);
    expect(statuses[1]!.instruction.context_after.m).toBe(false);
    for (const state of statuses)
      for (const field of ["a_low", "a_high"] as const) {
        const before = trace.byte({ state, field, after: false }),
          priorBoolean = structuredClone({
            bits: before.bits,
            proof: before.proof,
          }),
          after = trace.byte({ state, field, after: true });
        opaque(trace, state, field, after);
        expect({ bits: before.bits, proof: before.proof }).toEqual(
          priorBoolean,
        );
        requests.push({ field, before, after });
      }
    const values = trace.valueProvenance();
    for (const request of requests) {
      const nodes = lineage(values, request.after.value_source!),
        result = nodes[0]!,
        leaf = nodes[nodes.length - 1]!;
      expect(result.kind).toBe("transport");
      if (result.kind !== "transport") throw new Error("Missing transport");
      expect(result.source).toEqual(request.before.value_source);
      if (kind === "input")
        expect(leaf).toMatchObject({
          kind: "read",
          read_ref: `${stateRef(named(sample, "LDA"))}/data_reads/${request.field === "a_low" ? 0 : 1}`,
        });
      else
        expect(leaf).toMatchObject({
          kind: "constant",
          value: request.field === "a_low" ? 0x34 : 0x12,
        });
    }
    expect(sample.source.input_state_links).toEqual([]);
    expect(sample.source.input_bit_links).toEqual([]);
    expect(sample.source.input_pair_links).toEqual([]);
    expect(JSON.stringify(sample.raw)).toBe(sample.snapshot);
  },
);

it("does not promote a known native scalar behind an unsupported stack boundary into numeric identity", async () => {
  const sample = await fixture([
      0xa9, 7, 0, 0x48, 0x68, 0xe2, 0x20, 0xc2, 0x20, 0x8d, 0, 9, 0xdb,
    ]),
    trace = new SnesGameplayInputTrace(sample.graph),
    status = named(sample, "REP"),
    byte = trace.byte({ state: status, field: "a_low", after: true }),
    values = trace.valueProvenance(),
    nodes = lineage(values, byte.value_source!);
  expect(status.facts_after.a_low).toBe(7);
  expect(nodes[nodes.length - 1]).toMatchObject({
    kind: "unknown",
    value: { value: 7 },
  });
  expect(
    nodes.some((node) => node.kind === "constant" || node.kind === "read"),
  ).toBe(false);
  opaque(trace, status, "a_low", byte);
  expect(JSON.stringify(sample.raw)).toBe(sample.snapshot);
});

it.each([
  { mnemonic: "INC", memory: 0xee, accumulator: 0x1a },
  { mnemonic: "ASL", memory: 0x0e, accumulator: 0x0a },
])(
  "preserves physical A only for memory $mnemonic while the accumulator encoding still produces its original unary node",
  async ({ mnemonic, memory, accumulator }) => {
    for (const mode of ["memory", "accumulator"] as const) {
      const sample = await fixture([
          0xad,
          0x18,
          0x42,
          ...(mode === "memory" ? [memory, 0, 9] : [accumulator]),
          0x8d,
          2,
          9,
          0xdb,
        ]),
        trace = new SnesGameplayInputTrace(sample.graph),
        state = named(sample, mnemonic),
        requests = (["a_low", "a_high"] as const).map((field) => ({
          field,
          before: trace.byte({ state, field, after: false }),
          after: trace.byte({ state, field, after: true }),
        })),
        values = trace.valueProvenance();
      expect(state.instruction.addressing_mode === "accumulator").toBe(
        mode === "accumulator",
      );
      for (const { field, before, after } of requests) {
        opaque(trace, state, field, after);
        const nodes = lineage(values, after.value_source!),
          root = nodes[0]!,
          leaf = nodes[nodes.length - 1]!;
        if (root.kind !== "transport") throw new Error("Missing byte root");
        if (mode === "memory") {
          expect(root.source).toEqual(before.value_source);
          expect(leaf).toMatchObject({
            kind: "read",
            read_ref: `${stateRef(named(sample, "LDA"))}/data_reads/${field === "a_low" ? 0 : 1}`,
          });
        } else {
          expect(root.source).not.toEqual(before.value_source);
          expect(leaf).toMatchObject({
            kind: "unary",
            operator: mnemonic,
            register: "a",
            width_bits: 16,
          });
          expect(root.source.byte_position).toBe(field === "a_low" ? 0 : 1);
        }
      }
      expect(
        sample.source.state_change_facts?.some(
          (fact) => fact.point_id === `snes-state:${state.index}`,
        ),
      ).toBe(mode === "memory");
      expect(sample.source.input_state_links).toEqual([]);
      expect(JSON.stringify(sample.raw)).toBe(sample.snapshot);
    }
  },
);

it("retains the original TSB/TRB transparent Boolean copies and their proof parents for both A bytes", async () => {
  const sample = await fixture([
      0xad, 0x18, 0x42, 0x0c, 0, 9, 0x1c, 2, 9, 0x8d, 4, 9, 0xdb,
    ]),
    trace = new SnesGameplayInputTrace(sample.graph),
    requests = [];
  for (const mnemonic of ["TSB", "TRB"])
    for (const field of ["a_low", "a_high"] as const) {
      const state = named(sample, mnemonic),
        before = trace.byte({ state, field, after: false }),
        after = trace.byte({ state, field, after: true });
      expect(after.proof.parents).toEqual([before.proof]);
      expect(after.proof.refs).toContain(`${stateRef(state)}/instruction`);
      for (const [bit, value] of after.bits.entries()) {
        expect(value.expression).toBe(before.bits[bit]!.expression);
        expect(value.copy).toBe(before.bits[bit]!.copy);
        expect(value.copy).not.toBeNull();
        expect(value.proof.parents).toEqual([before.bits[bit]!.proof]);
      }
      requests.push({ field, after });
    }
  const values = trace.valueProvenance();
  for (const { field, after } of requests) {
    const nodes = lineage(values, after.value_source!);
    expect(nodes[nodes.length - 1]).toMatchObject({
      kind: "read",
      read_ref: `${stateRef(named(sample, "LDA"))}/data_reads/${field === "a_low" ? 0 : 1}`,
    });
  }
  expect(sample.source.input_state_links).toHaveLength(2);
  expect(JSON.stringify(sample.raw)).toBe(sample.snapshot);
});

it("leaves X/Y width changes opaque instead of preserving old low bytes or turning cleared high bytes into new constants", async () => {
  const sample = await fixture(
      [
        0xc2, 0x10, 0xa2, 0x34, 0x12, 0xa0, 0x78, 0x56, 0xe2, 0x10, 0xc2, 0x10,
        0x8e, 0, 9, 0x8c, 2, 9, 0xdb,
      ],
      false,
    ),
    trace = new SnesGameplayInputTrace(sample.graph),
    status = named(sample, "SEP"),
    resumed = sample.states.filter(
      (state) => state.instruction.mnemonic === "REP",
    )[1]!,
    requests = (["x_low", "x_high", "y_low", "y_high"] as const).map(
      (field) => ({
        field,
        byte: trace.byte({ state: resumed, field, after: true }),
      }),
    ),
    values = trace.valueProvenance();
  expect(status.facts.x_value).toBe(0x1234);
  expect(status.facts.y_value).toBe(0x5678);
  expect(status.facts_after.x_value).toBe(0x34);
  expect(status.facts_after.y_value).toBe(0x78);
  for (const { field, byte } of requests) {
    opaque(
      trace,
      status,
      field,
      trace.byte({ state: status, field, after: true }),
    );
    opaque(trace, resumed, field, byte);
    const nodes = lineage(values, byte.value_source!);
    expect(nodes[nodes.length - 1]?.kind).toBe("unknown");
  }
  expect(JSON.stringify(sample.raw)).toBe(sample.snapshot);
});

it("retains original root, frontier and unanchored-cycle cuts without looking for another status-state predecessor", () => {
  const first = named(input, "SEP"),
    second = named(input, "REP"),
    edge = input.graph.edges.find(
      (edge) => edge.kind === "fallthrough" && edge.admission === "followed",
    )!;
  for (const kind of ["root", "frontier", "cycle"] as const) {
    const graph = structuredClone(input.graph);
    if (kind === "root")
      graph.roots.push({
        ...graph.roots[0]!,
        input_index: 1,
        state_index: first.index,
      });
    else if (kind === "frontier")
      graph.frontiers.push({
        state_index: first.index,
        address: first.address,
        reason: "dma-context",
        message: "Retained source boundary",
        source_bytes: [],
      });
    else {
      graph.roots = [];
      graph.edges = [
        { ...edge, index: 0, from_state: first.index, to_state: second.index },
        { ...edge, index: 1, from_state: second.index, to_state: first.index },
      ];
    }
    const before = structuredClone(graph),
      trace = new SnesGameplayInputTrace(graph),
      status = graph.states[second.index];
    if (status?.status !== "decoded") throw new Error("Missing status state");
    opaque(
      trace,
      status,
      "a_low",
      trace.byte({ state: status, field: "a_low", after: true }),
    );
    expect(
      trace.valueProvenance().nodes.some((node) => node.kind === "read"),
    ).toBe(false);
    expect(graph).toEqual(before);
  }
  expect(JSON.stringify(input.raw)).toBe(input.snapshot);
});

it("propagates capacity or cancellation errors before expanding the new status dependency and does not mutate the native graph", () => {
  const status = named(input, "SEP");
  for (const error of [
    new Error("dependency capacity refused"),
    Object.assign(new Error("caller canceled dependency"), {
      name: "AbortError",
    }),
  ]) {
    const phases: string[] = [],
      trace = new SnesGameplayInputTrace(input.graph, undefined, {
        reserve(_bytes, phase) {
          if (phase !== "snes-input-resolver-frame") return;
          phases.push(phase);
          throw error;
        },
      });
    expect(() =>
      trace.byte({ state: status, field: "a_high", after: true }),
    ).toThrow(error);
    expect(phases).toHaveLength(1);
  }
  expect(JSON.stringify(input.raw)).toBe(input.snapshot);
});
