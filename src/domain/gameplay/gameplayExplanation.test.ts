import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  gameplayMemoryFlowSchema,
  type GameplayAccess,
  type GameplayConditionSubject,
  type GameplayNode,
  type GameplaySource,
  type GameplayTransfer,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const evidenceId = `ev_${"a".repeat(64)}`;
const inputRef = "/reads/controller";
const memorySubject = (point: string): GameplayConditionSubject => ({
  kind: "state-variable",
  space: "nes-ram",
  address: 0,
  access_ref: null,
  relation: "value-equivalent",
  mask: null,
  role: "lhs",
  byte_position: 0,
  at_point_id: point,
  source_refs: [`/states/${point}/aliases/0`],
});
function access(
  point_id: string,
  kind: "read" | "write",
  address: number,
  value: number | null,
): GameplayAccess {
  const io = address === 0x4016;
  return {
    id: `${point_id}:${kind}:${address}`,
    point_id,
    kind,
    space: io ? "io" : "nes-ram",
    address,
    cpu_address: address,
    value,
    bits: null,
    purpose: "data",
    source_ref: io ? inputRef : `/memory/${point_id}/${kind}`,
  };
}
function node(
  id: string,
  mnemonic: string,
  accesses: GameplayAccess[] = [],
): GameplayNode {
  return {
    point: {
      id,
      kind: "instruction",
      address: 0x8000,
      mnemonic,
      file_offsets: [16],
      analysis_ref: `/states/${id}`,
      context_ref: `/contexts/${id}`,
      instruction_ref: `/instructions/${id}`,
    },
    accesses,
    width_bits: 8,
    input_candidates: accesses
      .filter((item) => item.source_ref === inputRef)
      .map((item) => item.id),
  };
}
function edge(
  from: string,
  to: string,
  subjects?: GameplayConditionSubject[],
): GameplayTransfer {
  return {
    id: `${from}:${to}`,
    from,
    to,
    target_address: 0x8000,
    kind: subjects === undefined ? "sequential" : "branch-taken",
    indirect: false,
    admission: "followed",
    condition:
      subjects === undefined
        ? null
        : {
            flag: "z",
            value: true,
            summary: "Compared input equals 3",
            predicate: null,
            outcome_basis: "source-condition",
            producer_refs: [`/states/${from}`],
            predicate_refs: [`/states/${from}/predicate`],
            subjects,
          },
    source_ref: `/edges/${from}:${to}`,
    unresolved_reason: null,
  };
}
function source(): GameplaySource {
  return {
    platform: "nes",
    artifact: { path: "/authored.nes", sha256: "b".repeat(64) },
    status: "derived",
    termination: "worklist-exhausted",
    entries: [
      { address: 0x8000, point_id: "load", source_ref: "/roots/0" },
      { address: 0x9000, point_id: "other", source_ref: "/roots/1" },
    ],
    nodes: [
      node("load", "LDA", [access("load", "read", 0x4016, null)]),
      node("input-branch", "BEQ"),
      node("inc", "INC", [access("inc", "write", 0, 3)]),
      node("threshold", "BEQ"),
      node("result", "STA", [access("result", "write", 1, 1)]),
      node("other", "BEQ"),
      node("other-store", "STA", [access("other-store", "write", 0, 7)]),
    ],
    transfers: [
      edge("load", "input-branch"),
      edge("input-branch", "inc", [
        {
          kind: "input-read",
          access_ref: inputRef,
          mask: 1,
          role: "result",
          byte_position: 0,
          at_point_id: "load",
          relation: "local-dataflow",
          source_refs: [inputRef, "/states/input-branch/predicate"],
        },
      ]),
      edge("inc", "threshold"),
      edge("threshold", "result", [memorySubject("threshold")]),
      edge("other", "other-store", [memorySubject("other")]),
    ],
    frontier_refs: [],
    pending_refs: [],
    limitations: [],
  };
}
const game = (id: string, entry: string): GameplayGameInput => ({
  id,
  title: `${id}游戏`,
  entry_point_ids: [entry],
  controls: [],
  variables: [],
  outcomes: [],
  objective: null,
});

