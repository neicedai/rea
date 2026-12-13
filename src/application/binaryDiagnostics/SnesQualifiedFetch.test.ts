import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesQualifiedFetch } from "../../../scripts/verify-package-snes-qualified-fetch.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

function wrongQualifiedValue(g: SnesCodeDiscovery, name: string) {
  if (name.includes("independent-") || name.includes("loses-only-carrier")) {
    const target = g.states.find((s) => s.address === 0x800c00);
    if (target?.status !== "frontier")
      throw new Error("Missing original unknown RAM fetch");
    if (target.facts.register_ram_aliases?.a_low === 0xc00)
      throw new Error("Unknown control unexpectedly owns the RAM value");
    target.facts.register_ram_aliases = {
      ...target.facts.register_ram_aliases,
      a_low: 0xc00,
    };
    return;
  }
  const address = name.includes("pre-mdma") ? 0x800c05 : 0x800c00,
    target = g.states.find(
      (s) => s.status === "decoded" && s.address === address,
    );
  if (target?.status !== "decoded")
    throw new Error("Missing actual qualified RAM instruction");
  const byte = target.instruction.source_bytes.find(
    (b) =>
      b.cpu_address ===
      (name.includes("immediate-operand") ? address + 1 : address),
  );
  if (!byte || !("source" in byte) || byte.source !== "ram")
    throw new Error("Missing actual qualified RAM instruction byte");
  if (name.includes("pre-mdma")) {
    const overwrite = g.ram_writes.find(
      (w) => w.ram_offset === 0xc05 && w.value === 0xea,
    );
    if (!overwrite || overwrite.index === byte.write_index)
      throw new Error("Missing later DMA replacement witness");
    byte.write_index = overwrite.index;
  } else byte.value ^= 1;
}
function wrongOriginalWitness(g: SnesCodeDiscovery, name: string) {
  if (name.includes("pre-mdma")) {
    const byte = g.prefetches.find(
      (p) => p.byte.cpu_address === 0x800c05,
    )?.byte;
    if (byte?.source !== "ram" || byte.value !== null)
      throw new Error("Missing original raw unknown prefetch");
    byte.value = 0x60;
  } else if (
    name.includes("independent-") ||
    name.includes("loses-only-carrier")
  ) {
    const returned = g.edges.find((e) => {
      const state = g.states[e.from_state];
      return (
        e.kind === "return" &&
        e.admission === "followed" &&
        e.frame_index !== null &&
        state?.status === "decoded" &&
        state.instruction.mnemonic === "RTI"
      );
    });
    if (!returned) throw new Error("Missing actual matched interrupt return");
    returned.frame_index = null;
  } else {
    const offset = name.includes("immediate-operand") ? 0xc01 : 0xc00,
      write = g.ram_writes.find(
        (w) =>
          w.ram_offset === offset &&
          g.states[w.state_index]?.address === 0x808a84,
      );
    if (!write || write.value !== null)
      throw new Error("Missing original unknown RAM write");
    write.value = 0x60;
  }
}
it("qualifies actual RAM opcode and operand reads through interrupts without rewriting old witnesses or retained prefetches", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-qualified-fetch-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesQualifiedFetch(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-"))
          for (const edit of [wrongQualifiedValue, wrongOriginalWitness]) {
            const forged = structuredClone(e.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(forged.discovery, name);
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
    ).toEqual({ ok: true, programs: 5, workflows: 10, cutoff_workflows: 5 });
    expect(probes).toBe(10);
  } finally {
    await service.close();
  }
}, 120_000);
