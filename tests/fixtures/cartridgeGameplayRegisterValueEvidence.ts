import { createHash } from "node:crypto";
import {
  nesGameplayRegisterValueCartridge,
  snesGameplayRegisterValueCartridge,
  type GameplayRegisterValueKind,
} from "./cartridgeGameplayRegisterValueCartridges.js";
import { createEvidence } from "../../src/domain/evidence.js";
import { adaptNesTraceGameplaySource } from "../../src/domain/gameplay/nesTraceGameplaySource.js";
import { adaptSnesGameplaySource } from "../../src/domain/gameplay/snesGameplaySource.js";
import { deriveNesCode } from "../../src/domain/nesCodeDerivation.js";
import { parseNesHeader } from "../../src/domain/nes.js";
import {
  nesCodeTraceReportSchema,
  traceNesCodeInputSchema,
} from "../../src/domain/nesCodeTrace.js";
import { parseSnesRom } from "../../src/domain/snes.js";
import {
  discoverSnesCodeInputSchema,
  snesCodeDiscoveryReportSchema,
} from "../../src/domain/snesCodeDiscovery.js";
import { discoverSnesCode } from "../../src/domain/snesCodeDiscoveryDerivation.js";
import { mapSnesCpuAddress } from "../../src/domain/snesMapper.js";
import { err, ok } from "../../src/domain/result.js";
import {
  NES_CARTRIDGE_PROVIDER,
  SNES_CARTRIDGE_PROVIDER,
} from "../../src/application/InvestigationProviders.js";

export async function registerValueEvidence(
  platform: "nes" | "snes",
  kind: GameplayRegisterValueKind,
) {
  const path = `/synthetic/${platform}-${kind}-values.${platform === "nes" ? "nes" : "sfc"}`;
  if (platform === "nes") {
    const fixture = nesGameplayRegisterValueCartridge(kind),
      parsed = parseNesHeader(fixture.bytes);
    if (!parsed.ok) throw new Error(parsed.error);
    const parameters = { path, ...fixture.request },
      parsedRequest = traceNesCodeInputSchema.parse(parameters),
      trace = await deriveNesCode(
        parsed.value,
        fixture.bytes.subarray(16, 16 + 16384),
        parsedRequest,
      ),
      artifact = {
        path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      raw = nesCodeTraceReportSchema.parse({
        artifact,
        header: parsed.value,
        code_trace: trace,
        limitations: [
          "Authored conditional source; no physical game action observed.",
        ],
      });
    if (raw.code_trace.status !== "derived")
      throw new Error(raw.code_trace.reason);
    const parent = createEvidence(
      { path, sha256: artifact.sha256, format: "nes", architecture: "6502" },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters,
        result: raw,
        confidence: "derived",
      },
    );
    return { fixture, raw, parent, adapted: adaptNesTraceGameplaySource(raw) };
  }
  const fixture = snesGameplayRegisterValueCartridge(kind),
    parsed = parseSnesRom(fixture.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const parameters = { path, ...fixture.request },
    parsedRequest = discoverSnesCodeInputSchema.parse(parameters),
    root = fixture.request.roots[0]!,
    graph = await discoverSnesCode(
      (address) => {
        const mapped = mapSnesCpuAddress(parsed.value, address);
        return mapped.status === "rom"
          ? ok({
              value: fixture.bytes[mapped.file_offset]!,
              file_offset: mapped.file_offset,
            })
          : err("Outside literal register-value cartridge");
      },
      [
        {
          address: fixture.root,
          entry_source: "caller",
          context: root.initial_cpu,
          decimal_mode: root.initial_decimal_mode,
          data_bank: root.initial_data_bank,
          direct_page: root.initial_direct_page,
          stack_pointer: root.initial_stack_pointer,
          hdma_events: root.hdma_events,
          interrupt_events: root.interrupt_events,
        },
      ],
      { maxWorkItems: parsedRequest.max_work_items },
    ),
    artifact = {
      path,
      bytes: fixture.bytes.length,
      sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
    },
    raw = snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact,
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: [
          "Authored local source; no physical game action observed.",
        ],
      },
      discovery: { ...graph, status: "derived" },
    }),
    parent = createEvidence(
      { path, sha256: artifact.sha256, format: "snes", architecture: "65816" },
      SNES_CARTRIDGE_PROVIDER,
      {
        operation: "discover_snes_code",
        parameters,
        result: raw,
        confidence: "derived",
      },
    );
  return { fixture, raw, parent, adapted: adaptSnesGameplaySource(raw) };
}
