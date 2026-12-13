import { expect } from "vitest";
import { verifyPackageSnesStackCollision } from "../../../scripts/verify-package-snes-stack-collision.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains actual saved slots, fresh overflow frames and RAM NMI/IRQ returns in CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-collision-public-",
    );
    const client = await connectTestMcp("snes-stack-collision-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesStackCollision(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-stack-collision-phd.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of ["height", "address", "model", "frame"]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            if (field === "height") g.states[0]!.facts.stack_height = 65537;
            else if (field === "address")
              g.stack_bytes[0]!.physical_address = -1;
            else if (field === "model")
              (g.call_frames[0] as Record<string, unknown>).model =
                "distinct-slots";
            else g.call_frames[0]!.index = -1;
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
        }
        return e;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 24,
      programs: 18,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
