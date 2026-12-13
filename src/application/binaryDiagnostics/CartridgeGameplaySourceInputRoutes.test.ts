import { expect, it, vi } from "vitest";
import { createEvidence } from "../../domain/evidence.js";
import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { compareCartridgeGameplayValidated } from "./CartridgeGameplayComparisonService.js";
import {
  gameplaySourceInputRoutesFixture,
  gameplaySourceInputRouteGame,
  type GameplaySourceInputRouteKind,
} from "../../domain/gameplay/gameplaySourceInputRoutes.fixture.js";
import * as plansModule from "../../domain/gameplay/gameplayComparisonVerificationPlans.js";
import { projectCartridgeGameplayComparison } from "../../domain/gameplay/gameplayComparisonProjection.js";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import { gameplayDraftReading } from "../../domain/gameplay/gameplayDraftReadings.js";
import { projectGameplayVerificationReadings } from "../../domain/gameplay/gameplayVerificationRoutes.js";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "../../domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../domain/gameplay/gameplayExplanation.js";
import { gameplayVerificationRoutesFixture } from "../../domain/gameplay/gameplayVerificationRoutes.fixture.js";
import { snesGameplayRegisterInputFixture } from "../../domain/gameplay/snesGameplayRegisterInput.fixture.js";
import { nesAddressSelectionConsumer } from "../../domain/gameplay/gameplayAddressSelectionConsumers.fixture.js";
import { gameplayStoredGateConnectionFixture } from "../../domain/gameplay/gameplayStoredGateConnection.fixture.js";

type Fixture = Awaited<ReturnType<typeof gameplaySourceInputRoutesFixture>>;
type Reading = NonNullable<ReturnType<typeof gameplayDraftReading>>;
type SourceRoute = Reading["source_input_routes"][number];
const samples = new Map<GameplaySourceInputRouteKind, Promise<Fixture>>(),
  evidence = `ev_${"b".repeat(64)}`;
function sample(kind: GameplaySourceInputRouteKind) {
  let result = samples.get(kind);
  if (result === undefined) {
    result = gameplaySourceInputRoutesFixture(kind);
    samples.set(kind, result);
  }
  return result;
}
function scenario(value: Fixture["left"]) {
  return {
    report: value.raw,
    source: value.source,
    parent: createEvidence(
      {
        path: value.raw.artifact.path,
        sha256: value.raw.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: value.native_request,
        result: value.raw,
        confidence: "derived",
        limitations: value.raw.limitations,
      },
    ),
  };
}
function single(
  value: { source: GameplaySource; raw: unknown },
  game?: GameplayGameInput,
  empty = false,
) {
  const snapshot = JSON.stringify(value),
    original = projectCartridgeGameplay(
      value.source,
      evidence,
      empty ? [] : game === undefined ? undefined : [game],
    ),
    draft = original.game_drafts[0],
    reading =
      draft === undefined ? null : gameplayDraftReading(draft, value.source);
  const report = cartridgeGameplayReportSchema.parse(original);
  expect(JSON.stringify(value)).toBe(snapshot);
  return { report, reading };
}
function pair(value: Fixture, game = value.game) {
  const left = scenario(value.left),
    right = scenario(value.right),
    snapshot = JSON.stringify([left, right]),
    spy = vi.spyOn(plansModule, "projectGameplayComparisonVerificationPlans");
  try {
    const report = projectCartridgeGameplayComparison({
        left,
        right,
        games: [game],
      }),
      result = spy.mock.results[0];
    expect(spy).toHaveBeenCalledTimes(1);
    if (result?.type !== "return")
      throw new Error("Missing same-preparation plans");
    expect(JSON.stringify([left, right])).toBe(snapshot);
    return {
      report,
      plans: result.value,
      query: spy.mock.calls[0]![0],
      left,
      right,
    };
  } finally {
    spy.mockRestore();
  }
}
function inputRoute(reading: Reading, mask: number | null = 1) {
  const routes = reading.source_input_routes.filter(
    (route) => route.input.mask_known && route.input.mask === mask,
  );
  expect(routes).toHaveLength(1);
  return routes[0]!;
}
function originalRoute(route: SourceRoute, reading: Reading) {
  expect(Object.hasOwn(route, "task")).toBe(false);
  expect(Object.hasOwn(route, "task_position")).toBe(false);
  expect(reading.input_clues).toContain(route.input);
  expect(reading.index.accesses.get(route.input.read.source_ref)).toBe(
    route.input.read,
  );
  expect(route.context).toEqual({
    index: reading.index,
    scope: reading.query.scope,
    labels: reading.query.labels,
  });
  expect(route.anchors.length).toBeGreaterThan(0);
  for (const anchor of route.anchors) {
    expect(["condition", "gate"]).toContain(anchor.kind);
    expect(anchor.input).toBe(route.input);
    expect(route.input.roles).toContain(anchor.role);
    expect(anchor.rule.condition.subjects).toContain(anchor.role.subject);
    expect(reading.query.scope.has(anchor.input.read.point_id)).toBe(true);
    expect(reading.query.scope.has(anchor.role.subject.at_point_id)).toBe(true);
  }
  for (const hop of route.hops) {
    expect(reading.query.clues.guard_continuations).toContain(hop.packet);
    expect(reading.index.rules.get(hop.packet.from_edge_ref)).toBe(hop.from);
    expect(reading.index.rules.get(hop.packet.to_edge_ref)).toBe(hop.to);
  }
}

