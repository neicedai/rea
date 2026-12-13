import { expect, it } from "vitest";
import {
  gameplayEffectSchema,
  gameplayRegisterInputSchema,
  gameplayStateChangeFactSchema,
  type CartridgeGameplayReport,
  type GameplayAccess,
  type GameplayNode,
  type GameplayRegisterInput,
  type GameplaySource,
  type GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import {
  GameplayCausalIndex,
  type GameplayCausalClues,
} from "./gameplayCausalSlice.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import {
  gameplayCallerEvidenceIndex,
  gameplayCallerStatements,
} from "./gameplayCallerStatements.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayInputId, gameplayEffectId } from "./gameplayMechanicGraph.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  snesGameplayRegisterInputFixture,
  snesGameplayRegisterInputFixtureBytes,
} from "./snesGameplayRegisterInput.fixture.js";
import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
function access(
  point: string,
  kind: "read" | "write",
  name: string,
  byte: { address: number; value: number | null },
): GameplayAccess {
  const { address, value } = byte;
  return {
    id: `${point}:${name}`,
    point_id: point,
    kind,
    space: address === 0x4218 ? "io" : "snes-wram",
    address,
    cpu_address: address === 0x4218 ? address : 0x7e0000 + address,
    value,
    bits: value === null ? null : { known_mask: 255, value },
    purpose: "data",
    source_ref: `/${point}/${name}`,
  };
}
function node(
  id: string,
  mnemonic: string,
  accesses: GameplayAccess[],
  width_bits: 8 | 16 | null = 8,
): GameplayNode {
  return {
    point: {
      id,
      kind: "instruction",
      address: 0x808000,
      mnemonic,
      file_offsets: [512],
      analysis_ref: `/${id}`,
      context_ref: `/${id}/context`,
      instruction_ref: `/${id}/instruction`,
    },
    accesses,
    width_bits,
    input_candidates: id === "input" ? accesses.map((read) => read.id) : [],
  };
}
function fixture(width: 8 | 16 = 8) {
  const input = access("input", "read", "io", { address: 0x4218, value: null }),
    initial = access("initial", "write", "result", {
      address: 0x900,
      value: 255,
    }),
    low = access("update", "read", "low", { address: 0x900, value: 255 }),
    high = access("update", "read", "high", { address: 0x901, value: 255 }),
    result = access("update", "write", "result-low", {
      address: 0x900,
      value: 255,
    }),
    highResult = access("update", "write", "result-high", {
      address: 0x901,
      value: 255,
    }),
    reload = access("reload", "read", "value", { address: 0x900, value: 255 }),
    origin: GameplayRegisterInput = {
      input_ref: input.source_ref,
      input_point_id: "input",
      register: "a",
      byte_position: 0,
      mask: 128,
      relation: "local-register-input",
      source_refs: [input.source_ref, "/update/instruction"],
    },
    updateFact: GameplayStateChangeFact = {
      point_id: "update",
      register_inputs: [origin],
      operand_reads: [
        { read_ref: low.source_ref, byte_position: 0 },
        ...(width === 16
          ? [{ read_ref: high.source_ref, byte_position: 1 as const }]
          : []),
      ],
      writes: [
        ...(width === 16
          ? [
              {
                write_ref: highResult.source_ref,
                byte_position: 1 as const,
                phase: "rmw-result" as const,
                certainty: "definite" as const,
              },
            ]
          : []),
        {
          write_ref: result.source_ref,
          byte_position: 0,
          phase: "rmw-result",
          certainty: "definite",
        },
      ],
      source_refs: ["/update", result.source_ref],
    },
    source: GameplaySource = {
      platform: "snes",
      operation: "discover_snes_code",
      status: "derived",
      artifact: { path: "/literal.smc", sha256: "a".repeat(64) },
      termination: "queue-exhausted",
      entries: [
        { address: 0x808000, point_id: "input", source_ref: "/roots/0" },
      ],
      nodes: [
        node("input", "LDA", [input]),
        node("initial", "STA", [initial]),
        node(
          "update",
          "TSB",
          [low, ...(width === 16 ? [high, highResult] : []), result],
          width,
        ),
        node("reload", "LDA", [reload]),
        node("branch", "BEQ", []),
      ],
      transfers: [],
      frontier_refs: [],
      pending_refs: [],
      limitations: [],
      state_change_facts: [
        {
          point_id: "initial",
          operand_reads: null,
          writes: [
            {
              write_ref: initial.source_ref,
              byte_position: 0,
              phase: "store",
              certainty: "definite",
            },
          ],
          source_refs: ["/initial"],
        },
        updateFact,
      ],
    },
    rule: Rule = {
      branch: source.nodes.at(-1)!.point,
      edge_ref: "/edge",
      outcome: "branch-not-taken",
      admission: "followed",
      unresolved_reason: null,
      condition: {
        flag: "z",
        value: false,
        summary: "Retained literal",
        predicate: {
          kind: "comparison",
          width_bits: 8,
          operator: "ne",
          operand: { origin: "immediate", known_mask: 255, value: 0 },
        },
        outcome_basis: "source-condition",
        producer_refs: ["/reload"],
        predicate_refs: ["/branch/predicate"],
        subjects: [
          {
            kind: "state-variable",
            space: "snes-wram",
            address: 0x900,
            access_ref: reload.source_ref,
            mask: 255,
            role: "lhs",
            byte_position: 0,
            at_point_id: "reload",
            relation: "actual-read",
            source_refs: [reload.source_ref],
          },
        ],
      },
      effects: [],
      region: { point_ids: [], stop_reason: "end" },
      interpretation: "conditional-machine-state-candidate",
    };
  return { source, rule, input, origin, updateFact, low, result, reload };
}
function clues(value: ReturnType<typeof fixture>): GameplayCausalClues {
  return {
    memory_accesses: value.source.nodes.flatMap((node) => node.accesses),
    state_changes: [...gameplayStateChanges(value.source).values()],
    input_state_links: [],
    input_result_links: [],
    input_bit_links: [],
    input_pair_links: [],
    conditional_rules: [value.rule],
    memory_flows: [
      {
        space: "snes-wram",
        address: 0x900,
        write_ref: value.result.source_ref,
        write_point_id: "update",
        read_ref: value.reload.source_ref,
        read_point_id: "reload",
        qualification: "local-path-last-writer",
        source_refs: [value.result.source_ref, value.reload.source_ref],
      },
    ],
  };
}
function narrative(
  value: GameplayCausalClues,
  scope = new Set(["input", "initial", "update", "reload", "branch"]),
  game?: GameplayGameInput,
) {
  return gameplayUpdateChainStatements({
    index: new GameplayCausalIndex(value),
    rules: value.conditional_rules,
    scope,
    labels: labelIndex(game, new Map()),
    game,
    outcome_supports: gameplayCallerStatements(
      game,
      gameplayCallerEvidenceIndex(value),
    ).outcome_supports,
    inputWrites: new Map(),
  });
}

