import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesArithmeticDomains } from "../../../scripts/verify-package-snes-arithmetic-domains.mjs";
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
  "preserves finite arithmetic flags through CLI/default SDK when only original P survives",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-arithmetic-domains-public-",
      ),
      client = await connectTestMcp("snes-arithmetic-domains-literals"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      structuralCount = 0;
    expect(
      await verifyPackageSnesArithmeticDomains(async (command, input) => {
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
            "literal-arithmetic-domains-byte-adc-binary-partial-ram-finite-domain-nmi"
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