it.each(["none", "no-controls"] as const)(
  "starts each original side's source route with %s annotations and keeps later candidates under their own owner",
  async (annotations) => {
    const value = await sample("opposite-branches"),
      game = gameplaySourceInputRouteGame(
        value.left.trace,
        value.right.trace,
        value.kind,
        annotations,
      ),
      current = pair(value, game),
      plan = current.plans.find((row) => row.mask_known && row.mask === 1);
    if (plan === undefined)
      throw new Error("Missing source-derived comparison input");
    expect(plan.mask_origin).toBe("source");
    for (const side of ["left", "right"] as const) {
      const selected = plan[side],
        reading = selected.reading;
      if (reading === null) throw new Error("Missing original source reading");
      const route = inputRoute(reading);
      originalRoute(route, reading);
      expect(route.input.read.source_ref).toBe(
        "/code_trace/instructions/4/data_reads/0",
      );
      expect(
        route.hops.some(
          (hop) =>
            hop.from.edge_ref === "/code_trace/instructions/6" &&
            hop.to.edge_ref === "/code_trace/instructions/10",
        ),
      ).toBe(true);
      expect(selected.selections).toHaveLength(1);
      expect(selected.selections[0]?.kind).toBe("source-input");
      expect(selected.selections[0]?.route).toBe(route);
      const update = selected.selections[0]?.entries.find(
        (entry) => entry.event.effect.point.id === "nes-trace:7",
      );
      if (update === undefined) throw new Error("Missing side-local update");
      expect(update.event.effect.point.mnemonic).toBe(
        side === "left" ? "INC" : "DEC",
      );
      expect(
        update.event.writes.some(
          (item) =>
            item.write.source_ref === "/code_trace/instructions/7/writes/1",
        ),
      ).toBe(true);
      expect(
        update.conditions.some(
          (condition) =>
            condition.direction === "write-to-condition" &&
            condition.rule.edge_ref === "/code_trace/instructions/10" &&
            condition.reads.some(
              (read) =>
                read.source_ref === "/code_trace/instructions/8/data_reads/0",
            ),
        ),
      ).toBe(true);
      expect(
        reading.tasks.some((task) => task.target.type === "control-meaning"),
      ).toBe(false);
      if (annotations === "none") expect(route.candidates).toEqual([]);
      else
        expect(
          route.candidates.some(
            (candidate) =>
              candidate.rule.edge_ref === "/code_trace/instructions/10" &&
              candidate.outcome.id === "threshold-candidate",
          ),
        ).toBe(true);
    }
    expect(current.report.alignment.paired_instruction_count).toBe(7);
    expect(current.report.alignment.boundary.reason).toBe(
      "continuation-divergence",
    );
  },
);

it("prepares source routes for the existing unassigned draft while explicit empty games still selects no drafts", async () => {
  const value = await sample("opposite-branches"),
    current = single(value.left),
    empty = single(value.left, undefined, true);
  expect(current.report.game_drafts).toHaveLength(1);
  expect(current.report.game_drafts[0]?.identity).toBe("unassigned");
  if (current.reading === null)
    throw new Error("Missing unassigned source reading");
  const route = inputRoute(current.reading);
  originalRoute(route, current.reading);
  expect(route.candidates).toEqual([]);
  expect(current.report.game_drafts[0]?.draft_text).toContain(
    "自动输入来源路线\n",
  );
  expect(empty.report.game_drafts).toEqual([]);
  expect(empty.reading).toBeNull();
  expect(JSON.stringify({ ...current.report, game_drafts: [] })).toBe(
    JSON.stringify(empty.report),
  );
});

