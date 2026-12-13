import type { z } from "zod";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";
import { snesGameplayStatusValueProgram } from "../../src/domain/gameplay/snesGameplayStatusValue.fixture.js";

export function cartridgeGameplayStatusValueCartridge(
  kind: "after-extension" | "initial-extension" | "hidden-high",
) {
  const literal = snesGameplayStatusValueProgram(kind),
    { bytes } = snesGameplayFixtureBytes("threshold"),
    request = {
      roots: [
        {
          address: literal.root,
          initial_cpu: { e: false, m: literal.initial_m, x: true, c: null },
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
export type GameplayStatusValueCartridge = ReturnType<
  typeof cartridgeGameplayStatusValueCartridge
>;

export function cartridgeGameplayStatusValueGames(
  report: CartridgeGameplayReport,
  fixture: GameplayStatusValueCartridge,
): GameplayGameInput[] {
  const point = (key: string) =>
      report.points.find((item) => item.address === fixture.addresses[key])!,
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.id === point("branch").id && item.admission === "followed",
    )!,
    game: GameplayGameInput = {
      id: fixture.kind,
      title: "CallerPhysicalAccumulator",
      entry_point_ids: [point("root").id],
      controls: [],
      variables: [
        {
          id: "seed",
          space: "snes-wram",
          address: 0x900,
          label: "CallerSeedOnly",
          description: "Caller seed interpretation",
          at_point_ids: [point("seed").id],
        },
        {
          id: "read",
          space: "snes-wram",
          address: 0x900,
          label: "CallerActualLow",
          description: "Caller original read interpretation",
          at_point_ids: [point("reload").id],
        },
      ],
      outcomes: [
        {
          id: "win",
          edge_ref: rule.edge_ref,
          kind: "win",
          description: "Caller candidate victory",
        },
        {
          id: "progress",
          edge_ref: rule.edge_ref,
          kind: "progression",
          description: "Caller candidate advancement",
        },
      ],
      objective: null,
    };
  return [
    game,
    {
      ...game,
      id: "late",
      title: "CallerLateScope",
      entry_point_ids: [rule.branch.id],
      variables: [],
      outcomes: [],
    },
  ];
}
