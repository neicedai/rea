import { createHash } from "node:crypto";
import {
  gameplayStateBehaviorProgram,
  gameplayStateBehaviorRequest,
  type GameplayStateBehaviorKind,
} from "./gameplayStateBehaviors.fixture.js";
import {
  gameplayStateUseClueProgram,
  gameplayStateUseClueRequest,
} from "./gameplayStateUseClues.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { parseNesHeader } from "../nes.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

const reusedKinds = [
  "nes-known-adc-reload",
  "snes-known-adc16-reload",
  "sfc-dynamic-rhs",
  "snes-io-bit-inc",
] as const;
const reloadKinds = [
  "nes-copy-other-reload",
  "nes-overwrite-reload",
  "snes-partial-word-reload",
  "snes-call-cut-reload",
] as const;
const authoredKinds = [
  "nes-inc-unknown",
  "nes-dec-unknown",
  "snes-inc16-unknown",
  "snes-dec16-unknown",
  "nes-clear",
  "nes-toggle",
  "nes-identity",
  "snes-wrapped-sign",
  "snes-constant-left",
] as const;
export const gameplayStateConditionChangeKinds = [
  ...reusedKinds,
  ...reloadKinds,
  ...authoredKinds,
] as const;
export type GameplayStateConditionChangeKind =
  (typeof gameplayStateConditionChangeKinds)[number];
type ReloadKind = (typeof reloadKinds)[number];
type AuthoredKind = (typeof authoredKinds)[number];
type Program = {
  kind: GameplayStateConditionChangeKind;
  platform: "nes" | "snes";
  root: number;
  bytes: Buffer;
  program: readonly number[] | Uint8Array;
  addresses: Readonly<Record<string, number>>;
  width_bits: 8 | 16;
};
const reload = (kind: GameplayStateConditionChangeKind): kind is ReloadKind =>
  reloadKinds.some((value) => value === kind);
