import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";

const evidence = `ev_${"d".repeat(64)}`;
export function projectAddressSelection(
  source: GameplaySource,
  games?: readonly GameplayGameInput[],
) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
}
function consumer(source: GameplaySource) {
  const report = projectAddressSelection(source),
    rule = report.conditional_rules
      .filter(
        (rule) => rule.admission === "followed" && rule.condition.flag === "z",
      )
      .at(-1);
  if (rule === undefined)
    throw new Error("Missing actual final comparison condition");
  const index = new GameplayCausalIndex(report),
    scope = new Set(report.points.map((point) => point.id));
  return {
    source,
    report,
    rule,
    index,
    scope,
    slice: index.slice(rule, scope),
  };
}

export async function nesAddressSelectionConsumer(
  program: readonly number[],
  input = false,
) {
  const rom = nesPpuFixture([...program, 2]);
  for (const [address, value] of [
    [0xc200, 3],
    [0xc201, 7],
    [0xc202, 7],
    [0xc203, 9],
  ] as const)
    rom.bytes[rom.programOffset + address - rom.entry] = value;
  const path = "/synthetic/address-selection-consumers.nes",
    result = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        max_instructions: 96,
        ...(input
          ? {
              initial_controllers: {
                model: "standard-controllers",
                buttons: [1, null],
                strobe: true,
                ports: [{}, {}],
                dma_reads: "absent",
                oam_dma_pending: { status: "none" },
              },
            }
          : {}),
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: result.header,
      code_trace: result.trace,
      limitations: ["Authored native table lookup; no observed play."],
    });
  return { ...consumer(adaptNesTraceGameplaySource(raw)), raw };
}

export async function snesAddressSelectionConsumer(
  program: readonly number[],
  m = true,
) {
  const bytes = snesGameplayFixtureBytes("threshold").bytes;
  bytes.fill(0xdb, 512, 768);
  bytes.set([3, 7, 0, 9], 768);
  bytes[512 + 0x201] = 7;
  const fixture = await snesStateChangeFixture(program, { bytes, m });
  return { ...consumer(fixture.source), raw: fixture.raw };
}

export function addressSelectionGame(entry: string): GameplayGameInput {
  return {
    id: "selected",
    title: "Caller table interpretation",
    objective: null,
    entry_point_ids: [entry],
    controls: [],
    variables: [],
    outcomes: [],
  };
}
