import { createHash } from "node:crypto";
import {
  gameplayStateBehaviorProgram,
  gameplayStateBehaviorRequest,
  gameplayStateBehaviorsFixture,
} from "./gameplayStateBehaviors.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { parseNesHeader } from "../nes.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

export const gameplayStateUpdateRelationKinds = [
  "nes-unknown-adc",
  "nes-known-adc",
  "nes-unknown-and",
  "nes-register-inc",
  "nes-copy-other",
  "nes-mirror-overwrite",
  "snes-unknown-adc16",
  "snes-known-adc16",
  "snes-partial-word",
  "snes-xba-crossslots",
  "snes-same-value-overwrite8",
  "snes-call-cut",
  "snes-stz-zero",
  "snes-read-then-stz",
  "nes-self-or",
  "nes-self-xor",
  "nes-self-identity",
  "nes-rmw-dec",
] as const;
export type GameplayStateUpdateRelationKind =
  (typeof gameplayStateUpdateRelationKinds)[number];
type CustomKind =
  | "nes-self-or"
  | "nes-self-xor"
  | "nes-self-identity"
  | "nes-rmw-dec";
function custom(kind: GameplayStateUpdateRelationKind): kind is CustomKind {
  return (
    kind === "nes-self-or" ||
    kind === "nes-self-xor" ||
    kind === "nes-self-identity" ||
    kind === "nes-rmw-dec"
  );
}
const baseKind = (kind: CustomKind) =>
  kind === "nes-rmw-dec" ? "nes-unknown-adc" : "nes-unknown-and";

/** Custom literals alter only their original immediate ALU or final store opcode. */
export function gameplayStateUpdateRelationProgram(
  kind: GameplayStateUpdateRelationKind,
) {
  if (!custom(kind)) return gameplayStateBehaviorProgram(kind);
  const original = gameplayStateBehaviorProgram(baseKind(kind)),
    program = [...original.program],
    bytes = Buffer.from(original.bytes),
    offset = original.addresses.operation! - original.root;
  if (kind === "nes-rmw-dec")
    program[original.addresses.store! - original.root] = 0xc6;
  else {
    program[offset] =
      kind === "nes-self-or" ? 0x09 : kind === "nes-self-xor" ? 0x49 : 0x29;
    program[offset + 1] =
      kind === "nes-self-or" ? 128 : kind === "nes-self-identity" ? 255 : 15;
  }
  bytes.set(program, original.programOffset);
  return { ...original, kind, program, bytes };
}

export function gameplayStateUpdateRelationRequest(
  kind: GameplayStateUpdateRelationKind,
  path: string,
) {
  return gameplayStateBehaviorRequest(
    custom(kind) ? baseKind(kind) : kind,
    path,
  );
}

export function gameplayStateUpdateRelationGame(
  report: CartridgeGameplayReport,
  literal: ReturnType<typeof gameplayStateUpdateRelationProgram>,
): GameplayGameInput {
  const event = report.state_changes.find(
      (effect) => effect.point.address === literal.addresses.store,
    ),
    rule = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === literal.addresses.branch &&
        rule.admission === "followed",
    ),
    variables: GameplayGameInput["variables"] = [];
  for (const [position, write] of (event?.writes ?? []).entries())
    if (
      event?.write_facts.find((fact) => fact.write_ref === write.source_ref)
        ?.phase !== "rmw-dummy" &&
      write.address !== null &&
      (write.space === "nes-ram" || write.space === "snes-wram")
    )
      variables.push({
        id: `state-${position}`,
        space: write.space,
        address: write.address,
        at_point_ids: [write.point_id],
        label: `CallerState${position}`,
        description: "Original physical target; meaning remains unverified",
      });
  return {
    id: literal.kind,
    title: "Caller state update hypothesis",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [],
    variables,
    outcomes:
      rule === undefined
        ? []
        : [
            {
              id: "candidate",
              edge_ref: rule.edge_ref,
              kind: "win",
              description: "Caller candidate; unverified meaning",
            },
          ],
  };
}

/** Uses the actual native source factories, with no reconstructed CPU or before certificate. */
export async function gameplayStateUpdateRelationFixture(
  kind: GameplayStateUpdateRelationKind,
) {
  const literal = gameplayStateUpdateRelationProgram(kind);
  if (!custom(kind)) {
    const original = await gameplayStateBehaviorsFixture(kind);
    return {
      ...original,
      literal,
      sourceSnapshot: JSON.stringify(original.source),
    };
  }
  const header = parseNesHeader(literal.bytes);
  if (!header.ok) throw new Error(header.error);
  const path = `/synthetic/state-update-${kind}.nes`,
    native_request = gameplayStateUpdateRelationRequest(kind, path),
    derived = await deriveNesFixtureTrace(
      literal.bytes,
      literal.bytes.subarray(
        header.value.prgRom.offset,
        header.value.prgRom.offset + header.value.prgRom.size,
      ),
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
      limitations: ["Authored state update relation; not observed gameplay."],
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