const authored = (
  kind: GameplayStateConditionChangeKind,
): kind is AuthoredKind => authoredKinds.some((value) => value === kind);
function baseKind(kind: ReloadKind): GameplayStateBehaviorKind {
  const originals = {
    "nes-copy-other-reload": "nes-copy-other",
    "nes-overwrite-reload": "nes-same-value-overwrite",
    "snes-partial-word-reload": "snes-partial-word",
    "snes-call-cut-reload": "snes-call-cut",
  } as const satisfies Record<ReloadKind, GameplayStateBehaviorKind>;
  return originals[kind];
}
function withReload(kind: ReloadKind): Program {
  const base = gameplayStateBehaviorProgram(baseKind(kind)),
    offset = base.addresses.compare! - base.root,
    inserted = base.platform === "nes" ? [0xa5, 0x10] : [0xad, 0, 9],
    program = [
      ...base.program.slice(0, offset),
      ...inserted,
      ...base.program.slice(offset),
    ],
    addresses = Object.fromEntries(
      Object.entries(base.addresses).map(([name, address]) => [
        name,
        address >= base.addresses.compare!
          ? address + inserted.length
          : address,
      ]),
    ),
    bytes = Buffer.from(base.bytes);
  addresses.afterRead = base.root + offset;
  bytes.set(program, base.programOffset);
  return { ...base, kind, program, bytes, addresses };
}
function ioDerived(): Program {
  // Exact existing ComparisonStateTransition.workflow unknown-scalar program and native root settings.
  const { bytes } = snesGameplayFixtureBytes("threshold"),
    root = 0x808000,
    program = [
      0xad, 0x18, 0x42, 0x29, 1, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9, 1,
      0xf0, 1, 0xdb, 0xdb,
    ];
  bytes.set([...program, 0xdb], 512);
  return {
    kind: "snes-io-bit-inc",
    platform: "snes",
    root,
    bytes,
    program,
    width_bits: 8,
    addresses: {
      input: root,
      mask: root + 3,
      sourceStore: root + 5,
      store: root + 8,
      afterRead: root + 11,
      compare: root + 14,
      branch: root + 16,
    },
  };
}
function rmwOpcode(kind: AuthoredKind, nes: boolean) {
  if (nes) return kind === "nes-dec-unknown" ? 0xc6 : 0xe6;
  return kind === "snes-dec16-unknown" ? 0xce : 0xee;
}
function comparisonValue(kind: AuthoredKind) {
  if (kind === "nes-inc-unknown") return 2;
  if (kind === "snes-dec16-unknown") return 65535;
  return kind === "snes-wrapped-sign" ? 128 : 0;
}
function newProgram(kind: AuthoredKind): Program {
  const nes = kind.startsWith("nes-"),
    word = kind.includes("16"),
    base = gameplayStateBehaviorProgram(
      nes ? "nes-unknown-adc" : "snes-unknown-adc16",
    ),
    root = base.root,
    program: number[] = [],
    addresses: Record<string, number> = {};
  const emit = (name: string, ...bytes: number[]) => {
    addresses[name] = root + program.length;
    program.push(...bytes);
  };
  if (!nes) emit("decimal", 0xd8);
  if (word) emit("word", 0xc2, 0x20);
  if (
    kind === "nes-clear" ||
    kind === "nes-toggle" ||
    kind === "nes-identity"
  ) {
    emit("read", 0xa5, 0x10);
    emit(
      "operation",
      kind === "nes-toggle" ? 0x49 : 0x29,
      kind === "nes-toggle" ? 1 : kind === "nes-identity" ? 255 : 0,
    );
    emit("store", 0x85, 0x10);
  } else emit("store", rmwOpcode(kind, nes), ...(nes ? [0x10] : [0, 9]));
  emit(
    "afterRead",
    ...(nes
      ? [0xa5, 0x10]
      : kind === "snes-constant-left"
        ? [0xa9, 2]
        : [0xad, 0, 9]),
  );
  const value = comparisonValue(kind);
  emit(
    "compare",
    ...(kind === "snes-constant-left"
      ? [0xcd, 0, 9]
      : [0xc9, value & 255, ...(word ? [value >>> 8] : [])]),
  );
  emit(
    "branch",
    kind === "snes-wrapped-sign"
      ? 0x30
      : kind === "snes-constant-left"
        ? 0xb0
        : 0xf0,
    1,
  );
  emit("stop", nes ? 2 : 0xdb, nes ? 2 : 0xdb);
  const bytes = Buffer.from(base.bytes);
  bytes.set(program, base.programOffset);
  return {
    kind,
    platform: base.platform,
    root,
    program,
    addresses,
    bytes,
    width_bits: word ? 16 : 8,
  };
}

