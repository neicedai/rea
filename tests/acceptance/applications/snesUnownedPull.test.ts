import { expect } from "vitest";
import { verifyPackageSnesUnownedPull } from "../../../scripts/verify-package-snes-unowned-pull.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
cliTest(
  "preserves old callers through unowned bus pulls and actual RAM interrupt returns in CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-unowned-pull-public-",
    );
    const client = await connectTestMcp("snes-unowned-pull-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesUnownedPull(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-unowned-pull-emulation.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of ["height", "anchor", "model", "sp"]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "PLD",
            );
            if (s?.status !== "decoded") throw new Error("Missing PLD");
            if (field === "height") s.facts_after.stack_height = -1;
            else if (field === "anchor")
              s.facts_after.stack_anchor!.origin_state = -1;
            else if (field === "model")
              (g.call_frames[0] as Record<string, unknown>).model = "unowned";
            else s.facts_after.sp_value = 65536;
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
      programs: 16,
      workflows: 22,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
