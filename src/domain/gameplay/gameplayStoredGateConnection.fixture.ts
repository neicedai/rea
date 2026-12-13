import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { gameplayComparisonMemoryFixture } from "./gameplayComparisonMemorySources.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import {
  projectCartridgeGameplay,
  projectCartridgeGameplayClues,
  gameplaySourceIdentity,
} from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { labelIndex, controlKey } from "./gameplayDraftLabels.js";
import {
  gameplayCallerEvidenceIndex,
  gameplayCallerStatements,
} from "./gameplayCallerStatements.js";
import { gameplayInputWriteStatements } from "./gameplayInputStatements.js";
import { gameplayLocalConditionNarratives } from "./gameplayConditionNarratives.js";
import { indexGameplayRegisterInputNarratives } from "./gameplayRegisterInputStatements.js";
import { gameplayUpdateChainStatements } from "./gameplayUpdateChainStatements.js";
import { memoryFlowStatements } from "./gameplayMachineStatements.js";
import { gameplayDraftRuleInputs } from "./gameplayDraftRuleInputs.js";
import { gameplayStoredResultConditionNarratives } from "./gameplayStoredResultConditionNarratives.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayPlayGuideInputs } from "./gameplayPlayGuideInputs.js";
import { indexGameplayStoredGateOwners } from "./gameplayStoredGateOwners.js";
import { gameplayScopeIndex } from "./gameplayScope.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";
import type { GameplayStoredGateView } from "./gameplayStoredGateOwners.js";

export type GameplayStoredGateConnectionKind =
  | "main"
  | "and0"
  | "samecell"
  | "whole";

/** Authored instructions retain unknown seed/input/mode values and join both CMP exits. */
export function gameplayStoredGateConnectionProgram(
  kind: GameplayStoredGateConnectionKind = "main",
  platform: "nes" | "snes" = "snes",
) {
  const nes = platform === "nes",
    root = nes ? 0xc100 : 0x808000,
    cell = nes ? 0x10 : 0x900,
    mode = nes ? 5 : 0x905,
    program: number[] = [],
    addresses: Record<string, number> = { root },
    branches: { offset: number; label: string; target: string }[] = [];
  function emit(label: string, ...bytes: number[]) {
    addresses[label] = root + program.length;
    program.push(...bytes);
  }
  function ram(load: boolean, address: number) {
    return nes
      ? [load ? 0xa5 : 0x85, address]
      : [load ? 0xad : 0x8d, address & 255, address >>> 8];
  }
  function branch(label: string, target: string) {
    emit(label, 0xf0, 0);
    branches.push({ offset: program.length - 1, label, target });
  }
  emit("decimal", 0xd8);
  emit("initial", ...ram(true, nes ? 2 : 0x902));
  emit("seed", ...ram(false, cell));
  emit("input", 0xad, nes ? 0x16 : 0x18, nes ? 0x40 : 0x42);
  if (kind !== "whole") emit("inputMask", 0x29, nes ? 1 : 128);
  branch("outer", "outside");
  emit("mode", ...ram(true, mode));
  emit("modeMask", 0x29, 1);
  branch("modeGuard", "joined");
  emit("load", ...ram(true, cell));
  emit("carry", 0x18);
  emit("add", 0x69, 1);
  emit("output", ...ram(false, cell));
  emit("post", 0x29, kind === "and0" ? 0 : 15);
  emit("compare", 0xc9, kind === "and0" ? 0 : 2);
  branch("threshold", "joined");
  emit("fallthrough", 0xea);
  emit("joined", 0xa9, kind === "samecell" ? 2 : 0);
  emit("joinWrite", ...ram(false, kind === "samecell" ? cell : cell + 1));
  if (kind === "samecell") {
    emit("secondPost", 0x29, 15);
    emit("secondCompare", 0xc9, 2);
    branch("secondThreshold", "outside");
    emit("secondFallthrough", 0xea);
  }
  emit("outside", nes ? 2 : 0xdb);
  for (const { offset, label, target } of branches)
    program[offset] = addresses[target]! - addresses[label]! - 2;
  return { platform, kind, root, cell, mode, program, addresses };
}

