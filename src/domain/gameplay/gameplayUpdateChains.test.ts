import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
  type GameplayAccess,
  type GameplayEffect,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  GameplayCausalIndex,
  type GameplayCausalClues,
} from "./gameplayCausalSlice.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import { gameplayInputWriteStatements } from "./gameplayInputStatements.js";
import { memoryFlowStatements } from "./gameplayMachineStatements.js";
import {
  gameplayCallerEvidenceIndex,
  gameplayCallerStatements,
} from "./gameplayCallerStatements.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import {
  gameplayEffectId,
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
} from "./gameplayMechanicGraph.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
const evidence = `ev_${"a".repeat(64)}`;
const isChain = (text: string) =>
  text.startsWith("状态更新链") || text.startsWith("输入来源与状态更新链");
async function scenario(
  kind: Parameters<typeof gameplayUpdateChainFixture>[0],
) {
  const fixture = await gameplayUpdateChainFixture(kind);
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(fixture.source, evidence),
  );
  const rules = report.conditional_rules.filter(
    (rule) =>
      rule.branch.address === fixture.terminal_branch &&
      rule.admission === "followed",
  );
  expect(rules.length).toBeGreaterThan(0);
  return { ...fixture, report, rules };
}
function chain(report: CartridgeGameplayReport, rule: Rule) {
  const result = report.game_drafts[0]!.statements.filter(
    (statement) =>
      isChain(statement.text) && statement.source_refs.includes(rule.edge_ref),
  );
  expect(result).toHaveLength(1);
  return result[0]!;
}

it("joins two real updates into one exact source slice per terminal rule in NES trace and SFC discovery", async () => {
  for (const kind of ["nes-two-updates", "sfc-two-updates"] as const) {
    const { source, report, rules } = await scenario(kind),
      input = source.input_state_links![0]!;
    const updates = report.state_changes.filter((change) =>
      ["INC", "DEC"].includes(change.point.mnemonic!),
    );
    expect(updates).toHaveLength(2);
    for (const rule of rules) {
      const statement = chain(report, rule);
      expect(statement.text).toMatch(/^输入来源与状态更新链/u);
      expect(statement.text).toContain("包含 2 次更新（按分析点去重）");
      expect(statement.text).toContain(
        "未证明输入位对最终判断的贡献或按键的反事实作用",
      );
      expect(statement.text).toContain("不代表完整执行顺序");
      expect(statement.text).not.toContain("与此判断有关的输入位");
      expect(statement.source_refs).toContain(input.input_ref);
      expect(statement.source_refs).toContain(input.write_ref);
      for (const update of updates) {
        expect(statement.mechanic_node_ids).toContain(
          gameplayEffectId(update.point.id),
        );
        for (const read of update.operand_reads!)
          expect(statement.mechanic_node_ids).toContain(
            gameplayMemoryReadId(read.read_ref),
          );
        for (const write of update.write_facts)
          expect(statement.source_refs).toContain(write.write_ref);
      }
      expect(new Set(statement.mechanic_node_ids).size).toBe(
        statement.mechanic_node_ids.length,
      );
      const graphNodes = new Set(
        report.mechanic_graph.nodes.map((node) => node.id),
      );
      for (const id of statement.mechanic_node_ids)
        expect(graphNodes.has(id), id).toBe(true);
      expect(
        report.game_drafts[0]!.statements.some(
          (item) =>
            item.text.startsWith("状态传递链") &&
            item.source_refs.includes(rule.edge_ref),
        ),
      ).toBe(false);
    }
  }
});

