import { expect, it, vi } from "vitest";
import * as outputsModule from "./gameplayWriteOutput.js";
import * as conditionsModule from "./gameplayInputConditionAnalysis.js";
import * as routesModule from "./gameplayVerificationRoutes.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  gameplayWriteOutputFixture,
  gameplayWriteOutputGame,
} from "./gameplayWriteOutput.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import type { GameplayAccess } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";

const actualOutput = outputsModule.projectGameplayWriteOutput;
type Sample = Awaited<ReturnType<typeof gameplayWriteOutputFixture>>;
type Output = NonNullable<ReturnType<typeof actualOutput>>;
type Input = Output["bytes"][number];
type Witness =
  Input["outputs"][number]["bits"][number]["sensitivity"]["witnesses"][number];
type Cell = {
  input: Input;
  row: Input["outputs"][number];
  bit: Input["outputs"][number]["bits"][number];
  witness: Witness;
};
const samples = new Map<string, Promise<Sample>>();
function sample(kind: Parameters<typeof gameplayWriteOutputFixture>[0]) {
  const key = kind ?? "sfc-chain-and0";
  let value = samples.get(key);
  if (value === undefined) {
    value = gameplayWriteOutputFixture(kind);
    samples.set(key, value);
  }
  return value;
}
function capture(sample: Pick<Sample, "source">, game?: GameplayGameInput) {
  const outputs = vi.spyOn(outputsModule, "gameplayWriteOutputs"),
    conditions = vi.spyOn(conditionsModule, "gameplayInputConditionAnalyses"),
    routes = vi.spyOn(routesModule, "projectGameplayVerificationReadings");
  try {
    const report = projectCartridgeGameplay(
      sample.source,
      `ev_${"a".repeat(64)}`,
      game === undefined ? undefined : [game],
    );
    expect(outputs).toHaveBeenCalledTimes(1);
    expect(conditions).toHaveBeenCalledTimes(1);
    expect(routes).toHaveBeenCalledTimes(1);
    const query = outputs.mock.calls[0]![0],
      result = outputs.mock.results[0],
      condition = conditions.mock.results[0],
      routeResult = routes.mock.results[0];
    if (
      result?.type !== "return" ||
      condition?.type !== "return" ||
      routeResult?.type !== "return"
    )
      throw new Error("Real projections did not return");
    return {
      report,
      query,
      outputs: result.value,
      conditions: condition.value,
      routes: routeResult.value.routes,
    };
  } finally {
    outputs.mockRestore();
    conditions.mockRestore();
    routes.mockRestore();
  }
}
function selected(current: ReturnType<typeof capture>, value: Sample) {
  const output = current.outputs.find(
    (output) => output.effect.point.address === value.literal.addresses.output,
  );
  if (output === undefined) throw new Error("Missing original output event");
  return output;
}
function unchanged(value: Sample) {
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
  expect(JSON.stringify(value.source)).toBe(value.sourceSnapshot);
}
function inputAt(output: Output, address = 0x4218) {
  const input = output.bytes.find((byte) => byte.read.cpu_address === address);
  if (input === undefined)
    throw new Error(`Missing actual input at ${address}`);
  return input;
}
function valuesFor(
  analysis: Output,
  read: GameplayAccess,
  witness: Witness,
  value: number,
) {
  const assignment = new Map<number, boolean>();
  for (const entry of analysis.functions.parameters) {
    const current =
      entry.key === read
        ? value
        : witness.other_values.find(
            (item) => item.parameter.access === entry.key,
          )?.value;
    if (current === undefined)
      throw new Error("Witness omitted an independent parameter");
    const bits = analysis.functions.parameter(entry.key, entry.parameter);
    for (const [bit, term] of bits.entries()) {
      const orders = analysis.functions.f.support(term);
      expect(orders).toHaveLength(1);
      assignment.set(orders[0]!, ((current >>> bit) & 1) !== 0);
    }
  }
  return assignment;
}
function* witnessCells(analysis: Output): Generator<Cell> {
  for (const input of analysis.bytes)
    for (const row of input.outputs)
      for (const bit of row.bits) {
        expect(
          bit.sensitivity.sensitive_mask |
            bit.sensitivity.insensitive_mask |
            bit.sensitivity.unknown_mask,
        ).toBe(255);
        expect(
          bit.sensitivity.sensitive_mask & bit.sensitivity.unknown_mask,
        ).toBe(0);
        for (const witness of bit.sensitivity.witnesses)
          yield { input, row, bit, witness };
      }
}
function witnessPairs(analysis: Output) {
  for (const { input, row, bit, witness } of witnessCells(analysis)) {
    expect(witness.zero.value ^ witness.one.value).toBe(1 << witness.bit);
    const zero = valuesFor(analysis, input.read, witness, witness.zero.value),
      one = valuesFor(analysis, input.read, witness, witness.one.value),
      root = row.output.roots[bit.bit]!;
    expect(analysis.functions.f.evaluate(root, zero)).toBe(witness.zero.truth);
    expect(analysis.functions.f.evaluate(root, one)).toBe(witness.one.truth);
    expect(witness.zero.truth).not.toBe(witness.one.truth);
    const targetOrder = analysis.functions.f.support(
      analysis.functions.parameter(input.read, { access: input.read })[
        witness.bit
      ]!,
    )[0];
    for (const [order, value] of zero)
      if (value !== one.get(order)) expect(order).toBe(targetOrder);
  }
}
function decimalIncrement(value: number) {
  let carry = 0,
    result = 0;
  for (let shift = 0; shift < 8; shift += 4) {
    const raw = ((value >>> shift) & 15) + (shift === 0 ? 1 : 0) + carry,
      adjusted = raw + (raw > 9 ? 6 : 0);
    result |= (adjusted & 15) << shift;
    carry = Number(adjusted > 15);
  }
  return result;
}
function checkpointResult(value: number, carry: boolean, decimal: boolean) {
  if (!decimal) return (value + 1 + Number(carry)) & 255;
  let incoming = Number(carry),
    result = 0;
  for (let shift = 0; shift < 8; shift += 4) {
    const raw = ((value >>> shift) & 15) + (shift === 0 ? 1 : 0) + incoming,
      adjusted = raw + (raw > 9 ? 6 : 0);
    result |= (adjusted & 15) << shift;
    incoming = Number(adjusted > 15);
  }
  return result;
}
function checkpointCombinations(kind: Sample["literal"]["kind"]) {
  if (kind === "sfc-unknown-both") return ["0:0", "0:1", "1:0", "1:1"];
  if (kind === "sfc-partial-carry") return ["0:unknown", "1:unknown"];
  return kind === "sfc-unknown-decimal" ? ["0:0", "0:1"] : ["0:0", "1:0"];
}
const parameterText = (value: boolean | null) =>
  value === null ? "unknown" : String(Number(value));
