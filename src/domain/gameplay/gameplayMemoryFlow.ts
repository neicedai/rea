import { z } from "zod";
import type {
  GameplayConditionSubject,
  GameplayInputStateLink,
  GameplaySource,
  CartridgeGameplayReport,
} from "./cartridgeGameplay.js";

const reference = z.string().startsWith("/");
const memoryFlowFields = {
  address: z.number().int().min(0).max(0xffffff),
  write_ref: reference,
  write_point_id: z.string().min(1),
  read_ref: reference,
  read_point_id: z.string().min(1),
  source_refs: z.array(reference).min(1),
};
/** Exact event pairs retain their platform's actual proof, never a cell alias. */
export const gameplayMemoryFlowSchema = z.discriminatedUnion("qualification", [
  z.strictObject({
    ...memoryFlowFields,
    space: z.literal("nes-ram"),
    qualification: z.literal("conditional-trace-last-writer"),
  }),
  z.strictObject({
    ...memoryFlowFields,
    space: z.literal("snes-wram"),
    qualification: z.literal("local-path-last-writer"),
  }),
  z.strictObject({
    ...memoryFlowFields,
    space: z.literal("snes-wram"),
    qualification: z.literal("local-join-last-writer"),
  }),
]);
export type GameplayMemoryFlow = z.infer<typeof gameplayMemoryFlowSchema>;

/** A writer qualification belongs to one source operation and memory model. */
export function gameplayMemoryFlowSourceMatches(
  source: GameplaySource,
  flow: GameplayMemoryFlow,
): boolean {
  switch (flow.qualification) {
    case "conditional-trace-last-writer":
      return (
        source.operation === "trace_nes_code" &&
        source.platform === "nes" &&
        flow.space === "nes-ram"
      );
    case "local-path-last-writer":
    case "local-join-last-writer":
      return (
        source.operation === "discover_snes_code" &&
        source.platform === "snes" &&
        flow.space === "snes-wram"
      );
  }
}

/** SFC paths and unanimous joins compose without becoming a conditional NES trace. */
export function combineGameplayMemoryFlowQualifications(
  left: GameplayMemoryFlow["qualification"] | null,
  right: GameplayMemoryFlow["qualification"],
): GameplayMemoryFlow["qualification"] | null {
  if (left === null) return right;
  if (left === right) return left;
  return left !== "conditional-trace-last-writer" &&
    right !== "conditional-trace-last-writer"
    ? "local-join-last-writer"
    : null;
}

const qualificationText = {
  "conditional-trace-last-writer": "本次条件化追踪",
  "local-path-last-writer": "本次局部发现路径",
  "local-join-last-writer": "本次局部发现保留的全部汇合来路",
} satisfies Record<GameplayMemoryFlow["qualification"], string>;

export function gameplayMemoryFlowQualificationText(
  qualification: GameplayMemoryFlow["qualification"],
): string {
  return qualificationText[qualification];
}

/** A condition must name this actual read, not a cell alias or the branch point. */
export function gameplayFlowReadMatchesSubject(
  flow: GameplayMemoryFlow,
  subject: GameplayConditionSubject,
): boolean {
  return (
    subject.kind === "state-variable" &&
    subject.relation === "actual-read" &&
    subject.access_ref === flow.read_ref &&
    subject.at_point_id === flow.read_point_id &&
    subject.space === flow.space &&
    subject.address === flow.address
  );
}

/** One shared boundary for result identities used by an exact, scoped actual-read condition. */
export function gameplayConditionFlowUses(query: {
  rule: CartridgeGameplayReport["conditional_rules"][number];
  flows: readonly GameplayMemoryFlow[];
  scope: ReadonlySet<string>;
}) {
  if (
    query.rule.admission !== "followed" ||
    !query.scope.has(query.rule.branch.id)
  )
    return [];
  return query.flows.flatMap((flow) => {
    if (
      !query.scope.has(flow.read_point_id) ||
      !query.scope.has(flow.write_point_id)
    )
      return [];
    const subjects = query.rule.condition.subjects.filter((subject) =>
        gameplayFlowReadMatchesSubject(flow, subject),
      ),
      used_mask = subjects.reduce(
        (mask, subject) => mask | (subject.mask ?? 255),
        0,
      );
    return used_mask === 0 ? [] : [{ flow, subjects, used_mask }];
  });
}

/** Project copied input bits onto this exact RAM read's use in one condition. */
export function gameplayInputFlowMask(
  input: GameplayInputStateLink,
  flow: GameplayMemoryFlow,
  subjects: readonly GameplayConditionSubject[],
): { mask: number | null } | null {
  if (
    input.write_ref !== flow.write_ref ||
    input.write_point_id !== flow.write_point_id ||
    input.space !== flow.space ||
    input.address !== flow.address
  )
    return null;
  let used = 0;
  let wholeByte = false;
  for (const subject of subjects) {
    if (!gameplayFlowReadMatchesSubject(flow, subject)) continue;
    used |= subject.mask ?? 255;
    wholeByte ||= subject.mask === null;
  }
  const mask = (input.mask ?? 255) & used;
  return mask === 0
    ? null
    : { mask: input.mask === null && wholeByte ? null : mask };
}
