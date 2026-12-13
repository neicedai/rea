import { beforeAll, expect, it } from "vitest";
import type {
  CartridgeGameplayReport,
  GameplaySource,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import {
  gameplayGameInputSchema,
  gameplayDraftSchema,
} from "./gameplayExplanation.js";
import type { GameplayGuardContinuation } from "./gameplayGuardContinuation.js";
import { GameplayGuardContextIndex } from "./gameplayGuardContext.js";
import { gameplayRuleSummaryIdentity } from "./gameplayRuleSummaryIdentity.js";
import { gameplayRuleSummaryContextRules } from "./gameplayRuleSummaryContextOwners.js";
import {
  projectCartridgeGameplay,
  projectCartridgeGameplayClues,
} from "./cartridgeGameplayProjection.js";
import { nesStateChangeFixture } from "./gameplayStateChanges.fixture.js";

type Rule = CartridgeGameplayReport["conditional_rules"][number];
let source: GameplaySource,
  rules: Rule[],
  packets: GameplayGuardContinuation[],
  scope: Set<string>;
beforeAll(async () => {
  const fixture = await nesStateChangeFixture(
    [
      0xa9, 0, 0x85, 0x10, 0xa9, 1, 0x85, 0x20, 0xa5, 0x20, 0xc9, 1, 0xd0, 0,
      0xea, 0xa9, 1, 0xd0, 0, 0xe6, 0x10, 0xa5, 0x10, 0xc9, 1, 0xf0, 0, 0xea,
      0x02,
    ],
    "trace",
  );
  source = fixture.source;
  const clues = projectCartridgeGameplayClues(source);
  rules = clues.conditional_rules;
  packets = clues.guard_continuations ?? [];
  scope = new Set(source.nodes.map((node) => node.point.id));
  expect(rules).toHaveLength(3);
  expect(packets).toHaveLength(2);
});
function index(
  continuations = packets,
  selectedScope: ReadonlySet<string> = scope,
  allocation?: GameplayAllocation,
) {
  return new GameplayGuardContextIndex({
    source,
    rules,
    continuations,
    scope: selectedScope,
    labels: labelIndex(undefined, new Map(), allocation),
    allocation,
  });
}

it("attaches historical path order to the actual update owner without expanding ownership or current state uses", () => {
  const report = projectCartridgeGameplay(source, `ev_${"b".repeat(64)}`),
    draft = gameplayDraftSchema.parse(report.game_drafts[0]),
    update = report.state_changes.find(
      (effect) => effect.operation === "increment",
    )!,
    current = rules[1]!,
    terminal = draft.rule_summaries.find(
      (summary) =>
        summary.relation === "state-update-chain" &&
        summary.condition_ref === rules[2]!.edge_ref,
    )!,
    historical = terminal.inputs_and_guards.filter(
      (part) => part.guard_path !== undefined,
    );
  expect(historical).toHaveLength(1);
  expect(historical[0]!.guard_path).toMatchObject({
    from_edge_ref: rules[0]!.edge_ref,
    to_edge_ref: current.edge_ref,
  });
  expect(historical[0]!.text).toContain(
    "不表示同时成立、持续有效或构成独占操作条件",
  );
  expect(historical[0]!.text).toContain(rules[0]!.branch.id);
  expect(historical[0]!.text).toContain(current.branch.id);
  expect(historical[0]!.statement_indices).toHaveLength(1);
  const canonical = draft.statements[historical[0]!.statement_indices[0]!]!;
  expect(canonical.guard_path).toEqual(historical[0]!.guard_path);
  expect(rules[0]!.effects).toEqual([]);
  expect(current.effects.map((effect) => effect.point.id)).toContain(
    update.point.id,
  );
  expect(
    gameplayRuleSummaryContextRules({
      rule: rules[2]!,
      guards: [rules[0]!, current],
      changes: [update],
    }),
  ).toEqual([current]);
  expect(
    draft.state_summaries.find((state) => state.address === 0x20)!
      .related_rules,
  ).not.toContainEqual({
    rule_summary_index: draft.rule_summaries.indexOf(terminal),
    roles: ["guard-value"],
  });
});

it("requires both exact endpoints and every corridor point inside the selected game scope", () => {
  const selected = packets[0]!;
  for (const missing of [
    rules[0]!.branch.id,
    rules[1]!.branch.id,
    selected.corridor_point_ids[0]!,
  ]) {
    const limited = new Set(scope);
    limited.delete(missing);
    expect(index([selected], limited).forRules([rules[1]!]).statements).toEqual(
      [],
    );
  }
  expect(() => index().forRules([{ ...rules[1]! }])).toThrow(
    /original rule object/u,
  );
});

it("keeps historical caller labels point-qualified and separate from the machine path and current conditions", () => {
  const earlier = rules[0]!,
    subject = earlier.condition.subjects.find(
      (item) => item.kind === "state-variable",
    )!;
  if (subject.kind !== "state-variable")
    throw new Error("Expected source state condition");
  const game = gameplayGameInputSchema.parse({
      id: "caller",
      title: "候选模式",
      entry_point_ids: [source.nodes[0]!.point.id],
      controls: [],
      outcomes: [],
      objective: null,
      variables: [
        {
          id: "mode",
          space: subject.space,
          address: subject.address,
          at_point_ids: [subject.at_point_id],
          label: "游戏模式",
          description: "待核查的模式用途",
        },
      ],
    }),
    context = new GameplayGuardContextIndex({
      source,
      rules,
      continuations: [packets[0]!],
      scope,
      labels: labelIndex(game, new Map()),
    }).forRules([rules[1]!]);
  expect(context.statements).toHaveLength(2);
  expect(context.statements[0]!).toMatchObject({
    basis: "static-derivation",
    verification: "machine-evidence",
    annotation_ids: [],
  });
  expect(context.statements[0]!.text).not.toContain("游戏模式");
  expect(context.statements[1]!).toMatchObject({
    basis: "caller-interpretation",
    verification: "unverified-meaning",
    annotation_ids: ["mode"],
  });
  expect(context.statements[1]!.text).toContain("游戏模式");
  expect(context.statements[1]!.text).toContain(subject.at_point_id);
  expect(context.statements[0]!.guard_path).toEqual(
    context.statements[1]!.guard_path,
  );
});

function link(from: Rule, to: Rule): GameplayGuardContinuation {
  return {
    from_edge_ref: from.edge_ref,
    to_edge_ref: to.edge_ref,
    qualification: "conditional-trace-path-order",
    corridor_point_ids: [],
    transfer_refs: [from.edge_ref],
    source_refs: [from.edge_ref, to.edge_ref],
  };
}
it("stops a predecessor cycle and retains ambiguous alternatives as separate adjacent records", () => {
  const cyclic = index([...packets, link(rules[2]!, rules[0]!)]).forRules([
    rules[2]!,
  ]);
  expect(cyclic.boundaries.size).toBe(1);
  expect([...cyclic.boundaries][0]).toContain("循环");
  expect(cyclic.statements.map((statement) => statement.guard_path)).toEqual([
    expect.objectContaining({
      from_edge_ref: rules[0]!.edge_ref,
      to_edge_ref: rules[1]!.edge_ref,
    }),
    expect.objectContaining({
      from_edge_ref: rules[1]!.edge_ref,
      to_edge_ref: rules[2]!.edge_ref,
    }),
  ]);
  const alternative = link(rules[2]!, rules[1]!),
    multiple = index([packets[0]!, alternative]).forRules([rules[1]!]);
  expect(multiple.statements).toHaveLength(2);
  expect([...multiple.boundaries][0]).toContain("多个较早路径来源");
  expect(
    multiple.statements.map((statement) => statement.guard_path!.from_edge_ref),
  ).toEqual(expect.arrayContaining([rules[0]!.edge_ref, rules[2]!.edge_ref]));
});

it("rejects identity substitution or omission even when broad canonical proof references match", () => {
  const support = index([packets[0]!]).forRules([rules[1]!]).statements[0]!,
    context = {
      basis: support.basis,
      verification: support.verification,
      source_refs: support.source_refs,
    };
  expect(
    gameplayRuleSummaryIdentity(
      { guard_path: support.guard_path },
      support,
      context,
    ),
  ).toEqual({ guard_path: support.guard_path });
  expect(() => gameplayRuleSummaryIdentity({}, support, context)).toThrow(
    /canonical statement identity/u,
  );
  expect(() =>
    gameplayRuleSummaryIdentity(
      {
        guard_path: {
          ...support.guard_path!,
          to_edge_ref: rules[2]!.edge_ref,
        },
      },
      support,
      context,
    ),
  ).toThrow(/canonical statement identity/u);
});

it("admits index, walk, proof and text growth before retaining path-order records", () => {
  for (const rejected of [
    "draft-guard-context-indices",
    "draft-guard-context-walk",
    "draft-guard-context-walk-entry",
    "draft-guard-context-proof",
    "draft-guard-context-text",
  ]) {
    const reached: string[] = [],
      failure = new Error(rejected);
    expect(() =>
      index(packets, scope, {
        reserve(_bytes, phase) {
          reached.push(phase);
          if (phase === rejected) throw failure;
        },
      }).forRules([rules[1]!]),
    ).toThrow(failure);
    expect(reached.at(-1)).toBe(rejected);
  }
});
