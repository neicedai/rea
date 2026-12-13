import type { z } from "zod";
import type { discoverNesCodeInputSchema } from "../../src/domain/nesCodeDiscovery.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

type Kind = "sfc-game-mode" | "sfc-rejoin-clones" | "nes-discovery";
type Step = [string, ...Array<number | string>];

/** Pure authored bytes and requests; labels never assert commercial-game meanings. */
function program(kind: Kind) {
  const snes = kind !== "nes-discovery",
    root = snes ? 0x808000 : 0x8000,
    cells = {
      counter: snes ? 0x900 : 0,
      mode: snes ? 0x905 : 5,
      joined: snes ? 0x901 : 1,
      result: snes ? 0x902 : 2,
    },
    memory = (short: number, long: number, address: number) =>
      snes ? [long, address & 255, address >>> 8] : [short, address],
    input: Step[] = snes
      ? [
          ["input", 0xad, 0x18, 0x42],
          ["inputMask", 0x29, 0x80],
        ]
      : [["input", 0xad, 0x16, 0x40]],
    steps: Step[] =
      kind === "nes-discovery"
        ? [
            ["root", 0xd8],
            ...input,
            ["outer", 0xf0, "rightValue"],
            ["increment", 0xe6, cells.counter],
            ["leftValue", 0xa9, 0],
            ["leftJump", 0x4c, "absolute:outside"],
            ["rightValue", 0xa9, 0],
            ["outside", 0x4c, "absolute:outside"],
          ]
        : kind === "sfc-rejoin-clones"
          ? [
              ["root", 0xd8],
              ...input,
              ["inner", 0xf0, "rightValue"],
              ["leftValue", 0xa9, 1],
              ["leftWrite", ...memory(0x85, 0x8d, cells.counter)],
              ["skipRight", 0x4c, "absolute:joined"],
              ["rightValue", 0xa9, 2],
              ["rightWrite", ...memory(0x85, 0x8d, cells.counter)],
              ["joined", ...memory(0xe6, 0xee, cells.joined)],
              ["outside", 0x80, "outside"],
            ]
          : [
              ["root", 0xd8],
              ["seedValue", 0xa9, 1],
              ["seed", ...memory(0x85, 0x8d, cells.counter)],
              ...input,
              ["outer", 0xf0, "outside"],
              ["mode", ...memory(0xa5, 0xad, cells.mode)],
              ...(snes ? [["modeMask", 0x29, 1] satisfies Step] : []),
              ["inner", 0xf0, "joinedValue"],
              ["increment", ...memory(0xe6, 0xee, cells.counter)],
              ["reload", ...memory(0xa5, 0xad, cells.counter)],
              ["compare", 0xc9, 2],
              ["threshold", 0xd0, "joinedValue"],
              ["candidateValue", 0xa9, 1],
              ["candidate", ...memory(0x85, 0x8d, cells.result)],
              ["joinedValue", 0xa9, 0],
              ["joined", ...memory(0x85, 0x8d, cells.joined)],
              ...(snes
                ? [["outside", 0x80, "outside"] satisfies Step]
                : [["outside", 0x4c, "absolute:outside"] satisfies Step]),
            ],
    addresses: Record<string, number> = {};
  let length = 0;
  for (const [label, ...instruction] of steps) {
    addresses[label] = root + length;
    length += instruction.some(
      (value) => typeof value === "string" && value.startsWith("absolute:"),
    )
      ? 3
      : instruction.length;
  }
  const bytes: number[] = [];
  for (const [label, ...instruction] of steps)
    for (const value of instruction) {
      if (typeof value === "number") bytes.push(value);
      else if (value.startsWith("absolute:")) {
        const target = addresses[value.slice(9)]!;
        bytes.push(target & 255, (target >>> 8) & 255);
      } else bytes.push((addresses[value]! - addresses[label]! - 2) & 255);
    }
  return { kind, root, cells, addresses, program: Uint8Array.from(bytes) };
}