it("normalizes omitted register evidence to unknown coverage while preserving valid source byte and logical consumption coordinates", () => {
  for (const width of [8, 16] as const) {
    const value = fixture(width),
      snapshot = structuredClone(value.source),
      update = gameplayStateChanges(value.source).get("update")!;
    expect(update.register_inputs).toEqual([value.origin]);
    expect(update.source_refs).toContain(value.input.source_ref);
    expect(update.register_inputs[0]!.mask).toBe(128);
    expect(update.operand_reads).toEqual(value.updateFact.operand_reads);
    expect(update.write_facts).toEqual(value.updateFact.writes);
    expect(value.source).toEqual(snapshot);
    const absent = structuredClone(value.source),
      fact = absent.state_change_facts![1]!;
    delete fact.register_inputs;
    expect(gameplayStateChanges(absent).get("update")!.register_inputs).toEqual(
      [],
    );
    expect(gameplayStateChangeFactSchema.safeParse(fact).success).toBe(true);
    const { register_inputs: _omitted, ...oldShape } = update;
    expect(gameplayEffectSchema.safeParse(oldShape).success).toBe(false);
  }
});

it("rejects foreign origins, unsupported sources or operations, duplicate logical positions and absent proof anchors", () => {
  const mutations: ((value: ReturnType<typeof fixture>) => void)[] = [
    (value) => {
      value.source = {
        ...value.source,
        platform: "nes",
        operation: "discover_nes_code",
      };
    },
    (value) => {
      value.source = { ...value.source, operation: "trace_nes_code" };
    },
    (value) => {
      const { operation: _omitted, ...withoutOperation } = value.source;
      value.source = withoutOperation;
    },
    (value) => {
      value.source = {
        ...value.source,
        nodes: value.source.nodes.map((node) =>
          node.point.id === "input"
            ? { ...node, accesses: [{ ...value.input, kind: "write" }] }
            : node,
        ),
      };
    },
    (value) => {
      value.source = {
        ...value.source,
        nodes: value.source.nodes.map((node) =>
          node.point.id === "update"
            ? { ...node, point: { ...node.point, mnemonic: "INC" } }
            : node,
        ),
      };
    },
    (value) => {
      value.source = {
        ...value.source,
        nodes: value.source.nodes.map((node) =>
          node.point.id === "update" ? { ...node, width_bits: null } : node,
        ),
      };
    },
    (value) => {
      value.updateFact.register_inputs = [
        { ...value.origin, byte_position: 1 },
      ];
    },
    (value) => {
      value.updateFact.register_inputs = [value.origin, { ...value.origin }];
    },
    (value) => {
      value.updateFact.register_inputs = [
        { ...value.origin, input_ref: "/foreign" },
      ];
    },
    (value) => {
      value.updateFact.register_inputs = [
        { ...value.origin, input_point_id: "initial" },
      ];
    },
    (value) => {
      value.source = {
        ...value.source,
        nodes: value.source.nodes.map((node) =>
          node.point.id === "input" ? { ...node, input_candidates: [] } : node,
        ),
      };
    },
    (value) => {
      value.source = {
        ...value.source,
        nodes: value.source.nodes.map((node) =>
          node.point.id === "input"
            ? { ...node, accesses: [{ ...value.input, purpose: "stack" }] }
            : node,
        ),
      };
    },
    (value) => {
      value.updateFact.register_inputs = [
        { ...value.origin, source_refs: [value.input.source_ref] },
      ];
    },
    (value) => {
      value.updateFact.register_inputs = [
        { ...value.origin, source_refs: ["/update/instruction"] },
      ];
    },
  ];
  for (const mutate of mutations) {
    const value = fixture();
    mutate(value);
    expect(() => gameplayStateChanges(value.source)).toThrow(/register input/u);
  }
  const origin = fixture().origin;
  for (const mask of [0, 256, -1])
    expect(
      gameplayRegisterInputSchema.safeParse({ ...origin, mask }).success,
    ).toBe(false);
  expect(
    gameplayRegisterInputSchema.safeParse({ ...origin, extra: true }).success,
  ).toBe(false);
  expect(
    gameplayRegisterInputSchema.safeParse({ ...origin, register: "x" }).success,
  ).toBe(false);
});

