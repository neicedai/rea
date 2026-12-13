import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesHiddenAhBit } from "../../../scripts/verify-package-snes-hidden-ah-bit.mjs";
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
    throw new Error("Missing actual hidden-AH bit operation");
  return s;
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

function rich(report: SnesCodeDiscoveryReport, name: string) {
  const forged = structuredClone(report);
  if (forged.discovery.status !== "derived") throw new Error("Missing graph");
  wrongReadOrIdentity(forged.discovery);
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
  for (const aliases of [
    { a_high: -1 },
    { a_high: 131072 },
    { a_high: "900" },
    { a_high: 2304, hiddenHigh: 2304 },
  ]) {
    const forged = {
      ...structuredClone(e),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(e.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    Object.assign(operation(forged.normalized_result.discovery).facts, {
      register_ram_aliases: aliases,
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
cliTest(
  "preserves physical hidden-AH operands and real interrupt returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-hidden-ah-bit-public-",
      ),
      client = await connectTestMcp("snes-hidden-ah-bit-literals"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      structuralCount = 0;
    expect(
      await verifyPackageSnesHiddenAhBit(async (command, input) => {
        const e = await delivery.invoke(command, input),
          name = basename(String(input.path), ".smc");
        if (!name.includes("-cut-")) {
          richCount += rich(
            snesCodeDiscoveryReportSchema.parse(
              structuredClone(e.normalized_result),
            ),
            name,
          );
          if (name === "literal-hidden-ah-bit-byte-bit-physical-hidden-ah-nmi")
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
