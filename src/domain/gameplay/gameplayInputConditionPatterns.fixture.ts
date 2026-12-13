import { createHash } from "node:crypto";
import {
  nesGameplayInputPairFixtureBytes,
  type NesGameplayInputPairKind,
} from "./nesGameplayInputPair.fixture.js";
import {
  gameplayWriteOutputProgram,
  gameplayWriteOutputRequest,
} from "./gameplayWriteOutput.fixture.js";
import {
  gameplayVerificationRouteProgram,
  gameplayVerificationRouteRequest,
} from "./gameplayVerificationRoutes.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { err, ok } from "../result.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const nesKinds = [
  "nes-press",
  "nes-press-zero",
  "nes-release",
  "nes-both",
  "nes-changed",
  "nes-complement",
  "nes-unknown-earlier",
  "nes-port-mismatch",
  "nes-same-read",
] as const;
const reusedKinds = [
  "sfc-game-mode",
  "sfc-chain",
  "sfc-chain-and0",
  "sfc-overwrite",
  "sfc-unknown-both",
] as const;
const newKinds = ["sfc-all3", "sfc-any3", "sfc-partial3"] as const;
export const gameplayInputConditionPatternKinds = [
  ...nesKinds,
  ...reusedKinds,
  ...newKinds,
] as const;
export type GameplayInputConditionPatternKind =
  (typeof gameplayInputConditionPatternKinds)[number];
type NesKind = (typeof nesKinds)[number];
type NewKind = (typeof newKinds)[number];
type Program = {
  kind: GameplayInputConditionPatternKind;
  platform: "nes" | "snes";
  root: number;
  bytes: Uint8Array;
  program: readonly number[] | Uint8Array;
  addresses: Readonly<Record<string, number>>;
};
const isNes = (kind: GameplayInputConditionPatternKind): kind is NesKind =>
  nesKinds.some((value) => value === kind);
const isNew = (kind: GameplayInputConditionPatternKind): kind is NewKind =>
  newKinds.some((value) => value === kind);
function pair(kind: NesKind) {
  const selected = {
    "nes-press": "press",
    "nes-press-zero": "press",
    "nes-release": "release",
    "nes-both": "both",
    "nes-changed": "changed",
    "nes-complement": "complement",
    "nes-unknown-earlier": "unknown-earlier",
    "nes-port-mismatch": "port-mismatch",
    "nes-same-read": "same-read",
  } as const satisfies Record<NesKind, NesGameplayInputPairKind>;
  return nesGameplayInputPairFixtureBytes(selected[kind], {
    earlier: 0,
    later: kind === "nes-press-zero" ? 0 : 1,
  });
}
function authored(kind: NewKind): Program {
  const root = 0x808000,
    program: number[] = [],
    addresses: Record<string, number> = {};
  const emit = (name: string, ...bytes: number[]) => {
    addresses[name] = root + program.length;
    program.push(...bytes);
  };
  emit("seed", 0x9c, 0x10, 9);
  emit("first", 0xad, 0x18, 0x42);
  emit("firstMask", 0x29, 1);
  emit("firstStore", 0x8d, 0, 9);
  emit("second", 0xad, 0x19, 0x42);
  emit("secondMask", 0x29, 2);
  emit("secondStore", 0x8d, 1, 9);
  // The partial case's third source is an unseeded original RAM read, never an IO parameter.
  emit(
    "third",
    0xad,
    kind === "sfc-partial3" ? 2 : 0x1a,
    kind === "sfc-partial3" ? 9 : 0x42,
  );
  emit("thirdMask", 0x29, 4);
  emit("combineFirst", 0x0d, 0, 9);
  emit("combineSecond", 0x0d, 1, 9);
  emit("compare", 0xc9, kind === "sfc-any3" ? 0 : 7);
  emit("branch", kind === "sfc-any3" ? 0xf0 : 0xd0, 3);
  emit("increment", 0xee, 0x10, 9);
  emit("reload", 0xad, 0x10, 9);
  emit("thresholdCompare", 0xc9, 1);
  emit("threshold", 0xd0, 5);
  emit("candidateValue", 0xa9, 1);
  emit("candidate", 0x8d, 0x11, 9);
  emit("stop", 0xdb);
  const bytes = snesCartridgeFixture({ copierHeader: true });
  bytes.set(program, 512);
  return { kind, platform: "snes", root, bytes, program, addresses };
}

/** Fourteen unchanged authored models and three explicitly new three-source Boolean models. */
export function gameplayInputConditionPatternProgram(
  kind: GameplayInputConditionPatternKind,
): Program {
  if (isNes(kind)) {
    const literal = pair(kind);
    return {
      kind,
      platform: "nes",
      root: literal.entry,
      bytes: literal.bytes,
      program: literal.program,
      addresses: {
        ...Object.fromEntries(
          Object.entries(literal.addresses).filter(
            (entry): entry is [string, number] => typeof entry[1] === "number",
          ),
        ),
        branch: literal.addresses.input_branch,
        compare: literal.addresses.input_mask,
      },
    };
  }
  if (isNew(kind)) return authored(kind);
  const literal =
    kind === "sfc-game-mode"
      ? gameplayVerificationRouteProgram("sfc-mode")
      : gameplayWriteOutputProgram(kind);
  return { ...literal, kind };
}

