import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesBitExpressions } from "../../../scripts/verify-package-snes-bit-expressions.mjs";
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
function predicate(g: SnesCodeDiscovery) {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["BIT", "TSB", "TRB"].includes(s.instruction.mnemonic) &&
      s.data_reads.some((r) => r.source === "ram" && r.ram_offset === 0x900),
  );
  if (s?.status !== "decoded" || !s.facts_after.condition_value?.zero)
    throw new Error("Missing original actual RAM zero expression");
  return s.facts_after.condition_value;
}
function wrongExpression(g: SnesCodeDiscovery) {
  const p = predicate(g),
    z = p.zero;
  if (z && "kind" in z && z.kind === "bit-joint")
    p.zero = { kind: "bit-test", known_mask: 0, value: 0 };
  else p.zero = { kind: "bit-test", known_mask: 65535, value: 65535 };
}
function rich(original: SnesCodeDiscoveryReport, name: string) {
  const report = structuredClone(original);
  if (report.discovery.status !== "derived") throw new Error("Missing graph");
  wrongExpression(report.discovery);
  expect(report).not.toEqual(original);
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success, name).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
  return 1;
}
function structural(evidence: Evidence, delivery: Delivery) {
  let probes = 0;
  for (const tables of [
    null,
    {},
    [],
    [85, 85, 85, 85, 85, 85, 85],
    [85, 85, 85, 85, 85, 85, 85, 85, 85],
    [256, 85, 85, 85, 85, 85, 85, 85],
    [1.5, 85, 85, 85, 85, 85, 85, 85],
    [85, 85, 85, 85, 85, 85, [85], 85],
  ]) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(evidence.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    Object.assign(predicate(forged.normalized_result.discovery), {
      zero: { kind: "bit-joint", tables },
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    probes++;
  }
  return probes;
}
cliTest(
  "preserves original BIT/TSB/TRB cross-byte expressions, raw writes and original P through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-bit-expressions-public-",
      ),
      client = await connectTestMcp("snes-bit-expressions-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richProbes = 0,
      structuralProbes = 0;
    expect(
      await verifyPackageSnesBitExpressions(async (command, input) => {
        const e = await delivery.invoke(command, input),
          name = basename(String(input.path), ".smc").replace(
            "literal-bit-expressions-",
            "",
          );
        if (!name.includes("-cut-")) {
          richProbes += rich(
            snesCodeDiscoveryReportSchema.parse(
              structuredClone(e.normalized_result),
            ),
            name,
          );
          if (name === "bit-cross-nonzero-cmp-101-nmi")
            structuralProbes += structural(e, delivery);
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 14, workflows: 26, cutoff_workflows: 12 });
    expect(richProbes).toBe(14);
    expect(structuralProbes).toBe(8);
    await client.ping();
  },
  180_000,
);
