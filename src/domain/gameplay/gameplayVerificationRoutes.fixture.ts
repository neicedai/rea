import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import {
  gameplayStoredGateConnectionFixture,
  gameplayStoredGateConnectionProgram,
} from "./gameplayStoredGateConnection.fixture.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import {
  snesGameplayEffectControlCartridge,
  gameplayEffectControlGame,
} from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";

export type GameplayVerificationRouteKind =
  | "sfc-mode"
  | "sfc-clones"
  | "sfc-whole"
  | "fc-call";
type Step = readonly [string, ...number[]];
const evidence = `ev_${"a".repeat(64)}`;

function fcProgram() {
  const rom = nesPpuFixture([]),
    program: number[] = [],
    addresses: Record<string, number> = {},
    emit = (step: Step) => {
      const [label, ...bytes] = step;
      addresses[label] = rom.entry + program.length;
      program.push(...bytes);
    };
  for (const step of [
    ["seedValue", 0xa9, 1],
    ["seed", 0x85, 0x10],
    ["input", 0xad, 0x16, 0x40],
    ["mask", 0x29, 1],
    ["outer", 0xf0, 3],
    ["call", 0x20, 0x40, 0xc1],
    ["outside", 0xea],
    ["stop", 2],
  ] as const)
    emit(step);
  while (program.length < 64) program.push(2);
  for (const step of [
    ["mode", 0xa5, 5],
    ["modeMask", 0x29, 1],
    ["inner", 0xf0, 0],
    ["increment", 0xe6, 0x10],
    ["reload", 0xa5, 0x10],
    ["compare", 0xc9, 2],
    ["threshold", 0xd0, 4],
    ["candidateValue", 0xa9, 1],
    ["candidate", 0x85, 0x11],
    ["return", 0x60],
  ] as const)
    emit(step);
  program[addresses.inner! - rom.entry + 1] =
    addresses.return! - addresses.inner! - 2;
  rom.bytes.set(program, rom.programOffset);
  return {
    ...rom,
    platform: "nes" as const,
    root: rom.entry,
    program,
    addresses,
  };
}