export function gameplayInputConditionPatternRequest(
  kind: GameplayInputConditionPatternKind,
  path: string,
) {
  if (isNes(kind)) return { ...pair(kind).request, path };
  if (kind === "sfc-game-mode")
    return gameplayVerificationRouteRequest("sfc-mode", path);
  if (!isNew(kind)) return gameplayWriteOutputRequest(kind, path);
  return {
    path,
    roots: [
      {
        address: 0x808000,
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
export function gameplayInputConditionPatternGame(
  report: CartridgeGameplayReport,
  kind: GameplayInputConditionPatternKind,
): GameplayGameInput {
  return {
    id: kind,
    title: "Unannotated original Boolean input condition",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((value) =>
      value.point_id === null ? [] : [value.point_id],
    ),
    controls: [],
    variables: [],
    outcomes: [],
  };
}

async function nesRaw(kind: NesKind) {
  const literal = pair(kind),
    path = `/synthetic/condition-pattern-${kind}.nes`,
    native_request = gameplayInputConditionPatternRequest(kind, path);
  if (!("max_instructions" in native_request))
    throw new Error("Expected original NES request");
  const derived = await deriveNesFixtureTrace(
    literal.bytes,
    literal.bytes.subarray(literal.prgOffset, literal.chrOffset),
    native_request,
  );
  const raw = nesCodeTraceReportSchema.parse({
    artifact: {
      path,
      bytes: literal.bytes.length,
      sha256: createHash("sha256").update(literal.bytes).digest("hex"),
    },
    header: derived.header,
    code_trace: derived.trace,
    limitations: [
      "Authored frozen/live input snapshots, not an observed press or frame timeline.",
    ],
  });
  return { raw, native_request };
}
async function snesRaw(kind: GameplayInputConditionPatternKind) {
  const literal = gameplayInputConditionPatternProgram(kind),
    path = `/synthetic/condition-pattern-${kind}.sfc`,
    request = gameplayInputConditionPatternRequest(kind, path),
    parsed = parseSnesRom(literal.bytes);
  if (
    !("roots" in request) ||
    request.max_work_items === undefined ||
    !parsed.ok
  )
    throw new Error("Expected original SFC request and ROM");
  const roots = request.roots.map((root) => ({
      address: root.address,
      entry_source: "caller" as const,
      context: root.initial_cpu,
      stack_pointer: root.initial_stack_pointer,
      data_bank: root.initial_data_bank,
      direct_page: root.initial_direct_page,
      interrupt_events: root.interrupt_events,
      hdma_events: root.hdma_events,
    })),
    options = { maxWorkItems: request.max_work_items },
    native_request = { roots, options };
  const discovery = await discoverSnesCode(
    (address) => {
      const mapped = mapSnesCpuAddress(parsed.value, address);
      return mapped.status === "rom"
        ? ok({
            value: literal.bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside authored condition-pattern ROM");
    },
    roots,
    options,
  );
  const raw = snesCodeDiscoveryReportSchema.parse({
    cartridge: {
      artifact: {
        path,
        bytes: literal.bytes.length,
        sha256: createHash("sha256").update(literal.bytes).digest("hex"),
      },
      header: parsed.value,
      address_lookup: null,
      offset_lookup: null,
      limitations: ["Authored Boolean models, not observed play."],
    },
    discovery: { ...discovery, status: "derived" },
  });
  return { raw, native_request };
}
/** This pure-native boundary does not invoke the gameplay adapter. */
export async function gameplayInputConditionPatternsRawFixture(
  kind: GameplayInputConditionPatternKind,
) {
  const actual = isNes(kind) ? await nesRaw(kind) : await snesRaw(kind);
  return {
    ...actual,
    kind,
    literal: gameplayInputConditionPatternProgram(kind),
    rawSnapshot: JSON.stringify(actual.raw),
  };
}
export async function gameplayInputConditionPatternsFixture(
  kind: GameplayInputConditionPatternKind,
) {
  const actual = await gameplayInputConditionPatternsRawFixture(kind);
  const source = isNes(kind)
    ? (await import("./nesTraceGameplaySource.js")).adaptNesTraceGameplaySource(
        nesCodeTraceReportSchema.parse(actual.raw),
      )
    : (await import("./snesGameplaySource.js")).adaptSnesGameplaySource(
        snesCodeDiscoveryReportSchema.parse(actual.raw),
      );
  return { ...actual, source };
}