it("retains the proved register input despite a missing RAM reaching-write proof, without inventing a copy link or bit contribution", () => {
  const value = fixture(),
    model = clues(value),
    index = new GameplayCausalIndex(model),
    slice = index.slice(
      value.rule,
      new Set(["input", "initial", "update", "reload", "branch"]),
    ),
    output = narrative(model);
  expect(slice.register_inputs).toEqual([
    { point_id: "update", input: value.origin },
  ]);
  expect(slice.inputs).toEqual([]);
  expect(slice.stops).toContainEqual({
    ref: value.low.source_ref,
    reason: "missing-flow",
  });
  expect(output.inputConditions).toEqual([
    { edge_ref: value.rule.edge_ref, input_refs: [value.input.source_ref] },
  ]);
  expect(output.statements).toHaveLength(1);
  const statement = output.statements[0]!;
  expect(statement.text).toMatch(/^输入来源与状态更新链/u);
  expect(statement.text).toContain("寄存器操作数来源");
  expect(statement.text).toContain("A 逻辑低字节输入");
  expect(statement.text).toContain("该来源说明本身不单独证明");
  expect(statement.text).toContain("未证明输入位对最终判断的贡献");
  expect(statement.text).not.toContain("输入状态写入");
  expect(statement.text).not.toContain("更新实际读取了这些输入写入来源");
  expect(statement.source_refs).toEqual(
    expect.arrayContaining(value.origin.source_refs),
  );
  expect(statement.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      gameplayInputId(value.input.source_ref),
      gameplayEffectId("update"),
    ]),
  );
  const missingOperands = structuredClone(model);
  missingOperands.state_changes.find(
    (change) => change.point.id === "update",
  )!.operand_reads = null;
  expect(narrative(missingOperands).inputConditions).toEqual(
    output.inputConditions,
  );
});

