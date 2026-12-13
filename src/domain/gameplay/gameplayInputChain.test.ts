import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import type {
  GameplayGameInput,
  GameplayStatement,
} from "./gameplayExplanation.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
  gameplayVariableId,
} from "./gameplayMechanicGraph.js";

const evidenceId = `ev_${"a".repeat(64)}`;
const masked = [
  0xad, 0x16, 0x40, 0x29, 1, 0x8d, 2, 8, 0xa5, 2, 0xc9, 1, 0xf0, 1, 0xea, 2,
];
const chains = (statements: readonly GameplayStatement[]) =>
  statements.filter((statement) => statement.text.startsWith("输入状态传递链"));
const game = (entry: string): GameplayGameInput => ({
  id: "selected",
  title: "候选游戏",
  entry_point_ids: [entry],
  controls: [],
  variables: [],
  outcomes: [],
  objective: null,
});

/** A real source derivation with explicit held-input assumptions, never observed play. */
async function fixture(program: readonly number[]) {
  const rom = nesPpuFixture(program),
    path = "/synthetic/gameplay-input-chain.nes",
    { trace, header } = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [1, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        max_instructions: 64,
      },
    ),
    sourceReport = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header,
      code_trace: trace,
      limitations: ["Synthetic conditional source path, not observed play."],
    }),
    source = adaptNesTraceGameplaySource(sourceReport),
    project = (games?: readonly GameplayGameInput[]) =>
      cartridgeGameplayReportSchema.parse(
        projectCartridgeGameplay(source, evidenceId, games),
      );
  return { sourceReport, project, report: project() };
}

it("joins a mirrored input store to its exact actual read and branch with complete machine evidence", async () => {
  const { sourceReport, report } = await fixture(masked),
    input = report.input_state_links[0]!,
    flow = report.memory_flows[0]!,
    rule = report.conditional_rules[0]!,
    statements = chains(report.game_drafts[0]!.statements);
  expect(statements).toHaveLength(1);
  expect(input).toMatchObject({
    space: "nes-ram",
    address: 2,
    relation: "local-masked-copy",
    mask: 1,
  });
  expect(
    report.memory_accesses.find(
      (access) => access.source_ref === input.write_ref,
    ),
  ).toMatchObject({ cpu_address: 0x802, address: 2 });
  expect(flow).toMatchObject({
    write_ref: input.write_ref,
    write_point_id: input.write_point_id,
    address: 2,
  });
  expect(rule.condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      relation: "actual-read",
      access_ref: flow.read_ref,
      at_point_id: flow.read_point_id,
    }),
  );
  const chain = statements[0]!;
  expect(chain).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
  });
  expect(chain.text).toContain("非实机观察");
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([
      input.input_ref,
      input.write_ref,
      flow.read_ref,
      rule.edge_ref,
      ...rule.condition.producer_refs,
      ...rule.condition.predicate_refs,
    ]),
  );
  expect(chain.mechanic_node_ids).toEqual(
    expect.arrayContaining([
      gameplayInputId(input.input_ref),
      gameplayMemoryWriteId(input.write_ref),
      gameplayMemoryReadId(flow.read_ref),
      gameplayRuleId(rule.edge_ref),
      gameplayVariableId("nes-ram", 2),
    ]),
  );
  const nodes = new Set(report.mechanic_graph.nodes.map((node) => node.id));
  for (const id of chain.mechanic_node_ids)
    expect(nodes.has(id), id).toBe(true);
  for (const ref of chain.source_refs) {
    let value: unknown = sourceReport;
    for (const part of ref.slice(1).split("/"))
      value = (value as Record<string, unknown>)[part];
    expect(value, ref).not.toBeUndefined();
  }
});

