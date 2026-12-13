import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesLogicalImages } from "../../../scripts/verify-package-snes-logical-images.mjs";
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
function rich(report: SnesCodeDiscoveryReport, name: string) {
  const forged = structuredClone(report);
  if (forged.discovery.status !== "derived") throw new Error("Missing graph");
  wrongImage(forged.discovery);
  expect(forged).not.toEqual(report);
  const p = snesCodeDiscoveryReportSchema.safeParse(forged);
  expect(p.success, name).toBe(false);
  if (!p.success)
    expect(
      p.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(p.error.issues),
    ).toBe(true);
  return 1;
}
function structural(e: Evidence, delivery: Delivery) {
  let count = 0;
  for (const domain of [
    { width: 8, root: -1, nodes: [] },
    { width: 8, root: 2 },
    { width: 8, root: 2, nodes: [[0, 0, 1, 0, 1]], physical_offset: 0 },
    { width: 32, root: 2, nodes: [[0, 0, 1, 0, 1]] },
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
      current_value_domains: [{ fields: ["a_low"], domain }],
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
cliTest(
  "keeps actual logical operand images through CLI/default SDK and saved interrupts",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-logical-images-public-",
      ),
      client = await connectTestMcp("snes-logical-images-literals"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      structuralCount = 0;
    expect(
      await verifyPackageSnesLogicalImages(async (command, input) => {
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
            "literal-logical-images-byte-eor-partial-ram-range-cmp-fifteen-owned-nmi"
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