function temporalSource(): GameplaySource {
  const original = source();
  const reload = node("reload", "LDA", [access("reload", "read", 0, 3)]);
  return {
    ...original,
    operation: "trace_nes_code",
    nodes: [...original.nodes, reload],
    transfers: original.transfers.flatMap((transfer) => {
      if (transfer.from === "inc")
        return [edge("inc", "reload"), edge("reload", "threshold")];
      if (transfer.from !== "threshold" || transfer.condition === null)
        return [transfer];
      return [
        {
          ...transfer,
          condition: {
            ...transfer.condition,
            subjects: [
              {
                ...memorySubject("reload"),
                access_ref: reload.accesses[0]!.source_ref,
                relation: "actual-read",
              },
            ],
          },
        },
      ];
    }),
    memory_flows: [
      {
        space: "nes-ram",
        address: 0,
        write_ref: "/memory/inc/write",
        write_point_id: "inc",
        read_ref: "/memory/reload/read",
        read_point_id: "reload",
        qualification: "conditional-trace-last-writer",
        source_refs: ["/memory/inc/write", "/memory/reload/read"],
      },
    ],
  };
}

it("explains an exact write/read dependency from a guarded input effect to a later caller-described result", () => {
  const selected = game("progress", "load");
  selected.controls = [
    {
      id: "activate",
      access_ref: inputRef,
      mask: 1,
      button: "A",
      description: "候选推进动作",
    },
  ];
  selected.outcomes = [
    {
      id: "finish",
      edge_ref: "/edges/threshold:result",
      kind: "win",
      description: "候选完成状态",
    },
  ];
  const original = temporalSource();
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(original, evidenceId, [selected]),
  );
  const chain = report.game_drafts[0]?.statements.find((statement) =>
    statement.text.startsWith("状态传递链"),
  );
  expect(chain?.text).toContain("A（按键解释待验证");
  expect(chain?.text).toContain("递增 RAM[$0]");
  expect(chain?.text).toContain("这次写入被后续指令实际读取");
  expect(chain?.text).toContain("候选胜利");
  expect(chain?.verification).toBe("unverified-meaning");
  expect(chain?.annotation_ids).toEqual(
    expect.arrayContaining(["activate", "finish"]),
  );
  expect(chain?.source_refs).toEqual(
    expect.arrayContaining([
      "/memory/inc/write",
      "/memory/reload/read",
      "/edges/input-branch:inc",
      "/edges/threshold:result",
    ]),
  );
  const graphNodes = new Set(
    report.mechanic_graph.nodes.map((item) => item.id),
  );
  for (const id of chain?.mechanic_node_ids ?? [])
    expect(graphNodes.has(id), id).toBe(true);
  const machineOnly = projectCartridgeGameplay(original, evidenceId);
  expect(
    machineOnly.game_drafts[0]?.statements.find((statement) =>
      statement.text.startsWith("状态传递链"),
    ),
  ).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
  });
});

it("keeps value aliases and caller scopes from manufacturing a write/read gameplay chain", () => {
  const original = temporalSource();
  const alias: GameplaySource = {
    ...original,
    transfers: original.transfers.map((transfer) =>
      transfer.from !== "threshold" || transfer.condition === null
        ? transfer
        : {
            ...transfer,
            condition: {
              ...transfer.condition,
              subjects: [memorySubject("reload")],
            },
          },
    ),
  };
  const draft = projectCartridgeGameplay(alias, evidenceId).game_drafts[0];
  expect(
    draft?.statements.some((statement) =>
      statement.text.startsWith("状态传递链"),
    ),
  ).toBe(false);
  const scoped = projectCartridgeGameplay(original, evidenceId, [
    game("later", "reload"),
  ]);
  expect(
    scoped.game_drafts[0]?.statements.some((statement) =>
      statement.text.startsWith("状态传递链"),
    ),
  ).toBe(false);
  expect(() =>
    projectCartridgeGameplay(
      { ...original, operation: "discover_nes_code" },
      evidenceId,
    ),
  ).toThrow("Temporal memory flow");
  expect(() =>
    projectCartridgeGameplay(
      {
        ...original,
        memory_flows: [
          {
            ...original.memory_flows![0]!,
            write_ref: "/memory/other-store/write",
          },
        ],
      },
      evidenceId,
    ),
  ).toThrow("Inconsistent gameplay memory flow");
});

