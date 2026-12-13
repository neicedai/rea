import { createHash } from "node:crypto";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { gameplayEffectControlConsumerFixture } from "./gameplayEffectControlConsumers.fixture.js";
import { gameplayEffectControlsNativeFixture } from "./gameplayEffectControlsNative.fixture.js";
import {
  gameplayEffectControlGame,
  snesGameplayEffectControlCartridge,
} from "../../../tests/fixtures/cartridgeGameplayEffectControlCartridges.js";
import {
  gameplayPointerSelectionGame,
  snesGameplayPointerSelectionCartridge,
} from "../../../tests/fixtures/cartridgeGameplayPointerSelectionCartridges.js";
import {
  gameplayAddressSelectionGame,
  snesGameplayAddressSelectionCartridge,
} from "../../../tests/fixtures/cartridgeGameplayAddressSelectionCartridges.js";

export const candidateActionEvidence = `ev_${"c".repeat(64)}`;
export type CandidateActionKind =
  | "main"
  | "clones"
  | "pointer"
  | "index"
  | "unknown"
  | "nes-unknown"
  | "passive";
type Cartridge =
  | ReturnType<typeof snesGameplayEffectControlCartridge>
  | ReturnType<typeof snesGameplayPointerSelectionCartridge>
  | ReturnType<typeof snesGameplayAddressSelectionCartridge>;

/** Reuse pure authored public cartridges and their exact native root requests. */
async function native(cartridge: Cartridge) {
  const parsed = parseSnesRom(cartridge.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const discovery = await discoverSnesCode(
    (address) => {
      const mapped = mapSnesCpuAddress(parsed.value, address);
      return mapped.status === "rom"
        ? ok({
            value: cartridge.bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside the authored candidate-action fixture ROM");
    },
    cartridge.request.roots.map((root) => ({
      address: root.address,
      entry_source: "caller" as const,
      context: root.initial_cpu,
      decimal_mode: root.initial_decimal_mode,
      stack_pointer: root.initial_stack_pointer,
      direct_page: root.initial_direct_page,
      data_bank: root.initial_data_bank,
      hdma_events: root.hdma_events,
      interrupt_events: root.interrupt_events,
    })),
    { maxWorkItems: cartridge.request.max_work_items },
  );
  const raw = snesCodeDiscoveryReportSchema.parse({
    cartridge: {
      artifact: {
        path: `/synthetic/candidate-action-${cartridge.kind}.sfc`,
        bytes: cartridge.bytes.length,
        sha256: createHash("sha256").update(cartridge.bytes).digest("hex"),
      },
      header: parsed.value,
      address_lookup: null,
      offset_lookup: null,
      limitations: ["Authored native fixture, not observed gameplay."],
    },
    discovery: { ...discovery, status: "derived" },
  });
  return { raw, source: adaptSnesGameplaySource(raw) };
}

export async function gameplayCandidateActionFixture(
  kind: CandidateActionKind = "main",
) {
  if (kind === "passive" || kind === "unknown" || kind === "nes-unknown") {
    const sample =
      kind === "passive"
        ? await snesStateChangeFixture([
            0xad, 0, 9, 0xc9, 1, 0xf0, 1, 0xdb, 0xdb,
          ])
        : kind === "nes-unknown"
          ? await gameplayEffectControlsNativeFixture("nes", "nes-join")
          : await gameplayEffectControlConsumerFixture();
    const addresses: Record<string, number> = {};
    const raw_before = structuredClone(sample.raw),
      source_before = structuredClone(sample.source),
      plain = projectCartridgeGameplay(sample.source, candidateActionEvidence);
    return {
      kind,
      ...sample,
      raw_before,
      source_before,
      plain,
      report: plain,
      game: undefined,
      addresses,
    };
  }
  const cartridge =
    kind === "pointer"
      ? snesGameplayPointerSelectionCartridge("sfc-long-word")
      : kind === "index"
        ? snesGameplayAddressSelectionCartridge("long-index")
        : snesGameplayEffectControlCartridge(
            kind === "main" ? "sfc-game-mode" : "sfc-rejoin-clones",
          );
  // A literal table-data variant preserves the existing pointer program and request.
  if (kind === "pointer") cartridge.bytes[512 + 0x100] = 1;
  // Give each original cloned INC an actual subsequent read/compare owner.
  if (kind === "clones") {
    const tail = cartridge.addresses.outside!;
    cartridge.bytes.set(
      [0xad, 1, 9, 0xc9, 4, 0xf0, 1, 0xdb, 0xdb],
      512 + tail - 0x808000,
    );
    cartridge.addresses.cloneThreshold = tail + 5;
  }
  const sample = await native(cartridge),
    raw_before = structuredClone(sample.raw),
    source_before = structuredClone(sample.source),
    plain = projectCartridgeGameplay(sample.source, candidateActionEvidence);
  const game =
    "pointer_cells" in cartridge
      ? gameplayPointerSelectionGame(plain, cartridge)
      : "counter" in cartridge
        ? gameplayAddressSelectionGame(plain, cartridge)
        : gameplayEffectControlGame(plain, cartridge);
  if (kind === "main") {
    const exact = game.controls[0]!;
    game.controls.push({
      ...exact,
      id: "whole",
      mask: null,
      button: "CallerWholeByte",
    });
    game.variables.push({
      id: "seed",
      space: "snes-wram",
      address: 0x900,
      at_point_ids: [
        plain.points.find(
          (point) => point.address === cartridge.addresses.seed,
        )!.id,
      ],
      label: "CallerSeed",
      description: "Caller name at the original seed only",
    });
  }
  const report = projectCartridgeGameplay(
    sample.source,
    candidateActionEvidence,
    [game],
  );
  return {
    kind,
    ...sample,
    raw_before,
    source_before,
    plain,
    report,
    game,
    addresses: cartridge.addresses,
  };
}