it("names only the proved condition bits while leaving the original whole-byte copy unnamed", async () => {
  for (const narrowed of [false, true]) {
    const { project, report } = await fixture([
        0xad,
        0x16,
        0x40,
        0x8d,
        2,
        8,
        0xa5,
        2,
        ...(narrowed ? [0x29, 1, 0xc9, 1, 0xf0] : [0xd0]),
        1,
        0xea,
        2,
      ]),
      input = report.input_state_links[0]!,
      selected = game(input.input_point_id);
    selected.controls.push({
      id: "action",
      access_ref: input.input_ref,
      mask: 1,
      button: "动作键",
      description: "调用者候选动作",
    });
    const named = project([selected]),
      statements = named.game_drafts[0]!.statements,
      original = statements.find((statement) =>
        statement.text.startsWith("输入状态写入"),
      )!,
      chain = chains(statements)[0]!;
    expect(input).toMatchObject({ relation: "local-copy", mask: null });
    expect(original.text).not.toContain("标准手柄");
    expect(original.text).not.toContain("动作键");
    expect(original.annotation_ids).toEqual([]);
    expect(chain).toBeDefined();
    if (narrowed) {
      expect(chain.text).toContain(
        "其中，与此判断有关的输入位来自 A（标准手柄",
      );
      expect(chain.text).toContain("调用者称为 动作键");
      expect(chain).toMatchObject({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
        annotation_ids: ["action"],
      });
    } else {
      expect(chain.text).not.toContain("标准手柄");
      expect(chain.text).not.toContain("动作键");
      expect(chain.annotation_ids).toEqual([]);
    }
  }
});

it("keeps input writes and state flows but rejects input influence when the condition uses disjoint bits", async () => {
  for (const suffix of [
    [0x30, 1, 0xea, 2],
    [0x29, 0x80, 0xf0, 1, 0xea, 2],
  ]) {
    const { report } = await fixture([
      0xad,
      0x16,
      0x40,
      0x29,
      1,
      0x85,
      2,
      0xa5,
      2,
      ...suffix,
    ]);
    expect(report.input_state_links).toHaveLength(1);
    expect(report.memory_flows).toHaveLength(1);
    const statements = report.game_drafts[0]!.statements;
    expect(chains(statements)).toEqual([]);
    expect(
      statements.some((statement) => statement.text.startsWith("输入状态写入")),
    ).toBe(true);
    expect(
      statements.some((statement) => statement.text.startsWith("状态传递链")),
    ).toBe(true);
  }
});

it("requires the original input point inside the selected scope even when its write and read are reachable", async () => {
  const { report, project } = await fixture(masked),
    input = report.input_state_links[0]!,
    flow = report.memory_flows[0]!;
  for (const entry of [input.write_point_id, flow.read_point_id]) {
    const draft = project([game(entry)]).game_drafts[0]!;
    expect(draft.scope_point_ids).not.toContain(input.input_point_id);
    expect(chains(draft.statements)).toEqual([]);
    expect(
      draft.statements.some((statement) =>
        statement.text.startsWith("输入状态写入"),
      ),
    ).toBe(false);
  }
});

it("does not join an input store to a later same-value constant overwrite of the same cell", async () => {
  const { report } = await fixture([
      0xad, 0x16, 0x40, 0x29, 1, 0x85, 2, 0xa9, 1, 0x85, 2, 0xa5, 2, 0xc9, 1,
      0xf0, 1, 0xea, 2,
    ]),
    input = report.input_state_links[0]!,
    writes = report.memory_accesses.filter(
      (access) => access.kind === "write" && access.address === 2,
    );
  expect(writes.map((write) => write.value)).toEqual([1, 1]);
  expect(report.input_state_links).toHaveLength(1);
  expect(report.memory_flows).toMatchObject([
    { write_ref: writes[1]!.source_ref, address: 2 },
  ]);
  expect(report.memory_flows[0]!.write_ref).not.toBe(input.write_ref);
  expect(chains(report.game_drafts[0]!.statements)).toEqual([]);
});

it("retains every legal caller outcome on the same followed edge without promoting their meaning", async () => {
  const { report, project } = await fixture(masked),
    input = report.input_state_links[0]!,
    rule = report.conditional_rules[0]!,
    selected = game(input.input_point_id);
  expect(rule.admission).toBe("followed");
  selected.outcomes.push(
    {
      id: "win",
      edge_ref: rule.edge_ref,
      kind: "win",
      description: "候选通关",
    },
    {
      id: "advance",
      edge_ref: rule.edge_ref,
      kind: "progression",
      description: "候选进入下一轮",
    },
  );
  const statements = chains(project([selected]).game_drafts[0]!.statements);
  expect(statements).toHaveLength(1);
  expect(statements[0]).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
    annotation_ids: ["win", "advance"],
  });
  expect(statements[0]!.text).toContain("候选胜利：候选通关（待验证）");
  expect(statements[0]!.text).toContain(
    "候选进程推进：候选进入下一轮（待验证）",
  );
  expect(statements[0]!.source_refs).toContain(rule.edge_ref);
});