/** Authored ROM/request selection; no route, task, Pending or gameplay meaning is manufactured. */
export function gameplayVerificationRouteProgram(
  kind: GameplayVerificationRouteKind,
) {
  if (kind === "fc-call") return { kind, ...fcProgram() };
  if (kind === "sfc-whole") {
    const literal = gameplayStoredGateConnectionProgram("whole"),
      bytes = snesCartridgeFixture({ copierHeader: true });
    bytes.set(literal.program, 512);
    return { ...literal, kind, bytes };
  }
  const fixture = snesGameplayEffectControlCartridge(
    kind === "sfc-mode" ? "sfc-game-mode" : "sfc-rejoin-clones",
  );
  return { ...fixture, kind };
}
export function gameplayVerificationRouteRequest(
  kind: GameplayVerificationRouteKind,
  path: string,
) {
  const fixture = gameplayVerificationRouteProgram(kind);
  return fixture.platform === "nes"
    ? {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        initial_ram: [{ address: 5, value: 1 }],
        max_instructions: 64,
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [null, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        branch_choices: [{ address: fixture.addresses.outer!, taken: false }],
      }
    : {
        path,
        roots: [
          {
            address: fixture.root,
            initial_cpu: { e: false, m: true, x: true, c: null },
            initial_stack_pointer: 0x1ff0,
            initial_data_bank: 0,
            initial_direct_page: 0,
            interrupt_events: [],
            hdma_events: [],
          },
        ],
        max_work_items: 128,
      };
}
export function gameplayVerificationRouteFcGame(
  report: CartridgeGameplayReport,
  literal: { addresses: Readonly<Record<string, number>> },
): GameplayGameInput {
  const input = report.input_candidates.find(
      (input) => input.cpu_address === 0x4016,
    ),
    threshold = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === literal.addresses.threshold &&
        rule.admission === "followed",
    ),
    mode = report.points.find(
      (point) => point.address === literal.addresses.mode,
    );
  if (input === undefined || threshold === undefined || mode === undefined)
    throw new Error("Missing original FC call route endpoints");
  return {
    id: "fc-call",
    title: "Caller conditional call route",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [
      {
        id: "action",
        access_ref: input.access_ref,
        mask: 1,
        button: "CallerAction",
        description: "Exact original serial bit hypothesis",
      },
      {
        id: "other-mask",
        access_ref: input.access_ref,
        mask: 128,
        button: "OtherMask",
        description: "Different mask hypothesis",
      },
      {
        id: "whole",
        access_ref: input.access_ref,
        mask: null,
        button: "WholeInput",
        description: "Independent whole-byte hypothesis",
      },
    ],
    variables: [
      {
        id: "mode",
        space: "nes-ram",
        address: 5,
        at_point_ids: [mode.id],
        label: "CallerMode",
        description: "Meaning remains unverified",
      },
    ],
    outcomes: [
      {
        id: "candidate-win",
        edge_ref: threshold.edge_ref,
        kind: "win",
        description: "Caller candidate victory; unverified meaning",
      },
    ],
  };
}
export async function gameplayVerificationRoutesFixture(
  kind: GameplayVerificationRouteKind = "sfc-mode",
) {
  if (kind === "sfc-whole") {
    const sample = await gameplayStoredGateConnectionFixture("whole"),
      report = projectCartridgeGameplay(sample.source, evidence),
      input = report.input_candidates.find(
        (input) => input.cpu_address === 0x4218,
      );
    if (input === undefined) throw new Error("Missing original whole input");
    const game: GameplayGameInput = {
      id: kind,
      title: "Caller whole-byte route",
      objective: null,
      entry_point_ids: report.entry_points.flatMap((entry) =>
        entry.point_id === null ? [] : [entry.point_id],
      ),
      controls: [
        {
          id: "whole",
          access_ref: input.access_ref,
          mask: null,
          button: "CallerWhole",
          description: "Exact whole-read hypothesis",
        },
        {
          id: "ff",
          access_ref: input.access_ref,
          mask: 255,
          button: "CallerFF",
          description: "Independent mask255 hypothesis",
        },
      ],
      variables: [],
      outcomes: [],
    };
    return {
      ...sample,
      kind,
      game,
      rawSnapshot: JSON.stringify(sample.raw),
      sourceSnapshot: JSON.stringify(sample.source),
    };
  }
  if (kind !== "fc-call") {
    const literal = snesGameplayEffectControlCartridge(
        kind === "sfc-mode" ? "sfc-game-mode" : "sfc-rejoin-clones",
      ),
      sample = await snesStateChangeFixture([...literal.program], {
        bytes: literal.bytes,
      }),
      report = projectCartridgeGameplay(sample.source, evidence),
      game = gameplayEffectControlGame(report, literal);
    if (kind === "sfc-mode") {
      const action = game.controls[0]!;
      game.controls.push(
        { ...action, id: "other-mask", mask: 1, button: "OtherMask" },
        { ...action, id: "whole", mask: null, button: "WholeInput" },
      );
    }
    return {
      ...sample,
      kind,
      literal,
      game,
      rawSnapshot: JSON.stringify(sample.raw),
      sourceSnapshot: JSON.stringify(sample.source),
    };
  }
  const literal = fcProgram(),
    path = "/synthetic/verification-route-call.nes",
    derived = await deriveNesFixtureTrace(
      literal.bytes,
      literal.bytes.subarray(literal.prgOffset, literal.chrOffset),
      gameplayVerificationRouteRequest(kind, path),
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: literal.bytes.length,
        sha256: createHash("sha256").update(literal.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored conditional route, not observed gameplay."],
    }),
    source = adaptNesTraceGameplaySource(raw),
    report = projectCartridgeGameplay(source, evidence);
  return {
    raw,
    source,
    kind,
    literal,
    game: gameplayVerificationRouteFcGame(report, literal),
    rawSnapshot: JSON.stringify(raw),
    sourceSnapshot: JSON.stringify(source),
  };
}
