import { expect } from "vitest";
import { verifyPackageSnesWriteOrder } from "../../../scripts/verify-package-snes-write-order.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains bus-ordered RAM requalification through compiled CLI and named SDK contracts",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-write-order-public-",
    );
    const client = await connectTestMcp("snes-write-order-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let checked = false;
    expect(
      await verifyPackageSnesWriteOrder(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (!checked && report.discovery.status === "derived") {
          const state = report.discovery.states.find(
            (s) => "ram_invalidations" in s && s.ram_invalidations.length > 0,
          );
          if (state && "ram_invalidations" in state) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            if (forged.normalized_result.discovery.status !== "derived")
              throw new Error("Missing ordered graph");
            const target =
              forged.normalized_result.discovery.states[state.index];
            if (!target || !("ram_invalidations" in target))
              throw new Error("Missing ordered clobber");
            target.ram_invalidations[0]!.write_position = 5;
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            checked = true;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 22, original_unchanged: true });
    expect(checked).toBe(true);
    await client.ping();
  },
  180_000,
);
