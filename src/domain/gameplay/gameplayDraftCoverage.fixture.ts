import { createHash } from "node:crypto";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoveryReportSchema } from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

/** Real discovery keeps separate root and gap identities; no scope is inferred from addresses. */
export async function snesDraftCoverageFixture(
  bytes: Uint8Array,
  addresses: readonly number[],
  maxWorkItems = 128,
) {
  const parsed = parseSnesRom(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const roots: SnesDiscoveryRoot[] = addresses.map((address) => ({
    address,
    entry_source: "caller",
    context: { e: false, m: true, x: true, c: null },
    stack_pointer: 0x1ff0,
    data_bank: 0,
    direct_page: 0,
    interrupt_events: [],
    hdma_events: [],
  }));
  const discovery = await discoverSnesCode(
    (address) => {
      const mapped = mapSnesCpuAddress(parsed.value, address);
      return mapped.status === "rom"
        ? ok({
            value: bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside literal coverage fixture ROM");
    },
    roots,
    { maxWorkItems },
  );
  const raw = snesCodeDiscoveryReportSchema.parse({
    cartridge: {
      artifact: {
        path: "/synthetic/draft-coverage.smc",
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
      header: parsed.value,
      address_lookup: null,
      offset_lookup: null,
      limitations: [
        "Literal independent roots, not game identity or observed play.",
      ],
    },
    discovery: { ...discovery, status: "derived" },
  });
  return { raw, source: adaptSnesGameplaySource(raw) };
}