function mergedCheckpointParents(analysis: Output, graph: SnesCodeDiscovery) {
  const store = graph.states.find(
    (state) => `snes-state:${state.index}` === analysis.effect.point.id,
  );
  if (store?.status !== "decoded")
    throw new Error("Missing original physical store state");
  const incoming = graph.edges.filter(
    (edge) => edge.admission === "followed" && edge.to_state === store.index,
  );
  expect(incoming.length).toBeGreaterThan(0);
  if (incoming.length === 1) return [];
  expect(incoming).toHaveLength(2);
  expect(analysis.inputs).toEqual([]);
  expect(analysis.bytes).toEqual([]);
  expect(analysis.reasons).toContain("original-unknown");
  expect(store.facts.a_low).toBeNull();
  return incoming.map((edge) => {
    const parent = graph.states[edge.from_state];
    expect(parent?.status).toBe("decoded");
    if (parent?.status !== "decoded")
      throw new Error("Missing original operation parent");
    expect(parent.instruction.mnemonic).toBe("ADC");
    return parent.index;
  });
}
function originalMathOperation(
  node: Output["functions"]["assumptions"][number]["operation"] | undefined,
) {
  if (node === undefined || node.kind === "logical")
    throw new Error("Missing original arithmetic/unary child");
  return node;
}
function checkpointDownstream(
  value: Sample,
  current: ReturnType<typeof capture>,
) {
  expect(current.conditions.length).toBeGreaterThan(0);
  expect(
    current.conditions.some((analysis) =>
      analysis.bytes.some(
        (byte) =>
          byte.read.cpu_address === 0x4218 &&
          byte.sensitivity.sensitive_mask > 0,
      ),
    ),
  ).toBe(true);
  const game = gameplayWriteOutputGame(current.report, value.literal),
    described = capture(value, game),
    candidate = game.outcomes[0];
  if (candidate === undefined)
    throw new Error("Missing original threshold outcome");
  expect({ ...described.report, game_drafts: [] }).toEqual({
    ...current.report,
    game_drafts: [],
  });
  const route = described.routes.find(
    (route) =>
      route.task.target.type === "outcome-meaning" &&
      route.task.target.annotation_id === candidate.id,
  );
  expect(route).toBeDefined();
  expect(
    route!.candidates.every(
      (item) =>
        item.outcome.edge_ref === candidate.edge_ref &&
        item.outcome.id === candidate.id,
    ),
  ).toBe(true);
  expect(route!.candidates).toHaveLength(1);
  expect(
    route!.anchors.some(
      (anchor) => anchor.rule.edge_ref === candidate.edge_ref,
    ),
  ).toBe(true);
  expect(
    route!.nodes.some((node) =>
      node.events.some(
        ({ event }) =>
          event.effect.point.address === value.literal.addresses.output,
      ),
    ),
  ).toBe(true);
  // Parameter-qualification edges are not original condition continuations or button actions.
  expect(route!.hops).toEqual([]);
  const draft = described.report.game_drafts[0]!;
  expect(draft.draft_text).toContain("玩法流程草稿");
  expect(draft.draft_text).toContain("调用者候选胜利（待验证）");
  expect(draft.meaning_verification).toBe("unverified");
  expect(draft.whole_game_rules_complete).toBe(false);
}

