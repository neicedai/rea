import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayStoredGateOwners } from "./gameplayStoredGateOwners.js";
import {
  GameplayExitConsequenceIndex,
  type GameplayExitConsequenceProjection,
} from "./gameplayExitConsequences.js";

type Query = GameplayPlayGuideOwnerQuery;
type Context = {
  index: Query["index"];
  scope: Query["scope"];
  labels: Query["labels"];
  frontiers: Query["control_target_frontiers"];
  allocation: GameplayAllocation | undefined;
  consequences: GameplayExitConsequenceIndex;
};

/** Each scoped interpretation owns its reverse index and per-rule results for this reading pass. */
export class GameplayExitConsequenceViews {
  private readonly contexts: Context[] = [];
  constructor(
    private readonly gates: GameplayStoredGateOwners,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(256, "exit-consequence-contexts");
  }
  get(query: Query): GameplayExitConsequenceProjection | null {
    const rule = query.index.rules.get(query.owner.condition_ref);
    if (rule === undefined) return null;
    const allocation =
      this.allocation ?? query.allocation ?? query.labels.allocation;
    if (this.allocation === undefined && this.contexts.length === 0)
      allocation?.reserve(256, "exit-consequence-contexts");
    let context = this.contexts.find(
      (candidate) =>
        candidate.index === query.index &&
        candidate.scope === query.scope &&
        candidate.labels === query.labels &&
        candidate.frontiers === query.control_target_frontiers &&
        candidate.allocation === allocation,
    );
    if (context === undefined) {
      allocation?.reserve(384, "exit-consequence-context");
      context = {
        index: query.index,
        scope: query.scope,
        labels: query.labels,
        frontiers: query.control_target_frontiers,
        allocation,
        consequences: new GameplayExitConsequenceIndex(
          { ...query, allocation },
          this.gates,
        ),
      };
      this.contexts.push(context);
    }
    return context.consequences.get(rule);
  }
}
