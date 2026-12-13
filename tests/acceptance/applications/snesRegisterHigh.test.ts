import { expect } from "vitest";
import { verifyPackageSnesRegisterHigh } from "../../../scripts/verify-package-snes-register-high.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves cross-register high slices, RAM code and original interrupt returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-register-high-public-",
    );
    const client = await connectTestMcp("snes-register-high-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesRegisterHigh(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        const r = ["d", "x", "y"].find((r) =>
          String(input.path).endsWith(`literal-register-high-nmi-${r}.smc`),
        );
        if (r !== undefined && input.max_work_items === 512) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of ["offset", "origin", "width"]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) => s.status === "decoded" && s.address === 0x808603,
            );
            if (s?.status !== "decoded") throw new Error("Missing pull");
            const high =
              s.facts_after.stack_pointer_copies![
                `${r as "d" | "x" | "y"}_high`
              ]!;
            if (field === "offset") high.offset = 65536;
            else if (field === "origin") high.origin_state = -1;
            else (high as Record<string, unknown>).width = 8;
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
      programs: 21,
      workflows: 27,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(probes).toBe(9);
    await client.ping();
  },
  180_000,
);