it("keeps a local SFC flow qualified separately from a NES conditional trace", () => {
  const base = temporalSource();
  const snes: GameplaySource = {
    ...base,
    operation: "discover_snes_code",
    platform: "snes",
    artifact: { ...base.artifact, path: "/authored.sfc" },
    nodes: base.nodes.map((node) => ({
      ...node,
      accesses: node.accesses.map((access) => ({
        ...access,
        space: access.space === "nes-ram" ? "snes-wram" : access.space,
      })),
    })),
    transfers: base.transfers.map((transfer) => ({
      ...transfer,
      condition:
        transfer.condition === null
          ? null
          : {
              ...transfer.condition,
              subjects: transfer.condition.subjects.map((subject) =>
                subject.kind === "state-variable"
                  ? { ...subject, space: "snes-wram" }
                  : subject,
              ),
            },
    })),
    memory_flows: base.memory_flows!.map((flow) => ({
      ...flow,
      space: "snes-wram",
      qualification: "local-path-last-writer",
    })),
  };
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(snes, evidenceId),
  );
  const chain = report.game_drafts[0]!.statements.find((statement) =>
    statement.text.startsWith("状态传递链"),
  )!;
  expect(chain.text).toContain("本次局部发现路径");
  expect(chain.text).not.toContain("条件化追踪");
  expect(chain.verification).toBe("machine-evidence");
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "reaching-write",
      relation: "local-path-last-writer",
    }),
  );
  for (const source of [
    { ...snes, operation: "discover_nes_code" as const },
    { ...snes, operation: "trace_nes_code" as const, platform: "nes" as const },
    { ...snes, platform: "nes" as const },
    { ...snes, memory_flows: base.memory_flows! },
  ])
    expect(() => projectCartridgeGameplay(source, evidenceId)).toThrow(
      "Temporal memory flow",
    );
  const flow = report.memory_flows[0]!;
  expect(
    gameplayMemoryFlowSchema.safeParse({
      ...flow,
      qualification: "conditional-trace-last-writer",
    }).success,
  ).toBe(false);
  expect(
    gameplayMemoryFlowSchema.safeParse({
      ...flow,
      space: "nes-ram",
    }).success,
  ).toBe(false);
});

it("connects input, condition, state write and later state test without treating roots as games", () => {
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source(), evidenceId),
  );
  expect(report.game_drafts).toHaveLength(1);
  expect(report.game_drafts[0]).toMatchObject({
    game_id: null,
    identity: "unassigned",
    whole_game_rules_complete: false,
  });
  expect(report.mechanic_graph.links.map((link) => link.kind)).toEqual(
    expect.arrayContaining([
      "condition-input",
      "conditional-effect",
      "effect-write",
      "condition-state",
    ]),
  );
  const state = report.state_variables.find(
    (variable) => variable.address === 0,
  )!;
  expect(state.condition_refs).toContain("/edges/threshold:result");
  expect(state.read_refs).toEqual([]);
  const ids = new Set(report.mechanic_graph.nodes.map((item) => item.id));
  for (const link of report.mechanic_graph.links) {
    expect(ids.has(link.from)).toBe(true);
    expect(ids.has(link.to)).toBe(true);
  }
  expect(report.mechanic_graph.limitations.join(" ")).toContain("do not prove");
  expect(report.game_drafts[0]?.draft_text).toContain("共享变量节点本身不证明");
});

