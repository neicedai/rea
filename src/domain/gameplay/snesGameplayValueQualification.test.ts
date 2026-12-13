import { beforeAll, expect, it } from "vitest";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { gameplayWriteOutputFixture } from "./gameplayWriteOutput.fixture.js";
import { SnesGameplayValueQualification } from "./snesGameplayValueQualification.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
let graph: SnesCodeDiscovery;
beforeAll(async () => {
  const sample = await gameplayWriteOutputFixture("sfc-unknown-both");
  if (!("discovery" in sample.raw) || sample.raw.discovery.status !== "derived")
    throw new Error("Missing actual SFC qualification graph");
  graph = sample.raw.discovery;
});
function child(input = graph): State {
  const state = input.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "ADC",
  );
  if (state?.status !== "decoded") throw new Error("Missing actual ADC child");
  return state;
}
function checkpoint(input: SnesCodeDiscovery, state = child(input)) {
  const edge = input.edges.find((edge) => edge.to_state === state.index),
    mode = edge === undefined ? undefined : input.states[edge.from_state];
  if (edge === undefined || mode?.status !== "mode-condition")
    throw new Error("Missing actual C checkpoint");
  return { mode, edge, state };
}

it("retains each actual C/D-qualified numeric source while legacy Boolean and local-path boundaries stay opaque", () => {
  const snapshot = JSON.stringify(graph),
    qualifier = new SnesGameplayValueQualification(graph),
    path = new SnesGameplayLocalPath(graph),
    trace = new SnesGameplayInputTrace(graph),
    children = graph.states.filter(
      (state): state is State =>
        state.status === "decoded" && state.instruction.mnemonic === "ADC",
    );
  expect(children).toHaveLength(4);
  for (const state of children) {
    expect(path.previous(state.index)).toBeUndefined();
    const previous = qualifier.previous(state);
    expect(previous?.state.instruction.mnemonic).toBe("LDA");
    expect(
      previous?.source_refs.filter((ref) =>
        ref.startsWith("/discovery/edges/"),
      ),
    ).toHaveLength(3);
    const before = trace.byte({ state, field: "a_low", after: false });
    expect(before.proof).toEqual({
      refs: [`/discovery/states/${state.index}/facts`],
      parents: [],
    });
    for (const [bit, value] of before.bits.entries()) {
      expect(value.copy).toBeNull();
      expect(value.transformed).toBe(false);
      expect(value.expression).toBe(
        trace.expressions.opaque(`register:${state.index}:a_low:before`, bit),
      );
    }
    expect(
      qualifier.plan(
        { kind: "register", state, field: "x_low", after: false },
        () => before,
      ),
    ).toBeNull();
    const original = trace.byte({
        state: previous!.state,
        field: "a_low",
        after: true,
      }),
      plan = qualifier.plan(
        { kind: "register", state, field: "a_low", after: false },
        () => before,
      );
    expect(plan?.dependencies).toEqual([
      { kind: "register", state: previous!.state, field: "a_low", after: true },
    ]);
    const result = plan!.build([original]);
    expect(result.value_source).toBe(original.value_source);
    expect(result.bits).toBe(before.bits);
    expect(result.proof).toBe(before.proof);
  }
  expect(JSON.stringify(graph)).toBe(snapshot);
});

it.each([
  "wrong-kind",
  "wrong-cause",
  "wrong-flag",
  "wrong-target",
  "opcode",
  "encoding",
  "width",
  "facts",
  "extra-incoming",
  "root",
  "checkpoint-root",
  "source-frontier",
  "mode-frontier",
  "child-frontier",
  "effects",
  "writes",
  "invalidation",
  "cursor",
  "pending-trigger",
  "prefetch",
  "pending-child",
  "branch",
  "cycle",
] as const)("rejects a mutated qualification boundary: %s", (kind) => {
  const input = structuredClone(graph),
    { mode, edge, state } = checkpoint(input),
    before = new SnesGameplayValueQualification(input).previous(state);
  expect(before).not.toBeNull();
  if (!changeCheckpoint(kind, mode))
    switch (kind) {
      case "wrong-kind":
        edge.kind = "branch-taken";
        break;
      case "wrong-flag":
        mode.flag = "m";
        break;
      case "wrong-target":
        edge.target_address = state.address + 1;
        break;
      case "opcode":
        state.instruction.mnemonic = "NOP";
        break;
      case "encoding":
        mode.source_bytes[0]!.value ^= 1;
        break;
      case "width":
        state.instruction.length++;
        break;
      case "facts":
        state.facts.a_low = 7;
        break;
      case "extra-incoming":
        input.edges.push({ ...edge, index: input.edges.length });
        break;
      case "root":
        input.roots.push({ ...input.roots[0]!, state_index: state.index });
        break;
      case "checkpoint-root":
        input.roots.push({ ...input.roots[0]!, state_index: mode.index });
        break;
      case "source-frontier":
      case "mode-frontier":
      case "child-frontier":
        input.frontiers.push({
          state_index:
            kind === "source-frontier"
              ? before!.state.index
              : kind === "mode-frontier"
                ? mode.index
                : state.index,
          address: state.address,
          reason: "call-return-context",
          message: "Explicit boundary",
          source_bytes: [],
        });
        break;
      case "pending-child": {
        const other = input.edges.find(
          (candidate) =>
            candidate.from_state === mode.index && candidate !== edge,
        )!;
        const original = input.states[other.to_state!]!;
        input.states[original.index] = {
          index: original.index,
          address: original.address,
          context: original.context,
          facts: original.facts,
          status: "pending",
        };
        break;
      }
      case "branch":
        before!.state.instruction.flow.kind = "branch";
        break;
      case "cycle": {
        const incoming = input.edges.find(
          (candidate) => candidate.to_state === mode.index,
        )!;
        incoming.from_state = mode.index;
        break;
      }
    }
  expect(new SnesGameplayValueQualification(input).previous(state)).toBeNull();
});

function changeCheckpoint(
  kind: string,
  mode: ReturnType<typeof checkpoint>["mode"],
): boolean {
  switch (kind) {
    case "wrong-cause":
      mode.cause = "xce";
      return true;
    case "effects":
      mode.effects.push("actual effect");
      return true;
    case "writes":
      mode.ram_writes.push(0);
      return true;
    case "invalidation":
      mode.dma_invalidation = "boundary";
      return true;
    case "cursor":
      mode.facts.dma_cursor = 0;
      return true;
    case "pending-trigger":
      mode.facts.dma_pending_trigger = 0;
      return true;
    case "prefetch":
      mode.facts.prefetch_index = 0;
      return true;
    default:
      return false;
  }
}

it("propagates early index allocation refusal without mutating original discovery", () => {
  const snapshot = JSON.stringify(graph),
    failure = new Error("Refused qualification index");
  expect(
    () =>
      new SnesGameplayValueQualification(graph, {
        reserve: () => {
          throw failure;
        },
      }),
  ).toThrow(failure);
  expect(JSON.stringify(graph)).toBe(snapshot);
});
