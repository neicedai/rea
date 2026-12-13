import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesCompareImages } from "../../../scripts/verify-package-snes-compare-images.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
function comparison(g: SnesCodeDiscovery) {
  const s = g.states
    .filter(
      (s) =>
        s.status === "decoded" &&
        s.address >= 0x808a80 &&
        s.address < 0x808b80 &&
        ["CMP", "CPX", "CPY"].includes(s.instruction.mnemonic),
    )
    .at(-1);
  if (s?.status !== "decoded")
    throw new Error("Missing actual finite comparison");
  return s;
}
function wrongSupport(g: SnesCodeDiscovery) {
  const s = comparison(g),
    support = s.facts_after.condition_support;
  if (!support) throw new Error("Missing actual finite C/N relation");
  support.allowed_mask |= s.facts_after.condition_flags.overflow
    ? 0x2000
    : 0x20;
}
function wrongStatusRead(g: SnesCodeDiscovery) {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (s?.status !== "decoded") throw new Error("Missing actual RTI");
  const read = s.data_reads[0];
  if (read?.source !== "ram") throw new Error("Missing actual saved P read");
  read.cpu_address ^= 1;
}
it("keeps finite CMP CPX CPY flags after all compared value carriers are destroyed in interrupts", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-compare-images-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesCompareImages(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-"))
          for (const edit of [wrongSupport, wrongStatusRead]) {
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
    ).toEqual({ ok: true, programs: 6, workflows: 12, cutoff_workflows: 6 });
    expect(probes).toBe(12);
  } finally {
    await service.close();
  }
}, 120_000);
