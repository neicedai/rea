import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import {
  gameplayWriteOutputFixture,
  gameplayWriteOutputProgram,
  gameplayWriteOutputRequest,
  gameplayWriteOutputGame,
} from "./gameplayWriteOutput.fixture.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

export const gameplayInputDataRouteKinds = [
  "fc-direct-copy",
  "fc-known-copy",
  "sfc-chain",
  "sfc-chain-and0",
  "sfc-overwrite",
  "sfc-unknown-both",
  "sfc-word-xba",
  "fc-register-flag",
] as const;
export type GameplayInputDataRouteKind =
  (typeof gameplayInputDataRouteKinds)[number];

/** Reuse the original programs; FC reload bytes match the existing native formula sample. */
export function gameplayInputDataRouteProgram(
  kind: GameplayInputDataRouteKind,
) {
  if (kind !== "fc-direct-copy" && kind !== "fc-register-flag")
    return gameplayWriteOutputProgram(kind);
  const flag = kind === "fc-register-flag",
    program = flag
      ? [0xad, 0x16, 0x40, 0x85, 16, 0x0a, 0xb0, 1, 2, 2]
      : [
          0xad, 0x16, 0x40, 0x29, 15, 0x85, 16, 0xa5, 16, 0xc9, 2, 0xd0, 1, 2,
          2,
        ],
    rom = nesPpuFixture(program),
    root = rom.entry,
    addresses: Record<string, number> = flag
      ? {
          input: root,
          output: root + 3,
          operation: root + 5,
          branch: root + 6,
          fallthrough: root + 8,
          stop: root + 9,
        }
      : {
          input: root,
          mask: root + 3,
          output: root + 5,
          reload: root + 7,
          compare: root + 9,
          branch: root + 11,
          fallthrough: root + 13,
          stop: root + 14,
        };
  return {
    kind,
    platform: "nes" as const,
    root,
    program,
    bytes: rom.bytes,
    addresses,
  };
}

export function gameplayInputDataRouteRequest(
  kind: GameplayInputDataRouteKind,
  path: string,
) {
  if (kind !== "fc-direct-copy" && kind !== "fc-register-flag")
    return gameplayWriteOutputRequest(kind, path);
  const literal = gameplayInputDataRouteProgram(kind);
  return {
    path,
    initial: { mapper: 0 },
    cpu: { sp: 255, c: null, d: false },
    max_instructions: 64,
    initial_controllers: {
      model: "standard-controllers",
      strobe: true,
      buttons: [1, 1],
      dma_reads: "absent",
      oam_dma_pending: { status: "none" },
    },
    branch_choices: [{ address: literal.addresses.branch, taken: true }],
  };
}

function writeOutputLiteral(
  literal: ReturnType<typeof gameplayInputDataRouteProgram>,
): literal is ReturnType<typeof gameplayWriteOutputProgram> {
  return (
    literal.kind !== "fc-direct-copy" && literal.kind !== "fc-register-flag"
  );
}

export function gameplayInputDataRouteGame(
  report: CartridgeGameplayReport,
  literal: ReturnType<typeof gameplayInputDataRouteProgram>,
): GameplayGameInput {
  if (writeOutputLiteral(literal))
    return gameplayWriteOutputGame(report, literal);
  const input = report.input_candidates.find(
      (item) => item.cpu_address === 0x4016,
    ),
    rule = report.conditional_rules.find(
      (item) =>
        item.branch.address === literal.addresses.branch &&
        item.admission === "followed",
    );
  if (input === undefined || rule === undefined)
    throw new Error("Missing original FC data-route endpoints");
  return {
    id: literal.kind,
    title: "Caller data-route hypothesis",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [
      {
        id: "input",
        access_ref: input.access_ref,
        mask: literal.kind === "fc-register-flag" ? 128 : 15,
        button: "CallerInput",
        description: "Exact original read mask; meaning unverified",
      },
    ],
    variables: [],
    outcomes: [
      {
        id: "candidate",
        edge_ref: rule.edge_ref,
        kind: "win",
        description: "Caller candidate; unverified meaning",
      },
    ],
  };
}

/** Native traces are executed only by this async helper, never by pure public request exports. */
export async function gameplayInputDataRouteFixture(
  kind: GameplayInputDataRouteKind,
) {
  if (kind !== "fc-direct-copy" && kind !== "fc-register-flag")
    return gameplayWriteOutputFixture(kind);
  const literal = gameplayInputDataRouteProgram(kind),
    path = "/synthetic/input-data-routes.nes",
    native_request = gameplayInputDataRouteRequest(kind, path),
    rom = nesPpuFixture(literal.program),
    derived = await deriveNesFixtureTrace(
      literal.bytes,
      literal.bytes.subarray(rom.prgOffset, rom.chrOffset),
      native_request,
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: literal.bytes.length,
        sha256: createHash("sha256").update(literal.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored data-route sample; not observed play."],
    }),
    source = adaptNesTraceGameplaySource(raw);
  return {
    raw,
    source,
    literal,
    native_request,
    rawSnapshot: JSON.stringify(raw),
    sourceSnapshot: JSON.stringify(source),
  };
}