it("collects both original word operands and fan-in once even when only the high result byte is a seed", async () => {
  const { report, rules, source } = await scenario("sfc-word-fanin"),
    rule = rules[0]!,
    high = {
      ...rule,
      condition: {
        ...rule.condition,
        subjects: rule.condition.subjects.filter(
          (subject) =>
            subject.kind === "state-variable" && subject.byte_position === 1,
        ),
      },
    },
    index = new GameplayCausalIndex(report),
    scope = new Set(report.points.map((point) => point.id)),
    slice = index.slice(high, scope),
    update = report.state_changes.find(
      (change) => change.point.mnemonic === "INC",
    )!;
  expect(high.condition.subjects.length).toBeGreaterThan(0);
  expect(
    slice.changes.filter((change) => change.point.id === update.point.id),
  ).toHaveLength(1);
  expect(slice.inputs.map((link) => link.write_ref)).toEqual([
    source.input_state_links![0]!.write_ref,
  ]);
  expect(slice.flows.map((flow) => flow.read_ref)).toEqual(
    expect.arrayContaining(update.operand_reads!.map((read) => read.read_ref)),
  );
  expect(
    slice.changes.filter((change) => change.operation === "store"),
  ).toHaveLength(2);
  for (const end of rules) {
    const statement = chain(report, end);
    expect(statement.text).toContain("包含 1 次更新");
    expect(statement.text).toContain("寄存器、进位等其他运算输入未在此展开");
    for (const write of update.writes)
      expect(statement.mechanic_node_ids).toContain(
        gameplayMemoryWriteId(write.source_ref),
      );
  }
});

it("includes a proven input update through disjoint stack transit without asserting input-bit influence", async () => {
  const { source, report, rules } = await scenario("sfc-stack-transit"),
    input = source.input_state_links![0]!;
  for (const rule of rules) {
    const statement = chain(report, rule);
    expect(statement.text).toMatch(/^输入来源与状态更新链/u);
    expect(statement.text).toContain("包含 1 次更新");
    expect(statement.text).toContain(
      "未证明输入位对最终判断的贡献或按键的反事实作用",
    );
    expect(statement.source_refs).toEqual(
      expect.arrayContaining([input.input_ref, input.write_ref]),
    );
    expect(statement.mechanic_node_ids).toContain(
      gameplayInputId(input.input_ref),
    );
  }
});

it("stops old input lineage at same-value overwrites and conflicting-writer join boundaries", async () => {
  for (const kind of ["sfc-overwrite", "sfc-conflicting-join"] as const) {
    const { source, report, rules } = await scenario(kind),
      input = source.input_state_links![0]!;
    for (const rule of rules) {
      const statement = chain(report, rule);
      expect(statement.text).toMatch(/^状态更新链/u);
      expect(statement.mechanic_node_ids).not.toContain(
        gameplayInputId(input.input_ref),
      );
      if (kind === "sfc-overwrite") {
        expect(statement.text).toContain("写入 WRAM[$900] ← $80");
      } else expect(statement.text).toContain("缺少实际写入到读取的证明");
    }
  }
});

it("retains cross-cell operands and constant bit-update lineage without claiming copied or influential result bits", async () => {
  const port = await scenario("sfc-port");
  for (const rule of port.rules) {
    const statement = chain(port.report, rule);
    expect(statement.text).toMatch(/^输入来源与状态更新链/u);
    expect(statement.text).toContain("以 WRAM[$900] 的实际操作数");
    expect(statement.text).toContain("生成写入 WRAM[$901]");
    expect(statement.text).not.toContain("WRAM[$901] 的实际操作前值");
  }
  const constant = await scenario("sfc-constant-bit");
  for (const rule of constant.rules) {
    const statement = chain(constant.report, rule);
    expect(statement.text).toMatch(/^输入来源与状态更新链/u);
    expect(statement.text).toContain("写入值 $FF");
    expect(statement.text).toContain("这不表示复制了原输入");
    expect(statement.text).not.toContain("与此判断有关的输入位");
  }
});

