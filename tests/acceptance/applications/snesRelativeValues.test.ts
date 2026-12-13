import { expect } from "vitest";
import { verifyPackageSnesRelativeValues } from "../../../scripts/verify-package-snes-relative-values.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

type Probe = (byte: Record<string, unknown>) => void;
const probes: readonly Probe[] = [
  (byte) => {
    delete byte.displacement;
  },
  (byte) => {
    byte.displacement = 257;
  },
  (byte) => {
    byte.displacement = -1;
  },
  (byte) => {
    byte.cpu_address = 0x1df;
  },
  (byte) => {
    byte.ram_offset = 0x1df;
  },
  (byte) => {
    byte.stack_index = -1;
  },
  (byte) => {
    byte.write_index = 0;
  },
  (byte) => {
    byte.value = 256;
  },
];

cliTest(
  "retains relative stack values for RAM pointers, code and NMI/IRQ returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-relative-values-public-",
    );
    const client = await connectTestMcp("snes-relative-values-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let rejected = 0;
    expect(
      await verifyPackageSnesRelativeValues(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          typeof input.path === "string" &&
          input.path.endsWith("literal-relative-values-pointer.smc") &&
          input.max_work_items === 384
        ) {
          for (const probe of probes) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived")
              throw new Error("Missing relative value graph");
            const state = g.states.find(
              (s) => s.status === "decoded" && s.address === 0x7f0903,
            );
            if (state?.status !== "decoded")
              throw new Error("Missing relative read");
            probe(state.data_reads[0] as Record<string, unknown>);
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    expect(rejected).toBe(8);
    await client.ping();
  },
  240_000,
);
