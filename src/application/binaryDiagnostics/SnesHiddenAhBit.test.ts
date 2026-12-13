import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesHiddenAhBit } from "../../../scripts/verify-package-snes-hidden-ah-bit.mjs";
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
    throw new Error("Missing actual hidden-AH bit operation");
  return s;
}
function wrongSupport(g: SnesCodeDiscovery) {
  const s = operation(g),
    f = s.facts_after;
  let allowed = 0;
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
    allowed |= 1 << row;
  }
  const forbidden = Array.from({ length: 16 }, (_, row) => row).find(
    (row) => !(allowed & (1 << row)),
  );
  if (allowed === 0 || forbidden === undefined)
    throw new Error("Missing excluded real flag row");
  s.instruction.context_after.c = Boolean(forbidden & 1);
  f.condition_flags = {
    zero: Boolean(forbidden & 2),
    negative: Boolean(forbidden & 4),
    overflow: Boolean(forbidden & 8),
  };
  Reflect.deleteProperty(f, "condition_support");
}
function wrongReadOrIdentity(g: SnesCodeDiscovery) {
  const s = operation(g);
  if (s.instruction.mnemonic === "TSB" || s.instruction.mnemonic === "TRB") {
    const index = s.ram_writes[0];
    if (index === undefined) throw new Error("Missing actual RMW write index");
    const write = g.ram_writes[index];
    if (!write || write.source.kind !== "read-modify-write")
      throw new Error("Missing actual RMW write");
    write.value = s.instruction.mnemonic === "TSB" ? 0 : 255;
    write.byte_facts = null;
  } else {
    const read = s.data_reads[0];
    if (read?.source === "wram-port") {
      if (read.ram_offset === null)
        throw new Error("Missing actual WRAM port offset");
      read.ram_offset ^= 1;
    } else {
      const aliases = s.facts.register_ram_aliases;
      if (!aliases || aliases.a_high === undefined)
        throw new Error("Missing actual hidden-AH bridge");
      aliases.a_high = aliases.a_high === 0x900 ? 0x901 : 0x900;
    }
  }
}

it("keeps physical hidden-AH bit operands through RAM, saved status and actual returns", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-hidden-ah-bit-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesHiddenAhBit(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-"))
          for (const edit of [wrongSupport, wrongReadOrIdentity]) {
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