function literal(length: number): GameplayCausalClues {
  const accesses: GameplayAccess[] = [],
    changes: GameplayEffect[] = [],
    flows: CartridgeGameplayReport["memory_flows"] = [];
  const read = (point: string): GameplayAccess => ({
    id: `${point}:r`,
    point_id: point,
    kind: "read",
    space: "snes-wram",
    address: 0,
    cpu_address: 0x7e0000,
    value: null,
    bits: null,
    purpose: "data",
    source_ref: `/${point}/read`,
  });
  for (let i = 0; i <= length; i++) {
    const point = `p${i}`,
      operand = i === 0 ? null : read(point),
      write: GameplayAccess = {
        ...read(point),
        id: `${point}:w`,
        kind: "write",
        source_ref: `/${point}/write`,
      };
    accesses.push(...(operand === null ? [] : [operand]), write);
    changes.push({
      point: {
        id: point,
        kind: "instruction",
        address: 0x808000,
        mnemonic: i === 0 ? "STA" : "INC",
        file_offsets: [0],
        analysis_ref: `/${point}`,
        context_ref: `/${point}/context`,
        instruction_ref: `/${point}/instruction`,
      },
      operation: i === 0 ? "store" : "increment",
      width_bits: 8,
      writes: [write],
      read_refs: operand === null ? [] : [operand.source_ref],
      operand_reads:
        operand === null
          ? null
          : [{ read_ref: operand.source_ref, byte_position: 0 }],
      register_inputs: [],
      write_facts: [
        {
          write_ref: write.source_ref,
          byte_position: 0,
          phase: i === 0 ? "store" : "rmw-result",
          certainty: "definite",
        },
      ],
      source_refs: [`/${point}`, write.source_ref],
    });
    if (operand !== null)
      flows.push({
        space: "snes-wram",
        address: 0,
        write_ref: `/p${i - 1}/write`,
        write_point_id: `p${i - 1}`,
        read_ref: operand.source_ref,
        read_point_id: point,
        qualification: "local-path-last-writer",
        source_refs: [`/flow/${i}`],
      });
  }
  const end = read("load");
  accesses.push(end);
  flows.push({
    space: "snes-wram",
    address: 0,
    write_ref: `/p${length}/write`,
    write_point_id: `p${length}`,
    read_ref: end.source_ref,
    read_point_id: "load",
    qualification: "local-path-last-writer",
    source_refs: ["/flow/end"],
  });
  const rule: Rule = {
    branch: {
      ...changes[0]!.point,
      id: "branch",
      mnemonic: "BEQ",
      analysis_ref: "/branch",
    },
    edge_ref: "/edge",
    outcome: "branch-taken",
    admission: "followed",
    unresolved_reason: null,
    condition: {
      flag: "z",
      value: true,
      summary: "literal",
      predicate: null,
      outcome_basis: "source-condition",
      producer_refs: [],
      predicate_refs: [],
      subjects: [
        {
          kind: "state-variable",
          space: "snes-wram",
          address: 0,
          access_ref: end.source_ref,
          mask: null,
          role: "lhs",
          byte_position: 0,
          at_point_id: "load",
          relation: "actual-read",
          source_refs: [end.source_ref],
        },
      ],
    },
    effects: [],
    region: { point_ids: [], stop_reason: "end" },
    interpretation: "conditional-machine-state-candidate",
  };
  return {
    memory_accesses: accesses,
    state_changes: changes,
    memory_flows: flows,
    input_result_links: [],
    input_bit_links: [],
    input_pair_links: [],
    input_state_links: [],
    conditional_rules: [rule],
  };
}
const scopeOf = (clues: GameplayCausalClues) =>
  new Set([
    "branch",
    "load",
    "owner",
    "input",
    ...clues.state_changes.map((change) => change.point.id),
  ]);

it("combines SFC path and unanimous-join proof qualifications only for accepted in-scope flows", () => {
  for (const position of [0, 1, 2]) {
    const clues = literal(2);
    clues.memory_flows[position]!.qualification = "local-join-last-writer";
    const slice = new GameplayCausalIndex(clues).slice(
      clues.conditional_rules[0]!,
      scopeOf(clues),
    );
    expect(slice.qualification).toBe("local-join-last-writer");
    expect(slice.flows).toHaveLength(3);
    expect(slice.changes.map((change) => change.point.id)).toEqual([
      "p0",
      "p1",
      "p2",
    ]);
    expect(slice.stops.map((stop) => stop.reason)).not.toContain(
      "qualification",
    );
  }
  const outside = literal(2),
    scope = scopeOf(outside);
  outside.memory_flows[0]!.qualification = "local-join-last-writer";
  scope.delete("p0");
  const slice = new GameplayCausalIndex(outside).slice(
    outside.conditional_rules[0]!,
    scope,
  );
  expect(slice.qualification).toBe("local-path-last-writer");
  expect(slice.stops.map((stop) => stop.reason)).toContain("out-of-scope");

  const terminal = literal(1),
    originalRead = terminal.memory_accesses.find(
      (access) => access.source_ref === "/load/read",
    )!,
    rule = terminal.conditional_rules[0]!;
  terminal.memory_accesses.push({
    ...originalRead,
    id: "outside:r",
    point_id: "outside",
    source_ref: "/outside/read",
  });
  terminal.memory_flows.unshift({
    ...terminal.memory_flows.at(-1)!,
    space: "snes-wram",
    qualification: "local-join-last-writer",
    read_point_id: "outside",
    read_ref: "/outside/read",
  });
  const originalSubject = rule.condition.subjects[0]!;
  if (originalSubject.kind !== "state-variable")
    throw new Error("Missing literal condition read");
  rule.condition.subjects.unshift({
    ...originalSubject,
    at_point_id: "outside",
    access_ref: "/outside/read",
  });
  const accepted = new GameplayCausalIndex(terminal).slice(
    rule,
    scopeOf(terminal),
  );
  expect(accepted.qualification).toBe("local-path-last-writer");
  expect(accepted.flows.map((flow) => flow.read_ref)).not.toContain(
    "/outside/read",
  );
  expect(accepted.stops).toContainEqual({
    ref: "/outside/read",
    reason: "out-of-scope",
  });
});