/** Four existing models and thirteen explicitly authored fixed-budget variants, without fabricated facts. */
export function gameplayStateConditionChangeProgram(
  kind: GameplayStateConditionChangeKind,
): Program {
  if (reload(kind)) return withReload(kind);
  if (authored(kind)) return newProgram(kind);
  if (kind === "snes-io-bit-inc") return ioDerived();
  if (kind === "sfc-dynamic-rhs")
    return { ...gameplayStateUseClueProgram(kind), kind, width_bits: 8 };
  return { ...gameplayStateBehaviorProgram(kind), kind };
}
export function gameplayStateConditionChangeRequest(
  kind: GameplayStateConditionChangeKind,
  path: string,
) {
  if (kind === "sfc-dynamic-rhs")
    return gameplayStateUseClueRequest(kind, path);
  if (kind === "snes-io-bit-inc")
    return {
      path,
      roots: [
        {
          address: 0x808000,
          initial_cpu: { e: false, m: true, x: true, c: null },
          initial_stack_pointer: 0x1ff0,
          initial_data_bank: 0,
          initial_direct_page: 0,
          hdma_events: [],
          interrupt_events: [],
        },
      ],
      max_work_items: 128,
    };
  const base = reload(kind)
      ? baseKind(kind)
      : authored(kind)
        ? kind.startsWith("nes-")
          ? "nes-unknown-adc"
          : "snes-unknown-adc16"
        : kind,
    request = gameplayStateBehaviorRequest(base, path),
    literal = gameplayStateConditionChangeProgram(kind);
  return literal.platform === "nes" && "max_instructions" in request
    ? {
        ...request,
        branch_choices: [{ address: literal.addresses.branch!, taken: true }],
      }
    : request;
}
export function gameplayStateConditionChangeGame(
  report: CartridgeGameplayReport,
  kind: GameplayStateConditionChangeKind,
): GameplayGameInput {
  return {
    id: kind,
    title: "Unannotated original single-update condition change",
    objective: null,
    entry_point_ids: report.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [],
    variables: [],
    outcomes: [],
  };
}
async function nesRaw(kind: GameplayStateConditionChangeKind) {
  const literal = gameplayStateConditionChangeProgram(kind),
    path = `/synthetic/state-condition-${kind}.nes`,
    request = gameplayStateConditionChangeRequest(kind, path),
    parsed = parseNesHeader(literal.bytes);
  if (!parsed.ok || !("max_instructions" in request))
    throw new Error("Expected authored NES request");
  const derived = await deriveNesFixtureTrace(
    literal.bytes,
    literal.bytes.subarray(
      parsed.value.prgRom.offset,
      parsed.value.prgRom.offset + parsed.value.prgRom.size,
    ),
    request,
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
      "Authored single-update domain, not observed play or a before/after branch execution.",
    ],
  });
  return { raw, native_request: request };
}
async function snesRaw(kind: GameplayStateConditionChangeKind) {
  const literal = gameplayStateConditionChangeProgram(kind),
    path = `/synthetic/state-condition-${kind}.sfc`,
    request = gameplayStateConditionChangeRequest(kind, path),
    parsed = parseSnesRom(literal.bytes);
  if (
    !parsed.ok ||
    !("roots" in request) ||
    request.max_work_items === undefined
  )
    throw new Error("Expected authored SFC request");
  const roots = request.roots.map((root) => ({
      address: root.address,
      entry_source: "caller" as const,
      context: root.initial_cpu,
      stack_pointer: root.initial_stack_pointer,
      data_bank: root.initial_data_bank,
      direct_page: root.initial_direct_page,
      hdma_events: root.hdma_events,
      interrupt_events: root.interrupt_events,
    })),
    options = { maxWorkItems: request.max_work_items },
    discovery = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: literal.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside authored state-condition ROM");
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
      limitations: [
        "Authored original-domain condition changes, not observed game behavior.",
      ],
    },
    discovery: { ...discovery, status: "derived" },
  });
  return { raw, native_request: { roots, options } };
}
export async function gameplayStateConditionChangesRawFixture(
  kind: GameplayStateConditionChangeKind,
) {
  const literal = gameplayStateConditionChangeProgram(kind),
    actual =
      literal.platform === "nes" ? await nesRaw(kind) : await snesRaw(kind);
  return { ...actual, kind, literal, rawSnapshot: JSON.stringify(actual.raw) };
}
export async function gameplayStateConditionChangesFixture(
  kind: GameplayStateConditionChangeKind,
) {
  const actual = await gameplayStateConditionChangesRawFixture(kind);
  const source =
    actual.literal.platform === "nes"
      ? (
          await import("./nesTraceGameplaySource.js")
        ).adaptNesTraceGameplaySource(
          nesCodeTraceReportSchema.parse(actual.raw),
        )
      : (await import("./snesGameplaySource.js")).adaptSnesGameplaySource(
          snesCodeDiscoveryReportSchema.parse(actual.raw),
        );
  return { ...actual, source };
}