export async function gameplayStoredGateConnectionFixture(
  kind: GameplayStoredGateConnectionKind = "main",
  platform: "nes" | "snes" = "snes",
) {
  const literal = gameplayStoredGateConnectionProgram(kind, platform);
  if (platform === "snes")
    return {
      ...(await gameplayComparisonMemoryFixture(literal.program)),
      literal,
    };
  const rom = nesPpuFixture(literal.program),
    path = "/synthetic/stored-gate-trace.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        max_instructions: 64,
        initial_ram: [
          { address: 2, value: 1 },
          { address: 5, value: 1 },
        ],
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [1, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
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
      limitations: ["Conditional authored samples, not observed gameplay."],
    }),
    source = adaptNesTraceGameplaySource(raw);
  return {
    raw,
    rawSnapshot: JSON.stringify(raw),
    source,
    report: projectCartridgeGameplay(source, `ev_${"a".repeat(64)}`),
    literal,
  };
}

/** Reuse production Pending producers, preserving canonical owner order and event objects. */
export function gameplayStoredGateConnectionViews(
  source: GameplaySource,
  game?: GameplayGameInput,
) {
  const clues = {
      ...projectCartridgeGameplayClues(source),
      source: gameplaySourceIdentity(source, `ev_${"a".repeat(64)}`),
    },
    scope = game
      ? gameplayScopeIndex(source)(game.entry_point_ids)
      : new Set(source.nodes.map((node) => node.point.id)),
    bindings = new Map(
      clues.input_candidates.flatMap((input) =>
        input.button_mapping === null
          ? []
          : [
              [
                controlKey(input.access_ref, input.button_mapping.mask),
                input.button_mapping,
              ] as const,
            ],
      ),
    ),
    labels = labelIndex(game, bindings),
    causal = new GameplayCausalIndex(clues),
    accesses = new Map(
      clues.memory_accesses.map((access) => [access.source_ref, access]),
    ),
    rules = clues.conditional_rules.filter(
      (rule) => scope.has(rule.branch.id) && rule.admission === "followed",
    ),
    caller = gameplayCallerStatements(game, gameplayCallerEvidenceIndex(clues)),
    outcome_supports = caller.outcome_supports,
    inputWrites = gameplayInputWriteStatements(
      clues.input_state_links,
      labels,
      scope,
    ),
    local = gameplayLocalConditionNarratives(
      { causal, labels, scope, accesses, rules, game, outcome_supports },
      indexGameplayRegisterInputNarratives([], labels),
    ),
    updates = gameplayUpdateChainStatements({
      index: causal,
      rules,
      labels,
      scope,
      game,
      outcome_supports,
      inputWrites,
    }),
    direct = memoryFlowStatements({
      clues,
      rules,
      labels,
      scope,
      game,
      outcome_supports,
      inputWrites,
      skipReads: updates.coveredReads,
    }),
    original = [...local.summaries, ...direct.summaries, ...updates.summaries],
    enriched = gameplayDraftRuleInputs({
      index: { source, accesses },
      clues,
      scope,
      summaries: original,
      labels,
      game,
      outcome_supports,
    }),
    stored = gameplayStoredResultConditionNarratives({
      clues,
      owners: enriched.summaries,
      statements: [],
      game,
      scope,
      labels,
      outcome_supports,
    }),
    owners = [...enriched.summaries, ...stored.summaries],
    index = indexGameplayPlayGuideFacts({
      clues,
      owners,
      statements: [],
      game,
      scope,
      labels,
    }),
    query = {
      scope,
      labels,
      index,
      control_target_frontiers: clues.control_target_frontiers,
    },
    views: GameplayStoredGateView[] = owners.map((owner, position) => {
      const current = { ...query, owner };
      return {
        query: current,
        position,
        controls: gameplayPlayGuideInputs(current).scoped_controls,
      };
    });
  return {
    clues,
    scope,
    labels,
    owners,
    query,
    views,
    gates: indexGameplayStoredGateOwners(views),
  };
}