it("keeps uncertain, missing, mismatched and non-result boundaries explicit without borrowing same-cell aliases", () => {
  const base = literal(1),
    rule = base.conditional_rules[0]!,
    scope = scopeOf(base);
  for (const [certainty, reason] of [
    ["possible", "uncertain-write"],
    ["unknown", "uncertain-write"],
  ] as const) {
    const changed = structuredClone(base);
    changed.state_changes[1]!.write_facts[0]!.certainty = certainty;
    const slice = new GameplayCausalIndex(changed).slice(rule, scope);
    expect(slice.has_update).toBe(false);
    expect(slice.stops.map((stop) => stop.reason)).toContain(reason);
  }
  for (const phase of ["rmw-dummy", "unclassified"] as const) {
    const changed = structuredClone(base);
    changed.state_changes[1]!.write_facts[0]!.phase = phase;
    expect(new GameplayCausalIndex(changed).slice(rule, scope).has_update).toBe(
      false,
    );
  }
  const missing = structuredClone(base);
  missing.state_changes[1]!.operand_reads = null;
  expect(
    new GameplayCausalIndex(missing)
      .slice(rule, scope)
      .stops.map((stop) => stop.reason),
  ).toContain("missing-operands");
  const mixed = structuredClone(base);
  mixed.memory_flows[0]!.qualification = "conditional-trace-last-writer";
  mixed.memory_flows[0]!.space = "nes-ram";
  expect(
    new GameplayCausalIndex(mixed)
      .slice(rule, scope)
      .stops.map((stop) => stop.reason),
  ).toContain("qualification");
  const foreign = structuredClone(base);
  foreign.memory_flows.at(-1)!.write_point_id = "not-the-writer";
  expect(
    new GameplayCausalIndex(foreign).slice(
      rule,
      new Set([...scope, "not-the-writer"]),
    ).has_update,
  ).toBe(false);
  const equivalent = {
    ...rule,
    condition: {
      ...rule.condition,
      subjects: rule.condition.subjects.map((subject) =>
        subject.kind === "state-variable"
          ? {
              ...subject,
              relation: "value-equivalent" as const,
              access_ref: null,
            }
          : subject,
      ),
    },
  };
  expect(
    new GameplayCausalIndex(base).slice(equivalent, scope).terminal_flows,
  ).toEqual([]);
  expect(
    new GameplayCausalIndex(base)
      .slice(rule, new Set(["load", "branch"]))
      .stops.map((stop) => stop.reason),
  ).toContain("out-of-scope");
});