it("keeps a real SFC multi-update final-write function sensitive while its later AND0 condition is insensitive", async () => {
  const value = await sample("sfc-chain-and0"),
    current = capture(value),
    output = selected(current, value),
    input = output.bytes.find((byte) => byte.read.cpu_address === 0x4218);
  expect(input).toBeDefined();
  expect([
    input!.sensitive_mask,
    input!.insensitive_mask,
    input!.unknown_mask,
  ]).toEqual([255, 0, 0]);
  expect(output.suppliers).toHaveLength(3);
  expect(output.outputs).toHaveLength(1);
  expect(output.outputs[0]!.write.source_ref).toBe(
    output.effect.write_facts.find((fact) => fact.phase === "rmw-result")!
      .write_ref,
  );
  expect(
    input!.outputs[0]!.bits.map((bit) => bit.sensitivity.sensitive_mask),
  ).toEqual([1, 2, 6, 14, 30, 62, 126, 254]);
  const condition = current.conditions.find(
      (analysis) =>
        analysis.formula.decision.rule.branch.address ===
        value.literal.addresses.branch,
    ),
    test = condition?.bytes.find((byte) => byte.read === input!.read);
  expect(test).toBeDefined();
  expect([
    test!.sensitivity.sensitive_mask,
    test!.sensitivity.insensitive_mask,
    test!.sensitivity.unknown_mask,
  ]).toEqual([0, 255, 0]);
  expect(
    actualOutput(output.effect, current.query)?.outputs.map(
      (item) => item.write,
    ),
  ).toEqual(output.outputs.map((item) => item.write));
  for (const ref of output.source_refs)
    expect(() => resolve(value.raw, ref)).not.toThrow();
  unchanged(value);
});

it.each(["fc-copy", "fc-known-copy"] as const)(
  "roots %s in the exact FC store without any later reload or condition, keeping known samples formal",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      output = selected(current, value),
      input = inputAt(output, 0x4016);
    expect(current.report.conditional_rules).toEqual([]);
    expect([
      input.sensitive_mask,
      input.insensitive_mask,
      input.unknown_mask,
    ]).toEqual([1, 254, 0]);
    expect(output.outputs).toHaveLength(1);
    expect(output.effect.operation).toBe("store");
    expect(output.outputs[0]!.write.value).toBe(
      kind === "fc-known-copy" ? 1 : null,
    );
    expect(
      output.functions.parameters.some((entry) => entry.key === input.read),
    ).toBe(true);
    expect(output.suppliers).toEqual([]);
    witnessPairs(output);
    unchanged(value);
  },
);