export function snesGameplayEffectControlCartridge(
  kind: "sfc-game-mode" | "sfc-rejoin-clones",
) {
  const code = program(kind),
    base = snesGameplayFixtureBytes("threshold");
  base.bytes.fill(0xdb, 512, 512 + 256);
  base.bytes.set(code.program, 512);
  const request = {
    roots: [
      {
        address: code.root,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_decimal_mode: false,
        initial_stack_pointer: 0x1ff0,
        initial_data_bank: 0,
        initial_direct_page: 0,
        interrupt_events: [],
        hdma_events: [],
      },
    ],
    max_work_items: 128,
  } satisfies Omit<z.input<typeof discoverSnesCodeInputSchema>, "path">;
  return { ...code, platform: "snes" as const, bytes: base.bytes, request };
}

export function nesGameplayEffectControlCartridge() {
  const code = program("nes-discovery"),
    bytes = Buffer.alloc(16 + 16384 + 8192);
  bytes.set([0x4e, 0x45, 0x53, 0x1a, 1, 1]);
  bytes.fill(2, 16, 16 + 16384);
  bytes.set(code.program, 16);
  for (const offset of [0x3ffa, 0x3ffc, 0x3ffe])
    bytes.writeUInt16LE(code.root, 16 + offset);
  const request = {
    initial: { mapper: 0 },
    roots: [code.root],
    max_nodes: 128,
    max_work_items: 128,
  } satisfies Omit<z.input<typeof discoverNesCodeInputSchema>, "path">;
  return { ...code, platform: "nes" as const, bytes, request };
}
export type GameplayEffectControlCartridge =
  | ReturnType<typeof snesGameplayEffectControlCartridge>
  | ReturnType<typeof nesGameplayEffectControlCartridge>;

export function gameplayEffectControlGame(
  report: CartridgeGameplayReport,
  fixture: GameplayEffectControlCartridge,
): GameplayGameInput {
  const at = (key: string) => {
      const point = report.points.find(
        (point) => point.address === fixture.addresses[key],
      );
      if (point === undefined)
        throw new Error(`Missing original control point ${key}`);
      return point;
    },
    input = report.input_candidates.find(
      (input) => input.point_id === at("input").id,
    );
  if (input === undefined) throw new Error("Missing original guard input read");
  const controls = [
      {
        id: "action",
        access_ref: input.access_ref,
        mask: fixture.platform === "snes" ? 128 : null,
        button: "CallerAction",
        description: "Caller proposed action at this original read only",
      },
    ],
    variables: GameplayGameInput["variables"] = [];
  const variable = (
    id: string,
    key: string,
    address: number,
    label: string,
  ) => {
    variables.push({
      id,
      space: fixture.platform === "snes" ? "snes-wram" : "nes-ram",
      address,
      at_point_ids: [at(key).id],
      label,
      description: "Caller meaning scoped to this exact original event",
    });
  };
  if (fixture.kind === "sfc-game-mode") {
    variable("mode", "mode", fixture.cells.mode, "CallerMode");
  }
  if (fixture.kind !== "sfc-rejoin-clones")
    variable("counter", "increment", fixture.cells.counter, "CallerCounter");
  if (fixture.platform === "snes")
    variable("joined", "joined", fixture.cells.joined, "CallerJoined");
  const threshold =
    fixture.kind !== "sfc-game-mode"
      ? []
      : report.conditional_rules.filter(
          (rule) =>
            rule.branch.address === fixture.addresses.threshold &&
            rule.admission === "followed" &&
            rule.outcome === "branch-not-taken",
        );
  if (fixture.kind === "sfc-game-mode" && threshold.length === 0)
    throw new Error("Missing actual update-to-threshold outcome");
  return {
    id: fixture.kind,
    title: "Caller proposed guarded cartridge rule",
    objective: null,
    entry_point_ids: [at("root").id],
    controls,
    variables,
    outcomes:
      threshold.length === 0
        ? []
        : [
            {
              id: "candidate-win",
              edge_ref: threshold[0]!.edge_ref,
              kind: "win",
              description: "Caller candidate victory; unverified meaning",
            },
            {
              id: "candidate-progress",
              edge_ref: threshold[0]!.edge_ref,
              kind: "progression",
              description: "Caller candidate progression; unverified meaning",
            },
          ],
  };
}