it("uses an iterative deduplicated traversal and suppresses cyclic input/sequence claims", () => {
  const deep = literal(3000),
    scope = scopeOf(deep),
    index = new GameplayCausalIndex(deep),
    slice = index.slice(deep.conditional_rules[0]!, scope);
  expect(slice.changes).toHaveLength(3001);
  expect(slice.flows).toHaveLength(3001);
  expect(slice.cyclic).toBe(false);
  const cycle = cyclicInputLeaf();
  const cyclicIndex = new GameplayCausalIndex(cycle),
    labels = labelIndex(undefined, new Map()),
    query = {
      index: cyclicIndex,
      rules: cycle.conditional_rules,
      scope: scopeOf(cycle),
      labels,
      game: undefined,
      outcome_supports: new Map(),
      inputWrites: gameplayInputWriteStatements(
        cycle.input_state_links,
        labels,
        scopeOf(cycle),
      ),
    },
    result = gameplayUpdateChainStatements(query);
  expect(
    cyclicIndex.slice(cycle.conditional_rules[0]!, scopeOf(cycle)).inputs,
  ).toHaveLength(1);
  expect(result.statements).toHaveLength(1);
  expect(result.statements[0]!.text).toContain("不把循环展示为执行顺序");
  expect(result.statements[0]!.text).toContain("上游事件引用形成循环");
  expect(result.statements[0]!.text).not.toMatch(/^输入来源/u);
  expect(result.statements[0]!.mechanic_node_ids).not.toContain(
    gameplayEffectId("p1"),
  );
  for (const id of [
    gameplayInputId("/input/read"),
    gameplayEffectId("p0"),
    gameplayMemoryWriteId("/p0/write"),
  ])
    expect(result.statements[0]!.mechanic_node_ids).not.toContain(id);
  expect(result.statements[0]!.source_refs).not.toContain("/input/read");
});

/** A deliberately inconsistent backedge plus a valid independent input-store leaf. */
function cyclicInputLeaf() {
  const cycle = literal(2),
    leaf = cycle.state_changes[0]!.writes[0]!,
    update = cycle.state_changes[1]!;
  leaf.address = 1;
  leaf.cpu_address = 0x7e0001;
  const highRead: GameplayAccess = {
      ...leaf,
      id: "p1:high-read",
      point_id: "p1",
      kind: "read",
      source_ref: "/p1/high-read",
    },
    highWrite: GameplayAccess = {
      ...highRead,
      id: "p1:high-write",
      kind: "write",
      source_ref: "/p1/high-write",
    },
    input: GameplayAccess = {
      ...leaf,
      id: "input",
      point_id: "input",
      kind: "read",
      space: "io",
      address: 0x4218,
      cpu_address: 0x4218,
      source_ref: "/input/read",
    };
  cycle.memory_accesses.push(highRead, highWrite, input);
  update.width_bits = 16;
  update.operand_reads!.push({
    read_ref: highRead.source_ref,
    byte_position: 1,
  });
  update.writes.unshift(highWrite);
  update.write_facts.unshift({
    write_ref: highWrite.source_ref,
    byte_position: 1,
    phase: "rmw-result",
    certainty: "definite",
  });
  cycle.memory_flows[0]!.write_ref = "/p2/write";
  cycle.memory_flows[0]!.write_point_id = "p2";
  cycle.memory_flows.push({
    space: "snes-wram",
    address: 1,
    write_ref: leaf.source_ref,
    write_point_id: "p0",
    read_ref: highRead.source_ref,
    read_point_id: "p1",
    qualification: "local-path-last-writer",
    source_refs: [leaf.source_ref, highRead.source_ref],
  });
  cycle.input_state_links.push({
    input_ref: input.source_ref,
    input_point_id: "input",
    write_ref: leaf.source_ref,
    write_point_id: "p0",
    space: "snes-wram",
    address: 1,
    relation: "local-copy",
    mask: null,
    source_refs: [input.source_ref, leaf.source_ref],
  });
  return cycle;
}

