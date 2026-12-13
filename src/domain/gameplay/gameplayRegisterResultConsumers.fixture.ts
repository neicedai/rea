import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
  type CartridgeGameplayReport,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

export const evidence = `ev_${"d".repeat(64)}`;
export function project(
  source: GameplaySource,
  games?: readonly GameplayGameInput[],
) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
}
export function consumer(
  report: CartridgeGameplayReport,
  flag: "z" | "n" = "z",
) {
  const root = report.value_provenance!.conditions!.findLast(
    (root) => "register_result_id" in root && root.flag === flag,
  );
  if (root === undefined || !("register_result_id" in root))
    throw new Error("Missing final native register result root");
  const record = report.value_provenance!.register_results!.find(
    (record) => record.id === root.register_result_id,
  )!;
  const rule = report.conditional_rules.find(
    (rule) => rule.branch.id === root.point_id && rule.admission === "followed",
  )!;
  if (rule === undefined)
    throw new Error("Missing followed native result branch");
  const index = new GameplayCausalIndex(report),
    scope = new Set(report.points.map((point) => point.id));
  return {
    report,
    root,
    record,
    rule,
    index,
    scope,
    slice: index.slice(rule, scope),
  };
}
export async function sample(
  platform: "nes" | "snes",
  program: readonly number[],
  flag: "z" | "n" = "z",
) {
  const { source } =
    platform === "nes"
      ? await nesStateChangeFixture(program, "trace")
      : await snesStateChangeFixture(program);
  return { source, ...consumer(project(source), flag) };
}
export function conditionCard(
  sample: ReturnType<typeof consumer>,
  report = sample.report,
) {
  return report.game_drafts[0]!.rule_summaries.find(
    (item) =>
      item.relation === "condition" &&
      item.condition_ref === sample.rule.edge_ref,
  )!;
}

export function readAddresses(fixture: ReturnType<typeof consumer>) {
  return fixture.slice.value_nodes.flatMap((node) =>
    node.kind === "read"
      ? [fixture.index.accesses.get(node.read_ref)!.address]
      : [],
  );
}
