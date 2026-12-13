import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesPpuFixture } from "../../src/domain/nesPpu.fixture.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";
import { gameplaySymbolicRecipeProgram } from "../../src/domain/gameplay/gameplaySymbolicRecipe.fixture.js";
import { gameplayComparisonStoredDependencyProgram } from "../../src/domain/gameplay/gameplayComparisonStoredDependencies.fixture.js";

export function nesGameplaySymbolicRecipeCartridge(
  kind: "logical" | "unknown-carry",
) {
  const literal =
      kind === "logical"
        ? gameplayComparisonStoredDependencyProgram("nes", kind)
        : gameplaySymbolicRecipeProgram(kind),
    rom = nesPpuFixture(literal.program),
    request = {
      initial: { mapper: 0 },
      entry: literal.root,
      max_instructions: 64,
      ...(kind === "unknown-carry"
        ? {
            cpu: { sp: 255, c: null, d: false },
            branch_choices: [
              { address: literal.addresses.branch!, taken: true },
            ],
          }
        : {}),
    } satisfies Omit<z.input<typeof traceNesCodeInputSchema>, "path">;
  return { ...literal, platform: "nes" as const, bytes: rom.bytes, request };
}
export function snesGameplaySymbolicRecipeCartridge(
  kind: "decimal-true" | "opaque-high-sibling",
) {
  const literal = gameplaySymbolicRecipeProgram(kind),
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
  bytes.set([...literal.program, 0xdb], 512);
  return { ...literal, platform: "snes" as const, bytes, request };
}
export type GameplaySymbolicRecipeCartridge =
  | ReturnType<typeof nesGameplaySymbolicRecipeCartridge>
  | ReturnType<typeof snesGameplaySymbolicRecipeCartridge>;
export function gameplaySymbolicRecipeGames(
  report: CartridgeGameplayReport,
  fixture: GameplaySymbolicRecipeCartridge,
): GameplayGameInput[] {
  const at = (label: string) =>
      report.points.find(
        (point) => point.address === fixture.addresses[label],
      )!,
    rules = report.conditional_rules.filter(
      (rule) =>
        rule.branch.id === at("branch").id && rule.admission === "followed",
    ),
    game: GameplayGameInput = {
      id: "recipe",
      title: "CallerSymbolicGame",
      entry_point_ids: [at("root").id],
      controls: [],
      variables: [
        {
          id: "stored",
          space: fixture.platform === "nes" ? "nes-ram" : "snes-wram",
          address: fixture.cell,
          label: "CallerHistoricalByte",
          description: "Caller meaning of this historical byte",
          at_point_ids: [at("output").id],
        },
      ],
      outcomes: [
        {
          id: "win",
          kind: "win",
          edge_ref: rules[0]!.edge_ref,
          description: "Caller candidate victory",
        },
      ],
      objective: null,
    };
  return [
    game,
    {
      ...game,
      id: "late",
      title: "CallerLateRecipe",
      entry_point_ids: [at("compare").id],
      variables: [],
      outcomes: [],
    },
  ];
}