it("does not reconnect an overwritten SFC input by RAM address", async () => {
  const value = await sample("sfc-overwrite"),
    current = capture(value),
    output = selected(current, value);
  expect(output.outputs).toHaveLength(1);
  expect(output.inputs).toEqual([]);
  expect(output.bytes).toEqual([]);
  expect(
    output.functions.parameters.every(
      (entry) => entry.parameter.access.cpu_address !== 0x4218,
    ),
  ).toBe(true);
  expect(output.suppliers).toHaveLength(3);
  expect(
    output.suppliers.some(
      (supplier) =>
        supplier.effect.point.address === value.literal.addresses.overwrite,
    ),
  ).toBe(true);
  expect(output.outputs[0]!.roots).toEqual([0, 1, 0, 0, 0, 0, 0, 0]);
  unchanged(value);
});

it("keeps unknown FC bus values on their exact physical suppliers and proves the final saved value is input plus two", async () => {
  const value = await sample("fc-unknown-rmw"),
    current = capture(value),
    output = selected(current, value),
    input = inputAt(output, 0x4016),
    flows = current.report.memory_flows ?? [];
  expect(flows).toHaveLength(4);
  for (const [writerLabel, readerLabel] of [
    ["seed", "firstUpdate"],
    ["firstUpdate", "firstRead"],
    ["copy", "output"],
    ["output", "finalRead"],
  ]) {
    const writer = value.source.nodes.find(
        (node) => node.point.address === value.literal.addresses[writerLabel!],
      ),
      reader = value.source.nodes.find(
        (node) => node.point.address === value.literal.addresses[readerLabel!],
      ),
      effect = current.query.clues.state_changes.find(
        (effect) => effect.point.id === writer?.point.id,
      ),
      fact = effect?.write_facts.find((fact) => fact.phase !== "rmw-dummy"),
      flow = flows.find(
        (flow) =>
          flow.write_point_id === writer?.point.id &&
          flow.read_point_id === reader?.point.id,
      );
    if (flow === undefined || effect === undefined || fact === undefined)
      throw new Error("Missing original FC physical event pair");
    const read = current.query.index.accesses.get(flow.read_ref),
      write = current.query.index.accesses.get(flow.write_ref);
    expect(flow.qualification).toBe("conditional-trace-last-writer");
    expect(flow.write_ref).toBe(fact.write_ref);
    expect(read).toBe(
      reader?.accesses.find((access) => access.kind === "read"),
    );
    expect(write).toBe(
      effect.writes.find((access) => access.source_ref === fact.write_ref),
    );
    expect(read?.value).toBeNull();
    expect(write?.value).toBeNull();
    expect(resolve(value.raw, flow.read_ref)).toMatchObject({
      value: null,
      ram_origins: [],
    });
    expect(resolve(value.raw, flow.write_ref)).toMatchObject({ value: null });
    for (const ref of flow.source_refs)
      expect(() => resolve(value.raw, ref)).not.toThrow();
  }
  expect(output.suppliers).toHaveLength(3);
  for (const supplier of output.suppliers) {
    expect(flows).toContain(supplier.flow);
    expect(supplier.write.source_ref).toBe(supplier.flow.write_ref);
    expect(supplier.effect.writes).toContain(supplier.write);
  }
  expect(output.outputs).toHaveLength(1);
  expect(output.outputs[0]!.write.value).toBeNull();
  expect(output.effect.write_facts.map((fact) => fact.phase)).toEqual([
    "rmw-dummy",
    "rmw-result",
  ]);
  expect(output.outputs[0]!.write.source_ref).toBe(
    output.effect.write_facts[1]!.write_ref,
  );
  expect([
    input.sensitive_mask,
    input.insensitive_mask,
    input.unknown_mask,
  ]).toEqual([255, 0, 0]);
  expect(output.functions.parameters.map((parameter) => parameter.key)).toEqual(
    [input.read],
  );
  const binding = output.functions.parameterBinding(input.read);
  if (binding === null) throw new Error("Missing original FC input binding");
  for (let value = 0; value < 256; value++) {
    const assignment = new Map(
        binding.orders.map((order, bit) => [
          order,
          ((value >>> bit) & 1) !== 0,
        ]),
      ),
      saved = output.outputs[0]!.roots.reduce(
        (result, root, bit) =>
          result |
          (Number(output.functions.f.evaluate(root, assignment)) << bit),
        0,
      );
    expect(saved).toBe((value + 2) & 255);
  }
  witnessPairs(output);
  unchanged(value);
});