it("deduplicates a word update reached through both byte reads while retaining each actual input's source mask", () => {
  const value = fixture(16);
  value.updateFact.register_inputs = [
    value.origin,
    { ...value.origin, byte_position: 1, mask: null },
  ];
  const model = clues(value),
    secondRead = access("reload", "read", "high", {
      address: 0x901,
      value: 255,
    });
  model.memory_accesses.push(secondRead);
  model.memory_flows.push({
    ...model.memory_flows[0]!,
    address: 0x901,
    write_ref: "/update/result-high",
    read_ref: secondRead.source_ref,
  });
  model.conditional_rules[0]!.condition.subjects.push({
    kind: "state-variable",
    space: "snes-wram",
    address: 0x901,
    access_ref: secondRead.source_ref,
    mask: 255,
    role: "lhs",
    byte_position: 1,
    at_point_id: "reload",
    relation: "actual-read",
    source_refs: [secondRead.source_ref],
  });
  const slice = new GameplayCausalIndex(model).slice(
    value.rule,
    new Set(["input", "initial", "update", "reload", "branch"]),
  );
  expect(
    slice.changes.filter((change) => change.point.id === "update"),
  ).toHaveLength(1);
  expect(
    slice.register_inputs.map((origin) => origin.input.byte_position).sort(),
  ).toEqual([0, 1]);
  expect(slice.register_inputs.map((origin) => origin.input.mask)).toEqual([
    128,
    null,
  ]);
  expect(narrative(model).inputConditions[0]!.input_refs).toEqual([
    value.input.source_ref,
  ]);
});

it("keeps source scope, definite-result and cycle boundaries without leaking upstream input labels", () => {
  const value = fixture(),
    model = clues(value),
    late = narrative(model, new Set(["update", "reload", "branch"]));
  expect(late.inputConditions).toEqual([]);
  expect(late.statements[0]!.text).not.toContain("寄存器操作数来源");
  const possible = structuredClone(model);
  possible.state_changes.find(
    (change) => change.point.id === "update",
  )!.write_facts[0]!.certainty = "possible";
  expect(narrative(possible).statements).toEqual([]);
  const dummy = structuredClone(model);
  dummy.state_changes.find(
    (change) => change.point.id === "update",
  )!.write_facts[0]!.phase = "rmw-dummy";
  expect(narrative(dummy).statements).toEqual([]);
  model.memory_flows.push({
    ...model.memory_flows[0]!,
    read_ref: value.low.source_ref,
    read_point_id: "update",
  });
  const slice = new GameplayCausalIndex(model).slice(
    value.rule,
    new Set(["input", "initial", "update", "reload", "branch"]),
  );
  expect(slice.cyclic).toBe(true);
  expect(slice.register_inputs).not.toEqual([]);
  const cyclic = narrative(model);
  expect(cyclic.inputConditions).toEqual([]);
  expect(cyclic.statements[0]!.text).not.toContain("寄存器操作数来源");
  expect(cyclic.statements[0]!.mechanic_node_ids).not.toContain(
    gameplayInputId(value.input.source_ref),
  );
});