it.each(["same-branch", "caller-choices"] as const)(
  "preserves %s native choices and unknowns rather than calling an automatic route a verified effect",
  async (kind) => {
    const value = await sample(kind),
      current = pair(value),
      plan = current.plans.find((row) => row.mask_known && row.mask === 1);
    if (plan === undefined) throw new Error("Missing source input plan");
    expect(plan.mask_origin).toBe("source");
    for (const side of ["left", "right"] as const) {
      expect(
        plan[side].selections.some(
          (selection) => selection.kind === "source-input",
        ),
      ).toBe(true);
      expect(
        plan[side].selections.every(
          (selection) => selection.route.candidates.length === 0,
        ),
      ).toBe(true);
    }
    if (kind === "same-branch") {
      expect(plan.basis).toMatchObject({
        controlled: true,
        difference: "known-different",
        differing_mask: 1,
      });
      const branch = current.report.paired_events.find(
        (event) => event.ordinal === 7,
      );
      expect(branch?.branch?.outcome_comparison).toBe("same-selected-branch");
      expect(current.report.alignment.boundary.reason).toBe("both-ended");
    } else {
      expect(plan.basis.controlled).toBe(false);
      expect(current.report.assumptions.basis).toBe("mixed-assumptions");
      for (const side of ["left", "right"] as const) {
        expect(plan[side].input?.value).toBeNull();
        expect(plan[side].input?.bits).toBeNull();
        expect(
          current.report.paired_events.find((event) => event.ordinal === 6)
            ?.branch?.[side]?.condition?.outcome_basis,
        ).toBe("caller-branch-choice");
      }
    }
  },
);

it("does not let caller whole/FF questions change the source mask or reconnect a late game", async () => {
  const value = await sample("opposite-branches"),
    game = structuredClone(value.game);
  for (const [id, mask] of [
    ["whole", null],
    ["ff", 255],
  ] as const)
    game.left.controls.push({
      id,
      mask,
      access_ref: "/code_trace/instructions/4/data_reads/0",
      button: `Unverified${id}`,
      description: "Independent caller question",
    });
  const current = pair(value, game),
    source = current.plans.find(
      (row) => row.mask_origin === "source" && row.mask === 1,
    );
  expect(source?.left.selections[0]?.kind).toBe("source-input");
  expect(current.plans.some((row) => row.mask === null)).toBe(true);
  expect(current.plans.some((row) => row.mask === 255)).toBe(true);
  for (const row of current.plans.filter((row) => row.mask !== 1))
    expect(row.left.selections).toEqual([]);
  const late = structuredClone(value.game);
  late.right.entry_point_ids = ["nes-trace:7"];
  const one = pair(value, late).plans.find((row) => row.mask === 1);
  expect(one?.left.selections.length).toBeGreaterThan(0);
  expect(one?.right.selections).toEqual([]);
  for (const side of ["left", "right"] as const) {
    const end = value[side].trace.instructions.find(
      (item) => item.address === value[side].addresses.common_end,
    );
    if (end === undefined) throw new Error("Missing original suffix");
    late[side].entry_point_ids = [`nes-trace:${end.index}`];
  }
  expect(pair(value, late).plans).toEqual([]);
});

it("rejects detached actual reads, wrong masks and missing path certificates without creating a source task", async () => {
  const value = await sample("opposite-branches"),
    current = pair(value),
    plan = current.plans.find((row) => row.mask === 1),
    reading = plan?.left.reading;
  if (reading === null || reading === undefined)
    throw new Error("Missing source reading");
  const route = inputRoute(reading),
    base = {
      ...reading.query,
      index: reading.index,
      views: reading.views,
      behaviors: reading.behaviors,
      input_clues: reading.input_clues,
      tasks: reading.tasks,
    };
  for (const input of [
    { ...route.input, read: { ...route.input.read } },
    { ...route.input, mask: 255 },
  ])
    expect(
      projectGameplayVerificationReadings({ ...base, input_clues: [input] })
        .source_input_routes,
    ).toEqual([]);
  const without = projectGameplayVerificationReadings({
    ...base,
    clues: { ...base.clues, guard_continuations: [] },
  }).source_input_routes;
  expect(
    without.some((row) =>
      row.hops.some((hop) => hop.to.edge_ref === "/code_trace/instructions/10"),
    ),
  ).toBe(false);
  const flows = reading.query.clues.memory_flows;
  try {
    reading.query.clues.memory_flows = [];
    const refused = plansModule
      .projectGameplayComparisonVerificationPlans(current.query)
      .find((row) => row.mask === 1);
    expect(refused?.left.selections).toEqual([]);
    expect(refused?.right.selections.length).toBeGreaterThan(0);
  } finally {
    if (flows === undefined) delete reading.query.clues.memory_flows;
    else reading.query.clues.memory_flows = flows;
  }
});

