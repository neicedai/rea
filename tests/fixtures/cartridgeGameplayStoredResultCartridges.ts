import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesPpuFixture } from "../../src/domain/nesPpu.fixture.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";
import { gameplayComparisonStoredResultProgram } from "../../src/domain/gameplay/gameplayComparisonStoredResults.fixture.js";

export function nesGameplayStoredResultCartridge() {
  const literal = gameplayComparisonStoredResultProgram("nes", "multi-store"),
    native = nesPpuFixture(literal.program),
    request = {
      initial: { mapper: 0 },
      entry: literal.root,
      max_instructions: 64,
    } satisfies Omit<z.input<typeof traceNesCodeInputSchema>, "path">;
  return { ...literal, bytes: native.bytes, request };
}
export function snesGameplayStoredResultCartridge() {
  const literal = gameplayComparisonStoredResultProgram("snes", "word"),
    { bytes } = snesGameplayFixtureBytes("threshold"),
    request = {
      roots: [
        {
          address: literal.root,
          initial_cpu: { e: false, m: false, x: true, c: null },
          initial_stack_pointer: 0x1ff0,
          initial_direct_page: 0,
          initial_data_bank: 0,
          hdma_events: [],
          interrupt_events: [],
        },
      ],
      max_work_items: 128,
    } satisfies Omit<z.input<typeof discoverSnesCodeInputSchema>, "path">;
  bytes.set([...literal.program, 0xdb], 512);
  return { ...literal, bytes, request };
}
export type GameplayStoredResultCartridge =
  | ReturnType<typeof nesGameplayStoredResultCartridge>
  | ReturnType<typeof snesGameplayStoredResultCartridge>;

export function gameplayStoredResultGames(
  report: CartridgeGameplayReport,
  fixture: GameplayStoredResultCartridge,
): GameplayGameInput[] {
  const point = (label: string) =>
      report.points.find(
        (point) => point.address === fixture.addresses[label],
      )!,
    rule = report.conditional_rules.find(
      (rule) =>
        rule.branch.id === point("branch").id && rule.admission === "followed",
    )!,
    game: GameplayGameInput = {
      id: "stored",
      title: "CallerStoredCandidate",
      entry_point_ids: [point("root").id],
      controls: [],
      variables: [
        {
          id: "output",
          space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
          address: fixture.cell,
          label: "CallerStoredValue",
          description: "Caller meaning for this actual store event",
          at_point_ids: [point("output").id],
        },
      ],
      outcomes: [
        {
          id: "win",
          kind: "win",
          edge_ref: rule.edge_ref,
          description: "Caller candidate win",
        },
        {
          id: "progress",
          kind: "progression",
          edge_ref: rule.edge_ref,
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
      entry_point_ids: [point("compare").id],
      variables: [],
      outcomes: [],
    },
  ];
}