it("does not manufacture an insensitive FC row when the normalized Source omits its physical supplier certificates", async () => {
  const value = await sample("fc-unknown-rmw"),
    current = capture({
      ...value,
      source: { ...value.source, memory_flows: [] },
    }),
    output = selected(current, value);
  expect(current.report.memory_flows ?? []).toEqual([]);
  expect(output.outputs).toHaveLength(1);
  expect(output.inputs).toEqual([]);
  expect(output.bytes).toEqual([]);
  expect(
    output.functions.parameters.every(
      (entry) => entry.parameter.access.cpu_address !== 0x4016,
    ),
  ).toBe(true);
  expect(output.suppliers).toEqual([]);
  expect(output.outputs[0]!.write.value).toBeNull();
  expect(output.effect.write_facts.map((fact) => fact.phase)).toEqual([
    "rmw-dummy",
    "rmw-result",
  ]);
  expect(output.outputs[0]!.write.source_ref).toBe(
    output.effect.write_facts[1]!.write_ref,
  );
  unchanged(value);
});

it("analyzes a saved vector [x,!x] bit by bit although OR of all saved bits is constant", async () => {
  const value = await sample("sfc-opposed-bits"),
    current = capture(value),
    output = selected(current, value),
    input = inputAt(output),
    roots = output.outputs[0]!.roots;
  expect([
    input.sensitive_mask,
    input.insensitive_mask,
    input.unknown_mask,
  ]).toEqual([1, 254, 0]);
  expect(
    input.outputs[0]!.bits.map((bit) => bit.sensitivity.sensitive_mask),
  ).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
  let any = 0;
  for (const root of roots) any = output.functions.f.or(any, root);
  expect(any).toBe(1);
  expect(output.functions.sensitivity(any, input.read).insensitive_mask).toBe(
    255,
  );
  expect(roots[0]).toBe(output.functions.f.not(roots[1]!));
  expect(output.suppliers).toHaveLength(1);
  witnessPairs(output);
  unchanged(value);
});

it("preserves a proven FC low output bit beside an opaque incoming carry instead of erasing vector sensitivity", async () => {
  const value = await sample("fc-partial-carry"),
    current = capture(value),
    output = selected(current, value),
    input = inputAt(output, 0x4016),
    bits = input.outputs[0]!.bits;
  expect([
    input.sensitive_mask,
    input.insensitive_mask,
    input.unknown_mask,
  ]).toEqual([2, 0, 253]);
  expect([
    bits[0]!.sensitivity.sensitive_mask,
    bits[0]!.sensitivity.insensitive_mask,
    bits[0]!.sensitivity.unknown_mask,
  ]).toEqual([2, 253, 0]);
  expect(bits[7]!.sensitivity.unknown_mask).toBe(255);
  expect(output.outputs[0]!.bit_reasons[7]).toContain("unknown-carry");
  const rotate = current.report.value_provenance?.nodes.find(
    (node) => node.kind === "unary" && node.operator === "ROR",
  );
  expect(rotate).toMatchObject({ carry_in: null });
  witnessPairs(output);
  unchanged(value);
});