it("preserves unique controlling input conditions and multiple caller outcomes without inventing copied-input lineage", () => {
  const clues = literal(2),
    target = clues.conditional_rules[0]!,
    owner: Rule = {
      ...target,
      branch: { ...target.branch, id: "owner" },
      edge_ref: "/owner-edge",
      effects: clues.state_changes.slice(1),
      condition: {
        ...target.condition,
        outcome_basis: "caller-branch-choice",
        subjects: [
          {
            kind: "input-read",
            access_ref: "/input/read",
            mask: 1,
            role: "result",
            byte_position: 0,
            at_point_id: "input",
            relation: "local-dataflow",
            source_refs: ["/input/read"],
          },
        ],
      },
    },
    game: GameplayGameInput = {
      id: "game",
      title: "caller",
      entry_point_ids: ["p0"],
      controls: [
        {
          id: "control",
          access_ref: "/input/read",
          mask: 1,
          button: "A",
          description: "caller action",
        },
      ],
      variables: [],
      outcomes: [
        {
          id: "win",
          edge_ref: target.edge_ref,
          kind: "win",
          description: "first meaning",
        },
        {
          id: "progress",
          edge_ref: target.edge_ref,
          kind: "progression",
          description: "second meaning",
        },
      ],
      objective: null,
    };
  clues.conditional_rules.push(owner);
  const result = gameplayUpdateChainStatements({
    index: new GameplayCausalIndex(clues),
    rules: [target],
    scope: scopeOf(clues),
    labels: labelIndex(game, new Map()),
    game,
    outcome_supports: gameplayCallerStatements(
      game,
      gameplayCallerEvidenceIndex(clues),
    ).outcome_supports,
    inputWrites: new Map(),
  }).statements[0]!;
  expect(result.text).toMatch(/^状态更新链/u);
  expect(result.text).toContain("调用者称为 A");
  expect(result.text.match(/所处路径条件/gu)).toHaveLength(1);
  expect(
    result.source_refs.filter((ref) => ref === owner.edge_ref),
  ).toHaveLength(1);
  expect(result.text).toContain("候选胜利");
  expect(result.text).toContain("候选进程推进");
  expect(result.annotation_ids).toEqual(
    expect.arrayContaining(["control", "win", "progress"]),
  );
  expect(result.verification).toBe("unverified-meaning");
});

it("retains direct no-update copy semantics and concrete unconditional values while respecting per-game scope", async () => {
  const { source } = await nesStateChangeFixture(
      [0xa9, 2, 0x85, 0, 0xa5, 0, 0xc9, 2, 0xf0, 1, 0xea, 2],
      "trace",
    ),
    direct = projectCartridgeGameplay(source, evidence),
    statement = direct.game_drafts[0]!.statements.find((item) =>
      item.text.startsWith("状态传递链"),
    )!;
  expect(statement.text).toContain("写入 RAM[$0] ← $02");
  expect(statement.text).not.toContain("前序指令写入");
  const fixture = await scenario("sfc-two-updates"),
    rule = fixture.rules[0]!,
    read = rule.condition.subjects.find(
      (subject) =>
        subject.kind === "state-variable" && subject.relation === "actual-read",
    )!,
    game = (id: string, entry: string): GameplayGameInput => ({
      id,
      title: id,
      entry_point_ids: [entry],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    });
  const whole = game("whole", fixture.source.entries[0]!.point_id!),
    late = game("late", read.at_point_id);
  whole.variables.push({
    id: "private-label",
    space: "snes-wram",
    address: 0x900,
    label: "该范围状态",
    description: "caller-only",
    at_point_ids: fixture.report.state_changes.map((change) => change.point.id),
  });
  const report = projectCartridgeGameplay(fixture.source, evidence, [
    whole,
    late,
  ]);
  expect(
    report.game_drafts[0]!.statements.some((item) => isChain(item.text)),
  ).toBe(true);
  expect(
    report.game_drafts[1]!.statements.some((item) => isChain(item.text)),
  ).toBe(false);
  expect(report.game_drafts[1]!.draft_text).not.toContain("该范围状态");
});

