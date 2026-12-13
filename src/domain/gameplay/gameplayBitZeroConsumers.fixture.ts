import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import { nesGameplayInputPairFixtureBytes } from "./nesGameplayInputPair.fixture.js";

const evidence = `ev_${"c".repeat(64)}`;
export const projectBitZero = (
  source: Parameters<typeof projectCartridgeGameplay>[0],
  games?: readonly GameplayGameInput[],
) =>
  cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );

export async function bitZeroConsumersFixture(
  body: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const rom = nesPpuFixture([...body, 0xf0, 4, 0xa9, 1, 0x85, 0x11, 2]),
    path = "/synthetic/bit-zero-consumers.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        max_instructions: 128,
        ...extra,
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Authored native source, not observed play."],
    }),
    source = adaptNesTraceGameplaySource(raw),
    report = projectBitZero(source),
    rule = report.conditional_rules.find(
      (rule) => rule.admission === "followed" && rule.condition.flag === "z",
    )!,
    bit = report.points.find((point) => point.mnemonic === "BIT")!,
    scope = new Set(report.points.map((point) => point.id)),
    index = new GameplayCausalIndex(report);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing native trace");
  return { trace: raw.code_trace, source, report, rule, bit, scope, index };
}

export function chosenBitZeroBranch(body: readonly number[]) {
  return {
    branch_choices: [
      { address: nesPpuFixture([]).entry + body.length, taken: false },
    ],
  };
}

/** The pair result is P & C; a third read is a distinct dynamic BIT operand. */
export async function bitZeroPairConsumersFixture(
  mode: "input" | "operand" | "joint" | "joint-input",
) {
  const fixture = nesGameplayInputPairFixtureBytes("both", {
      earlier: 1,
      later: 1,
    }),
    prefix = fixture.program.slice(
      0,
      fixture.addresses.result_read - fixture.entry,
    ),
    tail =
      mode === "operand"
        ? [0xa9, 1, 0x24, 0x22]
        : mode === "input"
          ? [0xa9, 1, 0x85, 0x30, 0xa5, 0x22, 0x24, 0x30]
          : mode === "joint-input"
            ? [0xad, 0x16, 0x40, 0x29, 1, 0x85, 0x30, 0xa5, 0x22, 0x24, 0x30]
            : [0xad, 0x16, 0x40, 0x29, 1, 0x24, 0x22];
  return bitZeroConsumersFixture([...prefix, ...tail], {
    initial_controllers: fixture.request.initial_controllers,
  });
}
