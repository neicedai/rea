import { createHash } from "node:crypto";
import { parseNesHeader } from "../nes.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { discoverNesCode } from "../nesCodeDiscoveryDerivation.js";
import {
  discoverNesCodeInputSchema,
  nesCodeDiscoveryReportSchema,
} from "../nesCodeDiscovery.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { adaptNesGameplaySource } from "./nesGameplaySource.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

export async function nesStateChangeFixture(
  program: readonly number[],
  kind: "discovery" | "trace",
) {
  const rom = nesPpuFixture(program),
    path = `/synthetic/state-changes-${kind}.nes`,
    artifact = {
      path,
      bytes: rom.bytes.length,
      sha256: createHash("sha256").update(rom.bytes).digest("hex"),
    };
  if (kind === "trace") {
    const derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      { path, initial: { mapper: 0 }, max_instructions: 64 },
    );
    const raw = nesCodeTraceReportSchema.parse({
      artifact,
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Literal conditional source, not observed play."],
    });
    return { raw, source: adaptNesTraceGameplaySource(raw) };
  }
  const parsed = parseNesHeader(rom.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const discovery = await discoverNesCode(
    parsed.value,
    rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
    discoverNesCodeInputSchema.parse({
      path,
      initial: { mapper: 0 },
      roots: ["reset"],
      max_work_items: 128,
    }),
  );
  const raw = nesCodeDiscoveryReportSchema.parse({
    artifact,
    header: parsed.value,
    code_discovery: discovery,
    limitations: ["Literal discovered source, not observed play."],
  });
  return { raw, source: adaptNesGameplaySource(raw) };
}

export async function snesStateChangeFixture(
  program: readonly number[],
  options?: { bytes?: Uint8Array; address?: number; m?: boolean | null },
) {
  const bytes = options?.bytes ?? snesGameplayFixtureBytes("threshold").bytes,
    address = options?.address ?? 0x808000;
  bytes.set([...program, 0xdb], 512 + address - 0x808000);
  const parsed = parseSnesRom(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const root: SnesDiscoveryRoot = {
    address,
    entry_source: "caller",
    context: {
      e: false,
      m: options?.m === undefined ? true : options.m,
      x: true,
      c: null,
    },
    stack_pointer: 0x1ff0,
    data_bank: 0,
    direct_page: 0,
    hdma_events: [],
    interrupt_events: [],
  };
  const discovery = await discoverSnesCode(
    (cpu) => {
      const mapped = mapSnesCpuAddress(parsed.value, cpu);
      return mapped.status === "rom"
        ? ok({
            value: bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside the literal state-change fixture ROM");
    },
    [root],
    { maxWorkItems: 128 },
  );
  const raw = snesCodeDiscoveryReportSchema.parse({
    cartridge: {
      artifact: {
        path: "/synthetic/sfc-state-changes.smc",
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
      header: parsed.value,
      address_lookup: null,
      offset_lookup: null,
      limitations: ["Literal discovered source, not observed play."],
    },
    discovery: { ...discovery, status: "derived" },
  });
  return { raw, source: adaptSnesGameplaySource(raw) };
}
