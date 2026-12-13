import type { z } from "zod";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { gameplayStoredGateConnectionProgram } from "../../src/domain/gameplay/gameplayStoredGateConnection.fixture.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export function snesGameplayStoredGateConnectionCartridge(
  kind: "main" | "and0",
) {
  const literal = gameplayStoredGateConnectionProgram(kind),
    { bytes } = snesGameplayFixtureBytes("threshold"),
    request = {
      roots: [
        {
          address: literal.root,
          initial_cpu: { e: false, m: true, x: true, c: null },
          initial_stack_pointer: 0x1ff0,
          initial_direct_page: 0,
          initial_data_bank: 0,
          hdma_events: [],
          interrupt_events: [],
        },
      ],
      max_work_items: 128,
    } satisfies Omit<z.input<typeof discoverSnesCodeInputSchema>, "path">;
  bytes.set(literal.program, 512);
  return { ...literal, platform: "snes" as const, bytes, request };
}

export function gameplayStoredGateConnectionGames(
  report: CartridgeGameplayReport,
  fixture: ReturnType<typeof snesGameplayStoredGateConnectionCartridge>,
): GameplayGameInput[] {
  function at(label: string) {
    const point = report.points.find(
      (candidate) => candidate.address === fixture.addresses[label],
    );
    if (point === undefined) throw new Error(`Missing authored ${label} point`);
    return point;
  }
  const input = report.input_candidates.find(
      (candidate) => candidate.point_id === at("input").id,
    ),
    outcome = report.conditional_rules.find(
      (rule) =>
        rule.branch.id === at("threshold").id &&
        rule.admission === "followed" &&
        rule.condition.value === true,
    );
  if (input === undefined || outcome === undefined)
    throw new Error("Missing actual input or followed threshold rule");
  const game: GameplayGameInput = {
    id: "main",
    title: "CallerCombinedGame",
    entry_point_ids: [at("root").id],
    controls: [
      {
        id: "exact",
        access_ref: input.access_ref,
        mask: 0x80,
        button: "CallerGateBit",
        description: "Unverified meaning of the exact masked input",
      },
      {
        id: "whole",
        access_ref: input.access_ref,
        mask: null,
        button: "CallerWholeOnly",
        description: "Independent unverified whole-byte meaning",
      },
    ],
    variables: [
      {
        id: "mode",
        space: "snes-wram",
        address: fixture.mode,
        label: "CallerMode",
        description: "Caller interpretation of the RAM mode field",
        at_point_ids: [at("mode").id],
      },
      {
        id: "stored",
        space: "snes-wram",
        address: fixture.cell,
        label: "CallerStoredResult",
        description: "Caller interpretation of this historical store event",
        at_point_ids: [at("output").id],
      },
    ],
    outcomes: [
      {
        id: "win",
        kind: "win",
        edge_ref: outcome.edge_ref,
        description: "Caller candidate victory",
      },
      {
        id: "progression",
        kind: "progression",
        edge_ref: outcome.edge_ref,
        description: "Caller candidate progression",
      },
    ],
    objective: null,
  };
  return [
    game,
    {
      ...game,
      id: "late",
      title: "CallerLateComparison",
      entry_point_ids: [at("compare").id],
      controls: [],
      variables: [],
      outcomes: [],
    },
  ];
}
