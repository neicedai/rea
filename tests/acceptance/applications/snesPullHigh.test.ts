import { expect } from "vitest";
import { verifyPackageSnesPullHigh } from "../../../scripts/verify-package-snes-pull-high.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "restores independently saved high bytes and RAM interrupt continuations in CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-pull-high-public-",
    );
    const client = await connectTestMcp("snes-pull-high-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesPullHigh(async (command, input) => {
      const e = await delivery.invoke(command, input);
      if (
        String(input.path).endsWith("literal-pull-high-nmi.smc") &&
        input.max_work_items === 512
      ) {
        const report = snesCodeDiscoveryReportSchema.parse(e.normalized_result);
        for (const field of ["offset", "origin", "width"]) {
          const forged = structuredClone(e) as typeof e & {
            normalized_result: typeof report;
          };
          const g = forged.normalized_result.discovery;
          if (g.status !== "derived") throw new Error("Missing graph");
          const s = g.states.find(
            (s) => s.status === "decoded" && s.address === 0x808603,
          );
          if (s?.status !== "decoded") throw new Error("Missing PLA");
          const high = s.facts_after.stack_pointer_copies!.a_high!;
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
    }, workspace);
    expect(verified).toEqual({
      ok: true,
      programs: 9,
      workflows: 13,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(probes).toBe(3);
    await client.ping();
  },
  180_000,
);
