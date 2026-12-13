import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesCompareImages } from "../../../scripts/verify-package-snes-compare-images.mjs";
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
function rich(report: SnesCodeDiscoveryReport, name: string) {
  const forged = structuredClone(report);
  if (forged.discovery.status !== "derived") throw new Error("Missing graph");
  wrongSupport(forged.discovery);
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
  let count = 0;
  for (const support of [
    { origin_state: 0, allowed_mask: 0 },
    { origin_state: 0, allowed_mask: 65536 },
    { allowed_mask: 18 },
    { origin_state: 0, allowed_mask: 18, physical_offset: 0x1fea },
  ]) {
    const forged = {
      ...structuredClone(e),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(e.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    Object.assign(comparison(forged.normalized_result.discovery).facts_after, {
      condition_support: support,
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
cliTest(
  "preserves finite comparison flags through CLI/default SDK when only original P survives",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-compare-images-public-",
      ),
      client = await connectTestMcp("snes-compare-images-literals"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      structuralCount = 0;
    expect(
      await verifyPackageSnesCompareImages(async (command, input) => {
        const e = await delivery.invoke(command, input),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-")) {
          richCount += rich(
            snesCodeDiscoveryReportSchema.parse(
              structuredClone(e.normalized_result),
            ),
            name,
          );
          if (
            name ===
            "literal-compare-images-byte-cmp-finite-image-saved-p-only-nmi"
          )
            structuralCount += structural(e, delivery);
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 6, workflows: 12, cutoff_workflows: 6 });
    expect(richCount).toBe(6);
    expect(structuralCount).toBe(4);
    await client.ping();
  },
  120_000,
);
