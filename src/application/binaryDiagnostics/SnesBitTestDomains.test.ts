import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesBitTestDomains } from "../../../scripts/verify-package-snes-bit-test-domains.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
function operation(g: SnesCodeDiscovery) {
  const s = g.states
    .filter(
      (s) =>
        s.status === "decoded" &&
        s.address >= 0x808a80 &&
        s.address < 0x808b80 &&
        ["BIT", "TSB", "TRB"].includes(s.instruction.mnemonic),
    )
    .at(-1);
  if (s?.status !== "decoded")
    throw new Error("Missing actual finite BIT-family");
  return s;
}
function wrongSupport(g: SnesCodeDiscovery) {
  const s = operation(g),
    zero = s.facts_after.condition_flags.zero;
  if (zero === null) throw new Error("Missing actual finite zero flag");
  s.facts_after.condition_flags.zero = !zero;
}
function wrongPayloadOrStatusRead(g: SnesCodeDiscovery) {
  const s = operation(g);
  if (s.instruction.mnemonic === "TSB" || s.instruction.mnemonic === "TRB") {
    const writeIndex = s.ram_writes[0];
    if (writeIndex === undefined) throw new Error("Missing actual RMW write");
    const w = g.ram_writes[writeIndex];
    if (!w || w.source.kind !== "read-modify-write")
      throw new Error("Missing actual RMW write");
    w.value = s.instruction.mnemonic === "TSB" ? 0 : 255;
    w.byte_facts = null;
    return;
  }
  const rti = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (rti?.status !== "decoded") throw new Error("Missing actual RTI");
  const read = rti.data_reads[0];
  if (read?.source !== "ram") throw new Error("Missing actual saved P read");
  read.cpu_address ^= 1;
}
it("keeps finite BIT TSB TRB flags and real RMW writes through saved status and interrupts", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-bit-test-domains-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesBitTestDomains(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-"))
          for (const edit of [wrongSupport, wrongPayloadOrStatusRead]) {
            const forged = structuredClone(e.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(forged.discovery);
            expect(forged).not.toEqual(e.normalized_result);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
            expect(parsed.success, name).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((i) => i.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            probes++;
          }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 8, workflows: 16, cutoff_workflows: 8 });
    expect(probes).toBe(16);
  } finally {
    await service.close();
  }
}, 160_000);