it.each(["sfc-word", "sfc-word-xba", "sfc-word-rmw"] as const)(
  "retains original physical byte order and interbyte carry for %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      output = selected(current, value),
      low = inputAt(output),
      high = inputAt(output, 0x4219);
    expect(output.effect.width_bits).toBe(16);
    expect(output.outputs).toHaveLength(2);
    expect(
      output.effect.writes.map(
        (write) =>
          output.effect.write_facts.find(
            (fact) => fact.write_ref === write.source_ref,
          )!.byte_position,
      ),
    ).toEqual(kind === "sfc-word-rmw" ? [1, 0] : [0, 1]);
    expect(output.outputs.map((item) => item.write_byte_position)).toEqual(
      kind === "sfc-word-rmw" ? [1, 0] : [0, 1],
    );
    for (const input of [low, high])
      expect([
        input.sensitive_mask,
        input.insensitive_mask,
        input.unknown_mask,
      ]).toEqual([255, 0, 0]);
    const highSlot = kind === "sfc-word-xba" ? 0 : 1,
      highRow = low.outputs.find(
        (row) => row.output.write_byte_position === highSlot,
      )!;
    expect(highRow.bits[0]!.sensitivity.sensitive_mask).toBe(255);
    for (const { input, row, bit, witness } of witnessCells(output)) {
      for (const [choice, truth] of [
        [witness.zero.value, witness.zero.truth],
        [witness.one.value, witness.one.truth],
      ] as const) {
        const other = witness.other_values.find(
          (item) =>
            item.parameter.access ===
            (input.read === low.read ? high.read : low.read),
        );
        if (other === undefined)
          throw new Error("Missing independent word byte");
        const lo = input.read === low.read ? choice : other.value,
          hi = input.read === high.read ? choice : other.value;
        let result = ((hi << 8) | lo) + 1;
        result &= 65535;
        if (kind === "sfc-word-xba")
          result = ((result & 255) << 8) | (result >>> 8);
        expect(
          Boolean(
            (result >>> (row.output.write_byte_position * 8 + bit.bit)) & 1,
          ),
        ).toBe(truth);
      }
    }
    witnessPairs(output);
    unchanged(value);
  },
);

it("keeps known SFC decimal arithmetic exact", async () => {
  const decimal = await sample("sfc-decimal"),
    current = capture(decimal),
    output = selected(current, decimal),
    input = inputAt(output);
  expect([
    input.sensitive_mask,
    input.insensitive_mask,
    input.unknown_mask,
  ]).toEqual([255, 0, 0]);
  expect(
    output.functions.assumptions.some(
      (item) => item.parameter === "decimal_mode" && item.value === true,
    ),
  ).toBe(true);
  for (const { bit, witness } of witnessCells(output))
    for (const [value, truth] of [
      [witness.zero.value, witness.zero.truth],
      [witness.one.value, witness.one.truth],
    ] as const) {
      const result = decimalIncrement(value);
      expect(Boolean((result >>> bit.bit) & 1)).toBe(truth);
    }
  witnessPairs(output);
  unchanged(decimal);
});

