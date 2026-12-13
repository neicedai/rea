import { expect } from "vitest";
import { verifyPackageSnesStackBacking } from "../../../scripts/verify-package-snes-stack-backing.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves caller ownership through ignored saves, RAM handlers and RTI in CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-backing-public-",
    );
    const client = await connectTestMcp("snes-stack-backing-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesStackBacking(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-stack-backing-opaque.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of ["sp", "mode", "height", "source"]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) => "facts_after" in s && s.facts_after.stack_anchor !== null,
            );
            if (s === undefined || !("facts_after" in s))
              throw new Error("Missing anchored segment");
            const anchor = s.facts_after.stack_anchor!;
            if (field === "sp") anchor.sp_value = 65536;
            else if (field === "mode")
              (anchor as Record<string, unknown>).e = "native";
            else if (field === "height") anchor.stack_height = 0;
            else anchor.origin_state = -1;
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
    expect(verified).toEqual({
      ok: true,
      workflows: 23,
      programs: 17,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