it("carries real TSB/TRB input operands through exact result/read/condition chains, including constant outputs, while omitted facts stay unknown", async () => {
  for (const kind of [
    "tsb-byte",
    "trb-byte",
    "tsb-constant",
    "trb-constant",
  ] as const) {
    const fixture = await snesGameplayRegisterInputFixture(kind),
      report = projectCartridgeGameplay(fixture.source, `ev_${"a".repeat(64)}`),
      change = report.state_changes.find(
        (change) => change.point.address === fixture.update_address,
      )!,
      input = change.register_inputs[0]!,
      scope = new Set(report.game_drafts[0]!.scope_point_ids),
      rules = report.conditional_rules.filter(
        (rule) =>
          rule.admission === "followed" &&
          rule.branch.address === fixture.branch_address,
      ),
      index = new GameplayCausalIndex(report);
    expect(input).toBeDefined();
    expect(input.mask).toBe(128);
    expect(report.input_state_links).toEqual([]);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      const slice = index.slice(rule, scope),
        output = gameplayUpdateChainStatements({
          index,
          rules: [rule],
          scope,
          labels: labelIndex(undefined, new Map()),
          game: undefined,
          outcome_supports: new Map(),
          inputWrites: new Map(),
        });
      expect(slice.register_inputs).toContainEqual({
        point_id: change.point.id,
        input,
      });
      expect(slice.inputs).toEqual([]);
      expect(output.inputConditions).toEqual([
        { edge_ref: rule.edge_ref, input_refs: [input.input_ref] },
      ]);
      expect(output.statements[0]!.text).toContain("寄存器操作数来源");
      expect(output.statements[0]!.text).not.toContain("输入状态写入");
      expect(output.statements[0]!.text).toContain(
        "未证明输入位对最终判断的贡献",
      );
      expect(output.statements[0]!.source_refs).toEqual(
        expect.arrayContaining([...input.source_refs, rule.edge_ref]),
      );
    }
    expect(report.game_drafts[0]!.unresolved_questions.join(" ")).not.toContain(
      "尚未证明输入读取",
    );
    if (kind.endsWith("constant"))
      expect(
        change.writes.every(
          (write) => write.value === (kind.startsWith("tsb") ? 255 : 0),
        ),
      ).toBe(true);
    const unknown = structuredClone(fixture.source);
    for (const fact of unknown.state_change_facts ?? [])
      delete fact.register_inputs;
    const fullOnly = projectCartridgeGameplay(unknown, `ev_${"a".repeat(64)}`);
    expect(
      fullOnly.state_changes.find((item) => item.point.id === change.point.id)!
        .register_inputs,
    ).toEqual([]);
    expect(
      fullOnly.value_provenance!.memory_register_operands!.some(
        (operand) => operand.point_id === change.point.id,
      ),
    ).toBe(true);
    expect(
      fullOnly.game_drafts[0]!.unresolved_questions.join(" "),
    ).not.toContain("尚未证明输入读取");
    // Both independent source families must be absent before the original unknown assertion applies.
    delete unknown.value_provenance!.memory_register_operands;
    const without = projectCartridgeGameplay(unknown, `ev_${"a".repeat(64)}`),
      withoutChange = without.state_changes.find(
        (item) => item.point.id === change.point.id,
      )!;
    expect(withoutChange.register_inputs).toEqual([]);
    expect(withoutChange.writes).toEqual(change.writes);
    expect(without.memory_flows).toEqual(report.memory_flows);
    expect(without.game_drafts[0]!.unresolved_questions.join(" ")).toContain(
      "尚未证明输入读取",
    );
  }
});

it("explains a real input-consuming update even when execution stops immediately after it, without requiring a terminal condition", async () => {
  const literal = snesGameplayRegisterInputFixtureBytes("tsb-byte");
  literal.bytes[512 + literal.reload_address - 0x808000] = 0xdb;
  const fixture = await snesDraftCoverageFixture(literal.bytes, [literal.root]),
    report = projectCartridgeGameplay(fixture.source, `ev_${"a".repeat(64)}`),
    change = report.state_changes.find(
      (change) => change.point.address === literal.update_address,
    )!,
    input = change.register_inputs[0]!,
    draft = report.game_drafts[0]!,
    standalone = draft.statements.filter((statement) =>
      statement.text.startsWith("寄存器操作数来源"),
    );
  expect(report.conditional_rules).toEqual([]);
  expect(report.input_state_links).toEqual([]);
  expect(standalone).toHaveLength(1);
  expect(standalone[0]).toMatchObject({
    topic: "controls",
    basis: "static-derivation",
    verification: "machine-evidence",
  });
  expect(standalone[0]!.source_refs).toEqual(
    expect.arrayContaining(input.source_refs),
  );
  expect(standalone[0]!.mechanic_node_ids).toEqual([
    gameplayInputId(input.input_ref),
    gameplayEffectId(change.point.id),
  ]);
  expect(standalone[0]!.text).toContain(
    "该来源说明本身不单独证明目标 RAM 的结果位关系或最终判断变化",
  );
  const late = projectCartridgeGameplay(
    fixture.source,
    `ev_${"a".repeat(64)}`,
    [
      {
        id: "late",
        title: "Later only",
        entry_point_ids: [change.point.id],
        controls: [],
        variables: [],
        outcomes: [],
        objective: null,
      },
    ],
  );
  expect(
    late.game_drafts[0]!.statements.some((statement) =>
      statement.text.startsWith("寄存器操作数来源"),
    ),
  ).toBe(false);
});