it.each([
  "sfc-partial-carry",
  "sfc-unknown-carry",
  "sfc-unknown-decimal",
  "sfc-unknown-both",
] as const)(
  "retains each actual qualified C/D child and its original numeric input for %s",
  async (kind) => {
    const value = await sample(kind),
      current = capture(value),
      analyses = current.outputs.filter(
        (item) => item.effect.point.address === value.literal.addresses.output,
      );
    if (!("discovery" in value.raw) || value.raw.discovery.status !== "derived")
      throw new Error("Missing actual SFC discovery");
    const graph = value.raw.discovery,
      rotating = kind === "sfc-partial-carry",
      address = rotating
        ? value.literal.addresses.rotate
        : value.literal.addresses.add,
      operations = graph.states.flatMap((state) =>
        state.status === "decoded" && state.address === address ? [state] : [],
      ),
      modes = graph.states.filter((state) => state.status === "mode-condition");
    expect(operations).toHaveLength(checkpointCombinations(kind).length);
    expect(analyses).toHaveLength(
      graph.states.filter(
        (state) =>
          state.status === "decoded" &&
          state.address === value.literal.addresses.output,
      ).length,
    );
    expect(new Set(analyses.map((item) => item.effect.point.id)).size).toBe(
      analyses.length,
    );
    expect(
      modes.some(
        (state) =>
          state.status === "mode-condition" &&
          state.cause ===
            (kind === "sfc-unknown-decimal" ? "decimal-mode" : "carry-input"),
      ),
    ).toBe(true);
    for (const mode of modes) {
      expect(mode.effects).toEqual([]);
      expect(mode.data_reads).toEqual([]);
      expect(mode.ram_writes).toEqual([]);
      expect(mode.io_writes).toEqual([]);
      expect(mode.facts_after).toEqual(mode.facts);
    }
    const selected = new Set<number>(),
      merged = new Set<number>();
    for (const analysis of analyses) {
      for (const ref of analysis.source_refs)
        expect(() => resolve(value.raw, ref)).not.toThrow();
      const parents = mergedCheckpointParents(analysis, graph);
      if (parents.length > 0) {
        expect(kind).toBe("sfc-unknown-both");
        parents.forEach((index) => merged.add(index));
        continue;
      }
      const input = inputAt(analysis),
        assumptions = analysis.functions.assumptions,
        carry = assumptions.find((item) => item.parameter === "carry_in"),
        decimal = assumptions.find((item) => item.parameter === "decimal_mode"),
        node = originalMathOperation(carry?.operation);
      expect(carry).toBeDefined();
      expect(typeof carry!.value).toBe("boolean");
      expect(node?.point_id).toBeDefined();
      const actual = operations.find(
        (state) => `snes-state:${state.index}` === node!.point_id,
      );
      if (actual === undefined)
        throw new Error("Borrowed another original operation child");
      expect(selected.has(actual.index)).toBe(false);
      selected.add(actual.index);
      expect(node!.carry_in).toBe(actual.instruction.context_before.c);
      expect(carry!.value).toBe(actual.instruction.context_before.c);
      if (!rotating) {
        expect(node).toMatchObject({
          kind: "arithmetic",
          operator: "ADC",
          model: "snes-65c816",
          decimal_mode: actual.facts.decimal_mode,
        });
        expect(decimal?.value).toBe(actual.facts.decimal_mode);
      } else
        expect(node).toMatchObject({
          kind: "unary",
          operator: "ROR",
          register: "a",
        });
      expect([
        input.sensitive_mask,
        input.insensitive_mask,
        input.unknown_mask,
      ]).toEqual(rotating ? [2, 253, 0] : [255, 0, 0]);
      expect(analysis.reasons).toEqual([]);
      expect(
        analysis.outputs[0]!.bit_reasons.every(
          (reasons) => reasons.length === 0,
        ),
      ).toBe(true);
      if (rotating)
        expect(analysis.outputs[0]!.roots[7]).toBe(
          Number(actual.instruction.context_before.c),
        );
      for (const { bit, witness } of witnessCells(analysis))
        for (const [value, truth] of [
          [witness.zero.value, witness.zero.truth],
          [witness.one.value, witness.one.truth],
        ] as const) {
          const expected = rotating
            ? ((value & 2) >>> 1) |
              (Number(actual.instruction.context_before.c) << 7)
            : checkpointResult(
                value,
                actual.instruction.context_before.c!,
                actual.facts.decimal_mode!,
              );
          expect(Boolean((expected >>> bit.bit) & 1)).toBe(truth);
        }
      witnessPairs(analysis);
    }
    expect(new Set([...selected, ...merged]).size).toBe(operations.length);
    const combinations = operations
      .map(
        (state) =>
          `${parameterText(state.instruction.context_before.c)}:${parameterText(state.facts.decimal_mode)}`,
      )
      .sort();
    expect(combinations).toEqual(checkpointCombinations(kind));
    if (kind === "sfc-unknown-both") {
      expect(analyses).toHaveLength(3);
      expect(selected.size).toBe(2);
      expect(merged.size).toBe(2);
      checkpointDownstream(value, current);
    }
    unchanged(value);
  },
);