it("keeps caller meanings contextual and produces source-linked, explicitly unverified game drafts", () => {
  const first = game("counter", "load");
  first.controls = [
    {
      id: "button",
      access_ref: inputRef,
      mask: 1,
      button: "A",
      description: "尝试累积进度",
    },
  ];
  first.variables = [
    {
      id: "count",
      space: "nes-ram",
      address: 0,
      label: "进度",
      description: "候选进度计数",
      at_point_ids: ["inc", "threshold"],
    },
  ];
  first.outcomes = [
    {
      id: "finish",
      edge_ref: "/edges/threshold:result",
      kind: "win",
      description: "候选完成状态",
    },
  ];
  const second = game("other", "other");
  second.variables = [
    {
      id: "count",
      space: "nes-ram",
      address: 0,
      label: "选择项",
      description: "菜单状态候选",
      at_point_ids: ["other-store"],
    },
  ];
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source(), evidenceId, [first, second]),
  );
  const [one, two] = report.game_drafts;
  expect(one?.draft_text).toContain("A（按键解释待验证");
  expect(one?.draft_text).toContain("进度");
  expect(one?.draft_text).toContain("候选胜利条件");
  expect(one?.draft_text).not.toContain("选择项");
  expect(two?.draft_text).toContain("选择项");
  expect(two?.draft_text).not.toContain("进度");
  expect(two?.draft_text).not.toContain("候选胜利条件");
  expect(
    one?.statements
      .filter((statement) => statement.annotation_ids.length > 0)
      .every(
        (statement) =>
          statement.basis === "caller-interpretation" &&
          statement.verification === "unverified-meaning",
      ),
  ).toBe(true);
  const ids = new Set(report.mechanic_graph.nodes.map((item) => item.id));
  for (const draft of report.game_drafts)
    for (const statement of draft.statements)
      for (const id of statement.mechanic_node_ids)
        expect(ids.has(id)).toBe(true);
  expect(
    report.state_variables.every((variable) => variable.semantic_role === null),
  ).toBe(true);
});

it("preserves explicit empty game scopes instead of inventing a game", () => {
  const report = projectCartridgeGameplay(source(), evidenceId, []);
  expect(report.game_drafts).toEqual([]);
  expect(report.mechanic_graph.nodes.length).toBeGreaterThan(0);
  expect(report.coverage.whole_game_rules_complete).toBe(false);
});

it("binds control meanings to the exact sampled mask rather than the whole port read", () => {
  const selected = game("buttons", "load");
  selected.controls = [
    {
      id: "one",
      access_ref: inputRef,
      mask: 1,
      button: "A",
      description: "第一位的候选动作",
    },
    {
      id: "two",
      access_ref: inputRef,
      mask: 2,
      button: "B",
      description: "第二位的候选动作",
    },
    {
      id: "whole",
      access_ref: inputRef,
      mask: null,
      button: "整个输入",
      description: "未指定掩码",
    },
  ];
  const report = projectCartridgeGameplay(source(), evidenceId, [selected]);
  const linked = report.game_drafts[0]?.statements.find((statement) =>
    statement.mechanic_node_ids.includes("condition:/edges/input-branch:inc"),
  );
  expect(linked?.annotation_ids).toEqual(["one"]);
  expect(linked?.text).toContain("A（按键解释待验证");
  expect(linked?.text).not.toContain("B（");
  expect(linked?.text).not.toContain("整个输入");
});

