import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesLogicalImages } from "../../../scripts/verify-package-snes-logical-images.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
function operation(g: SnesCodeDiscovery) {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address >= 0x808a80 &&
      s.address < 0x808b80 &&
      ["AND", "ORA", "EOR"].includes(s.instruction.mnemonic) &&
      (s.instruction.opcode === 0x49 ||
        s.data_reads.some((r) => r.source === "ram" && r.ram_offset === 0x900)),
  );
  if (s?.status !== "decoded")
    throw new Error("Missing actual logical consumer");
  return s;
}
function wrongImage(g: SnesCodeDiscovery) {
  const s = operation(g),
    reg =
      s.instruction.mnemonic === "INX"
        ? "x_low"
        : s.instruction.mnemonic === "INY"
          ? "y_low"
          : "a_low";
  s.facts_after.current_value_domains = [
    {
      fields: [reg],
      domain: {
        width: 8,
        root: 5,
        nodes: [
          [3, 0, 1, 0, 1],
          [2, 2, 1, 2, 1],
          [1, 3, 1, 3, 1],
          [0, 4, 1, 4, 1],
        ],
      },
    },
  ];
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
it("carries exact logical images from partial RAM operands, swapped bytes and old copies through saved interrupts", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-logical-images-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesLogicalImages(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-"))
          for (const edit of [wrongImage, wrongStatusRead]) {
            const forged = structuredClone(e.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(forged.discovery);
            expect(forged).not.toEqual(e.normalized_result);
            const p = snesCodeDiscoveryReportSchema.safeParse(forged);
            expect(p.success, name).toBe(false);
            if (!p.success)
              expect(
                p.error.issues.every((i) => i.code === "custom"),
                JSON.stringify(p.error.issues),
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