it.each(["sfc-mode", "sfc-whole", "fc-call"] as const)(
  "reuses %s source qualification without caller controls or fabricated outcome meaning",
  async (kind) => {
    const value = await gameplayVerificationRoutesFixture(kind),
      game = { ...value.game, controls: [], variables: [], outcomes: [] },
      current = single(value, game),
      reading = current.reading;
    if (reading === null)
      throw new Error("Missing qualified native source reading");
    const route = inputRoute(
      reading,
      kind === "sfc-mode" ? 128 : kind === "sfc-whole" ? null : 1,
    );
    originalRoute(route, reading);
    expect(route.hops.length).toBeGreaterThanOrEqual(2);
    expect(route.candidates).toEqual([]);
    if (kind === "sfc-whole")
      expect(
        reading.source_input_routes.some((row) => row.input.mask === 255),
      ).toBe(false);
    if (kind === "fc-call")
      expect(
        route.hops.some((hop) => (hop.packet.call_contexts?.length ?? 0) > 0),
      ).toBe(true);
  },
);

it("does not promote constant AND0 or address-only input associations into direct source anchors", async () => {
  const zero = await snesGameplayRegisterInputFixture("and-zero"),
    zeroReading = single(zero).reading;
  if (zeroReading === null)
    throw new Error("Missing actual constant-input reading");
  expect(
    zeroReading.input_clues.some((clue) =>
      clue.roles.some((role) => role.kind === "association"),
    ),
  ).toBe(true);
  expect(zeroReading.source_input_routes).toEqual([]);
  const lookup = await nesAddressSelectionConsumer(
      [0xad, 0x16, 0x40, 0x29, 1, 0xaa, 0xbd, 0, 0xc2, 0xc9, 7, 0xd0, 1, 2, 2],
      true,
    ),
    reading = single(lookup).reading;
  if (reading === null) throw new Error("Missing original indexed lookup");
  expect(
    reading.input_clues.some((clue) =>
      clue.roles.some((role) => role.kind === "address"),
    ),
  ).toBe(true);
  expect(reading.source_input_routes).toEqual([]);
});

it("keeps conditional NES history separate from source condition and independent-gate roles", async () => {
  const value = await gameplayStoredGateConnectionFixture("main", "nes"),
    reading = single(value).reading;
  if (reading === null)
    throw new Error("Missing original history-qualified reading");
  expect(
    reading.input_clues.some((clue) =>
      clue.roles.some((role) => role.kind === "history"),
    ),
  ).toBe(true);
  for (const route of reading.source_input_routes) {
    originalRoute(route, reading);
    expect(route.anchors.every((anchor) => anchor.kind === "condition")).toBe(
      true,
    );
    expect(
      route.anchors.every(
        (anchor) =>
          anchor.rule.branch.address === value.literal.addresses.outer,
      ),
    ).toBe(true);
  }
});

it("preserves the application Result boundary for automatic-route capacity and cancellation", async () => {
  const value = await sample("opposite-branches"),
    input = {
      left: scenario(value.left).parent,
      right: scenario(value.right).parent,
      games: [value.game],
    },
    before = JSON.stringify(input);
  let hit = false;
  expect(
    compareCartridgeGameplayValidated(input, undefined, {
      reserve(_bytes, phase) {
        if (phase === "source-input-routes") {
          hit = true;
          throw new AnalysisResourceConstraintError(
            "compare_cartridge_gameplay",
            "memory",
            "Authored source-route headroom refusal",
            { phase },
          );
        }
      },
    }),
  ).toMatchObject({
    ok: false,
    error: { _tag: "AnalysisResourceConstraintError" },
  });
  expect(hit).toBe(true);
  const cancelled = new AbortController();
  hit = false;
  expect(
    compareCartridgeGameplayValidated(
      input,
      undefined,
      {
        reserve(_bytes, phase) {
          if (phase === "source-input-routes") {
            hit = true;
            cancelled.abort();
          }
        },
      },
      cancelled.signal,
    ),
  ).toMatchObject({ ok: false, error: { _tag: "AnalysisCancelledError" } });
  expect(hit).toBe(true);
  expect(JSON.stringify(input)).toBe(before);
});
