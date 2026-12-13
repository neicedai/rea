import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesArithmeticDomains } from "../../../scripts/verify-package-snes-arithmetic-domains.mjs";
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
        ["ADC", "SBC"].includes(s.instruction.mnemonic),
    )
    .at(-1);
  if (s?.status !== "decoded")
    throw new Error("Missing actual finite arithmetic");
  return s;
}
function wrongSupport(g: SnesCodeDiscovery) {
  const s = operation(g),
    f = s.facts_after;
  let mask = 0;
  for (let row = 0; row < 16; row++) {
    if (!((f.condition_support?.allowed_mask ?? 65535) & (1 << row))) continue;
    if (
      s.instruction.context_after.c !== null &&
      s.instruction.context_after.c !== Boolean(row & 1)
    )
      continue;
    if (
      f.condition_flags.zero !== null &&
      f.condition_flags.zero !== Boolean(row & 2)
    )
      continue;
    if (
      f.condition_flags.negative !== null &&
      f.condition_flags.negative !== Boolean(row & 4)
    )
      continue;
    if (
      f.condition_flags.overflow !== null &&
      f.condition_flags.overflow !== Boolean(row & 8)
    )
      continue;
    mask |= 1 << row;
  }
  const row = Array.from({ length: 16 }, (_, i) => i).find(
    (i) => !(mask & (1 << i)),
  );
  if (row === undefined)
    throw new Error("Missing impossible arithmetic flag row");
  s.instruction.context_after.c = Boolean(row & 1);
  f.condition_flags = {
    zero: Boolean(row & 2),
    negative: Boolean(row & 4),
    overflow: Boolean(row & 8),
  };
  Reflect.deleteProperty(f, "condition_support");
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
it("keeps finite ADC SBC flags and common result bits after every result carrier is overwritten in interrupts", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-arithmetic-domains-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesArithmeticDomains(async (command, input) => {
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
    ).toEqual({ ok: true, programs: 8, workflows: 16, cutoff_workflows: 8 });
    expect(probes).toBe(16);
  } finally {
    await service.close();
  }
}, 160_000);
