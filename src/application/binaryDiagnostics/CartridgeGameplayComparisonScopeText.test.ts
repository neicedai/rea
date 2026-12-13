import { createHash } from "node:crypto";
import { beforeAll, expect, it } from "vitest";

import { nesTraceGameplayCartridge } from "../../../tests/fixtures/nesTraceGameplayCartridge.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import { cartridgeGameplayReportSchema } from "../../domain/gameplay/cartridgeGameplay.js";
import { cartridgeGameplayComparisonReportSchema } from "../../domain/gameplay/gameplayComparison.js";
import type { GameplayComparisonGameInput } from "../../domain/gameplay/gameplayComparisonGames.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function source(buttons: number | null) {
  const fixture = nesTraceGameplayCartridge("held-a"),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      {
        ...fixture.request,
        path: "/comparison-scope-text.nes",
        branch_choices:
          buttons === null
            ? [{ address: fixture.addresses.input_branch, taken: false }]
            : [],
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [buttons, null],
        },
      },
    ),
    report = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal conditional source fixture; caller gameplay meanings remain unverified.",
      ],
    }),
    parent = createEvidence(
      {
        path: report.artifact.path,
        sha256: report.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: report,
        confidence: "derived",
        limitations: report.limitations,
      },
    );
  return { parent, fixture, trace: derived.trace };
}
type Scenario = Awaited<ReturnType<typeof source>>;
let held: Scenario, released: Scenario;
beforeAll(async () => {
  [held, released] = await Promise.all([source(1), source(0)]);
});
function at(scenario: Scenario, address: number) {
  const instruction = scenario.trace.instructions.find(
    (item) => item.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing original scope-text instruction ${address}`);
  return instruction;
}
function selected(
  leftEntry: number,
  rightEntry: number,
): GameplayComparisonGameInput {
  const side = (index: number) => ({
    entry_point_ids: [`nes-trace:${index}`],
    controls: [],
    variables: [],
    outcomes: [],
    objective: null,
  });
  return {
    id: "explicit-game",
    title: "Explicitly selected game scopes",
    left: side(leftEntry),
    right: side(rightEntry),
  };
}
function compare(
  left: Evidence,
  right: Evidence,
  game: GameplayComparisonGameInput,
) {
  const result = compareCartridgeGameplayValidated({
    left,
    right,
    games: [game],
  });
  if (!result.ok) throw result.error;
  const report = cartridgeGameplayComparisonReportSchema.parse(
    result.value.normalized_result,
  );
  return { report, row: report.game_drafts![0]! };
}
function accessReport(parent: Evidence) {
  const result = analyzeCartridgeGameplayValidated({ source: parent });
  if (!result.ok) throw result.error;
  return cartridgeGameplayReportSchema.parse(result.value.normalized_result);
}
const wrapper = (text: string) => text.split("左侧玩法说明（来源")[0]!;

it("renders only the selected left input and branch while retaining the global two-sided bit difference outside a right return-only scope", () => {
  const input = at(held, held.fixture.addresses.input_read),
    rightReturn = at(released, released.fixture.addresses.return),
    game = selected(input.index, rightReturn.index),
    threshold = at(held, held.fixture.addresses.threshold_branch);
  game.left.outcomes.push({
    id: "finish",
    edge_ref: `/code_trace/instructions/${threshold.index}`,
    kind: "win",
    description: "CallerVictory is an unverified left candidate",
  });
  const { report, row } = compare(held.parent, released.parent, game),
    inputIndex = report.paired_events.findIndex(
      (event) => event.address === held.fixture.addresses.input_read,
    ),
    branchIndex = report.paired_events.findIndex(
      (event) => event.address === held.fixture.addresses.input_branch,
    ),
    pair = report.paired_events[inputIndex]!.accesses.find(
      (access) => access.left?.cpu_address === 0x4016,
    )!,
    text = wrapper(row.draft_text);
  expect(input.index).toBe(7);
  expect(rightReturn.index).toBe(10);
  expect(row.left.comparison.paired_event_indices).toEqual([
    inputIndex,
    branchIndex,
  ]);
  expect(row.right.comparison.paired_event_indices).toEqual([]);
  expect(pair).toMatchObject({
    common_known_mask: 1,
    differing_known_mask: 1,
    left: { bits: { known_mask: 1, value: 1 } },
    right: { bits: { known_mask: 1, value: 0 } },
  });
  expect(report.summary_text).toContain("其中差异位 $1");
  expect(text).toContain("仅左侧在本游戏范围内");
  expect(text).toContain("左侧：读取 io[$4016]");
  expect(text).toContain(
    "另一侧指令不在本游戏所选范围内，此处不作游戏内的双侧值比较",
  );
  expect(text).not.toContain("右侧：");
  expect(text).not.toContain("共同已知位掩码");
  expect(text).not.toContain("其中差异位");
  expect(row.left.draft.draft_text).toContain("CallerVictory");
  expect(row.right.draft.draft_text).not.toContain("CallerVictory");
  expect(row).toMatchObject({
    meaning_verification: "unverified",
    physical_gameplay_observed: false,
    whole_game_rules_complete: false,
  });
});

it("keeps mixed controller and caller-branch assumptions explicit in scoped prose and leaves both candidate outcomes unverified", async () => {
  const right = await source(null),
    game = selected(
      at(held, held.fixture.addresses.input_read).index,
      at(right, right.fixture.addresses.input_read).index,
    );
  for (const [which, scenario, kind] of [
    ["left", held, "win"],
    ["right", right, "loss"],
  ] as const)
    game[which].outcomes.push({
      id: "finish",
      edge_ref: `/code_trace/instructions/${at(scenario, scenario.fixture.addresses.threshold_branch).index}`,
      kind,
      description: `${which} caller candidate result`,
    });
  const { report, row } = compare(held.parent, right.parent, game),
    text = wrapper(row.draft_text),
    guard = report.paired_events.find(
      (event) => event.address === held.fixture.addresses.input_branch,
    )!.branch!;
  expect(report.assumptions.basis).toBe("mixed-assumptions");
  expect(guard.right?.condition?.outcome_basis).toBe("caller-branch-choice");
  expect(text).toContain("多项假设同时变化，不能将差异只归于按键");
  expect(text).toContain("调用者分支选择");
  expect(text).toContain("源条件推导");
  const input = report.paired_events
    .find((event) => event.address === held.fixture.addresses.input_read)!
    .accesses.find((access) => access.right?.cpu_address === 0x4016)!;
  expect(input.right?.value).toBeNull();
  expect(input.common_known_mask).toBe(0);
  for (const which of ["left", "right"] as const) {
    expect(
      row[which].draft.verification_tasks.some(
        (task) => task.target.type === "outcome-meaning",
      ),
    ).toBe(true);
    for (const candidate of row[which].draft.rule_summaries.flatMap(
      (rule) => rule.candidate_results,
    ))
      expect(candidate).toMatchObject({
        basis: "caller-interpretation",
        verification: "unverified-meaning",
      });
    expect(row[which].draft.meaning_verification).toBe("unverified");
  }
  expect(row.draft_text).toContain("不将候选结果升级为已确认的游戏规则");
});

it("does not reuse a left RAM label for the same numeric read reference that belongs to a right RTS stack access", () => {
  const leftUpdate = at(held, held.fixture.addresses.increment),
    game = selected(leftUpdate.index, released.trace.instructions[0]!.index),
    sharedRef = `/code_trace/instructions/${leftUpdate.index}/data_reads/0`,
    leftAccess = accessReport(held.parent).memory_accesses.find(
      (access) => access.source_ref === sharedRef,
    )!,
    rightAccess = accessReport(released.parent).memory_accesses.find(
      (access) => access.source_ref === sharedRef,
    )!;
  expect(leftAccess).toMatchObject({
    space: "nes-ram",
    address: 0,
    purpose: "data",
  });
  expect(rightAccess).toMatchObject({ space: "nes-ram", purpose: "stack" });
  expect(rightAccess.address).not.toBe(leftAccess.address);
  game.left.variables.push({
    id: "state",
    space: "nes-ram",
    address: 0,
    label: "LeftUpdateLabel",
    description: "Caller labels only this RAM update point",
    at_point_ids: [`nes-trace:${leftUpdate.index}`],
  });
  game.right.variables.push({
    id: "state",
    space: "nes-ram",
    address: 0,
    label: "RightSeedLabel",
    description: "Caller labels only this initial RAM write",
    at_point_ids: [
      `nes-trace:${at(released, released.fixture.addresses.counter_initialization).index}`,
    ],
  });
  const { row } = compare(held.parent, released.parent, game),
    text = wrapper(row.draft_text),
    rightText = row.draft_text.split("右侧玩法说明（来源")[1]!;
  expect(row.left.comparison.paired_event_indices).toEqual([]);
  expect(row.right.comparison.paired_event_indices.length).toBeGreaterThan(0);
  expect(text).toContain("仅右侧在本游戏范围内");
  expect(text).toContain("右侧：读取 io[$4016]");
  expect(text).not.toContain("左侧：读取");
  expect(text).not.toContain("共同已知位掩码");
  expect(row.left.draft.draft_text).toContain("LeftUpdateLabel");
  expect(rightText).toContain("RightSeedLabel");
  expect(rightText).not.toContain("LeftUpdateLabel");
  const rightMeaning = row.right.draft.statements.find(
    (statement) =>
      statement.annotation_ids.includes("state") &&
      statement.basis === "caller-interpretation",
  )!;
  expect(rightMeaning.source_refs).not.toContain(sharedRef);
});