it("keeps the missing-input-link question when only a caller control description exists", () => {
  const original = source();
  const disconnected: GameplaySource = {
    ...original,
    transfers: original.transfers.map((transfer) =>
      transfer.condition === null
        ? transfer
        : {
            ...transfer,
            condition: {
              ...transfer.condition,
              subjects: transfer.condition.subjects.filter(
                (subject) => subject.kind !== "input-read",
              ),
            },
          },
    ),
  };
  const selected = game("described", "load");
  selected.controls = [
    {
      id: "button",
      access_ref: inputRef,
      mask: 1,
      button: "A",
      description: "调用者提供的动作",
    },
  ];
  const report = projectCartridgeGameplay(disconnected, evidenceId, [selected]);
  expect(
    report.game_drafts[0]?.statements.some(
      (statement) => statement.topic === "controls",
    ),
  ).toBe(true);
  expect(report.game_drafts[0]?.unresolved_questions.join(" ")).toContain(
    "尚未证明输入读取",
  );
  expect(
    report.mechanic_graph.links.some((link) => link.kind === "condition-input"),
  ).toBe(false);
});

it("names a qualified trace D0 sample without promoting caller meanings or upper bus bits", () => {
  const original = source();
  const traced: GameplaySource = {
    ...original,
    operation: "trace_nes_code",
    input_bindings: [
      {
        access_ref: inputRef,
        model: "standard-controllers",
        port: 1,
        button: "A",
        mask: 1,
        qualification: "conditional-trace-sample",
        source_refs: ["/reads/controller/mapper_origins/0"],
      },
    ],
  };
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(traced, evidenceId),
  );
  expect(report.source.operation).toBe("trace_nes_code");
  const statement = report.game_drafts[0]?.statements.find((item) =>
    item.mechanic_node_ids.includes("condition:/edges/input-branch:inc"),
  );
  expect(statement?.text).toContain("A（标准手柄端口 1 的条件化追踪样本");
  expect(statement?.text).toContain("非实机观察");
  expect(statement?.basis).toBe("static-derivation");
  expect(statement?.source_refs).toContain(
    "/reads/controller/mapper_origins/0",
  );
  const upper: GameplaySource = {
    ...traced,
    transfers: traced.transfers.map((transfer) =>
      transfer.condition === null
        ? transfer
        : {
            ...transfer,
            condition: {
              ...transfer.condition,
              subjects: transfer.condition.subjects.map((subject) =>
                subject.kind === "input-read"
                  ? { ...subject, mask: 0x80 }
                  : subject,
              ),
            },
          },
    ),
  };
  const upperReport = projectCartridgeGameplay(upper, evidenceId);
  const upperStatement = upperReport.game_drafts[0]?.statements.find((item) =>
    item.mechanic_node_ids.includes("condition:/edges/input-branch:inc"),
  );
  expect(upperStatement?.text).not.toContain("A（标准手柄");
  expect(upperStatement?.text).toContain("测试掩码 $80");
  expect(report.coverage.whole_game_rules_complete).toBe(false);
});

it("keeps a conditional button identity separate from a differing caller label", () => {
  const original = source();
  const traced: GameplaySource = {
    ...original,
    operation: "trace_nes_code",
    input_bindings: [
      {
        access_ref: inputRef,
        model: "standard-controllers",
        port: 1,
        button: "A",
        mask: 1,
        qualification: "conditional-trace-sample",
        source_refs: [inputRef],
      },
    ],
  };
  const selected = game("described", "load");
  selected.controls = [
    {
      id: "button",
      access_ref: inputRef,
      mask: 1,
      button: "B",
      description: "待复核的按钮说明",
    },
  ];
  const report = projectCartridgeGameplay(traced, evidenceId, [selected]);
  const statement = report.game_drafts[0]?.statements.find((item) =>
    item.mechanic_node_ids.includes("condition:/edges/input-branch:inc"),
  );
  expect(statement?.text).toContain("A（标准手柄");
  expect(statement?.text).toContain("调用者称为 B（按键解释待验证）");
  expect(statement?.verification).toBe("unverified-meaning");
  expect(() =>
    projectCartridgeGameplay(
      { ...traced, operation: "discover_nes_code" },
      evidenceId,
    ),
  ).toThrow("Inconsistent gameplay input binding");
});
