import { expect, it } from "vitest";
import type {
  GameplayAccess,
  GameplayEffect,
  GameplayPoint,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayPlayGuideStateValues } from "./gameplayPlayGuideStateValues.js";
import type {
  GameplayPlayGuideOwnerQuery,
  GameplayPlayGuideQuery,
} from "./gameplayPlayGuideTypes.js";
import type {
  PendingGameplayRuleSummary,
  PendingGameplayRuleSummaryPart,
} from "./gameplayRuleSummaries.js";
import type {
  GameplayValueByteFact,
  GameplayValueComparison,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import {
  gameplayComparisonId,
  gameplayValueId,
} from "./gameplayValueProvenanceGraph.js";

const fact = (value: number | null): GameplayValueByteFact => ({
  value,
  bits: null,
});
const selectedByte = (node_id: string) => ({
  node_id,
  byte_position: 0 as const,
});
function point(id: string, mnemonic = "INC"): GameplayPoint {
  return {
    id,
    kind: "instruction",
    address: 0x8000,
    mnemonic,
    file_offsets: [],
    analysis_ref: `/points/${id}`,
    context_ref: `/points/${id}/context`,
    instruction_ref: `/points/${id}/instruction`,
  };
}
function access(
  point_id: string,
  kind: GameplayAccess["kind"],
  suffix: string,
  input: number | null | { value: number | null; address: number },
): GameplayAccess {
  const source_ref = `/memory/${point_id}/${suffix}`,
    { value, address } =
      input !== null && typeof input === "object"
        ? input
        : { value: input, address: 0x900 };
  return {
    id: source_ref,
    point_id,
    kind,
    space: "snes-wram",
    address,
    cpu_address: address,
    value,
    bits: null,
    purpose: "data",
    source_ref,
  };
}
function effect(
  id: string,
  writes: GameplayAccess[],
  reads: GameplayAccess[] = [],
  phase: GameplayEffect["write_facts"][number]["phase"] = "rmw-result",
): GameplayEffect {
  return {
    point: point(id, phase === "store" ? "STA" : "INC"),
    operation: phase === "store" ? "store" : "increment",
    width_bits: writes.length === 2 ? 16 : 8,
    writes,
    read_refs: reads.map((read) => read.source_ref),
    register_inputs: [],
    operand_reads:
      reads.length === 0
        ? null
        : reads.map((read, index) => ({
            read_ref: read.source_ref,
            byte_position: index === 0 ? 0 : 1,
          })),
    write_facts: writes.map((write, index) => ({
      write_ref: write.source_ref,
      byte_position: index === 0 ? 0 : 1,
      phase,
      certainty: "definite",
    })),
    source_refs: [
      `/points/${id}`,
      ...reads.map((read) => read.source_ref),
      ...writes.map((write) => write.source_ref),
    ],
  };
}
function arithmetic(
  id: string,
  point_id = id,
): Extract<GameplayValueNode, { kind: "arithmetic"; width_bits: 8 }> {
  return {
    id,
    point_id,
    source_refs: [`/values/${id}`],
    kind: "arithmetic",
    operator: "ADC",
    width_bits: 8,
    left: [selectedByte("left")],
    right: [selectedByte("right")],
    before: [fact(2)],
    operand: [fact(3)],
    result: [fact(5)],
    carry_in: false,
    decimal_mode: false,
    model: "snes-65c816",
  };
}
function comparison(
  id: string,
  point_id = id,
): Extract<GameplayValueComparison, { width_bits: 8 }> {
  return {
    id,
    point_id,
    source_refs: [`/comparisons/${id}`],
    operator: "CMP",
    register: "a",
    width_bits: 8,
    model: "snes-65c816",
    left: [selectedByte("left")],
    right: [selectedByte("right")],
    before: [fact(5)],
    operand: [fact(9)],
    flags_after: {
      c: { value: false, source_ref: `/comparisons/${id}/c` },
      z: { value: false, source_ref: `/comparisons/${id}/z` },
      n: { value: true, source_ref: `/comparisons/${id}/n` },
    },
  };
}
function part(mechanic_node_ids: string[]): PendingGameplayRuleSummaryPart {
  const statement: GameplayStatement = {
    topic: "mechanic",
    text: "Opaque canonical prose does not select another event.",
    basis: "static-derivation",
    verification: "machine-evidence",
    source_refs: ["/canonical"],
    annotation_ids: [],
    mechanic_node_ids,
  };
  const { topic: _topic, ...fields } = statement;
  return { ...fields, statement };
}
function owner(ids: string[]): PendingGameplayRuleSummary {
  return {
    condition_ref: "/edges/terminal",
    relation: "state-update-chain",
    qualification: "local-path-last-writer",
    inputs_and_guards: [],
    state_changes: [part(ids)],
    condition: part([]),
    candidate_results: [],
    boundaries: [],
    input_uses: [],
    state_uses: [],
    context_rules: [],
  };
}
function sourceQuery(input: {
  selected: string[];
  effects?: GameplayEffect[];
  accesses?: GameplayAccess[];
  values?: GameplayValueNode[];
  comparisons?: GameplayValueComparison[];
  scope?: string[];
  game?: GameplayGameInput;
}): GameplayPlayGuideQuery {
  const effects = input.effects ?? [],
    values = input.values ?? [],
    comparisons = input.comparisons ?? [],
    scope = new Set(
      input.scope ?? [
        ...effects.map((event) => event.point.id),
        ...values.map((value) => value.point_id),
        ...comparisons.map((value) => value.point_id),
      ],
    ),
    current = owner(input.selected),
    labels = labelIndex(input.game, new Map()),
    shared: GameplayPlayGuideQuery = {
      clues: {
        state_changes: effects,
        memory_accesses:
          input.accesses ?? effects.flatMap((event) => event.writes),
        input_candidates: [],
        conditional_rules: [],
        value_provenance: {
          qualification: "local-discovery-register-value",
          nodes: values,
          stores: [],
          comparisons,
        },
      },
      owners: [current],
      statements: current.state_changes.map((item) => item.statement),
      game: input.game,
      scope,
      labels,
    };
  return shared;
}
function query(
  input: Parameters<typeof sourceQuery>[0],
): GameplayPlayGuideOwnerQuery {
  const shared = sourceQuery(input);
  return {
    owner: shared.owners[0]!,
    index: indexGameplayPlayGuideFacts(shared),
    scope: shared.scope,
    labels: shared.labels,
  };
}

it("selects exact owned event IDs in scope, deduplicates repeated parts and keeps different events at one cell", () => {
  const first = effect("first", [access("first", "write", "result", 3)]),
    second = effect("second", [access("second", "write", "result", 4)]),
    hidden = effect("hidden", [access("hidden", "write", "result", 177)]),
    outside = effect("outside", [access("outside", "write", "result", 188)]),
    shown = arithmetic("shown-value"),
    hiddenValue = arithmetic("hidden-value"),
    outsideValue = arithmetic("outside-value"),
    current = query({
      effects: [first, second, hidden, outside],
      values: [shown, hiddenValue, outsideValue],
      selected: [
        gameplayEffectId(first.point.id),
        gameplayEffectId(second.point.id),
        gameplayEffectId(outside.point.id),
        gameplayValueId(shown.id),
        gameplayValueId(outsideValue.id),
      ],
      scope: [first.point.id, second.point.id, hidden.point.id, shown.point_id],
    });
  current.owner.state_changes.push(current.owner.state_changes[0]!);
  current.owner.state_changes[0]!.text += ` ${gameplayEffectId(hidden.point.id)}`;
  current.owner.state_changes[0]!.source_refs.push(
    `/points/${hidden.point.id}`,
  );
  const result = gameplayPlayGuideStateValues(current);
  expect(result.states).toHaveLength(2);
  expect(result.values).toHaveLength(1);
  expect(result.states.join("\n")).toContain("$03");
  expect(result.states.join("\n")).toContain("$04");
  expect(result.states.join("\n")).not.toMatch(/\$B1|\$BC/u);
  current.scope = new Set([first.point.id, shown.point_id]);
  expect(gameplayPlayGuideStateValues(current).states).toHaveLength(1);
});

it("keeps stores separate from real RMW operands, omits dummy writes and retains uncertain writes", () => {
  const stored = access("store", "write", "result", 8),
    unrelated = access("store", "read", "unrelated", {
      value: 247,
      address: 0x901,
    }),
    store = effect("store", [stored], [], "store"),
    original = access("rmw", "read", "operand", {
      value: 11,
      address: 0x902,
    }),
    dummy = access("rmw", "write", "dummy", 11),
    updated = access("rmw", "write", "result", 12),
    rmw = effect("rmw", [dummy, updated], [original]);
  rmw.width_bits = 8;
  rmw.write_facts[0]!.phase = "rmw-dummy";
  rmw.write_facts[1]!.byte_position = 0;
  const possible = effect("possible", [
      access("possible", "write", "result", 13),
    ]),
    unknown = effect("unknown", [access("unknown", "write", "result", null)]),
    io = effect("io", [access("io", "write", "result", 238)]);
  possible.write_facts[0]!.certainty = "possible";
  unknown.write_facts[0]!.certainty = "unknown";
  io.writes[0]!.space = "io";
  const result = gameplayPlayGuideStateValues(
    query({
      effects: [store, rmw, possible, unknown, io],
      accesses: [
        stored,
        unrelated,
        original,
        dummy,
        updated,
        ...possible.writes,
        ...unknown.writes,
        ...io.writes,
      ],
      selected: [store, rmw, possible, unknown, io].map((event) =>
        gameplayEffectId(event.point.id),
      ),
    }),
  );
  expect(result.states).toHaveLength(4);
  const storeText = result.states.find((text) => text.includes("$08"))!;
  expect(storeText).not.toMatch(/操作前|操作数|\$F7/u);
  expect(result.states.join("\n")).toContain("$0B");
  expect(result.states.join("\n")).toContain("$0C");
  expect(result.states.join("\n")).toContain("WRAM[$902]");
  expect(result.states.join("\n")).not.toContain("总线中间写入");
  expect(result.states.join("\n")).toContain("可能写入");
  expect(result.states.join("\n")).toContain("$0D");
  expect(result.states.join("\n")).toMatch(/写入是否发生.*未知/u);
  expect(result.states.join("\n")).not.toContain("$EE");
  expect(result.values).toEqual([]);
});

it("retains low and high byte source values for word writes and word computations", () => {
  const low = access("word-store", "write", "low", 52),
    high = access("word-store", "write", "high", {
      value: 18,
      address: 0x901,
    }),
    store = effect("word-store", [low, high], [], "store"),
    byte = arithmetic("word-value"),
    word: GameplayValueNode = {
      ...byte,
      width_bits: 16,
      left: [selectedByte("left-low"), selectedByte("left-high")],
      right: [selectedByte("right-low"), selectedByte("right-high")],
      before: [fact(255), fact(0)],
      operand: [fact(1), fact(0)],
      result: [fact(0), fact(1)],
    },
    result = gameplayPlayGuideStateValues(
      query({
        effects: [store],
        values: [word],
        selected: [gameplayEffectId(store.point.id), gameplayValueId(word.id)],
      }),
    );
  expect(result.states.join("\n")).toContain("低字节");
  expect(result.states.join("\n")).toContain("高字节");
  expect(result.states.join("\n")).toContain("$34");
  expect(result.states.join("\n")).toContain("$12");
  expect(result.values).toHaveLength(1);
  expect(result.values[0]).toContain("16");
  expect(result.values[0]).toContain("低字节");
  expect(result.values[0]).toContain("高字节");
  expect(result.values[0]).toContain("$FF");
});

it("retains native arithmetic values and CPU context without promoting unknown scalars from known bits", () => {
  const original = arithmetic("native-adc");
  original.before = [{ value: null, bits: { known_mask: 255, value: 2 } }];
  original.operand = [fact(1)];
  original.result = [{ value: null, bits: { known_mask: 255, value: 3 } }];
  original.carry_in = null;
  original.decimal_mode = null;
  original.model = "nes-2a03";
  const current = query({
      values: [original],
      selected: [gameplayValueId(original.id)],
    }),
    before = structuredClone(original),
    result = gameplayPlayGuideStateValues(current);
  expect(result.states).toEqual([]);
  expect(result.values).toHaveLength(1);
  expect(result.values[0]).toContain("ADC");
  expect(result.values[0]).toContain("$01");
  expect(result.values[0]).toContain("原始值未知");
  expect(result.values[0]).toContain("$02");
  expect(result.values[0]).toContain("$03");
  expect(result.values[0]).toContain("$FF");
  expect(result.values[0]).toMatch(/(?:C|进位输入).*未知/u);
  expect(result.values[0]).toMatch(/D.*未知/u);
  expect(result.values[0]).toContain("2A03");
  expect(original).toEqual(before);
});

it("keeps unary carry, logical operands and constants as distinct original value facts", () => {
  const rotate: GameplayValueNode = {
      id: "rotate",
      point_id: "rotate-point",
      source_refs: ["/rotate"],
      width_bits: 8,
      kind: "unary",
      operator: "ROR",
      register: "a",
      model: "snes-65c816",
      sources: [selectedByte("input")],
      before: [fact(2)],
      result: [fact(null)],
      carry_in: null,
      flags_after: {
        c: { value: true, source_ref: "/rotate/c" },
        z: { value: null, source_ref: "/rotate/z" },
        n: { value: false, source_ref: "/rotate/n" },
      },
    },
    increment: GameplayValueNode = {
      ...rotate,
      id: "increment",
      point_id: "increment-point",
      operator: "INX",
      register: "x",
      before: [fact(7)],
      result: [fact(8)],
      flags_after: {
        z: { value: false, source_ref: "/increment/z" },
        n: { value: false, source_ref: "/increment/n" },
      },
    },
    logical: GameplayValueNode = {
      id: "logical",
      point_id: "logical-point",
      source_refs: ["/logical"],
      width_bits: 8,
      kind: "logical",
      operator: "AND",
      left: [selectedByte("left")],
      right: [selectedByte("right")],
      before: [fact(11)],
      operand: [fact(3)],
      result: [fact(3)],
      flags_after: {
        z: { value: null, source_ref: "/logical/z" },
        n: { value: false, source_ref: "/logical/n" },
      },
    },
    constant: GameplayValueNode = {
      id: "constant",
      point_id: "constant-point",
      source_refs: ["/constant"],
      width_bits: 8,
      kind: "constant",
      value: 128,
    },
    values = [rotate, increment, logical, constant],
    result = gameplayPlayGuideStateValues(
      query({
        values,
        selected: values.map((value) => gameplayValueId(value.id)),
      }),
    );
  expect(result.states).toEqual([]);
  expect(result.values).toHaveLength(4);
  expect(result.values[0]).toContain("ROR");
  expect(result.values[0]).toContain("源记录结果 未知；输入 C=未知");
  expect(result.values[0]).toContain("原生产生标志 C=1，Z=未知，N=0");
  expect(result.values[1]).toContain("INX");
  expect(result.values[1]).toContain("不读取进位");
  expect(result.values[1]).not.toContain("C=");
  expect(result.values[2]).toContain(
    "AND：原值 $0B，操作数 $03，源记录结果 $03",
  );
  expect(result.values[2]).toContain("原生产生标志 Z=未知，N=0");
  expect(result.values[3]).toBe("原始常量 $80");
});

it("places exact owned comparisons among value facts without inventing a register result or RAM update", () => {
  const compared = comparison("compare", "cmp-point");
  const result = gameplayPlayGuideStateValues(
    query({
      comparisons: [
        compared,
        { ...compared, id: "unowned", operand: [fact(227)] },
      ],
      selected: [gameplayComparisonId(compared.id)],
    }),
  );
  expect(result.states).toEqual([]);
  expect(result.values).toHaveLength(1);
  expect(result.values[0]).toContain("CMP");
  expect(result.values[0]).toContain("$05");
  expect(result.values[0]).toContain("$09");
  expect(result.values[0]).not.toMatch(/\$E3|源记录结果|寄存器结果/u);
});

it("uses an exact actual read and point-specific label while keeping unknown and transport summaries short", () => {
  const read = access("read-point", "read", "operand", 6),
    node: GameplayValueNode = {
      id: "actual-read",
      kind: "read",
      point_id: read.point_id,
      read_ref: read.source_ref,
      source_refs: [read.source_ref],
      width_bits: 8,
    },
    wrongPoint: GameplayValueNode = {
      ...node,
      id: "wrong-point",
      point_id: "other-point",
    },
    otherRead = access("other-read-point", "read", "operand", 7),
    otherNode: GameplayValueNode = {
      ...node,
      id: "other-read",
      point_id: otherRead.point_id,
      read_ref: otherRead.source_ref,
    },
    wrongPurpose = access("stack-point", "read", "stack", 250),
    stackNode: GameplayValueNode = {
      ...node,
      id: "stack-read",
      point_id: wrongPurpose.point_id,
      read_ref: wrongPurpose.source_ref,
    },
    unknown: GameplayValueNode = {
      id: "unknown-value",
      point_id: "unknown-point",
      source_refs: ["/unknown"],
      kind: "unknown",
      width_bits: 8,
      value: fact(null),
    },
    transport: GameplayValueNode = {
      id: "transport-value",
      point_id: "transport-point",
      source_refs: ["/transport"],
      kind: "transport",
      width_bits: 8,
      source: selectedByte(node.id),
    },
    game: GameplayGameInput = {
      id: "game",
      title: "caller",
      entry_point_ids: [read.point_id],
      controls: [],
      outcomes: [],
      objective: null,
      variables: [
        {
          id: "local-label",
          space: "snes-wram",
          address: 0x900,
          label: "本点标签",
          description: "待验证用途",
          at_point_ids: [read.point_id],
        },
      ],
    };
  wrongPurpose.purpose = "stack";
  const values = [node, wrongPoint, otherNode, stackNode, unknown, transport],
    result = gameplayPlayGuideStateValues(
      query({
        values,
        accesses: [read, otherRead, wrongPurpose],
        game,
        selected: values.map((value) => gameplayValueId(value.id)),
      }),
    );
  expect(result.values.join("\n")).toContain("本点标签");
  expect(result.values.join("\n").split("本点标签")).toHaveLength(2);
  expect(result.values).toContain("实际读取 WRAM[$900]：$07");
  expect(result.values.join("\n")).not.toContain("$FA");
  expect(result.states).toEqual([]);
  expect(
    result.values.filter((text) => text === "实际读取来源未保留"),
  ).toHaveLength(2);
  expect(result.values).toContain("更早值来源未知；原始值 未知");
  expect(result.values).toContain("寄存器值传递；本项不展开更早来源");
  expect(result.values.join("\n")).not.toContain("候选胜利");
});

it("indexes all six scoped fact kinds by original identities and refuses index allocation before source changes", () => {
  const inside = effect("inside", [access("inside", "write", "result", 4)]),
    outside = effect("outside", [access("outside", "write", "result", 4)]),
    visibleValue = arithmetic("visible-value", "inside"),
    hiddenValue = arithmetic("hidden-value", "outside"),
    visibleCompare = comparison("visible-compare", "inside"),
    hiddenCompare = comparison("hidden-compare", "outside"),
    current = sourceQuery({
      selected: [],
      effects: [inside, outside],
      values: [visibleValue, hiddenValue],
      comparisons: [visibleCompare, hiddenCompare],
      scope: [inside.point.id],
    });
  for (const id of ["inside", "outside"]) {
    current.clues.input_candidates.push({
      point_id: id,
      access_ref: `/inputs/${id}`,
      cpu_address: 0x4218,
      interpretation: "controller-register-read-candidate",
      button_mapping: null,
      layout_hypotheses: [],
    });
    current.clues.conditional_rules.push({
      branch: point(id, "BNE"),
      edge_ref: `/edges/${id}`,
      outcome: "branch-taken",
      admission: "followed",
      unresolved_reason: null,
      condition: {
        flag: "z",
        value: false,
        summary: "Opaque source description",
        predicate: null,
        outcome_basis: "source-condition",
        producer_refs: [],
        predicate_refs: [],
        subjects: [],
      },
      effects: [],
      region: { point_ids: [], stop_reason: "end" },
      interpretation: "conditional-machine-state-candidate",
    });
  }
  const before = structuredClone(current),
    index = indexGameplayPlayGuideFacts(current);
  expect([...index.inputs.keys()]).toEqual(["/inputs/inside"]);
  expect([...index.rules.keys()]).toEqual(["/edges/inside"]);
  expect([...index.accesses.keys()]).toEqual([inside.writes[0]!.source_ref]);
  expect([...index.effects.keys()]).toEqual([
    gameplayEffectId(inside.point.id),
  ]);
  expect([...index.values.keys()]).toEqual([gameplayValueId(visibleValue.id)]);
  expect([...index.comparisons.keys()]).toEqual([
    gameplayComparisonId(visibleCompare.id),
  ]);
  expect(index.effects.get(gameplayEffectId(inside.point.id))).toBe(inside);
  const phases: string[] = [],
    allocation: GameplayAllocation = {
      reserve(_bytes, phase) {
        phases.push(phase);
        throw new RangeError("index capacity");
      },
    };
  expect(() => indexGameplayPlayGuideFacts({ ...current, allocation })).toThrow(
    "index capacity",
  );
  expect(phases).toEqual(["draft-play-guide-fact-indices"]);
  expect(current).toEqual(before);
});

it("refuses rendering allocation without changing any retained owner, index or source fact", () => {
  const update = effect("write", [access("write", "write", "result", 4)]),
    value = arithmetic("calculation"),
    current = query({
      effects: [update],
      values: [value],
      selected: [gameplayEffectId(update.point.id), gameplayValueId(value.id)],
    }),
    before = structuredClone(current),
    allocation: GameplayAllocation = {
      reserve() {
        throw new RangeError("play guide capacity");
      },
    };
  expect(() =>
    gameplayPlayGuideStateValues({
      ...current,
      allocation,
      labels: { ...current.labels, allocation },
    }),
  ).toThrow("play guide capacity");
  expect(() =>
    gameplayPlayGuideStateValues({
      ...current,
      labels: { ...current.labels, allocation },
    }),
  ).toThrow("play guide capacity");
  expect(current).toEqual(before);
});
