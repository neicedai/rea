import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesBitHistoryCoordinates } from "../../../scripts/verify-package-snes-bit-history-coordinates.mjs";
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
    throw new Error("Missing actual historical byte bit operation");
  return s;
}
function wrongValueOrRead(g: SnesCodeDiscovery, name: string) {
  if (
    name.includes("pointer-discovery") ||
    name.includes("new-high-control") ||
    name.includes("ram-rts-discovery")
  ) {
    const address = name.includes("ram-rts-discovery") ? 0x7e0c00 : 0x7e1200,
      s = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address >= 0x808a80 &&
          s.address < 0x808b80 &&
          s.ram_writes.some((i) => g.ram_writes[i]?.cpu_address === address),
      );
    if (s?.status !== "decoded")
      throw new Error("Missing actual derived RAM write");
    const index = s.ram_writes.find(
      (i) => g.ram_writes[i]?.cpu_address === address,
    );
    if (index === undefined)
      throw new Error("Missing actual physical write index");
    const write = g.ram_writes[index];
    if (!write || write.value === null)
      throw new Error("Missing concrete derived RAM byte");
    write.value ^= 1;
  } else if (name.includes("zero-complement")) {
    const cv = operation(g).facts_after.condition_value;
    if (!cv) throw new Error("Missing original zero expression");
    cv.zero = { kind: "bit-test", known_mask: 65535, value: 0 };
  } else {
    const s = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
    );
    if (s?.status !== "decoded") throw new Error("Missing actual RTI");
    const read = s.data_reads[0];
    if (read?.source !== "ram")
      throw new Error("Missing actual saved-P RAM read");
    read.cpu_address ^= 1;
  }
}
function rich(report: SnesCodeDiscoveryReport, name: string) {
  const forged = structuredClone(report);
  if (forged.discovery.status !== "derived") throw new Error("Missing graph");
  wrongValueOrRead(forged.discovery, name);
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
  for (const metadata of [
    { operation_width: 16 },
    { operation_width: "8" },
    { operation_width: null },
    { operation_width: 8, operation_layout: "word" },
  ]) {
    const forged = {
      ...structuredClone(e),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(e.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    const cv = operation(forged.normalized_result.discovery).facts_after
      .condition_value;
    if (!cv) throw new Error("Missing actual operation metadata");
    Object.assign(cv, metadata);
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
cliTest(
  "preserves historical byte BIT coordinates and derived RAM code through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-bit-history-coordinates-public-",
      ),
      client = await connectTestMcp("snes-bit-history-coordinates-literals"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      structuralCount = 0;
    expect(
      await verifyPackageSnesBitHistoryCoordinates(async (command, input) => {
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
            "literal-bit-history-coordinates-bit-nmi-owned-word-pointer-discovery"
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
