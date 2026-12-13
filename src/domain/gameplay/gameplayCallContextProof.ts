import type {
  CartridgeGameplayReport,
  GameplayEffect,
} from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";
import type {
  GameplayRegionCallContext,
  SnesGameplayCallExit,
} from "./gameplayCallContext.js";
type Rule = CartridgeGameplayReport["conditional_rules"][number];

/** Region visitation owns the selected exit; source closure alternatives grant no traversal. */
class GameplayCallContextProofIndex {
  private readonly positions: ReadonlyMap<string, number>;
  private readonly contexts: readonly GameplayRegionCallContext[];
  private readonly selected: ReadonlyMap<
    GameplayRegionCallContext,
    SnesGameplayCallExit
  >;
  constructor(
    rule: Rule,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      512 +
        rule.region.point_ids.length * 128 +
        (rule.region.call_contexts?.length ?? 0) * 128,
      "gameplay-call-context-visitation-index",
    );
    const positions = new Map<string, number>(),
      selected = new Map<GameplayRegionCallContext, SnesGameplayCallExit>();
    for (const [index, id] of rule.region.point_ids.entries()) {
      if (positions.has(id))
        throw new TypeError("Call-region visitation must retain unique points");
      positions.set(id, index);
    }
    this.positions = positions;
    this.contexts = rule.region.call_contexts ?? [];
    for (const context of this.contexts) {
      const call = positions.get(context.call_point_id);
      if (call === undefined)
        throw new TypeError("A call proof must identify a visited region call");
      const exit = this.selectExit(context);
      if (exit !== undefined) selected.set(context, exit);
      if (
        exit !== undefined &&
        (positions.get(exit.return_point_id) === undefined ||
          positions.get(exit.return_point_id)! <= call)
      )
        throw new TypeError(
          "A selected call exit must be traversed after its original region call",
        );
    }
    this.selected = selected;
  }
  private selectExit(
    context: GameplayRegionCallContext,
  ): SnesGameplayCallExit | undefined {
    if (
      context.qualification === "conditional-trace-call-return" ||
      context.traversed_return_edge_ref === undefined
    )
      return undefined;
    const exit = context.returns.find(
      (item) => item.return_edge_ref === context.traversed_return_edge_ref,
    );
    if (exit === undefined)
      throw new TypeError(
        "A selected call exit must belong to its original owner",
      );
    return exit;
  }
  *references(position = Infinity): Generator<string> {
    for (const context of this.contexts) {
      if (this.positions.get(context.call_point_id)! > position) continue;
      const selected = this.selected.get(context),
        proof =
          selected !== undefined &&
          this.positions.get(selected.return_point_id)! <= position
            ? selected.source_refs
            : context.source_refs;
      this.allocation?.reserve(64, "gameplay-call-context-effect-proof");
      yield* proof;
    }
  }
  *referencesBefore(point: string): Generator<string> {
    const position = this.positions.get(point);
    if (position === undefined)
      throw new TypeError("A conditional effect must belong to its region");
    yield* this.references(position);
  }
}
/** Canonical rule text uses actual selected return proof, or explicitly qualified closure evidence. */
export function* gameplayCallContextReferences(
  rule: Rule,
  allocation?: GameplayAllocation,
): Generator<string> {
  if ((rule.region.call_contexts?.length ?? 0) === 0) return;
  yield* new GameplayCallContextProofIndex(rule, allocation).references();
}
export function gameplayCallContextText(
  rule: Rule,
  allocation?: GameplayAllocation,
): string {
  const contexts = rule.region.call_contexts;
  if (contexts === undefined || contexts.length === 0) return "";
  allocation?.reserve(
    256 + contexts.length * 128,
    "gameplay-call-context-text-items",
  );
  const text = gameplayText(allocation, "gameplay-call-context-text"),
    nes = contexts.every(
      (context) => context.qualification === "conditional-trace-call-return",
    );
  if (nes)
    return text`调用关联仅限本次条件化追踪：所列调用以两字节栈写入及实际返回读取的来源证明匹配；${gameplayJoin(
      allocation,
      "gameplay-call-context-list",
      contexts.map((context) =>
        context.qualification === "conditional-trace-call-return"
          ? text`调用 ${context.call_ref}，返回 ${context.return_ref}`
          : "",
      ),
      "；",
    )}。它们支持所列路径关联，不证明完整子程序行为或按键的反事实作用。`;
  return text`调用关联仅限本次局部发现路径：原始受保护的物理 WRAM 栈帧及返回字节来源支持所列调用；${gameplayJoin(
    allocation,
    "gameplay-call-context-list",
    contexts.map((context) => {
      if (context.qualification === "conditional-trace-call-return")
        return text`调用 ${context.call_ref}，返回 ${context.return_ref}`;
      const exit =
        context.traversed_return_edge_ref === undefined
          ? undefined
          : context.returns.find(
              (item) =>
                item.return_edge_ref === context.traversed_return_edge_ref,
            );
      return exit === undefined
        ? text`调用 ${context.call_ref}（${context.call_kind === "JSR" ? "两" : "三"}字节压栈；${context.returns.length} 个匹配返回仅作进入资格，本区域尚未经过返回）`
        : text`调用 ${context.call_ref}（${context.call_kind === "JSR" ? "两" : "三"}字节压栈），本区域经过返回 ${exit.return_ref}（${exit.return_edge_ref}）`;
    }),
    "；",
  )}。它们支持本次局部路径上的条件与更新关联，不证明完整子程序行为、完整玩法或按键的反事实作用。`;
}
/** Keep each condition/effect link's proof inside its own visited path prefix. */
export function gameplayConditionalEffectReferences(
  rule: Rule,
  allocation?: GameplayAllocation,
): (effect: GameplayEffect) => string[] {
  allocation?.reserve(128, "gameplay-conditional-effect-proof-owner");
  const calls =
    rule.effects.length === 0 || (rule.region.call_contexts?.length ?? 0) === 0
      ? null
      : new GameplayCallContextProofIndex(rule, allocation);
  return (effect) =>
    calls === null
      ? [rule.edge_ref, effect.point.analysis_ref]
      : gameplayReferences(
          allocation,
          "gameplay-call-context-effect-link",
          [rule.edge_ref, effect.point.analysis_ref],
          calls.referencesBefore(effect.point.id),
        );
}