it("keeps a mixed condition's independent direct input proof separate from its RMW ancestry and preserves exact overlap masks", () => {
  for (const mask of [1, 0x80]) {
    const clues = mixedTerminal(mask),
      rule = clues.conditional_rules[0]!,
      scope = new Set([...scopeOf(clues), "direct-read"]),
      labels = labelIndex(undefined, new Map()),
      inputWrites = gameplayInputWriteStatements(
        clues.input_state_links,
        labels,
        scope,
      ),
      index = new GameplayCausalIndex(clues),
      slice = index.slice(rule, scope),
      updates = gameplayUpdateChainStatements({
        index,
        rules: [rule],
        scope,
        labels,
        game: undefined,
        outcome_supports: new Map(),
        inputWrites,
      }),
      directResult = memoryFlowStatements({
        clues,
        rules: [rule],
        scope,
        labels,
        game: undefined,
        outcome_supports: new Map(),
        inputWrites,
        skipReads: updates.coveredReads,
      }),
      direct = directResult.statements;
    expect(slice.inputs).toEqual([]);
    expect(slice.terminal_flows.map((flow) => flow.read_ref)).toEqual([
      "/load/read",
    ]);
    expect(updates.coveredReads.get(rule.edge_ref)).toEqual(
      new Set(["/load/read"]),
    );
    expect(updates.statements).toHaveLength(1);
    expect(updates.statements[0]!.text).toMatch(/^状态更新链/u);
    expect(updates.statements[0]!.text).not.toContain(
      "更新实际读取了这些输入写入来源",
    );
    expect(updates.statements[0]!.mechanic_node_ids).not.toContain(
      gameplayInputId("/mixed/input"),
    );
    expect(direct).toHaveLength(1);
    expect(directResult.inputConditions).toEqual(
      mask === 1
        ? [
            {
              edge_ref: rule.edge_ref,
              input_ref: "/mixed/input",
              write_ref: "/mixed/write",
              read_ref: "/mixed/read",
              mask: 1,
            },
          ]
        : [],
    );
    expect(updates.inputConditions).toEqual([]);
    if (mask === 1) {
      expect(direct[0]!.text).toMatch(/^输入状态传递链/u);
      expect(direct[0]!.text).toContain("与此判断有关的输入位");
      expect(direct[0]!.mechanic_node_ids).toContain(
        gameplayInputId("/mixed/input"),
      );
    } else {
      expect(direct[0]!.text).toMatch(/^状态传递链/u);
      expect(direct[0]!.text).not.toContain("与此判断有关的输入位");
      expect(direct[0]!.mechanic_node_ids).not.toContain(
        gameplayInputId("/mixed/input"),
      );
    }
    expect(direct[0]!.source_refs).toContain("/mixed/read");
  }
});

function mixedTerminal(mask: number) {
  const clues = literal(1),
    initial = clues.state_changes[0]!,
    write: GameplayAccess = {
      ...initial.writes[0]!,
      id: "direct-write",
      point_id: "direct-store",
      address: 1,
      cpu_address: 0x7e0001,
      source_ref: "/mixed/write",
    },
    read: GameplayAccess = {
      ...write,
      id: "direct-read",
      point_id: "direct-read",
      kind: "read",
      source_ref: "/mixed/read",
    },
    input: GameplayAccess = {
      ...read,
      id: "input",
      point_id: "input",
      space: "io",
      address: 0x4218,
      cpu_address: 0x4218,
      source_ref: "/mixed/input",
    };
  clues.memory_accesses.push(write, read, input);
  clues.state_changes.push({
    ...initial,
    point: {
      ...initial.point,
      id: "direct-store",
      analysis_ref: "/mixed/store",
    },
    writes: [write],
    write_facts: [
      {
        write_ref: write.source_ref,
        byte_position: 0,
        phase: "store",
        certainty: "definite",
      },
    ],
    source_refs: ["/mixed/store", write.source_ref],
  });
  clues.memory_flows.push({
    space: "snes-wram",
    address: 1,
    write_ref: write.source_ref,
    write_point_id: write.point_id,
    read_ref: read.source_ref,
    read_point_id: read.point_id,
    qualification: "local-path-last-writer",
    source_refs: [write.source_ref, read.source_ref],
  });
  clues.input_state_links.push({
    input_ref: input.source_ref,
    input_point_id: input.point_id,
    write_ref: write.source_ref,
    write_point_id: write.point_id,
    space: "snes-wram",
    address: 1,
    relation: "local-masked-copy",
    mask: 1,
    source_refs: [input.source_ref, write.source_ref],
  });
  clues.conditional_rules[0]!.condition.subjects.push({
    kind: "state-variable",
    space: "snes-wram",
    address: 1,
    access_ref: read.source_ref,
    mask,
    role: "rhs",
    byte_position: 0,
    at_point_id: read.point_id,
    relation: "actual-read",
    source_refs: [read.source_ref],
  });
  return clues;
}
