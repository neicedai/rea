import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesBitTestDomains } from "../../../scripts/verify-package-snes-bit-test-domains.mjs";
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
    Object.assign(operation(forged.normalized_result.discovery).facts_after, {
      condition_support: support,
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
cliTest(
  "preserves finite BIT-family flags through CLI/default SDK when only original P survives",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-bit-test-domains-public-",
      ),
      client = await connectTestMcp("snes-bit-test-domains-literals"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      structuralCount = 0;
    expect(
      await verifyPackageSnesBitTestDomains(async (command, input) => {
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
            "literal-bit-test-domains-byte-bit-immediate-current-domain-nmi"
          )
            structuralCount += structural(e, delivery);
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 8, workflows: 16, cutoff_workflows: 8 });
    expect(richCount).toBe(8);
    expect(structuralCount).toBe(4);
    await client.ping();
  },
  160_000,
);
