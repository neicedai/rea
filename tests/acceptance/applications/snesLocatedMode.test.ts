import { expect } from "vitest";
import { verifyPackageSnesLocatedMode } from "../../../scripts/verify-package-snes-located-mode.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains located opaque source identities through XCE and RAM interrupt returns in CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-located-mode-public-",
    );
    const client = await connectTestMcp("snes-located-mode-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesLocatedMode(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith(
            "literal-located-mode-native-emulation.smc",
          ) &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of ["height", "address", "model", "sp"]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "XCE",
            );
            if (s?.status !== "decoded") throw new Error("Missing XCE");
            if (field === "height") s.facts_after.stack_height = -1;
            else if (field === "address")
              g.stack_bytes[0]!.physical_address = 65536;
            else if (field === "model")
              (g.call_frames[0] as Record<string, unknown>).model =
                "located-opaque";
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
      programs: 13,
      workflows: 19,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
