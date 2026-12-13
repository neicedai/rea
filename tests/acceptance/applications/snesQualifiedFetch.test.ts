import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesQualifiedFetch } from "../../../scripts/verify-package-snes-qualified-fetch.mjs";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
type Delivery = Awaited<ReturnType<typeof createToolDelivery>>;
type Evidence = Awaited<ReturnType<Delivery["invoke"]>>;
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
function rich(report: SnesCodeDiscoveryReport, name: string) {
  const forged = structuredClone(report);
  if (forged.discovery.status !== "derived") throw new Error("Missing graph");
  wrongQualifiedValue(forged.discovery, name);
  expect(forged).not.toEqual(report);
  const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
  expect(parsed.success, name).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
  return 1;
}
function structural(e: Evidence, delivery: Delivery) {
  let probes = 0;
  for (const metadata of [
    { qualified_value: 0x60 },
    { known_mask: 255 },
    { value: null },
    { write_index: null },
  ]) {
    const forged = {
      ...structuredClone(e),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(e.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    const target = forged.normalized_result.discovery.states.find(
      (s) => s.status === "decoded" && s.address === 0x800c00,
    );
    if (target?.status !== "decoded")
      throw new Error("Missing actual qualified RAM opcode");
    const byte = target.instruction.source_bytes[0];
    if (!byte || !("source" in byte) || byte.source !== "ram")
      throw new Error("Missing actual RAM opcode witness");
    Object.assign(byte, metadata);
    expect(forged).not.toEqual(e);
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    probes++;
  }
  return probes;
}
cliTest(
  "preserves qualified RAM opcode and operand values, raw witnesses and captured prefetches through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-qualified-fetch-public-",
      ),
      client = await connectTestMcp("snes-qualified-fetch-literals"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richProbes = 0,
      structuralProbes = 0;
    expect(
      await verifyPackageSnesQualifiedFetch(async (command, input) => {
        const e = await delivery.invoke(command, input),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-")) {
          richProbes += rich(
            snesCodeDiscoveryReportSchema.parse(
              structuredClone(e.normalized_result),
            ),
            name,
          );
          if (name === "literal-qualified-fetch-owned-nmi-opcode-rts")
            structuralProbes += structural(e, delivery);
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 5, workflows: 10, cutoff_workflows: 5 });
    expect(richProbes).toBe(5);
    expect(structuralProbes).toBe(4);
    await client.ping();
  },
  120_000,
);
