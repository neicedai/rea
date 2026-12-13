import type { GameplaySource } from "./cartridgeGameplay.js";
import type {
  GameplayDraft,
  GameplayStatement,
} from "./gameplayExplanation.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayPlayGuideQuery,
  GameplayPlayGuideIndex,
} from "./gameplayPlayGuideTypes.js";
import type {
  GameplayVerificationRoute,
  GameplayVerificationRouteView,
} from "./gameplayVerificationRoutes.js";
import type { GameplayExplanationEntry } from "./gameplayExplanationEntries.js";
import type { GameplayStateBehaviors } from "./gameplayStateBehaviors.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";
import type { GameplayVerificationTask } from "./gameplayVerificationTaskContract.js";
import type { GameplayInputRoleClue } from "./gameplayInputRoleClues.js";
import type { GameplaySourceInputRoute } from "./gameplaySourceInputRoutes.js";
import type { GameplayStateUseClue } from "./gameplayStateUseClues.js";
import type { GameplayInputStateUse } from "./gameplayInputStateUses.js";
import type { GameplayInputConditionPattern } from "./gameplayInputConditionPatterns.js";
import type { GameplayStateConditionChange } from "./gameplayStateConditionChanges.js";

/** Private products of one guide preparation, sharing their original fact and task owners. */
export type GameplayDraftReading = Readonly<{
  query: GameplayPlayGuideQuery;
  index: GameplayPlayGuideIndex;
  routes: readonly GameplayVerificationRoute[];
  input_clues: readonly GameplayInputRoleClue[];
  source_input_routes: readonly GameplaySourceInputRoute[];
  explanation_entries: readonly GameplayExplanationEntry[];
  state_use_clues: readonly GameplayStateUseClue[];
  input_state_uses: readonly GameplayInputStateUse[];
  input_condition_patterns: readonly GameplayInputConditionPattern[];
  state_condition_changes: readonly GameplayStateConditionChange[];
  behaviors: GameplayStateBehaviors;
  input_data_routes: readonly GameplayInputDataRoute[];
  views: readonly GameplayVerificationRouteView[];
  tasks: readonly GameplayVerificationTask[];
}>;
type Owner = {
  source: GameplaySource;
  reading: GameplayDraftReading;
  source_identity: GameplayPlayGuideQuery["clues"]["source"];
  scope: GameplayPlayGuideQuery["scope"];
  labels: GameplayPlayGuideQuery["labels"];
  scope_ids: GameplayDraft["scope_point_ids"];
  scope_values: readonly string[];
  statements: GameplayStatement[];
  statement_values: readonly GameplayStatement[];
  tasks: GameplayVerificationTask[];
  task_values: readonly GameplayVerificationTask[];
};
let owners: WeakMap<GameplayDraft, Owner> | undefined;
function sameItems<T>(
  current: readonly T[],
  original: readonly T[],
  policy: GameplayAllocation | undefined,
): boolean {
  if (current.length !== original.length) return false;
  for (let index = 0; index < current.length; index++) {
    if ((index & 127) === 0) policy?.reserve(0, "draft-reading-identity");
    if (current[index] !== original[index]) return false;
  }
  return true;
}
function sameScope(
  points: readonly string[],
  scope: ReadonlySet<string>,
  policy: GameplayAllocation | undefined,
) {
  if (points.length !== scope.size) return false;
  let index = 0;
  for (const point of scope) {
    if ((index & 127) === 0) policy?.reserve(0, "draft-reading-identity");
    if (points[index++] !== point) return false;
  }
  return true;
}
function frameMatches(
  draft: GameplayDraft,
  reading: GameplayDraftReading,
  policy: GameplayAllocation | undefined,
) {
  return (
    draft.statements === reading.query.statements &&
    draft.verification_tasks === reading.tasks &&
    sameScope(draft.scope_point_ids, reading.query.scope, policy)
  );
}

/** Register the original canonical draft, without freezing any raw or canonical input. */
export function registerGameplayDraftReading(
  draft: GameplayDraft,
  source: GameplaySource,
  reading: GameplayDraftReading,
  allocation?: GameplayAllocation,
): void {
  const policy =
    allocation ?? reading.query.allocation ?? reading.query.labels.allocation;
  policy?.reserve(
    1536 +
      (draft.scope_point_ids.length +
        draft.statements.length +
        draft.verification_tasks.length) *
        128,
    "draft-reading-owner",
  );
  if (!frameMatches(draft, reading, policy))
    throw new TypeError(
      "Draft reading must retain its original canonical scope and lists",
    );
  owners ??= new WeakMap();
  owners.set(draft, {
    source,
    reading,
    source_identity: reading.query.clues.source,
    scope: reading.query.scope,
    labels: reading.query.labels,
    scope_ids: draft.scope_point_ids,
    scope_values: Object.freeze([...draft.scope_point_ids]),
    statements: draft.statements,
    statement_values: Object.freeze([...draft.statements]),
    tasks: draft.verification_tasks,
    task_values: Object.freeze([...draft.verification_tasks]),
  });
}

/** A copied, reparsed or foreign-source draft never borrows another preparation's reading. */
export function gameplayDraftReading(
  draft: GameplayDraft,
  source: GameplaySource,
  allocation?: GameplayAllocation,
): GameplayDraftReading | null {
  const owner = owners?.get(draft);
  if (owner === undefined || owner.source !== source) return null;
  const reading = owner.reading,
    query = reading.query,
    policy = allocation ?? query.allocation ?? query.labels.allocation;
  policy?.reserve(128, "draft-reading-identity");
  if (
    query.scope !== owner.scope ||
    query.labels !== owner.labels ||
    query.clues.source !== owner.source_identity ||
    reading.index.source !== owner.source_identity ||
    draft.scope_point_ids !== owner.scope_ids ||
    draft.statements !== owner.statements ||
    draft.verification_tasks !== owner.tasks ||
    !frameMatches(draft, reading, policy) ||
    !sameItems(draft.scope_point_ids, owner.scope_values, policy) ||
    !sameItems(draft.statements, owner.statement_values, policy) ||
    !sameItems(draft.verification_tasks, owner.task_values, policy)
  )
    return null;
  return reading;
}