it("retains a complete low-byte source and explicit opaque high-byte output without widening either", async () => {
  const value = await sample("sfc-partial-word"),
    current = capture(value),
    output = selected(current, value),
    input = inputAt(output),
    low = input.outputs.find((row) => row.output.write_byte_position === 0),
    high = input.outputs.find((row) => row.output.write_byte_position === 1);
  expect(output.outputs).toHaveLength(2);
  expect(low).toBeDefined();
  expect([
    low!.sensitive_mask,
    low!.insensitive_mask,
    low!.unknown_mask,
  ]).toEqual([255, 0, 0]);
  expect(
    output.outputs
      .find((row) => row.write_byte_position === 1)!
      .bit_reasons.every((reasons) => reasons.includes("original-unknown")),
  ).toBe(true);
  if (high !== undefined) expect(high.unknown_mask).toBe(255);
  expect(input.sensitive_mask).toBe(255);
  witnessPairs(output);
  unchanged(value);
});

it("rejects foreign events, missing scope, nonfinal/possible writes and unqualified source identities without mutating native facts", async () => {
  const value = await sample("sfc-chain-and0"),
    current = capture(value),
    output = selected(current, value),
    effect = output.effect;
  expect(actualOutput({ ...effect }, current.query)).toBeNull();
  const effects = new Map(current.query.index.effects);
  effects.delete(gameplayEffectId(effect.point.id));
  effects.set("foreign-key", effect);
  expect(
    actualOutput(effect, {
      ...current.query,
      index: { ...current.query.index, effects },
    }),
  ).toBeNull();
  const scope = new Set(current.query.scope);
  scope.delete(effect.point.id);
  expect(actualOutput(effect, { ...current.query, scope })).toBeNull();
  const inputScope = new Set(current.query.scope);
  inputScope.delete(inputAt(output).read.point_id);
  expect(
    actualOutput(effect, { ...current.query, scope: inputScope })?.inputs,
  ).toEqual([]);
  const source = current.query.clues.source;
  if (source === undefined) throw new Error("Missing original source");
  const unqualified = actualOutput(effect, {
    ...current.query,
    clues: { ...current.query.clues, source: { ...source } },
  });
  expect(unqualified?.outputs).toEqual([]);
  expect(unqualified?.bytes).toEqual([]);
  const provenance = current.query.clues.value_provenance;
  if (provenance == null) throw new Error("Missing original VP");
  const wrongModel = actualOutput(effect, {
    ...current.query,
    index: {
      ...current.query.index,
      value_qualification: "conditional-trace-register-value",
    },
    clues: {
      ...current.query.clues,
      value_provenance: {
        ...provenance,
        qualification: "conditional-trace-register-value",
      },
    },
  });
  expect(wrongModel?.inputs).toEqual([]);
  expect(wrongModel?.bytes).toEqual([]);
  expect(wrongModel?.reasons).toContain("unqualified-flow");
  for (const phase of ["possible", "dummy"] as const) {
    // Deliberately malformed normalized context, not another native observation.
    const changed = {
        ...effect,
        write_facts: effect.write_facts.map((fact) => ({
          ...fact,
          ...(phase === "possible"
            ? { certainty: "possible" as const }
            : { phase: "rmw-dummy" as const }),
        })),
      },
      changedEffects = new Map(current.query.index.effects);
    changedEffects.set(gameplayEffectId(changed.point.id), changed);
    const result = actualOutput(changed, {
      ...current.query,
      clues: {
        ...current.query.clues,
        state_changes: current.query.clues.state_changes.map((item) =>
          item === effect ? changed : item,
        ),
      },
      index: { ...current.query.index, effects: changedEffects },
    });
    expect(result?.outputs).toEqual([]);
    expect(result?.bytes).toEqual([]);
  }
  const failure = new Error("output capacity"),
    phases: string[] = [],
    allocation: GameplayAllocation = {
      reserve(_bytes, phase) {
        phases.push(phase);
        if (phase === "write-output") throw failure;
      },
    };
  expect(() => actualOutput(effect, { ...current.query, allocation })).toThrow(
    failure,
  );
  expect(phases).toEqual(["write-output-effect-key", "write-output"]);
  expect(() =>
    actualOutput(effect, {
      ...current.query,
      labels: { ...current.query.labels, allocation },
    }),
  ).toThrow(failure);
  unchanged(value);
});
