import { expect } from "vitest";
import { verifyPackageSnesModeStack } from "../../../scripts/verify-package-snes-mode-stack.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves compatible E-mode RAM calls and interrupt returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-mode-stack-public-",
    );
    const client = await connectTestMcp("snes-mode-stack-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    expect(
      await verifyPackageSnesModeStack(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          typeof input.path === "string" &&
          input.path.endsWith("literal-mode-stack-common-calls.smc") &&
          input.max_work_items === 256
        ) {
          for (const remove of [false, true]) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            if (forged.normalized_result.discovery.status !== "derived")
              throw new Error("Missing common frame graph");
            const frame = forged.normalized_result.discovery
              .call_frames[0] as Record<string, unknown>;
            if (remove) delete frame.model;
            else frame.model = "unqualified";
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    expect(probes).toBe(2);
    await client.ping();
  },
  180_000,
);
