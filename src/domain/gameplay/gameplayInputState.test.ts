import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type GameplayAccess,
  type GameplayInputStateLink,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const inputRef = "/instructions/0/data_reads/0";
const writeRef = "/instructions/2/writes/0";
const evidenceId = `ev_${"a".repeat(64)}`;
function source(mask: number | null = 1): GameplaySource {
  const read: GameplayAccess = {
    id: "read",
    point_id: "input",
    kind: "read",
    space: "io",
    address: 0x4016,
    cpu_address: 0x4016,
    value: null,
    bits: null,
    purpose: "data",
    source_ref: inputRef,
  };
  const write: GameplayAccess = {
    id: "write",
    point_id: "store",
    kind: "write",
    space: "nes-ram",
    address: 2,
    cpu_address: 0x802,
    value: null,
    bits: null,
    purpose: "data",
    source_ref: writeRef,
  };
  const common = {
    input_ref: inputRef,
    input_point_id: "input",
    write_ref: writeRef,
    write_point_id: "store",
    space: "nes-ram" as const,
    address: 2,
    source_refs: [inputRef, "/instructions/1", writeRef],
  };
  const link: GameplayInputStateLink =
    mask === null
      ? { ...common, relation: "local-copy", mask: null }
      : { ...common, relation: "local-masked-copy", mask };
  return {
    platform: "nes",
    operation: "trace_nes_code",
    artifact: { path: "/authored.nes", sha256: "b".repeat(64) },
    status: "derived",
    termination: "unsupported-opcode",
    entries: [{ address: 0x8000, point_id: "input", source_ref: "/entry" }],
    nodes: [read, write].map((access, index) => ({
      point: {
        id: access.point_id,
        kind: "instruction",
        address: 0x8000 + index * 5,
        mnemonic: index === 0 ? "LDA" : "STA",
        file_offsets: [16 + index * 5],
        analysis_ref: `/instructions/${index * 2}`,
        context_ref: `/instructions/${index * 2}/context`,
        instruction_ref: `/instructions/${index * 2}`,
      },
      accesses: [access],
      width_bits: 8,
      input_candidates: index === 0 ? [access.id] : [],
    })),
    transfers: [
      {
        id: "next",
        from: "input",
        to: "store",
        target_address: 0x8005,
        kind: "sequential",
        indirect: false,
        admission: "followed",
        condition: null,
        source_ref: "/edges/0",
        unresolved_reason: null,
      },
    ],
    input_state_links: [link],
    state_change_facts: [
      {
        point_id: "store",
        operand_reads: null,
        writes: [
          {
            write_ref: writeRef,
            byte_position: 0,
            phase: "store",
            certainty: "definite",
          },
        ],
        source_refs: ["/instructions/2", writeRef],
      },
    ],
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
    frontier_refs: [],
    pending_refs: [],
    limitations: [],
  };
}
const game = (entry = "input"): GameplayGameInput => ({
  id: "selected",
  title: "候选游戏",
  entry_point_ids: [entry],
  controls: [],
  variables: [],
  outcomes: [],
  objective: null,
});

it("explains a masked input write without a conditional rule and keeps a concrete write event in the graph", () => {
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source(), evidenceId),
  );
  expect(report.conditional_rules).toEqual([]);
  expect(report.game_drafts[0]?.draft_text).toContain(
    "输入状态写入：A（标准手柄端口 1",
  );
  const statement = report.game_drafts[0]!.statements[0]!;
  expect(statement.text).toContain("按掩码 $1 处理后写入 RAM[$2]");
  expect(statement).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
  });
  expect(statement.source_refs).toEqual(
    expect.arrayContaining([inputRef, writeRef]),
  );
  expect(report.mechanic_graph.links).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: `input:${inputRef}`,
        to: `memory-write:${writeRef}`,
        kind: "input-state-write",
        relation: "local-masked-copy",
        mask: 1,
      }),
      expect.objectContaining({
        from: `memory-write:${writeRef}`,
        to: "variable:nes-ram:2",
        kind: "state-write",
        relation: "physical-write",
      }),
    ]),
  );
  const ids = new Set(report.mechanic_graph.nodes.map((node) => node.id));
  for (const id of statement.mechanic_node_ids)
    expect(ids.has(id), id).toBe(true);
  expect(report.state_variables[0]?.semantic_role).toBeNull();
});

it("keeps control and state meanings scoped without borrowing a D0 name for a whole-byte copy", () => {
  const selected = game();
  selected.controls = [
    {
      id: "action",
      access_ref: inputRef,
      mask: 1,
      button: "动作键",
      description: "候选操作",
    },
  ];
  selected.variables = [
    {
      id: "state",
      space: "nes-ram",
      address: 2,
      label: "动作状态",
      description: "候选含义",
      at_point_ids: ["store"],
    },
  ];
  const named = projectCartridgeGameplay(source(), evidenceId, [selected]);
  expect(named.game_drafts[0]?.statements[0]).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
    annotation_ids: ["action", "state"],
  });
  const copied = projectCartridgeGameplay(source(null), evidenceId, [selected]);
  const statement = copied.game_drafts[0]!.statements[0]!;
  expect(statement.text).toContain("经局部复制后写入");
  expect(statement.text).not.toContain("标准手柄");
  expect(statement.annotation_ids).toEqual(["state"]);
  const later = projectCartridgeGameplay(source(), evidenceId, [game("store")]);
  const laterDraft = later.game_drafts[0]!;
  expect(laterDraft.statements[0]).toMatchObject({
    topic: "state",
    annotation_ids: [],
    basis: "static-derivation",
  });
  for (const statement of laterDraft.statements)
    expect(statement).toMatchObject({
      topic: "state",
      annotation_ids: [],
      basis: "static-derivation",
    });
  expect(laterDraft.state_summaries).toMatchObject([
    {
      space: "nes-ram",
      address: 2,
      read_refs: [],
      write_refs: [writeRef],
      meanings: [],
    },
  ]);
  expect(later.game_drafts[0]?.draft_text).not.toContain("经局部");
  expect(later.game_drafts[0]?.draft_text).not.toContain("动作状态");
  expect(later.game_drafts[0]?.draft_text).not.toContain("标准手柄");
});

it("rejects links to an unrelated input point, non-store effect, stack write or duplicate target byte", () => {
  const original = source();
  const link = original.input_state_links![0]!;
  const badPoint = {
    ...original,
    input_state_links: [{ ...link, input_point_id: "store" }],
  };
  const duplicate = { ...original, input_state_links: [link, link] };
  const changed = (
    mnemonic: string,
    purpose: GameplayAccess["purpose"],
  ): GameplaySource => ({
    ...original,
    nodes: original.nodes.map((node) =>
      node.point.id !== "store"
        ? node
        : {
            ...node,
            point: { ...node.point, mnemonic },
            accesses: node.accesses.map((access) => ({ ...access, purpose })),
          },
    ),
  });
  for (const invalid of [
    badPoint,
    duplicate,
    changed("INC", "data"),
    changed("STA", "stack"),
  ])
    // Exercise the input-link boundary without an independently invalidated
    // store-role annotation preempting that specific rejection.
    expect(() =>
      projectCartridgeGameplay(
        { ...invalid, state_change_facts: [] },
        evidenceId,
      ),
    ).toThrow("Inconsistent gameplay input-state link");
});
